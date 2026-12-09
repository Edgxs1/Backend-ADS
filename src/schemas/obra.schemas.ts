import { z } from 'zod';

export const crearObraSchema = z.object({
  nombre: z.string().min(1).max(200),
  tipo_edificacion: z.string().max(150).optional(),
  num_habitaciones: z.number().int().nonnegative().optional(),
});

export const obraIdParamsSchema = z.object({
  id: z.uuid(),
});

export const obraUsuarioParamsSchema = z.object({
  id_obra: z.uuid(),
  id_usuario: z.uuid(),
});

export const actualizarEstadoObraSchema = z
  .object({
    activo: z.boolean().optional(),
    estado: z.string().trim().toLowerCase().optional(),
  })
  .transform((data, ctx) => {
    if (data.activo !== undefined) {
      return { activo: data.activo };
    }
    if (data.estado === 'activa') {
      return { activo: true };
    }
    if (data.estado === 'inactiva') {
      return { activo: false };
    }
    ctx.addIssue({
      code: 'custom',
      message: "Debes enviar { activo: boolean } o { estado: 'activa' | 'inactiva' }",
      path: ['activo'],
    });
    return { activo: false };
  });

export type CrearObraDto = z.infer<typeof crearObraSchema>;
export type ActualizarEstadoObraDto = z.infer<typeof actualizarEstadoObraSchema>;
