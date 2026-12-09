import {
  actualizarEstadoReporte as actualizarEstadoRepo,
  actualizarReporte as actualizarReporteRepo,
  crearReporte as crearReporteRepo,
  existeReporteEnFecha,
  obtenerReporteAnterior,
  obtenerReportePorId,
  obtenerReportePosterior,
  obtenerReportesPorObra as obtenerReportesRepo,
  ESTADO_POR_REVISAR,
  ESTADO_VALIDADO,
} from '../repositories/reporte.repository.js';
import type { Reporte, ReporteConCreador } from '../repositories/reporte.repository.js';
import { findUsuarioPorId } from '../repositories/usuarios.repository.js';
import { obtenerContratoPorObra } from '../repositories/contrato.repository.js';
import { listarRecursosActivosPorObra } from '../repositories/recursos.repository.js';
import { supabaseAdmin } from '../config/supabase.js';
import { AppError } from '../shared/errors/AppError.js';
import { ROL_BY_ID } from '../shared/types/roles.js';
import type { Rol } from '../shared/types/roles.js';
import { verificarRegistroDeObraAsignada } from '../shared/security/acceso-obra.js';
import { solicitarSelloDigital } from './firma-externa.service.js';
import { validarTextoObra } from '../shared/validation/texto.js';
import type {
  CambiarEstadoReporteDto,
  CrearReporteDto,
} from '../schemas/reporte.schemas.js';

type Json = Record<string, unknown>;

const ESTATUS_PROBLEMATICA = new Set(['Abierta', 'En proceso', 'Resuelta', 'Cerrada']);
const ESTATUS_INTERFERENCIA = new Set(['Activa', 'En proceso', 'Pendiente', 'Solucionada', 'Resuelta']);
const ESTATUS_CONDICIONANTE = new Set(['Pendiente', 'En proceso', 'Atendida', 'Resuelta', 'Cerrada']);
const SEMAFORO_CONDICIONANTE = new Set(['Verde', 'Amarillo', 'Rojo']);

function fechaHoyCDMX(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function esFechaValida(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [ys, ms, ds] = valor.split('-');
  const y = Number(ys);
  const m = Number(ms);
  const d = Number(ds);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function requerirFecha(valor: unknown, nombre: string): string {
  if (typeof valor !== 'string' || !esFechaValida(valor)) {
    throw new AppError(400, `El campo "${nombre}" debe tener formato YYYY-MM-DD válido`);
  }
  return valor;
}

function fechaOpcional(valor: unknown, nombre: string): string | null {
  if (valor === undefined || valor === null || valor === '') return null;
  return requerirFecha(valor, nombre);
}

function numeroEnteroNoNegativo(valor: unknown, nombre: string, max: number): number {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || !Number.isInteger(valor)) {
    throw new AppError(400, `El campo "${nombre}" debe ser un entero válido`);
  }
  if (valor < 0) throw new AppError(400, `El campo "${nombre}" no puede ser negativo`);
  if (valor > max) throw new AppError(400, `El campo "${nombre}" excede el máximo permitido (${max})`);
  return valor;
}

function numeroNoNegativo(valor: unknown, nombre: string): number {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) {
    throw new AppError(400, `El campo "${nombre}" debe ser numérico`);
  }
  if (valor < 0) throw new AppError(400, `El campo "${nombre}" no puede ser negativo`);
  return valor;
}

function normalizarEstatus(valor: unknown, nombre: string, permitidos: Set<string>): string | null {
  if (valor === undefined || valor === null || valor === '') return null;
  if (typeof valor !== 'string') throw new AppError(400, `El campo "${nombre}" es inválido`);
  const limpio = valor.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!limpio) return null;
  const canonico = [...permitidos].find((permitido) => permitido.toLowerCase() === limpio);
  if (!canonico) {
    throw new AppError(
      400,
      `El campo "${nombre}" tiene un valor no permitido (usa: ${[...permitidos].join(', ')})`,
    );
  }
  return canonico;
}

