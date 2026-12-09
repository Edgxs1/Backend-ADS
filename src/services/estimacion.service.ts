import {
  ESTADO_APROBADA,
  ESTADO_CREADA,
  ESTADO_RECHAZADA,
  ESTADO_POR_REVISAR,
  ESTADO_REVISADA,
  crearEstimacion as crearEstimacionRepo,
  actualizarEstimacion as actualizarEstimacionRepo,
  actualizarEstadoEstimacion as actualizarEstadoRepo,
  actualizarEstadoConLimpiezaFirmas as actualizarEstadoConLimpiezaRepo,
  autorizarEstimacionConFirmas as autorizarConFirmasRepo,
  calcularAcumuladosAnteriores,
  obtenerCantidadesCatalogo,
  obtenerDatosCatalogo,
  obtenerDetalleEstimacion as obtenerDetalleRepo,
  obtenerEstimacionPorId,
  obtenerEstimacionesPorObra as obtenerEstimacionesRepo,
  obtenerImporteAdicionalComprometido,
  obtenerPreciosCatalogo,
  eliminarEstimacion as eliminarEstimacionRepo,
} from '../repositories/estimacion.repository.js';
import type {
  CrearEstimacionInput,
  Estimacion,
  EstimacionDetalle,
  SnapshotContrato,
} from '../repositories/estimacion.repository.js';
import { findAsignacionActiva } from '../repositories/asignaciones.repository.js';
import {
  listarAdendasPorContrato,
  obtenerContratoPorObra,
  sumarAdendasMonto,
} from '../repositories/contrato.repository.js';
import { findUsuarioPorId } from '../repositories/usuarios.repository.js';
import { createAnonClient } from '../config/supabase.js';
import { AppError } from '../shared/errors/AppError.js';
import { solicitarSelloDigital } from './firma-externa.service.js';
import { diaActualEnMexico } from '../shared/utils/fecha.js';
import { verificarAccesoObra as exigirAccesoObra } from '../shared/security/acceso-obra.js';
import { aCentavos, aplicarPorcentaje, deCentavos } from '../shared/utils/money.js';
import { ROL_BY_ID } from '../shared/types/roles.js';
import type { Rol } from '../shared/types/roles.js';
import { obtenerCatalogosPorObra } from '../repositories/catalogo.repository.js';
import {
  ESTADOS_ESTIMACION,
  TIPOS_CON_TOPES_25,
} from '../schemas/estimacion.schemas.js';
import type {
  ActualizarEstimacionDto,
  ConceptoEstimacionDto,
  EstadoEstimacion,
  MetadataCaratulaDto,
  TipoEstimacion,
} from '../schemas/estimacion.schemas.js';

const PORCENTAJE_TOPE_ADICIONAL = 0.25;

/** Tasas del motor financiero (expresadas como enteros para evitar float drift). */
const TASA_IVA_ENTERA = 16;
const TASA_RETENCION_INSPECCION_ENTERA = 5; // 0.5% -> 5/1000

/**
 * Motor Financiero de Carátula.
 *
 * Calcula al vuelo los importes de la estimación con precisión exacta
 * (aritmética entera en centavos, 2 decimales al devolver).
 *
 * Subtotal  = SUM(importe) de los conceptos
 * Base IVA  = Subtotal - Amortización del anticipo
 * IVA       = 16% de la Base IVA
 * Ret. Insp = 0.5% del Subtotal
 * Neto      = (Subtotal + IVA) - (Ret. Insp + Amortización + Atraso)
 */
export interface CaratulaFinanciera {
  subtotal: number;
  iva: number;
  retencion_inspeccion: number;
  amortizacion_anticipo: number;
  retencion_atraso_programa: number;
  neto_a_recibir: number;
}

export async function generarCaratulaFinanciera(
  idEstimacion: string,
): Promise<CaratulaFinanciera> {
  const detalle = await obtenerDetalleRepo(idEstimacion);

  if (!detalle) {
    throw new AppError(404, 'Estimación no encontrada');
  }

  const subtotalCentavos = detalle.conceptos.reduce(
    (total, concepto) => total + aCentavos(concepto.importe),
    0,
  );

  const amortizacionCentavos = aCentavos(detalle.importe_amortizacion_actual);
  const baseIvaCentavos = Math.max(0, subtotalCentavos - amortizacionCentavos);
  const ivaCentavos = aplicarPorcentaje(baseIvaCentavos, TASA_IVA_ENTERA);
  const retencionInspeccionCentavos = Math.round(
    (subtotalCentavos * TASA_RETENCION_INSPECCION_ENTERA) / 1000,
  );
  const atrasoCentavos = aCentavos(detalle.importe_retencion_atraso_programa);

  const netoCentavos =
    subtotalCentavos +
    ivaCentavos -
    (retencionInspeccionCentavos + amortizacionCentavos + atrasoCentavos);

  return {
    subtotal: deCentavos(subtotalCentavos),
    iva: deCentavos(ivaCentavos),
    retencion_inspeccion: deCentavos(retencionInspeccionCentavos),
    amortizacion_anticipo: deCentavos(amortizacionCentavos),
    retencion_atraso_programa: deCentavos(atrasoCentavos),
    neto_a_recibir: deCentavos(netoCentavos),
  };
}

export interface RegistrarEstimacionInput {
  tipo: TipoEstimacion;
  fecha: string;
  periodo_inicio: string;
  periodo_fin: string;
  metadata_caratula?: MetadataCaratulaDto | undefined;
  conceptos: ConceptoEstimacionDto[];
  amortizacion?: number | undefined;
  retencion_manual?: number | undefined;
  retencion_sfp_porcentaje?: number | undefined;
}

