import type { Request, Response } from 'express';
import { z } from 'zod';
import { verificarSelloDigital } from '../services/firma-externa.service.js';

const schema = z.object({
  cadena_original: z.string().min(1),
  sello_digital: z.string().regex(/^[a-f0-9]{64}$/),
});

export async function verificarFirma(req: Request, res: Response): Promise<void> {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: 'Solicitud inválida', details: parsed.error.issues });
    return;
  }
  const data = await verificarSelloDigital(parsed.data.cadena_original, parsed.data.sello_digital);
  res.status(200).json({ success: true, data });
}
