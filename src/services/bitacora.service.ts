import {
  ESTADO_COMPLETADA,
  ESTADO_PENDIENTE_FIRMA,
  firmarNotaExternaRepo,
  obtenerNotaPorId,
  obtenerNotasPorObra as obtenerNotasRepo,
  actualizarTextoNota as actualizarTextoRepo,
  crearNota as crearNotaRepo,
  eliminarNota as eliminarNotaRepo,
} from '../repositories/bitacora.repository.js';
import type {
  MetadatoFirmaBitacora,
  MetadatosFirmasBitacora,
  NotaBitacora,
  NotaConCreador,
} from '../repositories/bitacora.repository.js';
import { findUsuarioPorId } from '../repositories/usuarios.repository.js';
import { AppError } from '../shared/errors/AppError.js';
import { ROL_BY_ID } from '../shared/types/roles.js';
import type { Rol } from '../shared/types/roles.js';
import type { CrearNotaDto, EditarNotaDto } from '../schemas/bitacora.schemas.js';
import { verificarRegistroDeObraAsignada } from '../shared/security/acceso-obra.js';
import { solicitarSelloDigital } from './firma-externa.service.js';
import { createAnonClient } from '../config/supabase.js';

async function obtenerUsuarioYRol(idUsuario: string): Promise<{
  rol: Rol;
  rfc: string | null;
  correo: string | null;
}> {
  const usuario = await findUsuarioPorId(idUsuario);
  const rol = usuario ? ROL_BY_ID[usuario.id_rol] : undefined;

  if (!rol) {
    throw new AppError(403, 'Acceso denegado: no se pudo determinar tu rol');
  }

  return { rol, rfc: usuario?.rfc ?? null, correo: usuario?.correo ?? null };
}

function obtenerColumnaFirmaPorRol(
  rol: Rol,
): 'firma_superintendente' | 'firma_supervisor' | 'firma_residente' | null {
  if (rol === 'Superintendente') return 'firma_superintendente';
  if (rol === 'Supervisor') return 'firma_supervisor';
  if (rol === 'Residente') return 'firma_residente';
  return null;
}

async function asegurarEditablePorFirmas(
  idObra: string,
  idNota: string,
  idUsuario: string,
): Promise<NotaBitacora> {
  const nota = await obtenerNotaPorId(idNota);

  if (!nota) {
    throw new AppError(404, 'Nota de bitácora no encontrada');
  }

  await verificarRegistroDeObraAsignada(
    idUsuario,
    idObra,
    nota.id_obra,
    'Nota de bitácora no encontrada en esta obra',
  );

  const tieneAlgunaFirma = Boolean(
    nota.firma_superintendente ||
      nota.firma_supervisor ||
      nota.firma_residente,
  );

  if (tieneAlgunaFirma) {
    throw new AppError(403, 'No se puede eliminar ni modificar una nota con firmas aplicadas.');
  }

  if (nota.estado === ESTADO_COMPLETADA) {
    throw new AppError(
      403,
      'Nota inmutable: una nota completada no puede editarse ni eliminarse',
    );
  }

  if (nota.id_creador !== idUsuario) {
    throw new AppError(
      403,
      'Acceso denegado: solo el creador de la nota puede modificarla',
    );
  }

  return nota;
}

export async function registrarNota(
  idObra: string,
  idCreador: string,
  input: CrearNotaDto,
): Promise<NotaBitacora> {
  return crearNotaRepo({
    id_obra: idObra,
    id_creador: idCreador,
    texto: input.texto,
  });
}

export async function listarNotasPorObra(
  idObra: string,
): Promise<NotaConCreador[]> {
  return obtenerNotasRepo(idObra);
}

export async function editarNota(
  idObra: string,
  idNota: string,
  idUsuario: string,
  input: EditarNotaDto,
): Promise<NotaBitacora> {
  await asegurarEditablePorFirmas(idObra, idNota, idUsuario);
  return actualizarTextoRepo(idNota, input.texto);
}

export async function eliminarNota(
  idObra: string,
  idNota: string,
  idUsuario: string,
): Promise<void> {
  await asegurarEditablePorFirmas(idObra, idNota, idUsuario);
  await eliminarNotaRepo(idNota);
}


const CLAVE_METADATO_POR_ROL: Record<string, string> = {
  Superintendente: 'superintendente',
  Supervisor: 'supervisor',
  Residente: 'residente',
};

const ORDEN_FIRMANTES: Array<{
  rol: Rol;
  clave: string;
  columna: 'firma_superintendente' | 'firma_supervisor' | 'firma_residente';
}> = [
  { rol: 'Superintendente', clave: 'superintendente', columna: 'firma_superintendente' },
  { rol: 'Supervisor', clave: 'supervisor', columna: 'firma_supervisor' },
  { rol: 'Residente', clave: 'residente', columna: 'firma_residente' },
];

function selloPrevioSegunRol(nota: NotaBitacora, rol: Rol): string | null {
  const metadatos = (nota.metadatos_firmas ?? {}) as MetadatosFirmasBitacora;
  const indice = ORDEN_FIRMANTES.findIndex((f) => f.rol === rol);
  if (indice <= 0) {
    return null;
  }
  const anterior = ORDEN_FIRMANTES[indice - 1]!;
  const metadatoAnterior = metadatos[anterior.clave] as
    | { sello_digital?: string }
    | null
    | undefined;
  const candidato = metadatoAnterior?.sello_digital ?? nota[anterior.columna];
  return candidato && /^[a-f0-9]{64}$/.test(candidato) ? candidato : null;
}

