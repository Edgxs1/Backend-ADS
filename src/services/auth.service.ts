import { env } from '../config/env.js';
import { createAnonClient, supabaseAdmin } from '../config/supabase.js';
import { findUsuarioPorId } from '../repositories/usuarios.repository.js';
import { AppError } from '../shared/errors/AppError.js';
import {
  lanzarErrorSupabase,
  traducirErrorSupabase,
} from '../utils/traducir-error-supabase.js';

export interface SesionAutenticada {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  user: { id: string; email: string | null };
}

export async function iniciarSesion(
  email: string,
  password: string,
): Promise<SesionAutenticada> {
  const supabase = createAnonClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.session) {
    // No revelar si el correo existe: credenciales genéricas en login.
    const traducido = error ? traducirErrorSupabase(error) : null;
    if (
      traducido &&
      traducido.mensaje !== 'No se encontró un usuario con los datos proporcionados.'
    ) {
      throw new AppError(traducido.estado, traducido.mensaje);
    }
    throw new AppError(401, 'Correo electrónico o contraseña incorrectos.');
  }

  const { session } = data;

  const usuario = await findUsuarioPorId(session.user.id);

  if (usuario && usuario.activo === false) {
    throw new AppError(
      403,
      'Cuenta desactivada temporalmente. Contacte al administrador',
      { code: 'CUENTA_DESACTIVADA' },
    );
  }

  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: 30 * 60,
    token_type: session.token_type,
    user: { id: session.user.id, email: session.user.email ?? null },
  };
}

export async function solicitarRestablecimiento(email: string): Promise<void> {
  const supabase = createAnonClient();

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${env.FRONTEND_URL}/update-password`,
  });

  if (error) {
    lanzarErrorSupabase(error);
  }
}

export async function restablecerPassword(
  idUsuario: string,
  password: string,
): Promise<void> {
  const { error } = await supabaseAdmin.auth.admin.updateUserById(idUsuario, {
    password,
  });

  if (error) {
    lanzarErrorSupabase(error);
  }
}