/**
 * RF3.6 / RF3.7 - Límite físico y financiero por concepto.
 *
 * El avance cobrado y el avance físico monetizado nunca pueden superar el
 * importe del concepto en esta estimación:
 *   cantidad_de_esta_estimacion * precio_unitario_snapshot
 */
async function validarAvanceFisicoReportado(
  idObra: string,
  conceptos: ConceptoEstimacionDto[],
): Promise<void> {
  const idsConcepto = conceptos.map((concepto) => concepto.id_concepto);
  const catalogo = await obtenerDatosCatalogo(idObra, idsConcepto);

  const excedidos: string[] = [];

  for (const concepto of conceptos) {
    const datos = catalogo.get(concepto.id_concepto);

    if (!datos) {
      continue;
    }

    const precio = concepto.precio_unitario_snapshot ?? datos.precio_unitario;
    const importeCentavos = aCentavos(
      Number((concepto.cantidad * precio).toFixed(2)),
    );
    const avanceFinancieroCentavos = aCentavos(
      concepto.avance_financiero_cobrado,
    );

    if (avanceFinancieroCentavos > importeCentavos) {
      excedidos.push(
        `${concepto.id_concepto} (avance financiero cobrado = ${concepto.avance_financiero_cobrado}, importe máximo = ${deCentavos(
          importeCentavos,
        )})`,
      );
      continue;
    }

    const avanceFisicoCentavos = aCentavos(concepto.avance_fisico_monetizado);

    if (avanceFisicoCentavos > importeCentavos) {
      excedidos.push(
        `${concepto.id_concepto} (avance físico monetizado = ${concepto.avance_fisico_monetizado}, importe máximo = ${deCentavos(
          importeCentavos,
        )})`,
      );
      continue;
    }

    if (avanceFinancieroCentavos > avanceFisicoCentavos) {
      throw new AppError(
        400,
        'El avance financiero cobrado no puede ser mayor al avance físico monetizado validado.',
        {
          id_concepto: concepto.id_concepto,
          avance_financiero_cobrado: concepto.avance_financiero_cobrado,
          avance_fisico_monetizado: concepto.avance_fisico_monetizado,
        },
      );
    }
  }

  if (excedidos.length > 0) {
    throw new AppError(
      400,
      `RF3.6/RF3.7 - Límite de avance excedido en: ${excedidos.join('; ')}`,
    );
  }
}

/**
 * RF3.7 - Límite de avance físico.
 * Verifica que la cantidad de esta estimación más lo histórico aprobado
 * no exceda la cantidad máxima del catálogo para cada concepto.
 */
async function validarLimiteAvanceFisico(
  idObra: string,
  conceptos: ConceptoEstimacionDto[],
  fechaCorte: string,
  excluirIdEstimacion?: string,
): Promise<void> {
  const idsConcepto = conceptos.map((concepto) => concepto.id_concepto);

  const [cantidadesCatalogo, acumulados] = await Promise.all([
    obtenerCantidadesCatalogo(idObra, idsConcepto),
    calcularAcumuladosAnteriores(idObra, fechaCorte, excluirIdEstimacion),
  ]);

  const historicas = acumulados.cantidades_hasta_estimacion_anterior;

  const excedidos: string[] = [];

  for (const concepto of conceptos) {
    const maximo = cantidadesCatalogo.get(concepto.id_concepto);

    if (maximo === undefined) {
      continue;
    }

    const acumulado = (historicas.get(concepto.id_concepto) ?? 0) + concepto.cantidad;

    if (acumulado > maximo) {
      excedidos.push(
        `${concepto.id_concepto} (solicitado + histórico = ${acumulado}, máximo = ${maximo})`,
      );
    }
  }

  if (excedidos.length > 0) {
    throw new AppError(
      400,
      `RF3.7 - Límite de avance físico excedido en: ${excedidos.join('; ')}`,
    );
  }
}

/**
 * RF3.11 - Monto vigente del contrato (original + adendas de monto).
 *
 * El snapshot conserva el importe original del contrato al momento de capturar
 * la estimación; las adendas se suman encima para validar siempre contra el
 * monto vigente.
 */
async function obtenerImporteContratoVigente(
  idObra: string,
  importeContratoSnapshot?: number | null,
): Promise<number> {
  const contrato = await obtenerContratoPorObra(idObra);
  const base =
    importeContratoSnapshot ??
    (contrato ? Number(contrato.importe_contrato) : null);

  if (base === null || !Number.isFinite(base)) {
    throw new AppError(
      400,
      'No existe un contrato registrado para validar el tope del 25%',
    );
  }

  if (!contrato) {
    return base;
  }

  const adendas = await listarAdendasPorContrato(contrato.id_contrato);

  return sumarAdendasMonto(base, adendas);
}

/**
 * RF3.11 - Regla del 25%.
 * Las estimaciones Adicionales/Extraordinarias no pueden exceder el 25% del
 * monto vigente del contrato (original + adendas), considerando el importe
 * comprometido por las demás estimaciones no rechazadas.
 *
 * El trigger `trg_validar_tope_25` repite esta validación dentro de la
 * transacción de escritura con `SELECT ... FOR UPDATE` para cerrar la
 * condición de carrera entre peticiones simultáneas.
 */
async function validarRegla25(
  idObra: string,
  tipo: TipoEstimacion,
  importeNuevo: number,
  importeContratoSnapshot?: number | null,
  excluirIdEstimacion?: string,
): Promise<void> {
  if (!(TIPOS_CON_TOPES_25 as readonly string[]).includes(tipo)) {
    return;
  }

  const importeContrato = await obtenerImporteContratoVigente(
    idObra,
    importeContratoSnapshot,
  );
  const tope = importeContrato * PORCENTAJE_TOPE_ADICIONAL;
  const acumulado = await obtenerImporteAdicionalComprometido(
    idObra,
    excluirIdEstimacion,
  );
  const total = acumulado + importeNuevo;

  if (aCentavos(total) > aCentavos(tope)) {
    throw new AppError(
      400,
      `RF3.11 - Regla del 25% excedida: acumulado + nueva = ${total.toFixed(
        2,
      )} supera el tope de ${tope.toFixed(2)}`,
    );
  }
}



