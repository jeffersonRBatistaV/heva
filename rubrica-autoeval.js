// Autoevaluación: los criterios de Trabajo y los de Defensa, cada bloque con la mitad del puntaje (50 + 50 = 100).
const { RUBRICA_TRABAJO } = require('./rubrica-trabajo');
const { RUBRICA_DEFENSA } = require('./rubrica-defensa');

const mitad = (lista, bloque) => lista.map((c) => ({ ...c, bloque, peso: c.peso / 2 }));

const RUBRICA_AUTOEVAL = [...mitad(RUBRICA_TRABAJO, 'trabajo'), ...mitad(RUBRICA_DEFENSA, 'defensa')];

module.exports = { RUBRICA_AUTOEVAL };
