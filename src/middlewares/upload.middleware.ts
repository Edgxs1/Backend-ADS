import multer from 'multer';
import type { RequestHandler } from 'express';
import { AppError } from '../shared/errors/AppError.js';
import { validarArchivoSeguro } from '../shared/security/archivo-seguro.js';

const MENSAJE_MAX_FOTOS = 'Se excedió el número máximo de fotos (6)';

const uploadArchivos = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

const uploadFotosConfig = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 6 },
});

const single = uploadArchivos.single('archivo');
const multipleFotos = uploadFotosConfig.array('fotos', 6);

function manejarErrorMulter(error: unknown): AppError | null {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return new AppError(400, 'El archivo supera el tamaño máximo permitido');
    }

    if (error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT') {
      return new AppError(400, MENSAJE_MAX_FOTOS);
    }

    return new AppError(400, `Error al procesar el archivo: ${error.message}`);
  }

  return null;
}

function validarArchivos(
  req: {
    file?: Express.Multer.File | undefined;
    files?: Express.Multer.File[] | Record<string, Express.Multer.File[]> | undefined;
  },
  tipo: 'PDF' | 'IMAGEN',
): void {
  const files = req.file
    ? [req.file]
    : Array.isArray(req.files)
      ? req.files
      : [];

  for (const archivo of files) {
    validarArchivoSeguro(archivo, tipo);
  }
}

export const uploadArchivo: RequestHandler = (req, res, next) => {
  single(req, res, (error: unknown) => {
    const appError = manejarErrorMulter(error);

    if (appError) {
      next(appError);
      return;
    }

    if (error) {
      next(error);
      return;
    }

    try {
      if (req.file) {
        validarArchivos(req, 'PDF');
      }
      next();
    } catch (e) {
      next(e);
    }
  });
};

export const uploadFotos: RequestHandler = (req, res, next) => {
  multipleFotos(req, res, (error: unknown) => {
    const appError = manejarErrorMulter(error);

    if (appError) {
      next(appError);
      return;
    }

    if (error) {
      next(error);
      return;
    }

    try {
      const archivos = (req.files as Express.Multer.File[] | undefined) ?? [];
      for (const archivo of archivos) {
        validarArchivoSeguro(archivo, 'IMAGEN');
      }
      next();
    } catch (e) {
      next(e);
    }
  });
};