export interface ControlEstimaciones {
  fecha: string;
  importe_contrato_base: number;
  monto_adendas_total: number;
  monto_contrato_vigente: number;
  tope_25: number;
  acumulado_tope_25: number;
  disponible_tope_25: number;
  avance_fisico_monetizado: { monto: number; porcentaje: number };
  avance_financiero_cobrado: { monto: number; porcentaje: number };
  desfase_fisico_financiero: { monto: number; pp: number };
  saldos: Array<{
    id_concepto: string;
    clave: string | null;
    descripcion: string | null;
    cantidad_proyecto: number;
    cantidad_anterior: number;
    saldo_cantidad: number;
    importe_anterior: number;
    saldo_importe: number;
  }>;
}

export async function obtenerControlEstimaciones(
  idObra: string,
  fechaSolicitada?: string,
  excludeId?: string,
): Promise<ControlEstimaciones> {
  const fecha =
    fechaSolicitada ??
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Mexico_City',
    }).format(new Date());

  const contrato = await obtenerContratoPorObra(idObra);
  const adendas = contrato
    ? await listarAdendasPorContrato(contrato.id_contrato)
    : [];
  const montoBase = contrato ? Number(contrato.importe_contrato) : 0;
  const montoAdendasTotal = adendas.reduce(
    (total, adenda) =>
      adenda.tipo === 'Monto' && adenda.nuevo_monto !== null
        ? total + adenda.nuevo_monto
        : total,
    0,
  );
  const montoVigente = sumarAdendasMonto(montoBase, adendas);
  const tope25 = Number((montoVigente * PORCENTAJE_TOPE_ADICIONAL).toFixed(2));
  const acumuladoTope = await obtenerImporteAdicionalComprometido(
    idObra,
    excludeId,
  );

  const [catalogos, estimaciones] = await Promise.all([
    obtenerCatalogosPorObra(idObra, {
      fecha_corte: fecha,
      excluir_id_estimacion: excludeId,
    }),
    obtenerEstimacionesRepo(idObra),
  ]);

  const saldos = catalogos.map((concepto) => ({
    id_concepto: concepto.id_concepto,
    clave: concepto.clave ?? null,
    descripcion: concepto.descripcion ?? null,
    cantidad_proyecto: Number(concepto.cantidad ?? 0),
    cantidad_anterior: Number(concepto.cantidad_anterior ?? 0),
    saldo_cantidad: Number(concepto.saldo_cantidad ?? 0),
    importe_anterior: Number(concepto.importe_anterior ?? 0),
    saldo_importe: Number(
      (
        Number(concepto.importe_total ?? 0) -
        Number(concepto.importe_anterior ?? 0)
      ).toFixed(2),
    ),
  }));

  const montoFisico = saldos.reduce(
    (total, saldo) => total + saldo.importe_anterior,
    0,
  );
  const montoFinanciero = estimaciones
    .filter(
      (estimacion) =>
        estimacion.estado !== 'Rechazada' &&
        estimacion.id_estimacion !== excludeId &&
        Boolean(estimacion.fecha) &&
        String(estimacion.fecha) <= fecha,
    )
    .reduce(
      (total, estimacion) =>
        total + Number(estimacion.importe_estimacion_actual ?? 0),
      0,
    );
  const pct = (monto: number) =>
    montoVigente > 0 ? Number(((monto / montoVigente) * 100).toFixed(2)) : 0;
  const fisicoPct = pct(montoFisico);
  const financieroPct = pct(montoFinanciero);

  return {
    fecha,
    importe_contrato_base: Number(montoBase.toFixed(2)),
    monto_adendas_total: Number(montoAdendasTotal.toFixed(2)),
    monto_contrato_vigente: Number(montoVigente.toFixed(2)),
    tope_25: tope25,
    acumulado_tope_25: Number(acumuladoTope.toFixed(2)),
    disponible_tope_25: Number((tope25 - acumuladoTope).toFixed(2)),
    avance_fisico_monetizado: {
      monto: Number(montoFisico.toFixed(2)),
      porcentaje: fisicoPct,
    },
    avance_financiero_cobrado: {
      monto: Number(montoFinanciero.toFixed(2)),
      porcentaje: financieroPct,
    },
    desfase_fisico_financiero: {
      monto: Number((montoFinanciero - montoFisico).toFixed(2)),
      pp: Number((financieroPct - fisicoPct).toFixed(2)),
    },
    saldos,
  };
}


async function calcularAvancesCabecera(
  idObra: string,
  fecha: string,
  importeNuevo: number,
  excluirIdEstimacion?: string,
): Promise<{
  avance_fisico_monetizado: number;
  avance_financiero_cobrado: number;
  desfase_fisico_financiero: number;
}> {
  const [acumulados, todas] = await Promise.all([
    calcularAcumuladosAnteriores(idObra, fecha, excluirIdEstimacion),
    obtenerEstimacionesRepo(idObra),
  ]);
  const fisico =
    acumulados.importe_acumulado_anterior + importeNuevo;
  const financiero =
    todas
      .filter(
        (estimacion) =>
          estimacion.estado !== 'Rechazada' &&
          estimacion.id_estimacion !== excluirIdEstimacion &&
          Boolean(estimacion.fecha) &&
          String(estimacion.fecha) <= fecha,
      )
      .reduce(
        (total, estimacion) =>
          total + Number(estimacion.importe_estimacion_actual ?? 0),
        0,
      ) + importeNuevo;
  return {
    avance_fisico_monetizado: Number(fisico.toFixed(2)),
    avance_financiero_cobrado: Number(financiero.toFixed(2)),
    desfase_fisico_financiero: Number((financiero - fisico).toFixed(2)),
  };
}

