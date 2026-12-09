import { supabaseAdmin } from '../config/supabase.js';
import { AppError } from '../shared/errors/AppError.js';

export const ESTADO_POR_REVISAR = 'Por revisar';
export const ESTADO_VALIDADO = 'Validado';

export type JsonObject = Record<string, unknown>;

export interface Reporte {
  id_reporte: string;
  id_obra: string;
  id_creador: string;
  estado: string;
  created_at: string;
  fecha_reporte: string;
  condicionantes: JsonObject[] | null;
  problematica: JsonObject[] | null;
  interferencias: JsonObject[] | null;
  conceptos_relevantes: JsonObject[] | null;
  recursos_utilizados: JsonObject[] | null;
  actividades_realizadas: string | null;
  notas_relevantes: string | null;
  estado_tiempo: string | null;
  hora_lluvia: number | null;
  tipo_dia: string | null;
  senalamiento_preventivo: string | null;
  equipo_proteccion: string | null;
  suministro_materiales: string | null;
  estado_personal: string | null;
  estado_maquinaria: string | null;
  estado_equipo: string | null;
  avance_general: number | null;
  fecha_estimada_conclusion: string | null;
  reabierto_por: string | null;
  sello_validacion: string | null;
  avance_fisico_monetizado: number | null;
  metadatos_firma_validacion: Record<string, unknown> | null;
  reabierto_at: string | null;
}

export interface ReporteConCreador extends Reporte {
  creador_correo: string | null;
}

export interface CrearReporteInput {
  id_obra: string;
  id_creador: string;
  fecha_reporte: string;
  actividades_realizadas?: string | null;
  notas_relevantes?: string | null;
  hora_lluvia?: number | null;
  tipo_dia?: string | null;
  estado_tiempo?: string | null;
  senalamiento_preventivo?: string | null;
  equipo_proteccion?: string | null;
  suministro_materiales?: string | null;
  estado_personal?: string | null;
  estado_maquinaria?: string | null;
  estado_equipo?: string | null;
  avance_general: number;
  fecha_estimada_conclusion: string;
  condicionantes: JsonObject[];
  problematica: JsonObject[];
  interferencias: JsonObject[];
  conceptos_relevantes: JsonObject[];
  recursos_utilizados: JsonObject[];
}

interface ReporteRow extends Reporte {
  usuarios: { correo: string } | { correo: string }[] | null;
}

function extraerCorreo(
  usuario: { correo: string } | { correo: string }[] | null,
): string | null {
  if (!usuario) {
    return null;
  }

  if (Array.isArray(usuario)) {
    return usuario[0]?.correo ?? null;
  }

  return usuario.correo ?? null;
}

const COLUMNS =
  'id_reporte, id_obra, id_creador, estado, created_at, fecha_reporte, condicionantes, problematica, interferencias, conceptos_relevantes, recursos_utilizados, actividades_realizadas, notas_relevantes, estado_tiempo, hora_lluvia, tipo_dia, senalamiento_preventivo, equipo_proteccion, suministro_materiales, estado_personal, estado_maquinaria, estado_equipo, avance_general, fecha_estimada_conclusion, reabierto_por, reabierto_at, sello_validacion, metadatos_firma_validacion, avance_fisico_monetizado';

export async function crearReporte(input: CrearReporteInput): Promise<Reporte> {
  const { data, error } = await supabaseAdmin
    .from('reportes_diarios')
    .insert({
      id_obra: input.id_obra,
      id_creador: input.id_creador,
      fecha_reporte: input.fecha_reporte,
      actividades_realizadas: input.actividades_realizadas ?? null,
      notas_relevantes: input.notas_relevantes ?? null,
      hora_lluvia: input.hora_lluvia ?? null,
      tipo_dia: input.tipo_dia ?? null,
      estado_tiempo: input.estado_tiempo ?? null,
      senalamiento_preventivo: input.senalamiento_preventivo ?? null,
      equipo_proteccion: input.equipo_proteccion ?? null,
      suministro_materiales: input.suministro_materiales ?? null,
      estado_personal: input.estado_personal ?? null,
      estado_maquinaria: input.estado_maquinaria ?? null,
      estado_equipo: input.estado_equipo ?? null,
      avance_general: input.avance_general,
      fecha_estimada_conclusion: input.fecha_estimada_conclusion,
      condicionantes: input.condicionantes,
      problematica: input.problematica,
      interferencias: input.interferencias,
      conceptos_relevantes: input.conceptos_relevantes,
      recursos_utilizados: input.recursos_utilizados,
      estado: ESTADO_POR_REVISAR,
    })
    .select(COLUMNS)
    .single();

  if (error || !data) {
    throw new AppError(400, 'No se pudo crear el reporte');
  }

  return data as Reporte;
}

export async function obtenerReportesPorObra(
  idObra: string,
): Promise<ReporteConCreador[]> {
  const { data, error } = await supabaseAdmin
    .from('reportes_diarios')
    .select(`${COLUMNS}, usuarios!reportes_diarios_id_creador_fkey (correo)`)
    .eq('id_obra', idObra)
    .order('fecha_reporte', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    throw new AppError(500, 'No se pudieron obtener los reportes de la obra');
  }

  return ((data ?? []) as unknown as ReporteRow[]).map(({ usuarios, ...reporte }) => ({
    ...reporte,
    creador_correo: extraerCorreo(usuarios),
  }));
}

export async function obtenerReportePorId(idReporte: string): Promise<Reporte | null> {
  const { data, error } = await supabaseAdmin
    .from('reportes_diarios')
    .select(COLUMNS)
    .eq('id_reporte', idReporte)
    .maybeSingle();

  if (error) {
    throw new AppError(500, 'No se pudo obtener el reporte');
  }

  return (data as Reporte | null) ?? null;
}

