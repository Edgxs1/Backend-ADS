import { AppError } from '../errors/AppError.js';

interface OpcionesTexto {
  requerido?: boolean;
  minLen?: number;
  maxLen?: number;
  nombreCampo: string;
}

const PALABRAS_PROHIBIDAS = [
  'pendejo','pendeja','pendejos','pendejas','puta','puto','putos','putas','chingada','chingado','chingar','chinga',
  'cabron','cabrona','cabrones','mierda','culero','culera','verga','pito','joder','jodete','idiota','imbecil','estupido',
  'estupida','mamon','mamona','marica','maricon','pinche','naco','perra','perro','zorra','hdp','ctm','ptm','culo',
  'cagada','cagar','coño','cojones','malparido','malparida','gonorrea','huevon','huevona','wey','guey'
];

function normalizarLeet(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/@/g, 'a')
    .replace(/4/g, 'a')
    .replace(/3/g, 'e')
    .replace(/1/g, 'i')
    .replace(/!/g, 'i')
    .replace(/0/g, 'o')
    .replace(/\$/g, 's')
    .replace(/5/g, 's')
    .replace(/7/g, 't');
}

function tieneLenguajeOfensivo(valor: string): boolean {
  const normalizado = normalizarLeet(valor);
  const tokens = normalizado.split(/[^a-z0-9]+/).filter(Boolean);
  for (const token of tokens) {
    if (PALABRAS_PROHIBIDAS.includes(token)) return true;
  }
  for (const prohibida of PALABRAS_PROHIBIDAS) {
    if (prohibida.length >= 4 && normalizado.includes(prohibida)) return true;
  }
  return false;
}

function esBasura(valor: string): boolean {
  const compacta = valor.trim();
  if (!compacta) return false;
  if (/^[^a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]+$/.test(compacta)) return true;
  if (/(.)\1{4,}/i.test(compacta)) return true;
  const normalizado = normalizarLeet(compacta).replace(/[^a-z0-9]/g, '');
  if (!normalizado) return true;
  const secuencias = ['asdf', 'qwer', 'zxcv', '12345', '123456', 'abcdef', 'qwerty'];
  if (secuencias.some((s) => normalizado.includes(s))) return true;
  const palabras = compacta.split(/\s+/).filter(Boolean);
  for (const palabra of palabras) {
    const letras = normalizarLeet(palabra).replace(/[^a-z]/g, '');
    if (letras.length > 5 && !/[aeiou]/.test(letras)) return true;
  }
  return false;
}

export function validarTextoObra(
  texto: unknown,
  { requerido = false, minLen = 0, maxLen = 2000, nombreCampo }: OpcionesTexto,
): string | null {
  if (texto === undefined || texto === null || texto === '') {
    if (requerido) {
      throw new AppError(400, `El campo "${nombreCampo}" es obligatorio`);
    }
    return null;
  }
  if (typeof texto !== 'string') {
    throw new AppError(400, `El campo "${nombreCampo}" debe ser texto`);
  }
  const limpio = texto.trim().replace(/\s+/g, ' ');
  if (!limpio) {
    if (requerido) {
      throw new AppError(400, `El campo "${nombreCampo}" es obligatorio`);
    }
    return null;
  }
  if (limpio.length < minLen) {
    throw new AppError(
      400,
      `El campo "${nombreCampo}" debe tener al menos ${minLen} caracteres`,
    );
  }
  if (limpio.length > maxLen) {
    throw new AppError(
      400,
      `El campo "${nombreCampo}" no debe exceder ${maxLen} caracteres`,
    );
  }
  if (esBasura(limpio)) {
    throw new AppError(400, `El campo "${nombreCampo}" contiene texto no válido`);
  }
  if (tieneLenguajeOfensivo(limpio)) {
    throw new AppError(400, `El campo "${nombreCampo}" contiene lenguaje inapropiado`);
  }
  return limpio;
}