async function construirSnapshotContrato(
  contrato: Awaited<ReturnType<typeof obtenerContratoPorObra>>,
  importeContratoSnapshot: number | null,
): Promise<SnapshotContrato | null> {
  if (!contrato) {
    return null;
  }

  const adendasDb = await listarAdendasPorContrato(contrato.id_contrato);
  const montoAdendasTotal = adendasDb.reduce(
    (total, adenda) =>
      adenda.tipo === 'Monto' && adenda.nuevo_monto !== null
        ? total + adenda.nuevo_monto
        : total,
    0,
  );
  const montoBase = importeContratoSnapshot ?? Number(contrato.importe_contrato);

  return {
    numero_contrato: contrato.numero_contrato,
    nombre_contratista: contrato.contratista.razon_social,
    rfc_contratista: contrato.contratista.rfc,
    lugar_obra: contrato.lugar_obra,
    monto_contrato_base: montoBase,
    adendas: adendasDb.map((adenda) => ({
      folio: adenda.id,
      fecha: adenda.created_at ? adenda.created_at.slice(0, 10) : null,
      descripcion:
        adenda.tipo === 'Monto'
          ? 'Adenda de monto'
          : `Adenda de tiempo${adenda.nueva_fecha_termino ? ` hasta ${adenda.nueva_fecha_termino}` : ''}`,
      monto: adenda.nuevo_monto ?? 0,
    })),
    monto_adendas_total: Number(montoAdendasTotal.toFixed(2)),
    monto_contrato_vigente: sumarAdendasMonto(montoBase, adendasDb),
  };
}

function numeroDesdeMetadata(valor: unknown): number | null {
  if (typeof valor === 'number' && Number.isFinite(valor)) {
    return valor;
  }
  if (typeof valor === 'string') {
    const numero = Number(valor.replace(/[^0-9.-]/g, ''));
    return Number.isFinite(numero) && numero > 0 ? numero : null;
  }
  return null;
}

/**
 * F44-04: valida saldo de anticipo y neto >= 0 con la aritmética de
 * calcularMontos; fuerza retención por atraso = 0.5% del subtotal.
 */
async function aplicarReglasFinancierasF4404(params: {
  idObra: string;
  fecha: string;
  subtotal: number;
  amortizacion?: number | undefined;
  retencionManual?: number | undefined;
  retencionSfpPorcentaje?: number | undefined;
  anticipoTotal: number | null;
  excluirIdEstimacion?: string;
}): Promise<{ amortizacion: number; retencionManual: number }> {
  const amortizacion = params.amortizacion ?? 0;
  const subtotalCentavos = aCentavos(params.subtotal);
  const amortizacionCentavos = aCentavos(amortizacion);

  if (params.anticipoTotal !== null) {
    const acumulados = await calcularAcumuladosAnteriores(
      params.idObra,
      params.fecha,
      params.excluirIdEstimacion,
    );
    const saldoCentavos =
      aCentavos(params.anticipoTotal) -
      aCentavos(acumulados.importe_amortizado_acumulado_anterior);
    if (amortizacionCentavos > saldoCentavos) {
      throw new AppError(
        400,
        'RF44-04 - La amortización excede el saldo de anticipo por amortizar',
      );
    }
  }

  const baseIvaCentavos = Math.max(0, subtotalCentavos - amortizacionCentavos);
  const ivaCentavos = aplicarPorcentaje(baseIvaCentavos, TASA_IVA_ENTERA);
  const retencionSfpCentavos =
    params.retencionSfpPorcentaje !== undefined &&
    params.retencionSfpPorcentaje !== null
      ? Math.round((subtotalCentavos * params.retencionSfpPorcentaje) / 100)
      : Math.round(
          (subtotalCentavos * TASA_RETENCION_INSPECCION_ENTERA) / 1000,
        );
  const retencionAtrasoCentavos =
    params.retencionManual && params.retencionManual > 0
      ? Math.round(
          (subtotalCentavos * TASA_RETENCION_INSPECCION_ENTERA) / 1000,
        )
      : 0;
  const netoCentavos =
    subtotalCentavos +
    ivaCentavos -
    retencionSfpCentavos -
    amortizacionCentavos -
    retencionAtrasoCentavos;

  if (netoCentavos < 0) {
    throw new AppError(
      400,
      'RF44-04 - El neto a pagar no puede ser negativo (revisa amortización y retenciones)',
    );
  }

  return {
    amortizacion: deCentavos(amortizacionCentavos),
    retencionManual: deCentavos(retencionAtrasoCentavos),
  };
}

