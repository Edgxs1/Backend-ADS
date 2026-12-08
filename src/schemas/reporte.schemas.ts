import { z } from 'zod';

export const ESTADOS_REPORTE = ['Validado', 'Por revisar'] as const;

export const ESTADOS_TIPO_DIA = ['Laborado', 'No laborado'] as const;
export const ESTADOS_TIEMPO = ['Soleado', 'Nublado', 'Lluvia moderada', 'Lluvia intensa'] as const;
export const ESTADOS_SENALAMIENTO = ['Buen estado', 'Mal estado', 'Suficiente', 'Insuficiente'] as const;
export const ESTADOS_EPP = ['Completo', 'Incompleto', 'Suficiente', 'Insuficiente'] as const;
export const ESTADOS_SUMINISTRO = ['En existencia', 'Sin materiales'] as const;
export const ESTADOS_SUFRIMIENTO = ['Suficiente', 'Insuficiente'] as const;

const fechaSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha inválido (YYYY-MM-DD)');

const textoOpcional = z.string().trim().max(5000).optional().or(z.literal(''));
const textoCortoOpcional = z.string().trim().max(300).optional().or(z.literal(''));

const numeroNoNegativo = z.number().finite().min(0);

const condicionanteSchema = z.object({
  condicionante: textoCortoOpcional,
  estatus: textoCortoOpcional,
  semaforo: textoCortoOpcional,
  frente: textoCortoOpcional,
}).passthrough();

const problematicaSchema = z.object({
  fecha: textoCortoOpcional,
  problematica: z.string().trim().max(2000).optional().or(z.literal('')),
  acciones_a_seguir: z.string().trim().max(2000).optional().or(z.literal('')),
  status: textoCortoOpcional,
  solucionado: z.boolean().optional(),
}).passthrough();

const interferenciaSchema = z.object({
  fecha: textoCortoOpcional,
  interferencia: z.string().trim().max(2000).optional().or(z.literal('')),
  status: textoCortoOpcional,
  fecha_solucion: textoCortoOpcional,
}).passthrough();

const conceptoRelevanteSchema = z.object({
  id_concepto: z.string().uuid().optional(),
  clave: textoCortoOpcional,
  concepto: z.string().trim().max(500).optional().or(z.literal('')),
  fecha_inicio: textoCortoOpcional,
  fecha_termino: textoCortoOpcional,
  cantidad_proyecto: numeroNoNegativo.optional(),
  cantidad_acumulada: numeroNoNegativo.optional(),
  cantidad_adicional: numeroNoNegativo.optional(),
  unidad: textoCortoOpcional,
}).passthrough();

const recursoUtilizadoSchema = z.object({
  id_recurso: z.string().uuid('id_recurso inválido'),
  tipo: z.string().trim().max(50).optional().nullable(),
  descripcion: z.string().trim().max(300).optional(),
  cantidad: numeroNoNegativo.optional(),
  cantidad_activa: numeroNoNegativo.optional(),
  cantidad_inactiva: numeroNoNegativo.optional(),
}).passthrough();

export const crearReporteSchema = z.object({
  fecha_reporte: fechaSchema,
  actividades_realizadas: z.string().trim().min(10, 'actividades_realizadas debe tener al menos 10 caracteres').max(5000),
  notas_relevantes: textoOpcional,
  hora_lluvia: z.number().finite().min(0, 'Las horas de lluvia no pueden ser negativas').max(24, 'Las horas de lluvia no pueden ser mayores a 24').refine((v) => Math.round(v * 100) === v * 100, 'Las horas de lluvia permiten máximo 2 decimales').optional(),
  tipo_dia: z.enum(ESTADOS_TIPO_DIA).optional(),
  estado_tiempo: z.enum(ESTADOS_TIEMPO).optional(),
  senalamiento_preventivo: z.enum(ESTADOS_SENALAMIENTO).optional(),
  equipo_proteccion: z.enum(ESTADOS_EPP).optional(),
  suministro_materiales: z.enum(ESTADOS_SUMINISTRO).optional(),
  estado_personal: z.enum(ESTADOS_SUFRIMIENTO).optional(),
  estado_maquinaria: z.enum(ESTADOS_SUFRIMIENTO).optional(),
  estado_equipo: z.enum(ESTADOS_SUFRIMIENTO).optional(),
  avance_general: z.number().finite().min(0, 'El avance general no puede ser negativo').max(100, 'El avance general no puede ser mayor a 100'),
  fecha_estimada_conclusion: fechaSchema,
  condicionantes: z.array(condicionanteSchema).default([]),
  problematica: z.array(problematicaSchema).default([]),
  interferencias: z.array(interferenciaSchema).default([]),
  conceptos_relevantes: z.array(conceptoRelevanteSchema).default([]),
  recursos_utilizados: z.array(recursoUtilizadoSchema).default([]),
});

export const cambiarEstadoReporteSchema = z.object({
  estado: z.enum(ESTADOS_REPORTE, 'Estado inválido'),
});

export const reporteObraParamsSchema = z.object({
  id_obra: z.uuid(),
});

export const reporteParamsSchema = z.object({
  id_obra: z.uuid(),
  id_reporte: z.uuid(),
});

export const fotoParamsSchema = z.object({
  id_obra: z.uuid(),
  id_reporte: z.uuid(),
  id_foto: z.uuid(),
});

export type CrearReporteDto = z.infer<typeof crearReporteSchema>;
export type CambiarEstadoReporteDto = z.infer<typeof cambiarEstadoReporteSchema>;
export type EstadoReporte = (typeof ESTADOS_REPORTE)[number];
