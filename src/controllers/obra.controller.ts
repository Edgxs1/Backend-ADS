import type { NextFunction, Request, Response } from 'express';
import type {
  ActualizarEstadoObraDto,
  CrearObraDto,
} from '../schemas/obra.schemas.js';
import {
  actualizarEstadoObra,
  desasignarUsuarioDeObra,
  eliminarObra,
  obtenerObras,
  obtenerObrasAsignadas,
  registrarObra,
} from '../services/obra.service.js';
import { AppError } from '../shared/errors/AppError.js';

export async function crear(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const obra = await registrarObra(req.body as CrearObraDto);
    res.status(201).json({ success: true, data: obra });
  } catch (error) {
    next(error);
  }
}

export async function listar(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Solo Administrador llega aquí (router.use global). ?estado= admite
    // todas|activas|inactivas; ?incluirInactivas=true equivale a todas.
    // Por defecto se mantienen solo las activas (selector de obra seguro).
    const estadoRaw = req.query['estado'];
    const estado = Array.isArray(estadoRaw) ? estadoRaw[0] : estadoRaw;
    const incluirRaw = req.query['incluirInactivas'];
    const incluirInactivas =
      (Array.isArray(incluirRaw) ? incluirRaw[0] : incluirRaw) === 'true';

    let filtro: 'todas' | 'activas' | 'inactivas' = incluirInactivas
      ? 'todas'
      : 'activas';

    if (estado !== undefined) {
      if (estado === 'todas' || estado === 'activas' || estado === 'inactivas') {
        filtro = estado;
      } else {
        throw new AppError(
          400,
          "Parámetro estado inválido (usa 'todas', 'activas' o 'inactivas')",
        );
      }
    }

    const obras = await obtenerObras(filtro);
    res.status(200).json({ success: true, data: obras });
  } catch (error) {
    next(error);
  }
}

export async function listarAsignadas(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const idUsuario = (req.user as any)?.id || (req.user as any)?.id_usuario;

    if (!idUsuario) {
      throw new AppError(401, 'No autorizado: usuario no autenticado');
    }

    const obras = await obtenerObrasAsignadas(idUsuario);
    res.status(200).json({ success: true, data: obras });
  } catch (error) {
    next(error);
  }
}

export async function actualizarEstado(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawId = req.params['id'];
    const idObra = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!idObra) {
      throw new AppError(400, 'Falta el id de la obra');
    }

    const { activo } = req.body as ActualizarEstadoObraDto;
    const obra = await actualizarEstadoObra(idObra, activo);

    res.status(200).json({ success: true, data: obra });
  } catch (error) {
    next(error);
  }
}

export async function eliminar(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawId = req.params['id'];
    const idObra = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!idObra) {
      throw new AppError(400, 'Falta el id de la obra');
    }

    await eliminarObra(idObra);
    res.status(200).json({ success: true, data: { message: 'Obra desactivada' } });
  } catch (error) {
    next(error);
  }
}

export async function desasignarUsuario(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawIdObra = req.params['id_obra'];
    const rawIdUsuario = req.params['id_usuario'];
    const idObra = Array.isArray(rawIdObra) ? rawIdObra[0] : rawIdObra;
    const idUsuario = Array.isArray(rawIdUsuario) ? rawIdUsuario[0] : rawIdUsuario;

    if (!idObra || !idUsuario) {
      throw new AppError(400, 'Faltan parámetros de la desasignación');
    }

    await desasignarUsuarioDeObra(idObra, idUsuario);
    res.status(200).json({
      success: true,
      data: { message: 'Usuario desvinculado de la obra' },
    });
  } catch (error) {
    next(error);
  }
}