export async function registrarEstimacion(
  idObra: string,
  input: RegistrarEstimacionInput,
): Promise<EstimacionDetalle> {
  validarVentanaPresentacion();

  await validarAvanceFisicoReportado(idObra, input.conceptos);
  await validarLimiteAvanceFisico(idObra, input.conceptos, input.fecha);

  const contrato = await obtenerContratoPorObra(idObra);
  const importeContratoSnapshot = contrato
    ? Number(contrato.importe_contrato)
    : null;

  const importeNuevo = await calcularImporteEstimacion(idObra, input.conceptos);
  await validarRegla25(
    idObra,
    input.tipo,
    importeNuevo,
    importeContratoSnapshot,
  );

  const reglas = await aplicarReglasFinancierasF4404({
    idObra,
    fecha: input.fecha,
    subtotal: importeNuevo,
    amortizacion: input.amortizacion,
    retencionManual: input.retencion_manual,
    retencionSfpPorcentaje: input.retencion_sfp_porcentaje,
    anticipoTotal: numeroDesdeMetadata(input.metadata_caratula?.anticipo_total),
  });

  const payload: CrearEstimacionInput = {
    id_obra: idObra,
    tipo: input.tipo,
    fecha: input.fecha,
    periodo_inicio: input.periodo_inicio,
    periodo_fin: input.periodo_fin,
    metadata_caratula: input.metadata_caratula,
    conceptos: input.conceptos,
    amortizacion: reglas.amortizacion,
    retencion_manual: reglas.retencionManual,
    retencion_sfp_porcentaje: input.retencion_sfp_porcentaje,
    importe_contrato_snapshot: importeContratoSnapshot,
    snapshot_contrato: await construirSnapshotContrato(
      contrato,
      importeContratoSnapshot,
    ),
    ...(await calcularAvancesCabecera(idObra, input.fecha, importeNuevo)),
  };

  return crearEstimacionRepo(payload);
}

/**
 * Calcula el importe de la estimación usando el precio snapshot enviado por
 * el cliente o, en su defecto, el precio vigente del catálogo.
 */
async function calcularImporteEstimacion(
  idObra: string,
  conceptos: ConceptoEstimacionDto[],
): Promise<number> {
  const idsConcepto = conceptos.map((concepto) => concepto.id_concepto);
  const precios = await obtenerPreciosCatalogo(idObra, idsConcepto);

  return Number(
    conceptos
      .reduce((total, concepto) => {
        const precio =
          concepto.precio_unitario_snapshot ??
          precios.get(concepto.id_concepto) ??
          0;

        return total + concepto.cantidad * precio;
      }, 0)
      .toFixed(2),
  );
}

export async function listarEstimacionesPorObra(
  idObra: string,
): Promise<Estimacion[]> {
  return obtenerEstimacionesRepo(idObra);
}

export async function obtenerDetalleEstimacion(
  idObra: string,
  idEstimacion: string,
): Promise<EstimacionDetalle> {
  const detalle = await obtenerDetalleRepo(idEstimacion);

  if (!detalle || detalle.id_obra !== idObra) {
    throw new AppError(404, 'Estimación no encontrada en esta obra');
  }

  return detalle;
}

export interface CaratulaOficial {
  estimacion: Estimacion;
  conceptos: EstimacionDetalle['conceptos'];
  caratula: CaratulaFinanciera;
}

/**
 * Carátula oficial: cabecera + detalle de conceptos + motor financiero.
 */
export async function obtenerCaratulaOficial(
  idObra: string,
  idEstimacion: string,
): Promise<CaratulaOficial> {
  const detalle = await obtenerDetalleRepo(idEstimacion);

  if (!detalle || detalle.id_obra !== idObra) {
    throw new AppError(404, 'Estimación no encontrada en esta obra');
  }

  const caratula = await generarCaratulaFinanciera(idEstimacion);

  const { conceptos, ...cabecera } = detalle;

  return { estimacion: cabecera, conceptos, caratula };
}

function esEstimacionEditable(estado: string): boolean {
  return estado === ESTADO_CREADA || estado === ESTADO_RECHAZADA;
}

/**
 * RF3.8 - Inmutabilidad.
 *
 * Solo las estimaciones en estado "Creada" o "Rechazada" pueden editarse.
 * Una estimación "Aprobada" (y cualquier estado en revisión) queda bloqueada.
 * El folio se conserva porque el UPDATE nunca lo incluye.
 */
export async function actualizarEstimacion(
  idObra: string,
  idEstimacion: string,
  idUsuario: string,
  input: ActualizarEstimacionDto,
): Promise<EstimacionDetalle> {
  const estimacion = await obtenerEstimacionPorId(idEstimacion);

  if (!estimacion || estimacion.id_obra !== idObra) {
    throw new AppError(404, 'Estimación no encontrada en esta obra');
  }

  await exigirAccesoObra(idUsuario, idObra);

  if (estimacion.estado === ESTADO_APROBADA) {
    throw new AppError(
      409,
      'RF3.8 - Una estimación aprobada es inmutable y no puede editarse',
    );
  }

  if (!esEstimacionEditable(estimacion.estado)) {
    throw new AppError(
      409,
      `RF3.8 - Solo se pueden editar estimaciones en estado "${ESTADO_CREADA}" o "${ESTADO_RECHAZADA}"`,
    );
  }

  await validarAvanceFisicoReportado(idObra, input.conceptos);
  await validarLimiteAvanceFisico(
    idObra,
    input.conceptos,
    input.fecha,
    idEstimacion,
  );

  const contrato = await obtenerContratoPorObra(idObra);
  const importeContratoSnapshot =
    estimacion.importe_contrato_snapshot ??
    (contrato ? Number(contrato.importe_contrato) : null);

  const importeNuevo = await calcularImporteEstimacion(idObra, input.conceptos);
  await validarRegla25(
    idObra,
    input.tipo,
    importeNuevo,
    importeContratoSnapshot,
    idEstimacion,
  );

  const reglas = await aplicarReglasFinancierasF4404({
    idObra,
    fecha: input.fecha,
    subtotal: importeNuevo,
    amortizacion: input.amortizacion,
    retencionManual: input.retencion_manual,
    retencionSfpPorcentaje: input.retencion_sfp_porcentaje,
    anticipoTotal:
      numeroDesdeMetadata(input.metadata_caratula?.anticipo_total) ??
      numeroDesdeMetadata(estimacion.metadata_caratula?.anticipo_total),
    excluirIdEstimacion: idEstimacion,
  });

  const metadataCaratula =
    input.metadata_caratula ??
    estimacion.metadata_caratula ??
    ({} as MetadataCaratulaDto);

  const payload: CrearEstimacionInput = {
    id_obra: idObra,
    tipo: input.tipo,
    fecha: input.fecha,
    periodo_inicio: input.periodo_inicio,
    periodo_fin: input.periodo_fin,
    metadata_caratula: metadataCaratula,
    conceptos: input.conceptos,
    amortizacion: reglas.amortizacion,
    retencion_manual: reglas.retencionManual,
    retencion_sfp_porcentaje: input.retencion_sfp_porcentaje,
    importe_contrato_snapshot: importeContratoSnapshot,
    snapshot_contrato: await construirSnapshotContrato(
      contrato,
      importeContratoSnapshot,
    ),
    ...(await calcularAvancesCabecera(
      idObra,
      input.fecha,
      importeNuevo,
      idEstimacion,
    )),
  };

  return actualizarEstimacionRepo(idEstimacion, payload);
}

