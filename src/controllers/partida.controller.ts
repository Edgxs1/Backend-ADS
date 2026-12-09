import type { NextFunction, Request, Response } from 'express';
import type {
  ActualizarPartidaDto,
  CrearPartidaDto,
} from '../schemas/partida.schemas.js';
import {
  actualizarPartida as actualizarPartidaService,
  eliminarPartida as eliminarPartidaService,
  listarPartidasPorObra,
  obtenerImpactoEliminacion,
  registrarPartida,
} from '../services/partida.service.js';
import { AppError } from '../shared/errors/AppError.js';

function requerirIdObra(req: Request): string {
  const rawId = req.params['id_obra'];
  const idObra = Array.isArray(rawId) ? rawId[0] : rawId;

  if (!idObra) {
    throw new AppError(400, 'Falta el id de la obra');
  }

  return idObra;
}

function requerirIdPartida(req: Request): string {
  const rawId = req.params['id_partida'];
  const idPartida = Array.isArray(rawId) ? rawId[0] : rawId;

  if (!idPartida) {
    throw new AppError(400, 'Falta el id de la partida');
  }

  return idPartida;
}

export async function crear(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const idUsuario = req.user?.id;

    if (!idUsuario) {
      throw new AppError(401, 'No autorizado: usuario no autenticado');
    }

    const partida = await registrarPartida(
      requerirIdObra(req),
      idUsuario,
      req.body as CrearPartidaDto,
    );

    res.status(201).json({ success: true, data: partida });
  } catch (error) {
    next(error);
  }
}

export async function listar(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const partidas = await listarPartidasPorObra(requerirIdObra(req));

    res.status(200).json({ success: true, data: partidas });
  } catch (error) {
    next(error);
  }
}

export async function actualizar(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const partida = await actualizarPartidaService(
      requerirIdObra(req),
      requerirIdPartida(req),
      req.body as ActualizarPartidaDto,
    );

    res.status(200).json({ success: true, data: partida });
  } catch (error) {
    next(error);
  }
}

export async function impactoEliminacion(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const impacto = await obtenerImpactoEliminacion(
      requerirIdObra(req),
      requerirIdPartida(req),
    );

    res.status(200).json({ success: true, data: impacto });
  } catch (error) {
    next(error);
  }
}

export async function eliminar(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const resultado = await eliminarPartidaService(
      requerirIdObra(req),
      requerirIdPartida(req),
    );

    res.status(200).json({ success: true, data: { ok: true, ...resultado } });
  } catch (error) {
    next(error);
  }
}