async function obtenerRolActuante(idUsuario: string): Promise<Rol> {
  const usuario = await findUsuarioPorId(idUsuario);
  const rol = usuario ? ROL_BY_ID[usuario.id_rol] : undefined;
  if (!rol) {
    throw new AppError(403, 'Acceso denegado: no se pudo determinar tu rol');
  }
  return rol;
}

function limpiarTexto(input: CrearReporteDto): CrearReporteDto {
  return {
    ...input,
    actividades_realizadas: validarTextoObra(input.actividades_realizadas, { requerido: true, minLen: 10, maxLen: 5000, nombreCampo: 'actividades_realizadas' }) ?? '',
    notas_relevantes: validarTextoObra(input.notas_relevantes, { requerido: false, minLen: 10, maxLen: 5000, nombreCampo: 'notas_relevantes' }) ?? undefined,
  };
}

function validarHorasLluviaYClima(input: CrearReporteDto): void {
  if (input.hora_lluvia !== undefined) {
    if (input.hora_lluvia < 0 || input.hora_lluvia > 24) {
      throw new AppError(400, 'Las horas de lluvia deben estar entre 0 y 24');
    }
    const decimales = (input.hora_lluvia.toString().split('.')[1] ?? '').length;
    if (decimales > 2) throw new AppError(400, 'Las horas de lluvia permiten máximo 2 decimales');
    if (input.hora_lluvia > 0 && input.estado_tiempo === 'Soleado') {
      throw new AppError(400, 'No puede haber horas de lluvia con estado del tiempo Soleado');
    }
  }
}

async function validarRecursos(idObra: string, recursos: Json[]): Promise<Json[]> {
  const activos = await listarRecursosActivosPorObra(idObra);
  const porId = new Map(activos.map((r) => [r.id_recurso, r]));
  const vistos = new Set<string>();
  const salida: Json[] = [];

  for (const recurso of recursos ?? []) {
    const idRecurso = typeof recurso.id_recurso === 'string' ? recurso.id_recurso : '';
    if (!idRecurso) throw new AppError(400, 'Cada recurso debe incluir id_recurso');
    if (vistos.has(idRecurso)) throw new AppError(400, 'No se permiten recursos duplicados en el reporte');
    vistos.add(idRecurso);

    const catalogo = porId.get(idRecurso);
    if (!catalogo) {
      throw new AppError(400, 'Uno o más recursos no pertenecen a la obra activa o no están disponibles');
    }

    const tipo = (catalogo.tipo ?? '').toUpperCase();
    if (tipo === 'PERSONAL') {
      const cantidad = numeroEnteroNoNegativo(recurso.cantidad_activa ?? recurso.cantidad ?? 0, 'cantidad de personal', 5000);
      salida.push({ id_recurso: idRecurso, tipo: catalogo.tipo, descripcion: catalogo.descripcion, cantidad_activa: cantidad, cantidad_inactiva: 0 });
    } else if (tipo === 'MAQUINARIA' || tipo === 'EQUIPO') {
      const activa = numeroEnteroNoNegativo(recurso.cantidad_activa ?? 0, `cantidad activa de ${tipo.toLowerCase()}`, 1000);
      const inactiva = numeroEnteroNoNegativo(recurso.cantidad_inactiva ?? 0, `cantidad inactiva de ${tipo.toLowerCase()}`, 1000);
      salida.push({ id_recurso: idRecurso, tipo: catalogo.tipo, descripcion: catalogo.descripcion, cantidad_activa: activa, cantidad_inactiva: inactiva });
    } else {
      throw new AppError(400, 'El recurso tiene una categoría inválida');
    }
  }
  return salida;
}