export async function actualizarEstimacionPorId(
  idEstimacion: string,
  idUsuario: string,
  input: ActualizarEstimacionDto,
): Promise<EstimacionDetalle> {
  const estimacion = await obtenerEstimacionPorId(idEstimacion);

  if (!estimacion) {
    throw new AppError(404, 'Estimación no encontrada');
  }

  return actualizarEstimacion(
    estimacion.id_obra,
    idEstimacion,
    idUsuario,
    input,
  );
}

const TRANSICIONES_PERMITIDAS: Record<EstadoEstimacion, EstadoEstimacion[]> = {
  [ESTADO_CREADA]: [ESTADO_POR_REVISAR],
  [ESTADO_POR_REVISAR]: [ESTADO_REVISADA],
  [ESTADO_REVISADA]: [ESTADO_APROBADA, ESTADO_RECHAZADA],
  [ESTADO_RECHAZADA]: [ESTADO_POR_REVISAR],
  [ESTADO_APROBADA]: [],
};

async function obtenerRolUsuario(idUsuario: string): Promise<Rol> {
  const usuario = await findUsuarioPorId(idUsuario);
  const rol = usuario ? ROL_BY_ID[usuario.id_rol] : undefined;

  if (!rol) {
    throw new AppError(403, 'Acceso denegado: no se pudo determinar tu rol');
  }

  return rol;
}

const DIA_FIN_PRESENTACION = 5;
const DIA_INICIO_REVISION = 6;
const DIA_FIN_REVISION = 10;
const DIA_INICIO_AUTORIZACION = 11;
const DIA_FIN_AUTORIZACION = 15;
const DIA_INICIO_TRASLADO = 16;
const MENSAJE_TRASLADO =
  'Fuera de tiempo. El proceso superó los 15 días naturales; la estimación se trasladará al periodo del siguiente mes';

function diaActualDelMes(): number {
  return diaActualEnMexico();
}

/**
 * RF3.3 - Ventana de presentación: días 1 al 5.
 * Aplica a la creación y al envío por parte del Superintendente.
 */
function validarVentanaPresentacion(): void {
  const dia = diaActualDelMes();

  if (dia >= DIA_INICIO_TRASLADO) {
    throw new AppError(400, MENSAJE_TRASLADO);
  }

  if (dia < 1 || dia > DIA_FIN_PRESENTACION) {
    throw new AppError(
      400,
      'Fuera de tiempo. La presentación de estimaciones solo está permitida del día 1 al 5 del mes.',
    );
  }
}

/**
 * RF3.3 / RF3.4 - Ventanas de revisión y autorización.
 * Supervisor: días 6 al 10. Residente: días 11 al 15.
 * A partir del día 16 se aplica la regla de traslado al siguiente periodo.
 */
function validarVentanaTransicion(rol: Rol): void {
  if (rol === 'Administrador') {
    return;
  }

  const dia = diaActualDelMes();

  if (rol === 'Superintendente') {
    validarVentanaPresentacion();
    return;
  }

  if (rol === 'Supervisor') {
    if (dia >= DIA_INICIO_TRASLADO) {
      throw new AppError(400, MENSAJE_TRASLADO);
    }

    if (dia < DIA_INICIO_REVISION || dia > DIA_FIN_REVISION) {
      throw new AppError(
        400,
        'Fuera de tiempo. La revisión del Supervisor solo está permitida del día 6 al 10 del mes.',
      );
    }

    return;
  }

  if (rol === 'Residente') {
    if (dia >= DIA_INICIO_TRASLADO) {
      throw new AppError(400, MENSAJE_TRASLADO);
    }

    if (dia < DIA_INICIO_AUTORIZACION || dia > DIA_FIN_AUTORIZACION) {
      throw new AppError(
        400,
        'Fuera de tiempo. La autorización del Residente solo está permitida del día 11 al 15 del mes.',
      );
    }
  }
}

