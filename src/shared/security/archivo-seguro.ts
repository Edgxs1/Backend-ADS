import { AppError } from '../errors/AppError.js';

export type TipoArchivoSeguro = 'PDF' | 'IMAGEN';

const MENSAJE_PDF =
  'Formato no permitido. Únicamente se aceptan documentos en formato PDF (.pdf).';
const MENSAJE_IMAGEN =
  'Formato de imagen no permitido. Únicamente se aceptan imágenes JPEG, PNG o WEBP.';

const PDF = {
  mime: 'application/pdf',
  ext: '.pdf',
  magic: Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]), // %PDF-
} as const;

const IMAGENES = [
  { mime: 'image/jpeg', exts: ['.jpg', '.jpeg'], check: (b: Buffer) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', exts: ['.png'], check: (b: Buffer) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a },
  { mime: 'image/webp', exts: ['.webp'], check: (b: Buffer) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
] as const;

function extensionDe(nombre: string): string {
  const idx = nombre.lastIndexOf('.');
  return idx >= 0 ? nombre.slice(idx).toLowerCase() : '';
}

export function validarArchivoSeguro(
  archivo: Pick<Express.Multer.File, 'originalname' | 'mimetype' | 'buffer' | 'size'>,
  tipo: TipoArchivoSeguro,
): void {
  if (!archivo || !archivo.buffer || archivo.size <= 0) {
    throw new AppError(400, 'No se envió un archivo válido');
  }

  const ext = extensionDe(archivo.originalname || '');
  const mime = (archivo.mimetype || '').toLowerCase();

  if (tipo === 'PDF') {
    const firma = archivo.buffer.subarray(0, PDF.magic.length);
    const ok =
      mime === PDF.mime &&
      ext === PDF.ext &&
      firma.length === PDF.magic.length &&
      firma.equals(PDF.magic);
    if (!ok) {
      throw new AppError(400, MENSAJE_PDF);
    }
    return;
  }

  const match = IMAGENES.find((img) => img.mime === mime);
  const ok =
    !!match &&
    (match.exts as readonly string[]).includes(ext) &&
    match.check(archivo.buffer);
  if (!ok) {
    throw new AppError(400, MENSAJE_IMAGEN);
  }
}

export function mensajeTipoArchivo(tipo: TipoArchivoSeguro): string {
  return tipo === 'PDF' ? MENSAJE_PDF : MENSAJE_IMAGEN;
}
