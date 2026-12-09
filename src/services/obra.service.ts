import { eliminarAsignacionesUsuarioObra } from '../repositories/asignaciones.repository.js';
import {
  actualizarEstadoObra as actualizarEstadoObraRepo,
  crearObra,
  desactivarObra,
  listarObras,
  listarObrasAsignadas,
} from '../repositories/obra.repository.js';
import type { CrearObraInput, Obra } from '../repositories/obra.repository.js';
import { findUsuarioPorId } from '../repositories/usuarios.repository.js';
import { AppError } from '../shared/errors/AppError.js';
import { ROL_BY_ID } from '../shared/types/roles.js';

export async function registrarObra(input: CrearObraInput): Promise<Obra> {
  return crearObra(input);
}

export async function obtenerObras(
  filtro: 'todas' | 'activas' | 'inactivas' = 'activas',
): Promise<Obra[]> {
  return listarObras(filtro);
}

export async function obtenerObrasAsignadas(idUsuario: string): Promise<Obra[]> {
  const usuario = await findUsuarioPorId(idUsuario);
  const rol = usuario ? ROL_BY_ID[usuario.id_rol] : undefined;

  if (rol === 'Administrador') {
    // El selector de obra solo muestra obras activas (incluso para Admin).
    return listarObras('activas');
  }

  return listarObrasAsignadas(idUsuario);
}

export async function actualizarEstadoObra(
  idObra: string,
  activo: boolean,
): Promise<Obra> {
  const actualizada = await actualizarEstadoObraRepo(idObra, activo);

  if (!actualizada) {
    throw new AppError(404, 'Obra no encontrada');
  }

  return actualizada;
}

export async function eliminarObra(idObra: string): Promise<void> {
  const desactivada = await desactivarObra(idObra);

  if (!desactivada) {
    throw new AppError(404, 'Obra no encontrada o ya inactiva');
  }
}

export async function desasignarUsuarioDeObra(
  idObra: string,
  idUsuario: string,
): Promise<void> {
  const eliminadas = await eliminarAsignacionesUsuarioObra(idUsuario, idObra);

  if (eliminadas === 0) {
    throw new AppError(404, 'El usuario no está asignado a esta obra');
  }
}