function validarRolTransicion(
  rol: Rol,
  desde: EstadoEstimacion,
  hacia: EstadoEstimacion,
): void {
  if (rol === 'Administrador') {
    return;
  }

  if (rol === 'Superintendente') {
    const puedeEnviar =
      (desde === ESTADO_CREADA && hacia === ESTADO_POR_REVISAR) ||
      (desde === ESTADO_RECHAZADA && hacia === ESTADO_POR_REVISAR);

    if (puedeEnviar) {
      return;
    }

    throw new AppError(
      403,
      'Acceso denegado: el Superintendente solo puede enviar estimaciones a revisión',
    );
  }

  if (rol === 'Supervisor') {
    const puedeRevisar =
      desde === ESTADO_POR_REVISAR && hacia === ESTADO_REVISADA;

    if (puedeRevisar) {
      return;
    }

    throw new AppError(
      403,
      'Acceso denegado: el Supervisor solo puede pasar la estimación de "Por revisar" a "Revisada"',
    );
  }

  if (rol === 'Residente') {
    const puedeAutorizar =
      desde === ESTADO_REVISADA &&
      (hacia === ESTADO_APROBADA || hacia === ESTADO_RECHAZADA);

    if (puedeAutorizar) {
      return;
    }

    throw new AppError(
      403,
      'Acceso denegado: el Residente solo puede aprobar o rechazar la estimación',
    );
  }

  throw new AppError(
    403,
    'Acceso denegado: tu rol no puede cambiar el estado de una estimación',
  );
}

async function validarAccesoObra(
  idUsuario: string,
  rol: Rol,
  idObra: string,
): Promise<void> {
  if (rol === 'Administrador') {
    return;
  }

  const asignacion = await findAsignacionActiva(idUsuario, idObra);

  if (!asignacion) {
    throw new AppError(403, 'Acceso denegado: no estás asignado a esta obra');
  }
}

async function verificarPasswordUsuario(
  idUsuario: string,
  password: string,
): Promise<void> {
  const usuario = await findUsuarioPorId(idUsuario);

  if (!usuario) {
    throw new AppError(401, 'No autorizado: usuario no encontrado');
  }

  const authClient = createAnonClient();
  const { error } = await authClient.auth.signInWithPassword({
    email: usuario.correo,
    password,
  });

  if (error) {
    throw new AppError(401, 'Contraseña incorrecta');
  }
}

/**
 * RF3.2 / RF3.3 / RF3.9 - Transición de estado con reglas estrictas por rol.
 * - Superintendente: Creada/Rechazada -> Por revisar (días 1 al 5).
 * - Supervisor: Por revisar -> Revisada (días 6 al 10).
 * - Residente: Revisada -> Aprobada (con contraseña) o Rechazada (días 11 al 15).
 * - Administrador: cambio libre de estatus (RF3.9), sin alterar montos.
 * Al aprobar se generan y persisten las tres firmas hash (RF3.12.7).
 */

const ROLES_FIRMA_ESTIMACION = [
  { rol: 'Superintendente', clave: 'superintendente', columna: 'firma_superintendente' },
  { rol: 'Supervisor', clave: 'supervisor', columna: 'firma_supervisor' },
  { rol: 'Residente', clave: 'residente', columna: 'firma_residente' },
] as const;

/**
 * Autoriza una estimación sellando en cadena con firma-service
 * (Superintendente -> Supervisor -> Residente). Fail-closed: si el
 * servicio externo falla (502) no se guarda ninguna firma local.
 */
async function autorizarConFirmaExterna(
  estimacion: Estimacion,
  idUsuario: string | null,
): Promise<Estimacion> {
  const usuario = idUsuario ? await findUsuarioPorId(idUsuario) : null;
  const nombreBase = usuario?.correo ?? 'Administrador';

  const firmas: Record<string, string> = {};
  const metadatosFirmas: Record<string, unknown> = {};
  let selloPrevio: string | null = null;

  for (const { rol, clave, columna } of ROLES_FIRMA_ESTIMACION) {
    const resultado = await solicitarSelloDigital({
      tipo_documento: 'ESTIMACION',
      id_obra: estimacion.id_obra,
      id_documento: estimacion.id_estimacion,
      firmante: { id_usuario: idUsuario ?? 'administrador', nombre: nombreBase, rol },
      datos_documento: {
        folio: estimacion.folio,
        tipo: estimacion.tipo,
        importe_estimacion_actual: estimacion.importe_estimacion_actual,
      },
      sello_previo: selloPrevio,
    });

    firmas[columna] = resultado.sello_digital;
    metadatosFirmas[clave] = {
      sello_digital: resultado.sello_digital,
      cadena_original: resultado.cadena_original,
      no_certificado: resultado.no_certificado,
      timestamp_sellado: resultado.timestamp_sellado,
      hash_contenido: resultado.hash_contenido,
      algoritmo: resultado.algoritmo,
      id_usuario: idUsuario ?? 'administrador',
      nombre: nombreBase,
      rol,
      firmante: { id_usuario: idUsuario ?? 'administrador', nombre: nombreBase, rol },
    };
    selloPrevio = resultado.sello_digital;
  }

  return autorizarConFirmasRepo(
    estimacion.id_estimacion,
    firmas as {
      firma_superintendente: string;
      firma_supervisor: string;
      firma_residente: string;
    },
    metadatosFirmas,
  );
}

export async function cambiarEstadoEstimacion(
  idObra: string,
  idEstimacion: string,
  nuevoEstado: EstadoEstimacion,
  idUsuario: string,
  password?: string,
): Promise<Estimacion> {
  const rol = await obtenerRolUsuario(idUsuario);
  await validarAccesoObra(idUsuario, rol, idObra);

  const estimacion = await obtenerEstimacionPorId(idEstimacion);

  if (!estimacion || estimacion.id_obra !== idObra) {
    throw new AppError(404, 'Estimación no encontrada en esta obra');
  }

  if (estimacion.estado === nuevoEstado) {
    throw new AppError(
      409,
      `La estimación ya se encuentra en estado "${nuevoEstado}"`,
    );
  }

  if (rol !== 'Administrador') {
    const permitidas =
      TRANSICIONES_PERMITIDAS[estimacion.estado as EstadoEstimacion] ?? [];

    if (!permitidas.includes(nuevoEstado)) {
      throw new AppError(
        409,
        `Transición inválida: no se puede pasar de "${estimacion.estado}" a "${nuevoEstado}"`,
      );
    }
  }

  validarRolTransicion(rol, estimacion.estado as EstadoEstimacion, nuevoEstado);
  validarVentanaTransicion(rol);

  if (nuevoEstado === ESTADO_APROBADA) {
    if (rol === 'Residente') {
      if (!password) {
        throw new AppError(
          400,
          'La contraseña es obligatoria para aprobar y firmar la estimación',
        );
      }

      await verificarPasswordUsuario(idUsuario, password);
    }

    return autorizarConFirmaExterna(estimacion, idUsuario);
  }

  return actualizarEstadoRepo(idEstimacion, nuevoEstado);
}