function validarCondicionantes(items: Json[]): Json[] {
  return (items ?? []).map((item, index) => {
    const condicionante = validarTextoObra(item.condicionante, { requerido: true, minLen: 10, maxLen: 500, nombreCampo: `condicionantes[${index + 1}].condicionante` });
    const frente = validarTextoObra(item.frente, { requerido: true, minLen: 3, maxLen: 200, nombreCampo: `condicionantes[${index + 1}].frente` });
    const estatus = normalizarEstatus(item.estatus, `condicionantes[${index + 1}].estatus`, ESTATUS_CONDICIONANTE);
    const semaforo = normalizarEstatus(item.semaforo, `condicionantes[${index + 1}].semaforo`, SEMAFORO_CONDICIONANTE);
    if (!estatus) throw new AppError(400, `El campo "condicionantes[${index + 1}].estatus" es obligatorio`);
    if (!semaforo) throw new AppError(400, `El campo "condicionantes[${index + 1}].semaforo" es obligatorio`);
    return { ...item, condicionante, frente, estatus, semaforo };
  });
}

function validarProblematicas(items: Json[], fechaReporte: string, fechaInicioContrato: string | null): Json[] {
  return (items ?? []).map((item, index) => {
    const fecha = requerirFecha(item.fecha, `problematica[${index + 1}].fecha`);
    if (fechaInicioContrato && fecha < fechaInicioContrato) {
      throw new AppError(400, `La fecha de problematica[${index + 1}] no puede ser anterior al inicio del contrato`);
    }
    if (fecha > fechaReporte) {
      throw new AppError(400, `La fecha de problematica[${index + 1}] no puede ser futura respecto a la fecha del reporte`);
    }
    const problematica = validarTextoObra(item.problematica, { requerido: true, minLen: 10, maxLen: 2000, nombreCampo: `problematica[${index + 1}].problematica` });
    const acciones = validarTextoObra(item.acciones_a_seguir, { requerido: true, minLen: 10, maxLen: 2000, nombreCampo: `problematica[${index + 1}].acciones_a_seguir` });
    const status = normalizarEstatus(item.status, `problematica[${index + 1}].status`, ESTATUS_PROBLEMATICA);
    if (!status) throw new AppError(400, `El campo "problematica[${index + 1}].status" es obligatorio`);
    const solucionado = item.solucionado === true;
    if ((status === 'Resuelta' || status === 'Cerrada') && !solucionado) {
      throw new AppError(400, `La problemática ${index + 1} marcada como ${status.toLowerCase()} debe tener solucionado=true`);
    }
    if ((status === 'Abierta' || status === 'En proceso') && solucionado) {
      throw new AppError(400, `La problemática ${index + 1} en estado ${status.toLowerCase()} no puede marcarse como solucionada`);
    }
    return { ...item, fecha, problematica, acciones_a_seguir: acciones, status, solucionado };
  });
}

function validarInterferencias(items: Json[], fechaReporte: string, fechaInicioContrato: string | null): Json[] {
  return (items ?? []).map((item, index) => {
    const fecha = requerirFecha(item.fecha, `interferencias[${index + 1}].fecha`);
    if (fechaInicioContrato && fecha < fechaInicioContrato) {
      throw new AppError(400, `La fecha de interferencias[${index + 1}] no puede ser anterior al inicio del contrato`);
    }
    if (fecha > fechaReporte) {
      throw new AppError(400, `La fecha de interferencias[${index + 1}] no puede ser futura respecto a la fecha del reporte`);
    }
    const interferencia = validarTextoObra(item.interferencia, { requerido: true, minLen: 10, maxLen: 2000, nombreCampo: `interferencias[${index + 1}].interferencia` });
    const status = normalizarEstatus(item.status, `interferencias[${index + 1}].status`, ESTATUS_INTERFERENCIA);
    if (!status) throw new AppError(400, `El campo "interferencias[${index + 1}].status" es obligatorio`);
    const fechaSolucion = fechaOpcional(item.fecha_solucion, `interferencias[${index + 1}].fecha_solucion`);
    const resuelta = status === 'Solucionada' || status === 'Resuelta';
    if (resuelta) {
      if (!fechaSolucion) throw new AppError(400, `La interferencia ${index + 1} solucionada/resuelta requiere fecha_solucion`);
      if (fechaSolucion < fecha) throw new AppError(400, `La fecha_solucion de interferencias[${index + 1}] no puede ser menor a la fecha de la interferencia`);
      if (fechaSolucion > fechaReporte) throw new AppError(400, `La fecha_solucion de interferencias[${index + 1}] no puede ser futura respecto a la fecha del reporte`);
    } else if (fechaSolucion) {
      throw new AppError(400, `La interferencia ${index + 1} en estado ${status.toLowerCase()} no debe tener fecha_solucion`);
    }
    return { ...item, fecha, interferencia, status, fecha_solucion: fechaSolucion };
  });
}

