import {
  actualizarPartida as actualizarPartidaRepo,
  crearPartida as crearPartidaRepo,
  eliminarPartida as eliminarPartidaRepo,
  obtenerImpactoEliminacion as obtenerImpactoRepo,
  obtenerPartidasPorObra as obtenerPartidasRepo,
} from '../repositories/partida.repository.js';
import { AppError } from '../shared/errors/AppError.js';
import type {
  ActualizarPartidaInput,
  CrearPartidaInput,
  ImpactoEliminacionPartida,
  Partida,
} from '../repositories/partida.repository.js';

export async function registrarPartida(
  idObra: string,
  idCreadoPor: string,
  input: CrearPartidaInput,
): Promise<Partida> {
  return crearPartidaRepo(idObra, idCreadoPor, input);
}

export async function listarPartidasPorObra(idObra: string): Promise<Partida[]> {
  return obtenerPartidasRepo(idObra);
}

export async function actualizarPartida(
  idObra: string,
  idPartida: string,
  input: ActualizarPartidaInput,
): Promise<Partida> {
  return actualizarPartidaRepo(idObra, idPartida, input);
}

export async function obtenerImpactoEliminacion(
  idObra: string,
  idPartida: string,
): Promise<ImpactoEliminacionPartida> {
  const impacto = await obtenerImpactoRepo(idObra, idPartida);

  if (!impacto) {
    throw new AppError(404, 'Partida no encontrada');
  }

  return impacto;
}

export async function eliminarPartida(
  idObra: string,
  idPartida: string,
): Promise<{ conceptos_eliminados: number }> {
  return eliminarPartidaRepo(idObra, idPartida);
}