export async function cambiarEstadoEstimacionPorId(
  idEstimacion: string,
  nuevoEstado: EstadoEstimacion,
  idUsuario: string,
  password?: string,
): Promise<Estimacion> {
  const estimacion = await obtenerEstimacionPorId(idEstimacion);

  if (!estimacion) {
    throw new AppError(404, 'Estimación no encontrada');
  }

  return cambiarEstadoEstimacion(
    estimacion.id_obra,
    idEstimacion,
    nuevoEstado,
    idUsuario,
    password,
  );
}

export async function enviarEstimacion(
  idObra: string,
  idEstimacion: string,
  idUsuario: string,
): Promise<Estimacion> {
  return cambiarEstadoEstimacion(
    idObra,
    idEstimacion,
    ESTADO_POR_REVISAR,
    idUsuario,
  );
}

export async function enviarAResidente(
  idObra: string,
  idEstimacion: string,
  idUsuario: string,
): Promise<Estimacion> {
  return cambiarEstadoEstimacion(
    idObra,
    idEstimacion,
    ESTADO_REVISADA,
    idUsuario,
  );
}

export async function autorizarEstimacion(
  idObra: string,
  idEstimacion: string,
  idUsuario: string,
  password?: string,
): Promise<Estimacion> {
  return cambiarEstadoEstimacion(
    idObra,
    idEstimacion,
    ESTADO_APROBADA,
    idUsuario,
    password,
  );
}

export async function rechazarEstimacion(
  idObra: string,
  idEstimacion: string,
  idUsuario: string,
): Promise<Estimacion> {
  return cambiarEstadoEstimacion(idObra, idEstimacion, ESTADO_RECHAZADA, idUsuario);
}

/**
 * RF3.9 - Corrección excepcional de estatus (solo Administrador).
 * Salta el flujo normal para corregir errores.
 */
export async function corregirEstatusEstimacion(
  idObra: string,
  idEstimacion: string,
  estado: EstadoEstimacion,
): Promise<Estimacion> {
  const estimacion = await obtenerEstimacionPorId(idEstimacion);

  if (!estimacion || estimacion.id_obra !== idObra) {
    throw new AppError(404, 'Estimación no encontrada en esta obra');
  }

  if (estado === ESTADO_APROBADA) {
    return autorizarConFirmaExterna(estimacion, null);
  }

  // F43-02: limpieza granular de firmas al revertir estatus
  const idxActual = ESTADOS_ESTIMACION.indexOf(
    estimacion.estado as EstadoEstimacion,
  );
  const idxNuevo = ESTADOS_ESTIMACION.indexOf(estado);
  const esRevertir =
    idxActual >= 0 && idxNuevo >= 0 && idxNuevo < idxActual;

  if (esRevertir) {
    const metadatos = (estimacion.metadatos_firmas ?? {}) as Record<
      string,
      unknown
    >;
    let payload: Record<string, unknown>;

    if (idxNuevo === 0 || idxNuevo === 3) {
      payload = {
        estado,
        metadatos_firmas: {},
        firma_superintendente: null,
        firma_supervisor: null,
        firma_residente: null,
      };
    } else if (idxNuevo === 1) {
      payload = {
        estado,
        metadatos_firmas: {
          superintendente: metadatos['superintendente'] ?? null,
          supervisor: null,
          residente: null,
        },
        firma_supervisor: null,
        firma_residente: null,
      };
    } else if (idxNuevo === 2) {
      payload = {
        estado,
        metadatos_firmas: {
          superintendente: metadatos['superintendente'] ?? null,
          supervisor: metadatos['supervisor'] ?? null,
          residente: null,
        },
        firma_residente: null,
      };
    } else {
      payload = { estado, metadatos_firmas: {} };
    }

    return actualizarEstadoConLimpiezaRepo(idEstimacion, payload);
  }

  return actualizarEstadoRepo(idEstimacion, estado);
}

/**
 * RF3.5 / RF3.8 - Candado legal: solo las estimaciones editables
 * (Creada o Rechazada) pueden eliminarse.
 */
export async function asegurarEstimacionNoAutorizada(
  idObra: string,
  idEstimacion: string,
): Promise<void> {
  const estimacion = await obtenerEstimacionPorId(idEstimacion);

  if (!estimacion || estimacion.id_obra !== idObra) {
    throw new AppError(404, 'Estimación no encontrada en esta obra');
  }

  if (!esEstimacionEditable(estimacion.estado)) {
    throw new AppError(
      403,
      `RF3.8 - Una estimación en estado "${estimacion.estado}" es inmutable y no puede eliminarse`,
    );
  }
}

/**
 * Elimina una estimación. Bloqueada si ya es terminal (RF3.5 / RF3.8).
 */
export async function eliminarEstimacion(
  idObra: string,
  idEstimacion: string,
  idUsuario: string,
): Promise<void> {
  await asegurarEstimacionNoAutorizada(idObra, idEstimacion);
  await exigirAccesoObra(idUsuario, idObra);
  await eliminarEstimacionRepo(idEstimacion);
}