export interface ActualizarReporteInput {
  fecha_reporte: string;
  actividades_realizadas?: string | null;
  notas_relevantes?: string | null;
  hora_lluvia?: number | null;
  tipo_dia?: string | null;
  estado_tiempo?: string | null;
  senalamiento_preventivo?: string | null;
  equipo_proteccion?: string | null;
  suministro_materiales?: string | null;
  estado_personal?: string | null;
  estado_maquinaria?: string | null;
  estado_equipo?: string | null;
  avance_general: number;
  fecha_estimada_conclusion: string;
  condicionantes: JsonObject[];
  problematica: JsonObject[];
  interferencias: JsonObject[];
  conceptos_relevantes: JsonObject[];
  recursos_utilizados: JsonObject[];
  estado?: string;
}

export async function actualizarReporte(
  idReporte: string,
  input: ActualizarReporteInput,
): Promise<Reporte> {
  const { data, error } = await supabaseAdmin
    .from('reportes_diarios')
    .update({
      fecha_reporte: input.fecha_reporte,
      actividades_realizadas: input.actividades_realizadas ?? null,
      notas_relevantes: input.notas_relevantes ?? null,
      hora_lluvia: input.hora_lluvia ?? null,
      tipo_dia: input.tipo_dia ?? null,
      estado_tiempo: input.estado_tiempo ?? null,
      senalamiento_preventivo: input.senalamiento_preventivo ?? null,
      equipo_proteccion: input.equipo_proteccion ?? null,
      suministro_materiales: input.suministro_materiales ?? null,
      estado_personal: input.estado_personal ?? null,
      estado_maquinaria: input.estado_maquinaria ?? null,
      estado_equipo: input.estado_equipo ?? null,
      avance_general: input.avance_general,
      fecha_estimada_conclusion: input.fecha_estimada_conclusion,
      condicionantes: input.condicionantes,
      problematica: input.problematica,
      interferencias: input.interferencias,
      conceptos_relevantes: input.conceptos_relevantes,
      recursos_utilizados: input.recursos_utilizados,
      ...(input.estado ? { estado: input.estado } : {}),
    })
    .eq('id_reporte', idReporte)
    .select(COLUMNS)
    .single();

  if (error || !data) {
    throw new AppError(404, 'No se encontró el reporte para actualizar');
  }

  return data as Reporte;
}

export async function actualizarEstadoReporte(
  idReporte: string,
  estado: string,
  extra?: {
    reabierto_por?: string | null;
    reabierto_at?: string | null;
    sello_validacion?: string | null;
    metadatos_firma_validacion?: Record<string, unknown> | null;
    avance_fisico_monetizado?: number | null;
  },
): Promise<Reporte> {
  const payload: Record<string, unknown> = { estado };
  if (extra && 'reabierto_por' in extra) payload.reabierto_por = extra.reabierto_por;
  if (extra && 'reabierto_at' in extra) payload.reabierto_at = extra.reabierto_at;
  if (extra && 'sello_validacion' in extra) payload.sello_validacion = extra.sello_validacion;
  if (extra && 'metadatos_firma_validacion' in extra) {
    payload.metadatos_firma_validacion = extra.metadatos_firma_validacion;
  }
  if (extra && 'avance_fisico_monetizado' in extra) {
    payload.avance_fisico_monetizado = extra.avance_fisico_monetizado;
  }

  const { data, error } = await supabaseAdmin
    .from('reportes_diarios')
    .update(payload)
    .eq('id_reporte', idReporte)
    .select(COLUMNS)
    .single();

  if (error || !data) {
    throw new AppError(404, 'No se encontró el reporte para actualizar');
  }

  return data as Reporte;
}

export async function obtenerReporteAnterior(idObra: string, fechaReporte: string, excluirIdReporte?: string): Promise<Reporte | null> {
  let query = supabaseAdmin
    .from('reportes_diarios')
    .select(COLUMNS)
    .eq('id_obra', idObra)
    .lt('fecha_reporte', fechaReporte)
    .order('fecha_reporte', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1);
  if (excluirIdReporte) query = query.neq('id_reporte', excluirIdReporte);
  const { data, error } = await query.maybeSingle();
  if (error) throw new AppError(500, 'No se pudo obtener el reporte anterior');
  return (data as Reporte | null) ?? null;
}

export async function obtenerReportePosterior(idObra: string, fechaReporte: string, excluirIdReporte?: string): Promise<Reporte | null> {
  let query = supabaseAdmin
    .from('reportes_diarios')
    .select(COLUMNS)
    .eq('id_obra', idObra)
    .gt('fecha_reporte', fechaReporte)
    .order('fecha_reporte', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(1);
  if (excluirIdReporte) query = query.neq('id_reporte', excluirIdReporte);
  const { data, error } = await query.maybeSingle();
  if (error) throw new AppError(500, 'No se pudo obtener el reporte posterior');
  return (data as Reporte | null) ?? null;
}

export async function existeReporteEnFecha(idObra: string, fechaReporte: string, excluirIdReporte?: string): Promise<boolean> {
  let query = supabaseAdmin
    .from('reportes_diarios')
    .select('id_reporte')
    .eq('id_obra', idObra)
    .eq('fecha_reporte', fechaReporte)
    .limit(1);
  if (excluirIdReporte) query = query.neq('id_reporte', excluirIdReporte);
  const { data, error } = await query.maybeSingle();
  if (error) throw new AppError(500, 'No se pudo validar la fecha del reporte');
  return !!data;
}
