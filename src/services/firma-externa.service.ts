import { env } from '../config/env.js';
import { AppError } from '../shared/errors/AppError.js';

export type TipoDocumentoFirma = 'BITACORA' | 'ESTIMACION' | 'REPORTE_VALIDACION';

export interface FirmantePayload {
  id_usuario: string;
  nombre: string;
  rol: string;
  correo?: string;
}

export interface SellarFirmaPayload {
  tipo_documento: TipoDocumentoFirma;
  id_obra: string;
  id_documento: string;
  firmante: FirmantePayload;
  datos_documento: Record<string, unknown>;
  sello_previo?: string | null;
}

export interface SelloDigitalResultado {
  sello_digital: string;
  cadena_original: string;
  no_certificado: string;
  timestamp_sellado: string;
  algoritmo: string;
  hash_contenido?: string;
}

function baseUrl(): string {
  const url = env.FIRMA_SERVICE_URL;
  if (!url) {
    throw new AppError(502, 'El servicio externo de certificación de firmas no está disponible. Intente más tarde.');
  }
  return url.replace(/\/$/, '');
}

function apiKey(): string {
  const key = env.FIRMA_API_KEY;
  if (!key) {
    throw new AppError(502, 'El servicio externo de certificación de firmas no está disponible. Intente más tarde.');
  }
  return key;
}

async function leerError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string };
    return body?.message ?? `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

export async function solicitarSelloDigital(payload: SellarFirmaPayload): Promise<SelloDigitalResultado> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl()}/api/v1/firmas/sellar`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-firma-api-key': apiKey(),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new AppError(502, 'El servicio externo de certificación de firmas no está disponible. Intente más tarde.');
  }

  if (!response.ok) {
    // fail-closed: any non-2xx from signer is treated as unavailable/untrusted
    const msg = await leerError(response);
    if (response.status >= 500 || response.status === 401 || response.status === 403) {
      throw new AppError(502, 'El servicio externo de certificación de firmas no está disponible. Intente más tarde.');
    }
    throw new AppError(502, `No se pudo certificar la firma: ${msg}`);
  }

  const body = (await response.json()) as { data?: SelloDigitalResultado };
  if (!body?.data?.sello_digital || !body.data.cadena_original) {
    throw new AppError(502, 'El servicio externo de certificación de firmas no está disponible. Intente más tarde.');
  }
  return body.data;
}

export async function verificarSelloDigital(cadenaOriginal: string, selloDigital: string): Promise<{ valida: boolean; detalle: string }> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl()}/api/v1/firmas/verificar`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-firma-api-key': apiKey(),
      },
      body: JSON.stringify({ cadena_original: cadenaOriginal, sello_digital: selloDigital }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new AppError(502, 'El servicio externo de certificación de firmas no está disponible. Intente más tarde.');
  }

  if (!response.ok) {
    const msg = await leerError(response);
    if (response.status >= 500 || response.status === 401 || response.status === 403) {
      throw new AppError(502, 'El servicio externo de certificación de firmas no está disponible. Intente más tarde.');
    }
    throw new AppError(400, msg);
  }

  const body = (await response.json()) as { data?: { valida: boolean; detalle: string } };
  if (!body?.data || typeof body.data.valida !== 'boolean') {
    throw new AppError(502, 'El servicio externo de certificación de firmas no está disponible. Intente más tarde.');
  }
  return body.data;
}