async function ejecutarFirmaExterna(params: {
  nota: NotaBitacora;
  rol: Rol;
  columnaFirma: 'firma_superintendente' | 'firma_supervisor' | 'firma_residente';
  idUsuario: string;
  correo: string | null;
}): Promise<NotaBitacora> {
  const { nota, rol, columnaFirma, idUsuario, correo } = params;
  const nombreFirmante = correo && correo.trim().length > 0 ? correo : idUsuario;

  // Fail-closed: solicitarSelloDigital lanza AppError 502 si firma-service
  // no responde; en ese caso no se guarda ninguna firma local.
  const resultado = await solicitarSelloDigital({
    tipo_documento: 'BITACORA',
    id_obra: nota.id_obra,
    id_documento: nota.id_nota,
    firmante: { id_usuario: idUsuario, nombre: nombreFirmante, rol },
    datos_documento: {
      texto: nota.texto,
      estado: nota.estado,
      id_obra: nota.id_obra,
    },
    sello_previo: selloPrevioSegunRol(nota, rol),
  });

  const metadato: MetadatoFirmaBitacora = {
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
  };

  const clave = CLAVE_METADATO_POR_ROL[rol] ?? rol.toLowerCase();
  const metadatosFirmas: MetadatosFirmasBitacora = {
    ...((nota.metadatos_firmas ?? {}) as MetadatosFirmasBitacora),
    [clave]: metadato,
  };

  const firmaSuperintendente =
    columnaFirma === 'firma_superintendente'
      ? resultado.sello_digital
      : nota.firma_superintendente;
  const firmaSupervisor =
    columnaFirma === 'firma_supervisor'
      ? resultado.sello_digital
      : nota.firma_supervisor;
  const firmaResidente =
    columnaFirma === 'firma_residente'
      ? resultado.sello_digital
      : nota.firma_residente;
  const completa = Boolean(
    firmaSuperintendente && firmaSupervisor && firmaResidente,
  );
  const nuevoEstado = completa ? ESTADO_COMPLETADA : ESTADO_PENDIENTE_FIRMA;

  return firmarNotaExternaRepo(
    nota.id_nota,
    columnaFirma,
    resultado.sello_digital,
    metadatosFirmas,
    nuevoEstado,
  );
}

export async function firmarNota(
  idObra: string,
  idNota: string,
  idUsuario: string,
): Promise<NotaBitacora> {
  const { rol, rfc, correo } = await obtenerUsuarioYRol(idUsuario);
  const columnaFirma = obtenerColumnaFirmaPorRol(rol);

  if (!columnaFirma) {
    throw new AppError(
      403,
      'Acceso denegado: solo Superintendente, Supervisor o Residente pueden firmar notas',
    );
  }

  if (!rfc || rfc.trim().length === 0) {
    throw new AppError(403, 'No es posible firmar: el RFC del usuario no está registrado');
  }

  const nota = await obtenerNotaPorId(idNota);

  if (!nota) {
    throw new AppError(404, 'Nota de bitácora no encontrada');
  }

  await verificarRegistroDeObraAsignada(
    idUsuario,
    idObra,
    nota.id_obra,
    'Nota de bitácora no encontrada en esta obra',
  );

  if (nota.estado === ESTADO_COMPLETADA) {
    throw new AppError(403, 'Nota inmutable: la nota ya se encuentra completada');
  }

  if (nota[columnaFirma]) {
    throw new AppError(403, 'Ya existe una firma con este rol para la nota');
  }

  return ejecutarFirmaExterna({ nota, rol, columnaFirma, idUsuario, correo });
}

export async function sellarNota(
  idObra: string,
  idNota: string,
  idUsuario: string,
  password: string,
): Promise<NotaBitacora> {
  const { rol, rfc } = await obtenerUsuarioYRol(idUsuario);
  const columnaFirma = obtenerColumnaFirmaPorRol(rol);

  if (!columnaFirma) {
    throw new AppError(
      403,
      'Acceso denegado: solo Superintendente, Supervisor o Residente pueden firmar notas',
    );
  }

  if (!rfc || rfc.trim().length === 0) {
    throw new AppError(403, 'No es posible firmar: el RFC del usuario no está registrado');
  }

  const usuario = await findUsuarioPorId(idUsuario);
  if (!usuario) {
    throw new AppError(401, 'No autorizado');
  }

  const authClient = createAnonClient();
  const { error: signInError } = await authClient.auth.signInWithPassword({
    email: usuario.correo,
    password,
  });

  if (signInError) {
    throw new AppError(401, 'Unauthorized');
  }

  const nota = await obtenerNotaPorId(idNota);

  if (!nota) {
    throw new AppError(404, 'Nota de bitácora no encontrada');
  }

  await verificarRegistroDeObraAsignada(
    idUsuario,
    idObra,
    nota.id_obra,
    'Nota de bitácora no encontrada en esta obra',
  );

  if (nota.estado === ESTADO_COMPLETADA) {
    throw new AppError(403, 'Nota inmutable: la nota ya se encuentra completada');
  }

  if (nota[columnaFirma]) {
    throw new AppError(403, 'Ya existe una firma con este rol para la nota');
  }

  return ejecutarFirmaExterna({
    nota,
    rol,
    columnaFirma,
    idUsuario,
    correo: usuario.correo,
  });
}
