import { AppError } from '../shared/errors/AppError.js';

export interface ErrorSupabaseTraducido {
  estado: number;
  mensaje: string;
  codigo: string | null;
}

interface ErrorConCodigo {
  code?: unknown;
  error_code?: unknown;
  status?: unknown;
}

function obtenerCodigo(error: unknown): string | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const candidato = error as ErrorConCodigo;
  const crudo = candidato.code ?? candidato.error_code;
  return typeof crudo === 'string' && crudo.trim().length > 0 ? crudo : null;
}

function obtenerMensaje(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const mensaje = (error as { message?: unknown }).message;
    return typeof mensaje === 'string' ? mensaje : '';
  }
  return typeof error === 'string' ? error : '';
}

/**
 * Traduce errores comunes de Supabase Auth a mensajes en español (RNF4.4)
 * para nunca exponer textos en inglés en la interfaz.
 */
export function traducirErrorSupabase(error: unknown): ErrorSupabaseTraducido {
  const codigo = obtenerCodigo(error);
  const mensaje = obtenerMensaje(error);

  if (
    codigo === 'email_exists' ||
    /already been registered|already exists/i.test(mensaje)
  ) {
    return {
      estado: 409,
      mensaje: 'Ya existe un usuario registrado con este correo electrónico.',
      codigo,
    };
  }

  if (
    codigo === 'invalid_credentials' ||
    /invalid login credentials/i.test(mensaje)
  ) {
    return {
      estado: 401,
      mensaje: 'Correo electrónico o contraseña incorrectos.',
      codigo,
    };
  }

  if (
    codigo === 'over_email_send_rate_limit' ||
    codigo === 'over_request_rate_limit' ||
    /email rate limit exceeded|rate limit/i.test(mensaje)
  ) {
    return {
      estado: 429,
      mensaje:
        'Se excedió el límite de envío de correos. Intenta nuevamente en unos minutos.',
      codigo,
    };
  }

  if (
    codigo === 'weak_password' ||
    /password should be at least|password.*too weak|weak password/i.test(mensaje)
  ) {
    return {
      estado: 400,
      mensaje:
        'La contraseña no cumple con los requisitos mínimos de seguridad.',
      codigo,
    };
  }

  if (codigo === 'user_not_found' || /user not found/i.test(mensaje)) {
    return {
      estado: 404,
      mensaje: 'No se encontró un usuario con los datos proporcionados.',
      codigo,
    };
  }

  if (codigo === 'email_address_invalid' || /invalid.*email|email.*invalid/i.test(mensaje)) {
    return {
      estado: 400,
      mensaje: 'El correo electrónico no tiene un formato válido.',
      codigo,
    };
  }

  return {
    estado: 400,
    mensaje: 'Ocurrió un error inesperado. Intenta nuevamente.',
    codigo,
  };
}

/** Lanza un AppError con el mensaje traducido; nunca propaga el texto original en inglés. */
export function lanzarErrorSupabase(error: unknown): never {
  const traducido = traducirErrorSupabase(error);
  throw new AppError(traducido.estado, traducido.mensaje, {
    code: traducido.codigo ?? undefined,
  });
}
