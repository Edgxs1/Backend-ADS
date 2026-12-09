import { supabaseAdmin } from '../config/supabase.js';
import { AppError } from '../shared/errors/AppError.js';

export interface Partida {
  id_partida: string;
  id_obra: string;
  clave: string;
  descripcion: string;
}

export interface CrearPartidaInput {
  clave: string;
  descripcion: string;
}

export interface ActualizarPartidaInput {
  clave: string;
  descripcion: string;
}

const COLUMNS = 'id_partida, id_obra, clave, descripcion';

export async function crearPartida(
  idObra: string,
  idCreadoPor: string,
  input: CrearPartidaInput,
): Promise<Partida> {
  const { data, error } = await supabaseAdmin
    .from('partidas')
    .insert({
      id_obra: idObra,
      id_creado_por: idCreadoPor,
      clave: input.clave,
      descripcion: input.descripcion,
    })
    .select(COLUMNS)
    .single();

  if (error || !data) {
    throw new AppError(400, 'No se pudo crear la partida');
  }

  return data as Partida;
}

export async function obtenerPartidasPorObra(idObra: string): Promise<Partida[]> {
  const { data, error } = await supabaseAdmin
    .from('partidas')
    .select(COLUMNS)
    .eq('id_obra', idObra)
    .order('clave', { ascending: true });

  if (error) {
    throw new AppError(500, 'No se pudieron obtener las partidas');
  }

  return (data ?? []) as Partida[];
}

export async function actualizarPartida(
  idObra: string,
  idPartida: string,
  input: ActualizarPartidaInput,
): Promise<Partida> {
  const { data, error } = await supabaseAdmin
    .from('partidas')
    .update({ clave: input.clave, descripcion: input.descripcion })
    .eq('id_obra', idObra)
    .eq('id_partida', idPartida)
    .select(COLUMNS)
    .maybeSingle();

  if (error) {
    throw new AppError(400, 'No se pudo actualizar la partida');
  }

  if (!data) {
    throw new AppError(404, 'Partida no encontrada');
  }

  return data as Partida;
}

export interface ImpactoEliminacionPartida {
  partida: {
    id: string;
    id_partida: string;
    codigo: string;
    numero: string;
    clave: string;
    nombre: string;
    descripcion: string;
  };
  total_conceptos: number;
  conceptos_en_estimaciones: number;
  puede_eliminar: boolean;
  motivo_bloqueo: string | null;
}

export async function obtenerPartidaPorId(
  idObra: string,
  idPartida: string,
): Promise<Partida | null> {
  const { data, error } = await supabaseAdmin
    .from('partidas')
    .select(COLUMNS)
    .eq('id_obra', idObra)
    .eq('id_partida', idPartida)
    .maybeSingle();

  if (error) {
    throw new AppError(500, 'No se pudo obtener la partida');
  }

  return (data as Partida | null) ?? null;
}

export async function obtenerImpactoEliminacion(
  idObra: string,
  idPartida: string,
): Promise<ImpactoEliminacionPartida | null> {
  const partida = await obtenerPartidaPorId(idObra, idPartida);

  if (!partida) {
    return null;
  }

  const { data: conceptos, error: errorConceptos } = await supabaseAdmin
    .from('catalogos')
    .select('id_concepto')
    .eq('id_partida', idPartida);

  if (errorConceptos) {
    throw new AppError(500, 'No se pudieron contar los conceptos de la partida');
  }

  const idsConcepto = (conceptos ?? []).map((row) => String(row.id_concepto));
  const totalConceptos = idsConcepto.length;

  let conceptosEnEstimaciones = 0;
  if (idsConcepto.length > 0) {
    const { data: detalles, error: errorDetalles } = await supabaseAdmin
      .from('estimacion_conceptos')
      .select('id_concepto')
      .in('id_concepto', idsConcepto);

    if (errorDetalles) {
      throw new AppError(500, 'No se pudo calcular el impacto de la eliminación');
    }

    conceptosEnEstimaciones = new Set(
      (detalles ?? []).map((row) => String(row.id_concepto)),
    ).size;
  }

  const puedeEliminar = conceptosEnEstimaciones === 0;

  return {
    partida: {
      id: partida.id_partida,
      id_partida: partida.id_partida,
      codigo: partida.clave,
      numero: partida.clave,
      clave: partida.clave,
      nombre: partida.descripcion,
      descripcion: partida.descripcion,
    },
    total_conceptos: totalConceptos,
    conceptos_en_estimaciones: conceptosEnEstimaciones,
    puede_eliminar: puedeEliminar,
    motivo_bloqueo: puedeEliminar
      ? null
      : 'No se puede eliminar la partida porque tiene conceptos asociados a estimaciones registradas.',
  };
}

export async function eliminarPartida(
  idObra: string,
  idPartida: string,
): Promise<{ conceptos_eliminados: number }> {
  const { data, error } = await supabaseAdmin.rpc('eliminar_partida_atomica', {
    p_id_obra: idObra,
    p_id_partida: idPartida,
  });

  if (error) {
    if (error.message.includes('PARTIDA_CON_ESTIMACIONES')) {
      throw new AppError(
        409,
        'No se puede eliminar la partida porque tiene conceptos asociados a estimaciones registradas.',
      );
    }
    if (error.message.includes('PARTIDA_NO_ENCONTRADA')) {
      throw new AppError(404, 'Partida no encontrada');
    }
    throw new AppError(400, 'No se pudo eliminar la partida');
  }

  return { conceptos_eliminados: Number(data ?? 0) };
}