async function obtenerAcumuladoPrevioConcepto(idObra: string, idConcepto: string, fechaReporte: string, excluirIdReporte?: string): Promise<number> {
  // obtiene reportes anteriores de la obra y suma acumulada reportada más reciente por concepto
  let query = supabaseAdmin
    .from('reportes_diarios')
    .select('id_reporte, fecha_reporte, created_at, conceptos_relevantes')
    .eq('id_obra', idObra)
    .lt('fecha_reporte', fechaReporte)
    .order('fecha_reporte', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(20);
  if (excluirIdReporte) query = query.neq('id_reporte', excluirIdReporte);
  const { data, error } = await query;
  if (error) throw new AppError(500, 'No se pudo validar el acumulado previo del concepto');
  for (const row of data ?? []) {
    const conceptos = Array.isArray(row.conceptos_relevantes) ? (row.conceptos_relevantes as Json[]) : [];
    const encontrado = conceptos.find((c) => String(c.id_concepto ?? '') === idConcepto);
    if (encontrado) {
      const n = Number(encontrado.cantidad_acumulada ?? 0);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    }
  }
  return 0;
}

async function validarConceptos(idObra: string, conceptos: Json[], fechaReporte: string, excluirIdReporte?: string): Promise<Json[]> {
  if ((conceptos ?? []).length === 0) return [];

  const idsSolicitados = conceptos.map((c) => (typeof c.id_concepto === 'string' ? c.id_concepto : '')).filter(Boolean);
  const clavesSolicitadas = conceptos
    .map((c) => (typeof c.clave === 'string' ? c.clave.trim() : ''))
    .filter(Boolean);

  let consulta = supabaseAdmin
    .from('catalogos')
    .select('id_concepto, id_obra, clave, descripcion, unidad_medida, cantidad')
    .eq('id_obra', idObra);

  if (idsSolicitados.length > 0) {
    consulta = consulta.in('id_concepto', idsSolicitados);
  } else if (clavesSolicitadas.length > 0) {
    consulta = consulta.in('clave', clavesSolicitadas);
  } else {
    throw new AppError(400, 'Cada concepto relevante debe incluir id_concepto o clave válida');
  }

  const { data, error } = await consulta;
  if (error) throw new AppError(500, 'No se pudieron validar los conceptos relevantes');
  const catalogos = data ?? [];
  const porId = new Map(catalogos.map((c) => [String(c.id_concepto), c]));
  const porClave = new Map(catalogos.map((c) => [String(c.clave), c]));

  const salida: Json[] = [];
  const vistos = new Set<string>();
  for (let i = 0; i < conceptos.length; i++) {
    const item = conceptos[i]!;
    const idSolicitado = typeof item.id_concepto === 'string' ? item.id_concepto : '';
    const claveSolicitada = typeof item.clave === 'string' ? item.clave.trim() : '';
    const catalogo = (idSolicitado ? porId.get(idSolicitado) : undefined) ?? (claveSolicitada ? porClave.get(claveSolicitada) : undefined);
    if (!catalogo) {
      throw new AppError(400, `El concepto relevante ${i + 1} no pertenece a la obra`);
    }
    const idConcepto = String(catalogo.id_concepto);
    if (vistos.has(idConcepto)) throw new AppError(400, 'No se permiten conceptos relevantes duplicados en el reporte');
    vistos.add(idConcepto);
    const cantProyecto = Number(catalogo.cantidad ?? 0);
    const fechaInicio = fechaOpcional(item.fecha_inicio, `conceptos_relevantes[${i + 1}].fecha_inicio`);
    const fechaTermino = fechaOpcional(item.fecha_termino, `conceptos_relevantes[${i + 1}].fecha_termino`);
    if (fechaInicio && fechaTermino && fechaInicio > fechaTermino) {
      throw new AppError(400, `En conceptos_relevantes[${i + 1}] fecha_inicio no puede ser mayor que fecha_termino`);
    }
    const cantAcumulada = numeroNoNegativo(item.cantidad_acumulada ?? 0, `conceptos_relevantes[${i + 1}].cantidad_acumulada`);
    const cantAdicional = numeroNoNegativo(item.cantidad_adicional ?? 0, `conceptos_relevantes[${i + 1}].cantidad_adicional`);
    const previo = await obtenerAcumuladoPrevioConcepto(idObra, idConcepto, fechaReporte, excluirIdReporte);
    if (cantAcumulada < previo) {
      throw new AppError(400, `La cantidad acumulada del concepto ${catalogo.clave} no puede ser menor al reporte anterior (${previo})`);
    }
    if (cantAcumulada > cantProyecto) {
      throw new AppError(400, `La cantidad acumulada del concepto ${catalogo.clave} no puede exceder la cantidad de proyecto (${cantProyecto})`);
    }
    if (cantAdicional > 0 && cantAcumulada < cantProyecto) {
      throw new AppError(400, `No se puede registrar cantidad adicional para el concepto ${catalogo.clave} mientras no se alcance la cantidad de proyecto`);
    }
    salida.push({
      id_concepto: idConcepto,
      clave: catalogo.clave,
      concepto: catalogo.descripcion,
      unidad: catalogo.unidad_medida,
      cantidad_proyecto: cantProyecto, // desde BD, ignora payload
      cantidad_acumulada: cantAcumulada,
      cantidad_adicional: cantAdicional,
      fecha_inicio: fechaInicio,
      fecha_termino: fechaTermino,
    });
  }
  return salida;
}

function obtenerFechaReporte(input: CrearReporteDto): string {
  const raw = (input as unknown as { fecha_reporte?: unknown }).fecha_reporte;
  return requerirFecha(raw ?? fechaHoyCDMX(), 'fecha_reporte');
}

async function validarNegocioReporte(
  idObra: string,
  input: CrearReporteDto,
  opts: { excluirIdReporte?: string; reporteAnteriorActual?: Reporte | null },
): Promise<{ limpio: CrearReporteDto; fechaReporte: string; condicionantes: Json[]; problematica: Json[]; interferencias: Json[]; conceptos: Json[]; recursos: Json[] }> {
  const fechaReporte = obtenerFechaReporte(input);
  const hoy = fechaHoyCDMX();
  if (fechaReporte > hoy) {
    throw new AppError(400, 'La fecha del reporte no puede ser futura respecto a la fecha actual en America/Mexico_City');
  }

  const contrato = await obtenerContratoPorObra(idObra);
  const fechaInicioContrato = contrato?.periodo_ejecucion_inicio ?? null;
  if (fechaInicioContrato && fechaReporte < fechaInicioContrato) {
    throw new AppError(400, 'La fecha del reporte no puede ser anterior a la fecha de inicio del contrato');
  }

  const duplicado = await existeReporteEnFecha(idObra, fechaReporte, opts.excluirIdReporte);
  if (duplicado) {
    throw new AppError(409, 'Ya existe un reporte registrado para esa fecha en esta obra');
  }

  const fechaConclusion = requerirFecha(input.fecha_estimada_conclusion, 'fecha_estimada_conclusion');
  if (fechaConclusion < fechaReporte) {
    throw new AppError(400, 'La fecha estimada de conclusión no puede ser anterior a la fecha del reporte');
  }
  if (fechaInicioContrato && fechaConclusion < fechaInicioContrato) {
    throw new AppError(400, 'La fecha estimada de conclusión no puede ser anterior a la fecha de inicio del contrato');
  }

  const anterior = await obtenerReporteAnterior(idObra, fechaReporte, opts.excluirIdReporte);
  const posterior = await obtenerReportePosterior(idObra, fechaReporte, opts.excluirIdReporte);

  if (typeof input.avance_general !== 'number' || !Number.isFinite(input.avance_general) || input.avance_general < 0 || input.avance_general > 100) {
    throw new AppError(400, 'El avance general debe estar entre 0 y 100');
  }
  if (anterior && input.avance_general < Number(anterior.avance_general ?? 0)) {
    throw new AppError(400, `El avance general (%) no puede ser menor al del reporte anterior (${Number(anterior.avance_general ?? 0)}%)`);
  }
  if (posterior && input.avance_general > Number(posterior.avance_general ?? 100)) {
    throw new AppError(400, `El avance general (%) no puede ser mayor al del reporte posterior (${Number(posterior.avance_general ?? 100)}%)`);
  }

  const limpio = limpiarTexto(input);
  validarHorasLluviaYClima(limpio);

  const fechaConclusionAnterior = anterior?.fecha_estimada_conclusion ?? contrato?.periodo_ejecucion_fin ?? null;
  if (fechaConclusionAnterior && fechaConclusion !== fechaConclusionAnterior) {
    const nota = (limpio.notas_relevantes ?? '').trim();
    if (nota.length < 15) {
      throw new AppError(400, 'Debe justificar en notas_relevantes (mínimo 15 caracteres) el cambio de fecha estimada de conclusión');
    }
  }

  const condicionantes = validarCondicionantes((input.condicionantes ?? []) as Json[]);
  const problematica = validarProblematicas((input.problematica ?? []) as Json[], fechaReporte, fechaInicioContrato);
  const interferencias = validarInterferencias((input.interferencias ?? []) as Json[], fechaReporte, fechaInicioContrato);
  const recursos = await validarRecursos(idObra, (input.recursos_utilizados ?? []) as Json[]);
  const conceptos = await validarConceptos(idObra, (input.conceptos_relevantes ?? []) as Json[], fechaReporte, opts.excluirIdReporte);

  return { limpio, fechaReporte, condicionantes, problematica, interferencias, conceptos, recursos };
}

export async function registrarReporte(
  idObra: string,
  idCreador: string,
  input: CrearReporteDto,
): Promise<Reporte> {
  const v = await validarNegocioReporte(idObra, input, {});
  return crearReporteRepo({
    id_obra: idObra,
    id_creador: idCreador,
    fecha_reporte: v.fechaReporte,
    actividades_realizadas: v.limpio.actividades_realizadas ?? null,
    notas_relevantes: v.limpio.notas_relevantes ?? null,
    hora_lluvia: v.limpio.hora_lluvia ?? null,
    tipo_dia: v.limpio.tipo_dia ?? null,
    estado_tiempo: v.limpio.estado_tiempo ?? null,
    senalamiento_preventivo: v.limpio.senalamiento_preventivo ?? null,
    equipo_proteccion: v.limpio.equipo_proteccion ?? null,
    suministro_materiales: v.limpio.suministro_materiales ?? null,
    estado_personal: v.limpio.estado_personal ?? null,
    estado_maquinaria: v.limpio.estado_maquinaria ?? null,
    estado_equipo: v.limpio.estado_equipo ?? null,
    avance_general: input.avance_general,
    fecha_estimada_conclusion: input.fecha_estimada_conclusion,
    condicionantes: v.condicionantes,
    problematica: v.problematica,
    interferencias: v.interferencias,
    conceptos_relevantes: v.conceptos,
    recursos_utilizados: v.recursos,
  });
}

export async function actualizarReporte(
  idObra: string,
  idReporte: string,
  idUsuario: string,
  input: CrearReporteDto,
): Promise<Reporte> {
  const rol = await obtenerRolActuante(idUsuario);

  if (rol !== 'Supervisor') {
    throw new AppError(403, 'Solo el rol Supervisor puede actualizar el reporte diario');
  }

  const reporte = await obtenerReportePorId(idReporte);

  if (!reporte || reporte.id_obra !== idObra) {
    throw new AppError(404, 'Reporte no encontrado en esta obra');
  }

  await verificarRegistroDeObraAsignada(
    idUsuario,
    idObra,
    reporte.id_obra,
    'Reporte no encontrado en esta obra',
  );

  if (reporte.estado === ESTADO_VALIDADO) {
    throw new AppError(409, 'No se puede actualizar un reporte ya validado');
  }

  const v = await validarNegocioReporte(idObra, input, { excluirIdReporte: idReporte });

  return actualizarReporteRepo(idReporte, {
    fecha_reporte: v.fechaReporte,
    actividades_realizadas: v.limpio.actividades_realizadas ?? null,
    notas_relevantes: v.limpio.notas_relevantes ?? null,
    hora_lluvia: v.limpio.hora_lluvia ?? null,
    tipo_dia: v.limpio.tipo_dia ?? null,
    estado_tiempo: v.limpio.estado_tiempo ?? null,
    senalamiento_preventivo: v.limpio.senalamiento_preventivo ?? null,
    equipo_proteccion: v.limpio.equipo_proteccion ?? null,
    suministro_materiales: v.limpio.suministro_materiales ?? null,
    estado_personal: v.limpio.estado_personal ?? null,
    estado_maquinaria: v.limpio.estado_maquinaria ?? null,
    estado_equipo: v.limpio.estado_equipo ?? null,
    avance_general: input.avance_general,
    fecha_estimada_conclusion: input.fecha_estimada_conclusion,
    condicionantes: v.condicionantes,
    problematica: v.problematica,
    interferencias: v.interferencias,
    conceptos_relevantes: v.conceptos,
    recursos_utilizados: v.recursos,
    estado: ESTADO_POR_REVISAR,
  });
}

export async function listarReportesPorObra(
  idObra: string,
): Promise<ReporteConCreador[]> {
  return obtenerReportesRepo(idObra);
}

function redondear2(valor: number): number {
  return Number(valor.toFixed(2));
}

async function calcularAvanceFisicoMonetizadoReporte(
  idObra: string,
  conceptosRelevantes: Json[] | null,
): Promise<number> {
  if (!conceptosRelevantes || conceptosRelevantes.length === 0) {
    return 0;
  }

  const { data: catalogo, error } = await supabaseAdmin
    .from('catalogos')
    .select('id_concepto, clave, precio_unitario')
    .eq('id_obra', idObra);

  if (error) {
    throw new AppError(500, 'No se pudieron obtener los precios del catálogo');
  }

  const precioPorId = new Map<string, number>();
  const precioPorClave = new Map<string, number>();
  for (const fila of catalogo ?? []) {
    const precio = Number(fila.precio_unitario ?? 0);
    precioPorId.set(String(fila.id_concepto), precio);
    if (fila.clave) {
      precioPorClave.set(String(fila.clave).trim(), precio);
    }
  }

  let total = 0;
  for (const crudo of conceptosRelevantes) {
    const cantidadAcumulada = Number(
      crudo['cantidad_acumulada'] ?? crudo['cantidad_total_estimado'] ?? 0,
    );
    if (!Number.isFinite(cantidadAcumulada) || cantidadAcumulada <= 0) {
      continue;
    }
    const idConcepto = typeof crudo['id_concepto'] === 'string' ? crudo['id_concepto'] : '';
    const clave = typeof crudo['clave'] === 'string' ? crudo['clave'].trim() : '';
    const precio =
      (idConcepto ? precioPorId.get(idConcepto) : undefined) ??
      (clave ? precioPorClave.get(clave) : undefined) ??
      0;
    total += cantidadAcumulada * precio;
  }

  return redondear2(total);
}

async function sincronizarAvanceObra(
  idObra: string,
  avanceGeneral: number | null,
  avanceFisicoMonetizado: number | null,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('obras')
    .update({
      avance_general: avanceGeneral,
      avance_fisico_monetizado: avanceFisicoMonetizado,
    })
    .eq('id_obra', idObra);

  if (error) {
    throw new AppError(500, 'No se pudo sincronizar el avance de la obra');
  }
}

export async function cambiarEstadoReporte(
  idObra: string,
  idReporte: string,
  idUsuario: string,
  input: CambiarEstadoReporteDto,
): Promise<Reporte> {
  const rol = await obtenerRolActuante(idUsuario);

  if (rol === 'Residente') {
    if (input.estado !== ESTADO_VALIDADO) {
      throw new AppError(403, 'Un Residente solo puede validar reportes');
    }
  } else if (rol === 'Administrador') {
    if (input.estado !== ESTADO_POR_REVISAR) {
      throw new AppError(
        403,
        'Un Administrador no puede validar reportes; solo puede regresarlos a "Por revisar"',
      );
    }
  } else {
    throw new AppError(403, 'Acceso denegado: tu rol no puede cambiar el estado de un reporte');
  }

  const reporte = await obtenerReportePorId(idReporte);

  if (!reporte) {
    throw new AppError(404, 'Reporte no encontrado');
  }

  await verificarRegistroDeObraAsignada(
    idUsuario,
    idObra,
    reporte.id_obra,
    'Reporte no encontrado en esta obra',
  );

  if (input.estado === ESTADO_POR_REVISAR) {
    if (reporte.estado !== ESTADO_VALIDADO) {
      throw new AppError(409, 'Solo se puede reabrir un reporte que esté validado');
    }

    const reabierto = await actualizarEstadoRepo(idReporte, ESTADO_POR_REVISAR, {
      reabierto_por: idUsuario,
      reabierto_at: new Date().toISOString(),
      sello_validacion: null,
      metadatos_firma_validacion: null,
      avance_fisico_monetizado: null,
    });

    const { data: previoValidado } = await supabaseAdmin
      .from('reportes_diarios')
      .select('avance_general, avance_fisico_monetizado')
      .eq('id_obra', idObra)
      .ilike('estado', 'validado')
      .neq('id_reporte', idReporte)
      .order('fecha_reporte', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    await sincronizarAvanceObra(
      idObra,
      previoValidado?.avance_general === null ||
        previoValidado?.avance_general === undefined
        ? 0
        : Number(previoValidado.avance_general),
      previoValidado?.avance_fisico_monetizado === null ||
        previoValidado?.avance_fisico_monetizado === undefined
        ? 0
        : Number(previoValidado.avance_fisico_monetizado),
    );

    return reabierto;
  }

  // Validación (Residente): sello externo fail-closed vía firma-service.
  const usuario = await findUsuarioPorId(idUsuario);
  const nombreFirmante = usuario?.correo ?? idUsuario;
  const previo =
    reporte.sello_validacion &&
    /^[a-f0-9]{64}$/.test(reporte.sello_validacion)
      ? reporte.sello_validacion
      : null;
  const resultado = await solicitarSelloDigital({
    tipo_documento: 'REPORTE_VALIDACION',
    id_obra: reporte.id_obra,
    id_documento: reporte.id_reporte,
    firmante: { id_usuario: idUsuario, nombre: nombreFirmante, rol },
    datos_documento: {
      fecha_reporte: reporte.fecha_reporte,
      avance_general: reporte.avance_general,
    },
    sello_previo: previo,
  });

  const avanceFisicoMonetizado = await calcularAvanceFisicoMonetizadoReporte(
    idObra,
    (reporte.conceptos_relevantes ?? []) as Json[],
  );

  const actualizado = await actualizarEstadoRepo(idReporte, ESTADO_VALIDADO, {
    reabierto_por: null,
    reabierto_at: null,
    avance_fisico_monetizado: avanceFisicoMonetizado,
    sello_validacion: resultado.sello_digital,
    metadatos_firma_validacion: {
      sello_digital: resultado.sello_digital,
      cadena_original: resultado.cadena_original,
      no_certificado: resultado.no_certificado,
      timestamp_sellado: resultado.timestamp_sellado,
      hash_contenido: resultado.hash_contenido,
      algoritmo: resultado.algoritmo,
      id_usuario: idUsuario,
      nombre: nombreFirmante,
      rol,
      firmante: { id_usuario: idUsuario, nombre: nombreFirmante, rol },
    },
  });

  await sincronizarAvanceObra(
    idObra,
    reporte.avance_general === null || reporte.avance_general === undefined
      ? 0
      : Number(reporte.avance_general),
    avanceFisicoMonetizado,
  );

  return actualizado;
}
