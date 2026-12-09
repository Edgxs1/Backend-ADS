import { supabaseAdmin } from '../config/supabase.js';
import {
  ESTADO_ASIGNACION_ACTIVO,
  ESTADO_ASIGNACION_INACTIVO,
} from '../shared/constants/asignaciones.js';
import { AppError } from '../shared/errors/AppError.js';

export interface AsignacionActiva {
  id_asignacion: string;
}

export async function eliminarAsignacionesUsuarioObra(
  idUsuario: string,
  idObra: string,
): Promise<number> {
  // RF1.4 - Borrado lógico: la asignación se cierra (INACTIVO + fecha_fin)
  // conservando el historial de autoría del usuario en la obra.
  const { error, count } = await supabaseAdmin
    .from('asignaciones_obra')
    .update(
      {
        estado: ESTADO_ASIGNACION_INACTIVO,
        fecha_fin: new Date().toISOString(),
      },
      { count: 'exact' },
    )
    .eq('id_usuario', idUsuario)
    .eq('id_obra', idObra)
    .eq('estado', ESTADO_ASIGNACION_ACTIVO)
    .is('fecha_fin', null);

  if (error) {
    throw new AppError(500, 'No se pudo desvincular al usuario de la obra');
  }

  return count ?? 0;
}

export async function findAsignacionActiva(
  idUsuario: string,
  idObra: string,
): Promise<AsignacionActiva | null> {
  const { data, error } = await supabaseAdmin
    .from('asignaciones_obra')
    .select('id_asignacion')
    .eq('id_usuario', idUsuario)
    .eq('id_obra', idObra)
    .eq('estado', ESTADO_ASIGNACION_ACTIVO)
    .is('fecha_fin', null)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new AppError(500, 'Error al verificar el acceso a la obra');
  }

  return data ? { id_asignacion: String(data.id_asignacion) } : null;
}
