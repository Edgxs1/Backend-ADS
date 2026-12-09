import type { NextFunction, Request, Response } from 'express';
import type {
  CrearNotaDto,
  EditarNotaDto,
  FirmarNotaDto,
} from '../schemas/bitacora.schemas.js';
import {
  editarNota,
  eliminarNota,
  firmarNota as firmarNotaServicio,
  listarNotasPorObra,
  registrarNota,
  sellarNota,
} from '../services/bitacora.service.js';
import { obtenerNotaPorId } from '../repositories/bitacora.repository.js';
import { AppError } from '../shared/errors/AppError.js';

function requerirParam(req: Request, nombre: string): string {
  const raw = req.params[nombre];
  const valor = Array.isArray(raw) ? raw[0] : raw;

  if (!valor) {
    throw new AppError(400, `Falta el parámetro ${nombre}`);
  }

  return valor;
}

function requerirUsuario(req: Request): string {
  const user = req.user;

  if (!user) {
    throw new AppError(401, 'No autorizado: usuario no autenticado');
  }

  return user.id;
}

async function resolverIdObraNota(req: Request, idNota: string): Promise<string> {
  const idObraRuta = req.params['id_obra'];

  if (typeof idObraRuta === 'string' && idObraRuta.length > 0) {
    return idObraRuta;
  }

  const nota = await obtenerNotaPorId(idNota);

  if (!nota) {
    throw new AppError(404, 'Nota de bitácora no encontrada');
  }

  return nota.id_obra;
}

export async function crear(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const idObra = requerirParam(req, 'id_obra');
    const idCreador = requerirUsuario(req);

    const nota = await registrarNota(idObra, idCreador, req.body as CrearNotaDto);

    res.status(201).json({ success: true, data: nota });
  } catch (error) {
    next(error);
  }
}

export async function listar(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const notas = await listarNotasPorObra(requerirParam(req, 'id_obra'));

    res.status(200).json({ success: true, data: notas });
  } catch (error) {
    next(error);
  }
}

export async function editar(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawId = req.params['id_nota'] ?? req.params['id'];
    const idNota = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!idNota) {
      throw new AppError(400, 'Falta el parámetro id_nota');
    }

    const idUsuario = requerirUsuario(req);
    const idObra = await resolverIdObraNota(req, idNota);
    const nota = await editarNota(idObra, idNota, idUsuario, req.body as EditarNotaDto);

    res.status(200).json({ success: true, data: nota });
  } catch (error) {
    next(error);
  }
}

export async function eliminar(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const idObra = requerirParam(req, 'id_obra');
    const idNota = requerirParam(req, 'id_nota');
    const idUsuario = requerirUsuario(req);

    await eliminarNota(idObra, idNota, idUsuario);

    res.status(200).json({ success: true, data: { id_nota: idNota } });
  } catch (error) {
    next(error);
  }
}

export async function cambiarEstado(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const idObra = requerirParam(req, 'id_obra');
    const idNota = requerirParam(req, 'id_nota');
    const idUsuario = requerirUsuario(req);

    const nota = await firmarNotaServicio(idObra, idNota, idUsuario);

    res.status(200).json({ success: true, data: nota });
  } catch (error) {
    next(error);
  }
}

export const firmarNotaController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const idNota = String(req.params.id ?? '');
    const { password } = (req.body ?? {}) as { password?: string };
    const userId = (req.user as any)?.id || (req.user as any)?.id_usuario;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Usuario no autenticado' });
    }
    if (!idNota) {
      return res.status(400).json({ success: false, message: 'Falta el parámetro id' });
    }

    const idObra = await resolverIdObraNota(req, idNota);
    const nota = await sellarNota(idObra, idNota, userId, password ?? '');

    return res.status(200).json({ success: true, message: 'Nota firmada', data: nota });
  } catch (error) {
    return next(error);
  }
};

export async function firmar(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawId = req.params['id'] ?? req.params['id_nota'];
    const idNotaStr = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!idNotaStr) {
      throw new AppError(400, 'Falta el parámetro id');
    }
    const idUsuario = requerirUsuario(req);
    const { password } = req.body as FirmarNotaDto;

    const idNotaFinal = String(Array.isArray(idNotaStr) ? idNotaStr[0] : idNotaStr);
    const idObra = await resolverIdObraNota(req, idNotaFinal);
    const nota = await sellarNota(idObra, idNotaFinal, idUsuario, password);

    res.status(200).json({ success: true, data: nota });
  } catch (error) {
    next(error);
  }
}
