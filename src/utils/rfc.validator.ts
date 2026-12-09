const RFC_PERSONA_MORAL_REGEX = /^[A-ZÑ&]{3}\d{6}[A-Z0-9]{3}$/;
const RFC_PERSONA_FISICA_REGEX = /^[A-ZÑ&]{4}\d{6}[A-Z0-9]{3}$/;

const MENSAJE_FORMATO =
  'Formato de RFC inválido (debe tener 12 caracteres para persona moral o 13 para persona física, incluyendo homoclave).';
const MENSAJE_GENERICO = 'No se permiten RFCs genéricos o de prueba.';
const MENSAJE_INCONVENIENTE =
  'RFC inválido: contiene una palabra inconveniente no permitida por el SAT (debe sustituirse la 4.ª letra por X).';
const MENSAJE_FECHA =
  'La fecha contenida en el RFC (AAMMDD) no corresponde a un día válido del calendario.';

const RFC_GENERICOS = new Set(['XAXX010101000', 'XEXX010101000']);

const PREFIX_REPETITIVO_REGEX = /^([A-ZÑ&])\1{2,3}/;

const PALABRAS_INCONVENIENTES_SAT = new Set([
  'BUEI', 'BUEY', 'CACA', 'CACO', 'CAGA', 'CAGO', 'CAKA', 'CAKO', 'COGE', 'COGI',
  'COJA', 'COJE', 'COJI', 'COJO', 'COLA', 'CULO', 'FALO', 'FETO', 'GETA', 'GUEI',
  'GUEY', 'JETA', 'JOTO', 'KACA', 'KACO', 'KAGA', 'KAGO', 'KAKA', 'KAKO', 'KOGE',
  'KOGI', 'KOJA', 'KOJE', 'KOJI', 'KOJO', 'KOLA', 'KULO', 'LILO', 'LOCA', 'LOCO',
  'LOKA', 'LOKO', 'MAME', 'MAMO', 'MEAR', 'MEAS', 'MEON', 'MIAR', 'MION', 'MOCO',
  'MOKO', 'MULA', 'MULO', 'NACA', 'NACO', 'PEDA', 'PEDO', 'PENE', 'PIPI', 'PITO',
  'POPO', 'PUTA', 'PUTO', 'QULO', 'RATA', 'ROBA', 'ROBE', 'ROBO', 'RUIN', 'SENO',
  'TETA', 'VACA', 'VAGA', 'VAGO', 'VAKA', 'VUEI', 'VUEY', 'WUEI', 'WUEY',
]);

export interface ResultadoValidacionRFC {
  valido: boolean;
  normalizado: string;
  mensaje?: string;
}

function resultadoInvalido(normalizado: string, mensaje: string): ResultadoValidacionRFC {
  return { valido: false, normalizado, mensaje };
}

export function validarRFC(valor: string): ResultadoValidacionRFC {
  const normalizado = (valor ?? '').trim().toUpperCase();

  const esMoral = RFC_PERSONA_MORAL_REGEX.test(normalizado);
  const esFisica = RFC_PERSONA_FISICA_REGEX.test(normalizado);

  if (!esMoral && !esFisica) {
    return resultadoInvalido(normalizado, MENSAJE_FORMATO);
  }

  if (RFC_GENERICOS.has(normalizado) || PREFIX_REPETITIVO_REGEX.test(normalizado)) {
    return resultadoInvalido(normalizado, MENSAJE_GENERICO);
  }

  if (esFisica && PALABRAS_INCONVENIENTES_SAT.has(normalizado.slice(0, 4))) {
    return resultadoInvalido(normalizado, MENSAJE_INCONVENIENTE);
  }

  const fechaTexto = esFisica ? normalizado.slice(4, 10) : normalizado.slice(3, 9);
  const anio = Number(fechaTexto.slice(0, 2));
  const mes = Number(fechaTexto.slice(2, 4));
  const dia = Number(fechaTexto.slice(4, 6));

  if (!Number.isInteger(mes) || mes < 1 || mes > 12) {
    return resultadoInvalido(normalizado, MENSAJE_FECHA);
  }

  const esBisiesto = anio % 4 === 0;
  const diasPorMes = [31, esBisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const diasMaximo = diasPorMes[mes - 1] ?? 0;

  if (!Number.isInteger(dia) || dia < 1 || dia > diasMaximo) {
    return resultadoInvalido(normalizado, MENSAJE_FECHA);
  }

  return { valido: true, normalizado };
}

export function esRfcValido(valor: string): boolean {
  return validarRFC(valor).valido;
}

/** Mensaje de error para Zod si el RFC no es válido (no vacío); undefined si pasa. */
export function mensajeErrorRFC(valor: string | null | undefined): string | undefined {
  if (valor === null || valor === undefined || valor.trim() === '') {
    return undefined;
  }
  const resultado = validarRFC(valor);
  return resultado.valido ? undefined : resultado.mensaje;
}
