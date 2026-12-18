// Datos ficticios para probar Heva y hacer las capturas del README. Solo crea una base nueva; nunca toca una existente.
// Uso: node scripts/datos-demo.js   (crea data/demo.db)
//      DB_PATH=data/demo.db npm start
// Cuentas: laura@example.com (profesora) y ana@example.com (estudiante), con la contraseña demo-heva-1.
const path = require('path');
const fs = require('fs');

process.env.DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'demo.db');
if (fs.existsSync(process.env.DB_PATH)) {
  console.error(`Ya existe ${process.env.DB_PATH}. Bórrala o usa otro DB_PATH.`);
  process.exit(1);
}
// Sin la cuenta inicial de .env: la demo crea las suyas
process.env.ADMIN_EMAIL = '';
process.env.ADMIN_PASSWORD = '';

const { q } = require('../db');
const { solicitarCuenta, marcarTutorialVisto, marcarNovedadesVisto } = require('../auth');
const { ultimaVersion } = require('../novedades');

const CLAVE = 'demo-heva-1';
const GENTE = [
  ['Ana Pérez', 'ana'], ['Beto Ruiz', 'beto'], ['Carla Gómez', 'carla'], ['Darío Solís', 'dario'],
  ['Elena Vega', 'elena'], ['Fabio Núñez', 'fabio'], ['Gina Ortiz', 'gina'], ['Hugo Lara', 'hugo'],
];
const COMENTARIOS = ['Muy clara la exposición.', 'Buen uso de ejemplos.', 'Faltó explicar mejor el método.', ''];

const cuentaNueva = (nombre, usuario) => {
  const id = solicitarCuenta(nombre, `${usuario}@example.com`, CLAVE);
  marcarTutorialVisto(id);
  marcarNovedadesVisto(id, ultimaVersion('profesor'));
  return id;
};
const profesorId = cuentaNueva('Laura Méndez', 'laura');
const cuentas = GENTE.map(([nombre, usuario]) => cuentaNueva(nombre, usuario));
const rubricas = {
  trabajo: q.rubricaGeneralDe(profesorId, 'trabajo'),
  defensa: q.rubricaGeneralDe(profesorId, 'defensa'),
  autoeval: q.rubricaGeneralDe(profesorId, 'autoeval'),
};

// Niveles 2..5 que varían por persona, evaluador y criterio, siempre iguales en cada ejecución
const niveles = (rubricaId, evaluado, evaluador) =>
  Object.fromEntries(q.criteriosActivos(rubricaId).map((c, i) => {
    const azar = (evaluado * 7 + evaluador * 5 + i * 3 + evaluado * evaluador * i) % 10;
    const nivel = 5 - (evaluado % 3 === 1 ? 1 : 0) - (azar < 4 ? 1 : 0) - (evaluador === 5 && azar % 2 ? 1 : 0);
    return [c.id, Math.max(2, nivel)];
  }));

function sesionNueva(nombre, fecha) {
  const id = q.crearSesion(nombre, fecha, rubricas.trabajo, 80, {
    modalidad: 'individual', profesorId, rubricaDefensaId: rubricas.defensa, rubricaAutoevalId: rubricas.autoeval,
  });
  const personas = GENTE.map(([n], i) => q.unirCuentaASesion(id, cuentas[i], n, `2026-${String(101 + i)}`));
  personas.forEach((p) => q.marcarTutorialVisto(p));
  return { id, personas };
}
function evaluar(personas, evaluador, evaluado) {
  const quien = personas[evaluador], a = personas[evaluado];
  q.marcarPresencia(quien, a);
  q.guardarEvaluacion(quien, a, rubricas.trabajo, niveles(rubricas.trabajo, evaluado, evaluador), COMENTARIOS[(evaluador + evaluado) % COMENTARIOS.length]);
  q.guardarEvaluacion(quien, a, rubricas.defensa, niveles(rubricas.defensa, evaluado, evaluador + 1), '', 'defensa');
}

// Sesión terminada: todos expusieron y se evaluaron
const anterior = sesionNueva('Proyectos de ciencias', '2026-11-20');
anterior.personas.forEach((p, i) => {
  q.abrirRonda(anterior.id, p);
  anterior.personas.forEach((_, j) => { if (j !== i) evaluar(anterior.personas, j, i); });
  q.cerrarRonda(anterior.id);
  q.guardarAutoevaluacion(p, rubricas.autoeval, niveles(rubricas.autoeval, i, i + 2));
});

// Sesión en curso: Beto y Carla ya expusieron; Darío expone y faltan compañeros por evaluarlo
const actual = sesionNueva('Feria de proyectos', '2026-12-18');
for (const i of [1, 2]) {
  q.abrirRonda(actual.id, actual.personas[i]);
  actual.personas.forEach((_, j) => { if (j !== i) evaluar(actual.personas, j, i); });
}
q.abrirRonda(actual.id, actual.personas[3]);
for (const j of [1, 4, 5]) evaluar(actual.personas, j, 3);

GENTE.forEach((_, i) => q.marcarNovedadesVisto(cuentas[i], ultimaVersion('estudiante')));
console.log(`Demo creada en ${process.env.DB_PATH}. Entra con laura@example.com o ana@example.com y la contraseña ${CLAVE}.`);
