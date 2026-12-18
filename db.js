const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { ESCALA, REPARTO, puntosDe, redondear } = require('./escala');
const { RUBRICA_TRABAJO } = require('./rubrica-trabajo');
const { RUBRICA_DEFENSA } = require('./rubrica-defensa');
const { RUBRICA_AUTOEVAL } = require('./rubrica-autoeval');

// Los tres instrumentos de una sesión. Los nombres de tabla y columna de las consultas salen solo de aquí.
const INSTRUMENTOS = {
  trabajo: { nombre: 'Trabajo', tabla: 'evaluaciones', detalle: 'evaluacion_criterios', fk: 'evaluacion_id', persona: 'evaluado_id', columna: 'rubrica_id', general: 'Rúbrica general', lista: RUBRICA_TRABAJO },
  defensa: { nombre: 'Defensa', tabla: 'defensa_evaluaciones', detalle: 'defensa_criterios', fk: 'evaluacion_id', persona: 'evaluado_id', columna: 'rubrica_defensa_id', general: 'Rúbrica general de defensa', lista: RUBRICA_DEFENSA },
  autoeval: { nombre: 'Autoevaluación', tabla: 'autoevaluaciones', detalle: 'autoevaluacion_criterios', fk: 'autoevaluacion_id', persona: 'participante_id', columna: 'rubrica_autoeval_id', general: 'Rúbrica general de autoevaluación', lista: RUBRICA_AUTOEVAL },
};
function instrumentoDe(tipo = 'trabajo') {
  if (!Object.hasOwn(INSTRUMENTOS, tipo)) throw new Error(`Instrumento desconocido: ${tipo}`);
  return INSTRUMENTOS[tipo];
}

const dataDir = path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(process.env.DB_PATH || path.join(dataDir, 'app.db'));

const hoy = () => new Date().toISOString().slice(0, 10);
// Código corto para el enlace de una sesión (sin caracteres ambiguos)
function nuevoCodigo() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(6), (b) => abc[b % abc.length]).join('');
}

// Modelo: una SESIÓN es un ciclo de evaluación (nombre, fecha, rúbrica, abierta/cerrada, enlace).
// Cada estudiante pertenece a una sola sesión y evalúa a los demás integrantes de esa sesión.
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS rubricas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    general INTEGER NOT NULL DEFAULT 0,
    creado_en TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sesiones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    fecha TEXT NOT NULL,
    rubrica_id INTEGER NOT NULL REFERENCES rubricas(id),
    abierta INTEGER NOT NULL DEFAULT 1,
    codigo TEXT,
    umbral REAL NOT NULL DEFAULT 80,
    modo TEXT NOT NULL DEFAULT 'turnos',
    expositor_id INTEGER,
    creado_en TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS participantes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sesion_id INTEGER NOT NULL REFERENCES sesiones(id) ON DELETE CASCADE,
    nombre TEXT NOT NULL,
    matricula TEXT NOT NULL COLLATE NOCASE,
    creado_en TEXT NOT NULL DEFAULT (datetime('now')),
    ultimo_ingreso TEXT,
    UNIQUE (sesion_id, matricula)
  );

  CREATE TABLE IF NOT EXISTS criterios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rubrica_id INTEGER NOT NULL REFERENCES rubricas(id) ON DELETE CASCADE,
    nombre TEXT NOT NULL DEFAULT '',
    descripcion TEXT NOT NULL DEFAULT '',
    puntos REAL NOT NULL CHECK (puntos > 0),
    p1 REAL, p2 REAL, p3 REAL, p4 REAL, p5 REAL,
    orden INTEGER NOT NULL DEFAULT 0,
    activo INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS evaluaciones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    evaluador_id INTEGER NOT NULL REFERENCES participantes(id) ON DELETE CASCADE,
    evaluado_id INTEGER NOT NULL REFERENCES participantes(id) ON DELETE CASCADE,
    puntaje_total REAL NOT NULL,
    creado_en TEXT NOT NULL DEFAULT (datetime('now')),
    actualizado_en TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (evaluador_id, evaluado_id),
    CHECK (evaluador_id <> evaluado_id)
  );

  CREATE TABLE IF NOT EXISTS evaluacion_criterios (
    evaluacion_id INTEGER NOT NULL REFERENCES evaluaciones(id) ON DELETE CASCADE,
    criterio_id INTEGER NOT NULL REFERENCES criterios(id) ON DELETE CASCADE,
    opcion INTEGER NOT NULL DEFAULT 5 CHECK (opcion BETWEEN 1 AND 5),
    puntos REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (evaluacion_id, criterio_id)
  );
`);

// ---------- Migraciones desde versiones anteriores ----------
const columnas = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
const existeTabla = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

// v18: cada rúbrica es de un instrumento. Va antes de la primera consulta de la rúbrica general.
if (!columnas('rubricas').includes('tipo')) db.exec("ALTER TABLE rubricas ADD COLUMN tipo TEXT NOT NULL DEFAULT 'trabajo'");

function rubricaGeneralId() {
  let r = db.prepare("SELECT id FROM rubricas WHERE general = 1 AND tipo = 'trabajo' ORDER BY id LIMIT 1").get();
  if (!r) r = { id: Number(db.prepare("INSERT INTO rubricas (nombre, general) VALUES ('Rúbrica general', 1)").run().lastInsertRowid) };
  return r.id;
}

db.exec('PRAGMA foreign_keys = OFF');
{
  if (!columnas('participantes').includes('matricula')) {
    db.exec('ALTER TABLE participantes ADD COLUMN matricula TEXT');
    db.exec("UPDATE participantes SET matricula = 'SIN-' || id WHERE matricula IS NULL");
  }
  if (!columnas('criterios').includes('nombre')) {
    db.exec("ALTER TABLE criterios ADD COLUMN nombre TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE criterios SET nombre = 'Criterio ' || orden WHERE nombre = ''");
  }
  if (!columnas('criterios').includes('rubrica_id')) {
    db.exec(`ALTER TABLE criterios ADD COLUMN rubrica_id INTEGER NOT NULL DEFAULT ${rubricaGeneralId()}`);
  }
  if (!columnas('sesiones').includes('codigo')) db.exec('ALTER TABLE sesiones ADD COLUMN codigo TEXT');

  const colsP = columnas('participantes');
  if (colsP.includes('grupo_id') && !colsP.includes('sesion_id')) {
    // v5: los grupos desaparecen. El primer grupo de cada sesión se funde con ella;
    // cada grupo adicional pasa a ser una sesión propia (mismo estado y rúbrica).
    db.exec('BEGIN');
    db.exec('CREATE TEMP TABLE mapa_grupos (grupo_id INTEGER PRIMARY KEY, sesion_id INTEGER NOT NULL)');
    const insMapa = db.prepare('INSERT INTO mapa_grupos (grupo_id, sesion_id) VALUES (?, ?)');
    for (const s of db.prepare('SELECT * FROM sesiones').all()) {
      const grupos = db.prepare('SELECT * FROM grupos WHERE sesion_id = ? ORDER BY fecha, nombre, id').all(s.id);
      grupos.forEach((g, i) => {
        if (i === 0) return insMapa.run(g.id, s.id);
        const nueva = db.prepare('INSERT INTO sesiones (nombre, fecha, rubrica_id, abierta, codigo) VALUES (?, ?, ?, ?, ?)')
          .run(`${s.nombre} · ${g.nombre}`, g.fecha, s.rubrica_id, s.abierta, nuevoCodigo()).lastInsertRowid;
        insMapa.run(g.id, Number(nueva));
      });
    }
    db.exec(`
      CREATE TABLE participantes_nueva (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sesion_id INTEGER NOT NULL REFERENCES sesiones(id) ON DELETE CASCADE,
        nombre TEXT NOT NULL,
        matricula TEXT NOT NULL UNIQUE COLLATE NOCASE,
        creado_en TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO participantes_nueva (id, sesion_id, nombre, matricula, creado_en)
        SELECT p.id, m.sesion_id, p.nombre, p.matricula, p.creado_en
          FROM participantes p JOIN mapa_grupos m ON m.grupo_id = p.grupo_id;
      DROP TABLE participantes;
      ALTER TABLE participantes_nueva RENAME TO participantes;
      DROP TABLE grupos;
      DROP TABLE mapa_grupos;
    `);
    db.exec('COMMIT');
  } else if (!colsP.includes('sesion_id')) {
    // Versiones sin sesiones: todos pasan a una sesión inicial
    const s = db.prepare('INSERT INTO sesiones (nombre, fecha, rubrica_id) VALUES (?, ?, ?)').run('Sesión 1', hoy(), rubricaGeneralId()).lastInsertRowid;
    db.exec(`ALTER TABLE participantes ADD COLUMN sesion_id INTEGER NOT NULL DEFAULT ${Number(s)}`);
  }
  if (existeTabla('grupos') && !columnas('participantes').includes('grupo_id')) db.exec('DROP TABLE grupos');
  db.exec('CREATE TABLE IF NOT EXISTS config (clave TEXT PRIMARY KEY, valor TEXT NOT NULL)');

  // v6: lista de participantes por sesión (la cargó el admin). Matrícula única por sesión y registro de ingreso.
  if (!columnas('participantes').includes('ultimo_ingreso')) {
    db.exec(`
      BEGIN;
      CREATE TABLE participantes_nueva (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sesion_id INTEGER NOT NULL REFERENCES sesiones(id) ON DELETE CASCADE,
        nombre TEXT NOT NULL,
        matricula TEXT NOT NULL COLLATE NOCASE,
        creado_en TEXT NOT NULL DEFAULT (datetime('now')),
        ultimo_ingreso TEXT,
        UNIQUE (sesion_id, matricula)
      );
      INSERT INTO participantes_nueva (id, sesion_id, nombre, matricula, creado_en, ultimo_ingreso)
        SELECT id, sesion_id, nombre, matricula, creado_en, creado_en FROM participantes;
      DROP TABLE participantes;
      ALTER TABLE participantes_nueva RENAME TO participantes;
      COMMIT;
    `);
  }
}
{
  if (!columnas('criterios').includes('p1')) {
    for (const k of ['p1', 'p2', 'p3', 'p4', 'p5']) db.exec(`ALTER TABLE criterios ADD COLUMN ${k} REAL`);
  }
  db.exec(`UPDATE criterios SET p1 = ROUND(puntos * 0.2, 2), p2 = ROUND(puntos * 0.4, 2), p3 = ROUND(puntos * 0.6, 2),
           p4 = ROUND(puntos * 0.8, 2), p5 = puntos WHERE p5 IS NULL`);
  if (!columnas('evaluacion_criterios').includes('opcion')) {
    db.exec('ALTER TABLE evaluacion_criterios ADD COLUMN opcion INTEGER NOT NULL DEFAULT 5');
    db.exec('ALTER TABLE evaluacion_criterios ADD COLUMN puntos REAL NOT NULL DEFAULT 0');
    db.exec('UPDATE evaluacion_criterios SET opcion = 5, puntos = (SELECT c.puntos FROM criterios c WHERE c.id = criterio_id)');
  }
}
db.exec('PRAGMA foreign_keys = ON');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS sesiones_codigo ON sesiones(codigo)');
db.exec('CREATE INDEX IF NOT EXISTS participantes_sesion ON participantes(sesion_id)');
// v9: umbral de aprobación propio de cada sesión (lo elige el profesor junto con la rúbrica)
if (!columnas('sesiones').includes('umbral')) db.exec(`ALTER TABLE sesiones ADD COLUMN umbral REAL NOT NULL DEFAULT ${Number(process.env.NOTA_APROBACION || 80)}`);
// v8: el tutorial se muestra solo la primera vez que cada persona entra
if (!columnas('participantes').includes('tutorial_visto')) db.exec('ALTER TABLE participantes ADD COLUMN tutorial_visto INTEGER NOT NULL DEFAULT 0');
// v10: evaluación por turnos (el profesor abre la ronda de quien expone) y observaciones en cada evaluación.
// Todas las sesiones son por turnos: solo se evalúa al expositor de la ronda abierta.
if (!columnas('sesiones').includes('modo')) db.exec("ALTER TABLE sesiones ADD COLUMN modo TEXT NOT NULL DEFAULT 'turnos'");
db.exec("UPDATE sesiones SET modo = 'turnos' WHERE modo <> 'turnos'");
if (!columnas('sesiones').includes('expositor_id')) db.exec('ALTER TABLE sesiones ADD COLUMN expositor_id INTEGER');
// Momento en que se abrió por primera vez la ronda del participante (null = aún no expone)
if (!columnas('participantes').includes('expuso_en')) db.exec('ALTER TABLE participantes ADD COLUMN expuso_en TEXT');
if (!columnas('evaluaciones').includes('comentario')) db.exec("ALTER TABLE evaluaciones ADD COLUMN comentario TEXT NOT NULL DEFAULT ''");
// v11: acceso con matrícula y contraseña. Sin clave propia (null), la contraseña inicial es la matrícula
// y el estudiante debe crear la suya al entrar por primera vez.
if (!columnas('participantes').includes('clave')) db.exec('ALTER TABLE participantes ADD COLUMN clave TEXT');
// v13: sube cada vez que cambia o se restablece la contraseña; así se invalidan los ingresos anteriores del estudiante
if (!columnas('participantes').includes('clave_version')) db.exec('ALTER TABLE participantes ADD COLUMN clave_version INTEGER NOT NULL DEFAULT 0');
// v14: presencia por ronda, hora de cierre de cada ronda (margen para evaluar tarde) y desbloqueo manual del resultado.
// Una fila en presencias = el estudiante tenía la página abierta durante la ronda de ese expositor.
if (!columnas('participantes').includes('ronda_cerrada_en')) {
  db.exec(`
    ALTER TABLE participantes ADD COLUMN ronda_cerrada_en TEXT;
    ALTER TABLE participantes ADD COLUMN resultado_desbloqueado INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS presencias (
      participante_id INTEGER NOT NULL REFERENCES participantes(id) ON DELETE CASCADE,
      expositor_id INTEGER NOT NULL REFERENCES participantes(id) ON DELETE CASCADE,
      PRIMARY KEY (participante_id, expositor_id)
    ) WITHOUT ROWID;
  `);
  // Rondas anteriores a esta versión (sin registro de presencia): cuentan como si todos hubieran estado
  db.exec(`INSERT OR IGNORE INTO presencias (participante_id, expositor_id)
             SELECT o.id, x.id FROM participantes x JOIN participantes o ON o.sesion_id = x.sesion_id AND o.id <> x.id
              WHERE x.expuso_en IS NOT NULL`);
}
// v12: descriptor de cada nivel en cada criterio (d1 = No aceptable … d5 = Excelente)
for (const k of ['d1', 'd2', 'd3', 'd4', 'd5']) {
  if (!columnas('criterios').includes(k)) db.exec(`ALTER TABLE criterios ADD COLUMN ${k} TEXT NOT NULL DEFAULT ''`);
}
// v15: sesiones grupales. Solo agrega columnas; lo que ya existe queda individual y sin grupo.
if (!columnas('sesiones').includes('modalidad')) db.exec("ALTER TABLE sesiones ADD COLUMN modalidad TEXT NOT NULL DEFAULT 'individual'");
if (!columnas('sesiones').includes('formacion')) db.exec("ALTER TABLE sesiones ADD COLUMN formacion TEXT NOT NULL DEFAULT 'profesor'");
if (!columnas('sesiones').includes('calificacion_grupo')) db.exec("ALTER TABLE sesiones ADD COLUMN calificacion_grupo TEXT NOT NULL DEFAULT 'grupo'");
if (!columnas('sesiones').includes('max_grupo')) db.exec('ALTER TABLE sesiones ADD COLUMN max_grupo INTEGER NOT NULL DEFAULT 3');
if (!columnas('sesiones').includes('formacion_abierta')) db.exec('ALTER TABLE sesiones ADD COLUMN formacion_abierta INTEGER NOT NULL DEFAULT 1');
if (!columnas('participantes').includes('grupo')) db.exec('ALTER TABLE participantes ADD COLUMN grupo TEXT');
db.exec('CREATE INDEX IF NOT EXISTS participantes_sesion_grupo ON participantes(sesion_id, grupo)');
// v16: la ronda abierta de una sesión individual puede ser de varias personas a la vez (ronda improvisada)
db.exec(`CREATE TABLE IF NOT EXISTS ronda_actual (
  sesion_id INTEGER NOT NULL REFERENCES sesiones(id) ON DELETE CASCADE,
  participante_id INTEGER NOT NULL REFERENCES participantes(id) ON DELETE CASCADE,
  PRIMARY KEY (sesion_id, participante_id)
)`);
// v17: varios profesores. Cada sesión y cada rúbrica pertenecen a un profesor. El administrador general (rol 'admin')
// solo acepta, desactiva y restablece cuentas; no tiene sesiones. Quien solicita una cuenta queda 'pendiente'.
db.exec(`CREATE TABLE IF NOT EXISTS profesores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL DEFAULT '',
  correo TEXT NOT NULL UNIQUE COLLATE NOCASE,
  clave TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'profesor',
  estado TEXT NOT NULL DEFAULT 'pendiente',
  clave_version INTEGER NOT NULL DEFAULT 1,
  debe_cambiar INTEGER NOT NULL DEFAULT 0,
  tutorial_visto INTEGER NOT NULL DEFAULT 0,
  creado_en TEXT NOT NULL DEFAULT (datetime('now')),
  aprobado_en TEXT
)`);
db.exec('CREATE TABLE IF NOT EXISTS config (clave TEXT PRIMARY KEY, valor TEXT NOT NULL)');
if (!columnas('participantes').includes('novedades_visto')) db.exec('ALTER TABLE participantes ADD COLUMN novedades_visto INTEGER NOT NULL DEFAULT 0');
if (!columnas('profesores').includes('novedades_visto')) db.exec('ALTER TABLE profesores ADD COLUMN novedades_visto INTEGER NOT NULL DEFAULT 0');
if (!columnas('sesiones').includes('profesor_id')) db.exec('ALTER TABLE sesiones ADD COLUMN profesor_id INTEGER REFERENCES profesores(id)');
if (!columnas('rubricas').includes('profesor_id')) db.exec('ALTER TABLE rubricas ADD COLUMN profesor_id INTEGER REFERENCES profesores(id)');
db.exec('CREATE INDEX IF NOT EXISTS sesiones_profesor ON sesiones(profesor_id)');
// v18: Defensa y Autoevaluación. NULL en la rúbrica = instrumento desactivado. defensa_desde: las rondas cerradas
// antes de activar la Defensa no la exigen. tardia_abierta: permite enviar lo que falte aunque ya pasó el margen.
if (!columnas('criterios').includes('bloque')) db.exec("ALTER TABLE criterios ADD COLUMN bloque TEXT NOT NULL DEFAULT 'trabajo'");
if (!columnas('sesiones').includes('rubrica_defensa_id')) db.exec('ALTER TABLE sesiones ADD COLUMN rubrica_defensa_id INTEGER REFERENCES rubricas(id)');
if (!columnas('sesiones').includes('rubrica_autoeval_id')) db.exec('ALTER TABLE sesiones ADD COLUMN rubrica_autoeval_id INTEGER REFERENCES rubricas(id)');
if (!columnas('sesiones').includes('defensa_desde')) db.exec('ALTER TABLE sesiones ADD COLUMN defensa_desde TEXT');
if (!columnas('sesiones').includes('tardia_abierta')) db.exec('ALTER TABLE sesiones ADD COLUMN tardia_abierta INTEGER NOT NULL DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS defensa_evaluaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evaluador_id INTEGER NOT NULL REFERENCES participantes(id) ON DELETE CASCADE,
  evaluado_id INTEGER NOT NULL REFERENCES participantes(id) ON DELETE CASCADE,
  puntaje_total REAL NOT NULL,
  comentario TEXT NOT NULL DEFAULT '',
  creado_en TEXT NOT NULL DEFAULT (datetime('now')),
  actualizado_en TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (evaluador_id, evaluado_id),
  CHECK (evaluador_id <> evaluado_id)
);
CREATE TABLE IF NOT EXISTS defensa_criterios (
  evaluacion_id INTEGER NOT NULL REFERENCES defensa_evaluaciones(id) ON DELETE CASCADE,
  criterio_id INTEGER NOT NULL REFERENCES criterios(id) ON DELETE CASCADE,
  opcion INTEGER NOT NULL DEFAULT 5 CHECK (opcion BETWEEN 1 AND 5),
  puntos REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (evaluacion_id, criterio_id)
);
CREATE TABLE IF NOT EXISTS autoevaluaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participante_id INTEGER NOT NULL UNIQUE REFERENCES participantes(id) ON DELETE CASCADE,
  sesion_id INTEGER NOT NULL REFERENCES sesiones(id) ON DELETE CASCADE,
  rubrica_id INTEGER,
  puntaje_total REAL NOT NULL,
  comentario TEXT NOT NULL DEFAULT '',
  creado_en TEXT NOT NULL DEFAULT (datetime('now')),
  actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS autoevaluacion_criterios (
  autoevaluacion_id INTEGER NOT NULL REFERENCES autoevaluaciones(id) ON DELETE CASCADE,
  criterio_id INTEGER NOT NULL REFERENCES criterios(id) ON DELETE CASCADE,
  opcion INTEGER NOT NULL DEFAULT 5 CHECK (opcion BETWEEN 1 AND 5),
  puntos REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (autoevaluacion_id, criterio_id)
);
`);

// Heva (versión abierta): una cuenta por persona, con su correo, en la tabla `profesores`. La misma cuenta crea sesiones
// (panel) y se une a las de otros como estudiante: cada inscripción (fila de participantes) apunta a su cuenta.
// Las filas sin cuenta son las de una lista que subió el profesor y que nadie ha reclamado todavía.
if (!columnas('participantes').includes('cuenta_id')) db.exec('ALTER TABLE participantes ADD COLUMN cuenta_id INTEGER REFERENCES profesores(id)');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS participantes_sesion_cuenta ON participantes (sesion_id, cuenta_id) WHERE cuenta_id IS NOT NULL');
if (!columnas('profesores').includes('ultimo_ingreso')) db.exec('ALTER TABLE profesores ADD COLUMN ultimo_ingreso TEXT');
// Correo confirmado (las cuentas que ya existían cuentan como confirmadas) y aceptación de los términos
if (!columnas('profesores').includes('verificado')) {
  db.exec('ALTER TABLE profesores ADD COLUMN verificado INTEGER NOT NULL DEFAULT 0');
  db.exec('UPDATE profesores SET verificado = 1');
}
if (!columnas('profesores').includes('terminos_en')) db.exec('ALTER TABLE profesores ADD COLUMN terminos_en TEXT');
// Enlaces de un solo uso que se envían por correo (confirmar la cuenta, recuperar la contraseña).
// Se guarda el hash SHA-256 del token, nunca el token. `dato`: p. ej. el código de la sesión a la que iba.
db.exec(`CREATE TABLE IF NOT EXISTS tokens (
  hash TEXT PRIMARY KEY,
  cuenta_id INTEGER NOT NULL REFERENCES profesores(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  dato TEXT,
  expira_en TEXT NOT NULL,
  usado_en TEXT,
  creado_en TEXT NOT NULL DEFAULT (datetime('now'))
)`);
// Invitaciones por correo a una sesión: quién está invitado y cuándo se le envió
db.exec(`CREATE TABLE IF NOT EXISTS invitaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sesion_id INTEGER NOT NULL REFERENCES sesiones(id) ON DELETE CASCADE,
  correo TEXT NOT NULL COLLATE NOCASE,
  enviada_en TEXT,
  creado_en TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (sesion_id, correo)
)`);

// ---------- Datos iniciales ----------
// Puntos de cada nivel (peso × nivel / 4) en centésimas, sin que el redondeo descuadre el total de la rúbrica:
// con pesos como 2.5, cada nivel daría 0.625 → 0.63 y la suma de todos en "Bueno" pasaría de 75. En cada nivel se
// redondea hacia abajo y las centésimas que faltan van a los criterios con mayor resto (a igual resto, al primero).
function repartirPuntos(pesos) {
  const filas = pesos.map(() => []);
  REPARTO.forEach((f, nivel) => {
    const exactos = pesos.map((p) => p * f * 100);
    const base = exactos.map((x) => Math.floor(x + 1e-9));
    let faltan = Math.round(exactos.reduce((s, x) => s + x, 0)) - base.reduce((s, x) => s + x, 0);
    const orden = exactos.map((x, i) => ({ i, resto: x - base[i] })).sort((a, b) => b.resto - a.resto || a.i - b.i);
    for (const { i } of orden) { if (faltan <= 0) break; base[i] += 1; faltan -= 1; }
    base.forEach((c, i) => (filas[i][nivel] = c / 100));
  });
  return filas;
}
// Carga los criterios de un instrumento en una rúbrica (reemplaza los que tenga). Puntos de cada nivel = peso × nivel / 4.
function cargarRubrica(rubricaId, tipo) {
  const { lista } = instrumentoDe(tipo);
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM criterios WHERE rubrica_id = ?').run(rubricaId);
    db.prepare('UPDATE rubricas SET tipo = ? WHERE id = ?').run(tipo, rubricaId);
    const ins = db.prepare(
      `INSERT INTO criterios (rubrica_id, nombre, descripcion, puntos, p1, p2, p3, p4, p5, d1, d2, d3, d4, d5, orden, activo, bloque)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    );
    const puntos = repartirPuntos(lista.map((c) => c.peso));
    lista.forEach((c, i) => {
      const pts = puntos[i];
      ins.run(rubricaId, c.nombre, c.descripcion, c.peso, ...pts, ...c.d, i + 1, c.bloque || (tipo === 'defensa' ? 'defensa' : 'trabajo'));
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
const RG = rubricaGeneralId();
{
  // La general empieza con la rúbrica por defecto; si ya tiene criterios, no se toca
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM criterios WHERE rubrica_id = ?').get(RG);
  if (!n) cargarRubrica(RG, 'trabajo');
}
// Heva: una base nueva empieza sin sesiones; cada cuenta crea las suyas.
for (const s of db.prepare('SELECT id FROM sesiones WHERE codigo IS NULL').all()) {
  db.prepare('UPDATE sesiones SET codigo = ? WHERE id = ?').run(nuevoCodigo(), s.id);
}

function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Escritura exclusiva: dos estudiantes no pueden ocupar a la vez el último lugar de un grupo.
function txInmediata(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function errorDatos(mensaje) {
  const e = new Error(mensaje);
  e.codigo = 'DATOS';
  return e;
}

const nombreGrupoLimpio = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40);
const mismoNombre = (a, b) => String(a).localeCompare(String(b), 'es', { sensitivity: 'accent' }) === 0;

function modalidadDe(v) {
  return v === 'grupal' ? 'grupal' : 'individual';
}
function formacionDe(v) {
  return v === 'estudiantes' ? 'estudiantes' : 'profesor';
}
function calificacionDe(v) {
  return v === 'integrante' ? 'integrante' : 'grupo';
}
function maxGrupoDe(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 2 || n > 10) throw errorDatos('El máximo de integrantes debe ser un número de 2 a 10.');
  return n;
}

const ESCALA_SQL = ESCALA.map((t, i) => `WHEN ${i + 1} THEN '${t}'`).join(' ');

// Filtro opcional por sesión y por profesor (solo sus sesiones) sobre el alias de participantes indicado.
// El panel siempre pasa profesorId: así ninguna consulta mezcla datos de otro profesor.
const filtro = ({ sesionId, profesorId } = {}, alias = 'p') =>
  (sesionId ? ` AND ${alias}.sesion_id = ${Number(sesionId)}` : '') +
  (profesorId ? ` AND ${alias}.sesion_id IN (SELECT id FROM sesiones WHERE profesor_id = ${Number(profesorId)})` : '');

// Puntaje de unas selecciones { criterio_id: opcion 1..5 }; null si la rúbrica no tiene criterios o falta alguno
function calificar(rubricaId, selecciones) {
  const criterios = q.criteriosActivos(rubricaId);
  const elegidos = criterios.map((c) => ({ c, op: Number(selecciones[c.id]) }));
  if (!criterios.length || elegidos.some((x) => ![1, 2, 3, 4, 5].includes(x.op))) return null;
  const validos = elegidos.map(({ c, op }) => ({ id: c.id, op, pts: puntosDe(c)[op - 1] }));
  return { validos, total: redondear(validos.reduce((s, v) => s + v.pts, 0)) };
}

// Cuántos envíos (de los tres instrumentos) tiene una sesión: para avisar antes de cambiar o borrar
const ENVIOS_SQL = Object.values(INSTRUMENTOS)
  .map((i) => `(SELECT COUNT(*) FROM ${i.tabla} e JOIN participantes p ON p.id = e.${i.persona} WHERE p.sesion_id = s.id)`)
  .join(' + ');

const q = {
  rubricaGeneralId: () => RG,
  // Rúbrica general de un profesor para un instrumento: la crea con su contenido original si aún no tiene
  rubricaGeneralDe: (profesorId, tipo = 'trabajo') => {
    const { general } = instrumentoDe(tipo);
    const r = db.prepare('SELECT id FROM rubricas WHERE general = 1 AND profesor_id = ? AND tipo = ? ORDER BY id LIMIT 1').get(profesorId, tipo);
    if (r) return r.id;
    const id = Number(db.prepare('INSERT INTO rubricas (nombre, general, profesor_id, tipo) VALUES (?, 1, ?, ?)').run(general, profesorId, tipo).lastInsertRowid);
    cargarRubrica(id, tipo);
    return id;
  },

  // ---------- Sesiones ----------
  // profesorId: solo las sesiones de ese profesor
  sesiones: (profesorId) =>
    db.prepare(
      `SELECT s.*, r.nombre AS rubrica_nombre, r.general AS rubrica_general,
              (SELECT COUNT(*) FROM participantes p WHERE p.sesion_id = s.id) AS n_participantes,
              (SELECT COUNT(*) FROM evaluaciones e JOIN participantes p ON p.id = e.evaluado_id WHERE p.sesion_id = s.id) AS n_evaluaciones,
              ${ENVIOS_SQL} AS n_envios
         FROM sesiones s JOIN rubricas r ON r.id = s.rubrica_id
        ${profesorId ? `WHERE s.profesor_id = ${Number(profesorId)}` : ''}
        ORDER BY s.fecha DESC, s.id DESC`
    ).all(),
  sesion: (id) =>
    db.prepare(
      `SELECT s.*, r.nombre AS rubrica_nombre, r.general AS rubrica_general,
              (SELECT COUNT(*) FROM participantes p WHERE p.sesion_id = s.id) AS n_participantes,
              (SELECT COUNT(*) FROM evaluaciones e JOIN participantes p ON p.id = e.evaluado_id WHERE p.sesion_id = s.id) AS n_evaluaciones,
              ${ENVIOS_SQL} AS n_envios
         FROM sesiones s JOIN rubricas r ON r.id = s.rubrica_id WHERE s.id = ?`
    ).get(id),
  // Sesiones abiertas, para el selector del ingreso (por fecha)
  sesionesAbiertas: () => db.prepare('SELECT id, nombre, fecha, codigo, abierta, umbral FROM sesiones ORDER BY abierta DESC, fecha DESC, nombre').all(),
  crearSesion: (nombre, fecha, rubricaId, umbral = 80, opts = {}) => {
    const modalidad = modalidadDe(opts.modalidad);
    const formacion = formacionDe(opts.formacion);
    const calificacion = calificacionDe(opts.calificacion_grupo);
    const max = modalidad === 'grupal' ? maxGrupoDe(opts.max_grupo ?? 3) : 3;
    const defensa = opts.rubricaDefensaId ?? null;
    const id = Number(
      db.prepare(
        `INSERT INTO sesiones (nombre, fecha, rubrica_id, codigo, umbral, modo, modalidad, formacion, calificacion_grupo, max_grupo, formacion_abierta, profesor_id,
           rubrica_defensa_id, rubrica_autoeval_id, tardia_abierta)
         VALUES (?, ?, ?, ?, ?, 'turnos', ?, ?, ?, ?, 1, ?, ?, ?, ?)`
      ).run(nombre, fecha, rubricaId, nuevoCodigo(), umbral, modalidad, formacion, calificacion, max, opts.profesorId ?? null,
        defensa, opts.rubricaAutoevalId ?? null, opts.tardia_abierta ? 1 : 0).lastInsertRowid
    );
    if (defensa) db.prepare("UPDATE sesiones SET defensa_desde = datetime('now') WHERE id = ?").run(id);
    return id;
  },
  cambiarUmbral: (id, umbral) => db.prepare('UPDATE sesiones SET umbral = ? WHERE id = ?').run(umbral, id),
  actualizarSesion: (id, nombre, fecha, abierta) =>
    db.prepare('UPDATE sesiones SET nombre = ?, fecha = ?, abierta = ? WHERE id = ?').run(nombre, fecha, abierta ? 1 : 0, id),
  // Guarda nombre, fecha, estado y, si es grupal, quién forma los grupos, cómo se califica y el máximo.
  // Pasar a individual no borra la etiqueta de grupo de los participantes.
  guardarAjustesSesion: (id, datos) => {
    const actual = db.prepare('SELECT modalidad, formacion, calificacion_grupo, max_grupo FROM sesiones WHERE id = ?').get(id);
    if (!actual) throw errorDatos('La sesión no existe.');
    const modalidad = modalidadDe(datos.modalidad);
    const formacion = modalidad === 'grupal' ? formacionDe(datos.formacion) : formacionDe(actual.formacion);
    const calificacion = modalidad === 'grupal' ? calificacionDe(datos.calificacion_grupo) : calificacionDe(actual.calificacion_grupo);
    const max = modalidad === 'grupal' ? maxGrupoDe(datos.max_grupo) : actual.max_grupo || 3;
    // La ronda abierta se cierra con la modalidad anterior, para que se cierre a todos los que exponían
    if (modalidad !== actual.modalidad) q.cerrarRonda(id);
    db.prepare(
      `UPDATE sesiones SET nombre = ?, fecha = ?, abierta = ?, modalidad = ?, formacion = ?, calificacion_grupo = ?, max_grupo = ? WHERE id = ?`
    ).run(datos.nombre, datos.fecha, datos.abierta ? 1 : 0, modalidad, formacion, calificacion, max, id);
    if (datos.tardia_abierta !== undefined) db.prepare('UPDATE sesiones SET tardia_abierta = ? WHERE id = ?').run(datos.tardia_abierta ? 1 : 0, id);
  },
  borrarSesion: (id) =>
    tx(() => {
      const s = q.sesion(id);
      db.prepare('DELETE FROM participantes WHERE sesion_id = ?').run(id);
      db.prepare('DELETE FROM sesiones WHERE id = ?').run(id);
      if (s) for (const i of Object.values(INSTRUMENTOS)) if (s[i.columna]) q.borrarRubricaSiHuerfana(s[i.columna]);
    }),
  sesionPorCodigo: (codigo) => db.prepare('SELECT * FROM sesiones WHERE codigo = ?').get(String(codigo || '').toUpperCase()),
  regenerarCodigo: (id) => db.prepare('UPDATE sesiones SET codigo = ? WHERE id = ?').run(nuevoCodigo(), id),

  // ---------- Grupos: la etiqueta vive en cada participante ----------
  // Integrantes del grupo de esa persona en sesión grupal; si no hay grupo o la sesión es individual, solo ella.
  miembrosDe: (participanteId) => {
    const p = db.prepare(
      `SELECT p.id, p.nombre, p.sesion_id, p.grupo, p.expuso_en, s.modalidad
         FROM participantes p JOIN sesiones s ON s.id = p.sesion_id WHERE p.id = ?`
    ).get(participanteId);
    if (!p) return [];
    if (p.modalidad !== 'grupal' || !p.grupo) return [{ id: p.id, nombre: p.nombre, expuso_en: p.expuso_en }];
    return db
      .prepare('SELECT id, nombre, expuso_en FROM participantes WHERE sesion_id = ? AND grupo = ? ORDER BY nombre, id')
      .all(p.sesion_id, p.grupo);
  },
  // Un grupo queda fijo en cuanto expone alguno de sus integrantes: si cambiara después, las notas del grupo
  // llegarían a quien no expuso con él (o pisarían las suyas), o alguien tendría notas puestas a su propio grupo.
  grupoExpuso: (sesionId, nombre) =>
    !!db.prepare('SELECT 1 FROM participantes WHERE sesion_id = ? AND grupo = ? AND expuso_en IS NOT NULL LIMIT 1').get(sesionId, nombre),
  // [{ nombre, expuso, miembros: [{ id, nombre, expuso_en }] }], "Grupo 10" después de "Grupo 9"
  gruposDe: (sesionId) => {
    const filas = db.prepare('SELECT id, nombre, grupo, expuso_en FROM participantes WHERE sesion_id = ? AND grupo IS NOT NULL ORDER BY nombre, id').all(sesionId);
    const map = new Map();
    for (const f of filas) {
      if (!map.has(f.grupo)) map.set(f.grupo, []);
      map.get(f.grupo).push({ id: f.id, nombre: f.nombre, expuso_en: f.expuso_en });
    }
    return [...map.keys()]
      .sort((a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' }))
      .map((nombre) => ({ nombre, expuso: map.get(nombre).some((m) => m.expuso_en), miembros: map.get(nombre) }));
  },
  siguienteNombreGrupo: (sesionId) => {
    const usados = new Set(
      db.prepare('SELECT DISTINCT grupo FROM participantes WHERE sesion_id = ? AND grupo IS NOT NULL').all(sesionId).map((r) => r.grupo)
    );
    let n = 1;
    while (usados.has(`Grupo ${n}`)) n += 1;
    return `Grupo ${n}`;
  },
  sinGrupo: (sesionId) =>
    db.prepare('SELECT id, nombre, matricula, expuso_en FROM participantes WHERE sesion_id = ? AND grupo IS NULL ORDER BY nombre, id').all(sesionId),
  crearGrupo: (sesionId, ids) =>
    txInmediata(() => {
      const unicos = [...new Set((ids || []).map(Number))].filter(Boolean);
      if (!unicos.length) throw errorDatos('Elige al menos un estudiante.');
      const s = db.prepare('SELECT max_grupo FROM sesiones WHERE id = ?').get(sesionId);
      if (!s) throw errorDatos('La sesión no existe.');
      if (unicos.length > s.max_grupo) throw errorDatos(`Un grupo puede tener hasta ${s.max_grupo} integrantes.`);
      const buscar = db.prepare('SELECT id, grupo, sesion_id, nombre, expuso_en FROM participantes WHERE id = ?');
      for (const id of unicos) {
        const p = buscar.get(id);
        if (!p || p.sesion_id !== sesionId) throw errorDatos('Elige estudiantes de esta sesión.');
        if (p.grupo) throw errorDatos(`${p.nombre} ya está en un grupo.`);
        if (p.expuso_en) throw errorDatos(`${p.nombre} ya expuso y no puede cambiar de grupo.`);
      }
      const nombre = q.siguienteNombreGrupo(sesionId);
      const upd = db.prepare('UPDATE participantes SET grupo = ? WHERE id = ?');
      for (const id of unicos) upd.run(nombre, id);
      return nombre;
    }),
  ponerEnGrupo: (sesionId, participanteId, nombreGrupo) =>
    txInmediata(() => {
      const nombre = nombreGrupoLimpio(nombreGrupo);
      if (!nombre) throw errorDatos('Elige un grupo.');
      const p = db.prepare('SELECT id, sesion_id, grupo, nombre, expuso_en FROM participantes WHERE id = ?').get(participanteId);
      if (!p || p.sesion_id !== sesionId) throw errorDatos('Ese estudiante no está en esta sesión.');
      if (p.grupo) throw errorDatos(`${p.nombre} ya tiene grupo.`);
      if (p.expuso_en) throw errorDatos(`${p.nombre} ya expuso y no puede cambiar de grupo.`);
      const existe = db.prepare('SELECT COUNT(*) AS n FROM participantes WHERE sesion_id = ? AND grupo = ?').get(sesionId, nombre);
      if (!existe.n) throw errorDatos('Ese grupo no existe.');
      const s = db.prepare('SELECT max_grupo FROM sesiones WHERE id = ?').get(sesionId);
      if (existe.n >= s.max_grupo) throw errorDatos('Ese grupo ya está lleno.');
      if (q.grupoExpuso(sesionId, nombre)) throw errorDatos(`${nombre} ya expuso: no se puede agregar a nadie más.`);
      db.prepare('UPDATE participantes SET grupo = ? WHERE id = ?').run(nombre, participanteId);
    }),
  quitarDeGrupo: (sesionId, participanteId) => {
    const p = db.prepare('SELECT id, sesion_id, grupo, nombre, expuso_en FROM participantes WHERE id = ?').get(participanteId);
    if (!p || p.sesion_id !== sesionId) throw errorDatos('Ese estudiante no está en esta sesión.');
    if (!p.grupo) throw errorDatos('Ese estudiante no tiene grupo.');
    if (p.expuso_en) throw errorDatos(`${p.nombre} ya expuso y no puede cambiar de grupo.`);
    db.prepare('UPDATE participantes SET grupo = NULL WHERE id = ?').run(participanteId);
  },
  renombrarGrupo: (sesionId, actual, nuevo) => {
    const de = nombreGrupoLimpio(actual);
    const a = nombreGrupoLimpio(nuevo);
    if (!a) throw errorDatos('El nombre no puede quedar vacío.');
    const grupos = db.prepare('SELECT DISTINCT grupo FROM participantes WHERE sesion_id = ? AND grupo IS NOT NULL').all(sesionId);
    if (!grupos.some((g) => g.grupo === de)) throw errorDatos('Ese grupo no existe.');
    if (grupos.some((g) => mismoNombre(g.grupo, a) && g.grupo !== de)) throw errorDatos('Ya hay un grupo con ese nombre.');
    if (de !== a) db.prepare('UPDATE participantes SET grupo = ? WHERE sesion_id = ? AND grupo = ?').run(a, sesionId, de);
  },
  disolverGrupo: (sesionId, nombreGrupo) => {
    const nombre = nombreGrupoLimpio(nombreGrupo);
    if (q.grupoExpuso(sesionId, nombre)) throw errorDatos(`${nombre} ya expuso y no se puede disolver.`);
    const n = db.prepare('UPDATE participantes SET grupo = NULL WHERE sesion_id = ? AND grupo = ?').run(sesionId, nombre);
    if (!n.changes) throw errorDatos('Ese grupo no existe.');
  },
  formacionVentana: (sesionId, abierta) =>
    db.prepare('UPDATE sesiones SET formacion_abierta = ? WHERE id = ?').run(abierta ? 1 : 0, sesionId),

  // ---------- Rondas: el profesor abre la evaluación de quien expone ----------
  // Quienes exponen en la ronda abierta. En una sesión grupal es el grupo entero; en una individual, las personas
  // que el profesor eligió (una o varias: ronda improvisada, guardadas en ronda_actual). Vacío si no hay ronda abierta.
  miembrosRonda: (sesionId) => {
    const s = db.prepare('SELECT modalidad, expositor_id FROM sesiones WHERE id = ?').get(sesionId);
    if (!s || !s.expositor_id) return [];
    if (s.modalidad === 'grupal') return q.miembrosDe(s.expositor_id);
    const filas = db.prepare(
      `SELECT p.id, p.nombre, p.expuso_en FROM ronda_actual r JOIN participantes p ON p.id = r.participante_id
        WHERE r.sesion_id = ? ORDER BY p.nombre, p.id`
    ).all(sesionId);
    return filas.length ? filas : q.miembrosDe(s.expositor_id);
  },
  // quienes: un id o una lista de ids. En una sesión grupal se elige un grupo (basta un integrante); en una
  // individual se puede elegir a cuantas personas se quiera, hayan expuesto o no. Todas exponen a la vez.
  abrirRonda: (sesionId, quienes) =>
    tx(() => {
      const s = db.prepare('SELECT modalidad FROM sesiones WHERE id = ?').get(sesionId);
      if (!s) throw errorDatos('La sesión no existe.');
      const grupal = s.modalidad === 'grupal';
      const pedidos = [...new Set((Array.isArray(quienes) ? quienes : [quienes]).map(Number))].filter(Boolean);
      if (!pedidos.length) throw errorDatos('Elige a quien expone.');
      if (grupal && pedidos.length > 1) throw errorDatos('En una sesión grupal se elige un grupo por ronda.');
      const buscar = db.prepare('SELECT id, sesion_id FROM participantes WHERE id = ?');
      for (const id of pedidos) {
        const p = buscar.get(id);
        if (!p || p.sesion_id !== sesionId) throw errorDatos('Elige a quienes exponen entre los participantes de esta sesión.');
      }
      const primera = db.prepare('SELECT COUNT(expuso_en) AS n FROM participantes WHERE sesion_id = ?').get(sesionId).n === 0;
      const nuevos = grupal ? q.miembrosDe(pedidos[0]).map((m) => m.id) : pedidos;
      // Si había otra ronda abierta, se cierra para todos los que exponían (empieza su margen para evaluar tarde);
      // quien vuelve a ser elegido sigue en la ronda
      const cerrar = db.prepare("UPDATE participantes SET ronda_cerrada_en = datetime('now') WHERE id = ? AND sesion_id = ?");
      for (const m of q.miembrosRonda(sesionId)) if (!nuevos.includes(m.id)) cerrar.run(m.id, sesionId);
      db.prepare('DELETE FROM ronda_actual WHERE sesion_id = ?').run(sesionId);
      db.prepare('UPDATE sesiones SET expositor_id = ? WHERE id = ?').run(pedidos[0], sesionId);
      if (!grupal) {
        const guardar = db.prepare('INSERT INTO ronda_actual (sesion_id, participante_id) VALUES (?, ?)');
        for (const id of pedidos) guardar.run(sesionId, id);
      }
      const marcar = db.prepare("UPDATE participantes SET expuso_en = COALESCE(expuso_en, datetime('now')), ronda_cerrada_en = NULL WHERE id = ? AND sesion_id = ?");
      for (const id of nuevos) marcar.run(id, sesionId);
      if (primera) db.prepare('UPDATE sesiones SET formacion_abierta = 0 WHERE id = ?').run(sesionId);
    }),
  cerrarRonda: (sesionId) =>
    tx(() => {
      const cerrar = db.prepare("UPDATE participantes SET ronda_cerrada_en = datetime('now') WHERE id = ? AND sesion_id = ?");
      for (const m of q.miembrosRonda(sesionId)) cerrar.run(m.id, sesionId);
      db.prepare('DELETE FROM ronda_actual WHERE sesion_id = ?').run(sesionId);
      db.prepare('UPDATE sesiones SET expositor_id = NULL WHERE id = ?').run(sesionId);
    }),
  // Presencia: el estudiante tenía la página abierta durante la ronda de ese expositor
  marcarPresencia: (participanteId, expositorId) =>
    db.prepare('INSERT OR IGNORE INTO presencias (participante_id, expositor_id) VALUES (?, ?)').run(participanteId, expositorId),
  // Por cada compañero que ya expuso: si el estudiante estuvo presente, si lo evaluó y cuántos segundos
  // le quedan del margen para evaluar tarde (null si la ronda sigue abierta o el margen ya pasó)
  // En grupal, un compañero cuenta como "en ronda abierta" si pertenece al grupo que expone.
  // Nadie evalúa a su propio grupo: esas filas quedan fuera de la lista.
  rondasDe: (u, margenMin) => {
    const grupal = u.modalidad === 'grupal';
    const miGrupo = grupal ? u.grupo || null : null;
    const abierta = grupal
      ? `(p.id = s.expositor_id OR (p.grupo IS NOT NULL AND p.grupo = (SELECT grupo FROM participantes x WHERE x.id = s.expositor_id)))`
      : `(p.id = s.expositor_id OR p.id IN (SELECT participante_id FROM ronda_actual WHERE sesion_id = s.id))`;
    // Sin ronda abierta, expositor_id es NULL y la comparación da NULL: cuenta como no abierta
    const noAbierta = `NOT COALESCE(${abierta}, 0)`;
    return db
      .prepare(
        `SELECT p.id, p.nombre, p.grupo,
                (${abierta}) AS abierta,
                EXISTS (SELECT 1 FROM defensa_evaluaciones d WHERE d.evaluador_id = ? AND d.evaluado_id = p.id) AS evaluado_defensa,
                (s.rubrica_defensa_id IS NOT NULL AND (s.defensa_desde IS NULL OR COALESCE(${abierta}, 0)
                  OR COALESCE(p.ronda_cerrada_en, p.expuso_en) >= s.defensa_desde)) AS defensa_requerida,
                EXISTS (SELECT 1 FROM presencias pr WHERE pr.participante_id = ? AND pr.expositor_id = p.id) AS presente,
                EXISTS (SELECT 1 FROM evaluaciones e WHERE e.evaluador_id = ? AND e.evaluado_id = p.id) AS evaluado,
                CASE WHEN p.ronda_cerrada_en IS NOT NULL AND ${noAbierta}
                     THEN CAST(? * 60 - (julianday('now') - julianday(p.ronda_cerrada_en)) * 86400 AS INTEGER) END AS margen_seg
           FROM participantes p JOIN sesiones s ON s.id = p.sesion_id
          WHERE p.sesion_id = ? AND p.id <> ? AND p.expuso_en IS NOT NULL
            AND (? IS NULL OR p.grupo IS NULL OR p.grupo <> ?)
          ORDER BY p.expuso_en`
      )
      .all(u.id, u.id, u.id, Number(margenMin), u.sesion_id, u.id, miGrupo, miGrupo)
      .map((r) => ({ ...r, abierta: !!r.abierta, presente: !!r.presente, evaluado: !!r.evaluado, evaluado_defensa: !!r.evaluado_defensa, defensa_requerida: !!r.defensa_requerida, margen_seg: r.margen_seg != null && r.margen_seg > 0 ? r.margen_seg : null }));
  },
  porExponer: (u) => db.prepare('SELECT COUNT(*) AS n FROM participantes WHERE sesion_id = ? AND id <> ? AND expuso_en IS NULL').get(u.sesion_id, u.id).n,
  desbloquearResultado: (id, valor) => db.prepare('UPDATE participantes SET resultado_desbloqueado = ? WHERE id = ?').run(valor ? 1 : 0, id),
  // Quién expone ahora, quiénes ya evaluaron y quiénes faltan (sin contar a los que exponen)
  estadoRonda: (sesionId) => {
    const s = db.prepare('SELECT id, abierta, expositor_id, modalidad, calificacion_grupo, rubrica_defensa_id FROM sesiones WHERE id = ?').get(sesionId);
    if (!s) return null;
    const n = db.prepare('SELECT COUNT(*) AS n, COUNT(expuso_en) AS expusieron FROM participantes WHERE sesion_id = ?').get(sesionId);
    const sinGrupo = s.modalidad === 'grupal'
      ? db.prepare('SELECT COUNT(*) AS n FROM participantes WHERE sesion_id = ? AND grupo IS NULL').get(sesionId).n
      : 0;
    const ex = s.expositor_id
      ? db.prepare('SELECT id, nombre, matricula, grupo FROM participantes WHERE id = ? AND sesion_id = ?').get(s.expositor_id, sesionId)
      : null;
    const miembros = ex ? q.miembrosRonda(sesionId) : [];
    const idsMiembros = new Set(miembros.map((m) => m.id));
    const todos = db.prepare('SELECT id, nombre FROM participantes WHERE sesion_id = ? ORDER BY nombre, id').all(sesionId);
    const evaluadores = todos.filter((p) => !idsMiembros.has(p.id));
    // En una ronda improvisada (sesión individual con varios expositores) cada evaluador califica a cada uno por separado
    const porIntegrante = s.modalidad === 'grupal' ? s.calificacion_grupo === 'integrante' : true;
    const evaluaron = [];
    const faltan = [];
    if (ex && miembros.length) {
      const ph = miembros.map(() => '?').join(',');
      // Con Defensa activada, un compañero cuenta como evaluado solo si recibió los dos instrumentos
      const ids = miembros.map((m) => m.id);
      const evals = s.rubrica_defensa_id
        ? db.prepare(`SELECT e.evaluador_id, e.evaluado_id FROM evaluaciones e
              JOIN defensa_evaluaciones d ON d.evaluador_id = e.evaluador_id AND d.evaluado_id = e.evaluado_id
             WHERE e.evaluado_id IN (${ph})`).all(...ids)
        : db.prepare(`SELECT evaluador_id, evaluado_id FROM evaluaciones WHERE evaluado_id IN (${ph})`).all(...ids);
      const porEval = new Map();
      for (const e of evals) {
        if (!porEval.has(e.evaluador_id)) porEval.set(e.evaluador_id, new Set());
        porEval.get(e.evaluador_id).add(e.evaluado_id);
      }
      for (const ev of evaluadores) {
        const hechos = porEval.get(ev.id)?.size || 0;
        const completo = porIntegrante ? hechos >= miembros.length : hechos >= 1;
        const fila = { id: ev.id, nombre: ev.nombre, hechos, total: miembros.length };
        if (completo) evaluaron.push(fila);
        else faltan.push(fila);
      }
    }
    return {
      abierta: !!s.abierta,
      expositor: ex || null,
      grupo: s.modalidad === 'grupal' && ex && ex.grupo ? ex.grupo : null,
      miembros,
      multiple: s.modalidad !== 'grupal' && miembros.length > 1,
      evaluaron,
      faltan,
      porIntegrante,
      modalidad: s.modalidad,
      recibidas: ex ? evaluaron.length : 0,
      esperadas: ex ? evaluadores.length : Math.max(0, n.n - 1),
      participantes: n.n,
      expusieron: n.expusieron,
      sinGrupo,
      completa: !!ex && faltan.length === 0,
    };
  },
  // Etiqueta corta del estado de la ronda, para mostrar fuera y dentro de cada sesión.
  resumenRonda: (sesionId, margenMin = 0) => {
    const r = q.estadoRonda(sesionId);
    if (!r) return null;
    if (r.expositor) {
      const detalle = r.grupo || (r.multiple ? `${r.miembros.length} personas` : r.expositor.nombre);
      return { estado: 'abierta', texto: `Ronda abierta: ${detalle}`, detalle, margen_seg: null };
    }
    const cerrada = db.prepare('SELECT MAX(ronda_cerrada_en) AS fecha FROM participantes WHERE sesion_id = ? AND expuso_en IS NOT NULL').get(sesionId).fecha;
    if (!cerrada) return { estado: 'sin-ronda', texto: 'Sin ronda', detalle: 'Nadie ha expuesto todavía', margen_seg: null };
    const margenSeg = Math.ceil(Number(margenMin || 0) * 60 - (Date.now() - Date.parse(`${cerrada.replace(' ', 'T')}Z`)) / 1000);
    if (margenSeg > 0) {
      const detalle = `${Math.ceil(margenSeg / 60)} min de margen`;
      return { estado: 'cerrada', texto: `Ronda cerrada · ${detalle}`, detalle, margen_seg: margenSeg };
    }
    return { estado: 'cerrada', texto: 'Ronda cerrada', detalle: 'La última ronda terminó', margen_seg: null };
  },
  // Opciones del selector de ronda: grupos en orden natural y, al final, quien no tiene grupo.
  colaExposicion: (sesionId) => {
    const s = db.prepare('SELECT modalidad FROM sesiones WHERE id = ?').get(sesionId);
    const participantes = db.prepare(
      `SELECT id, nombre, matricula, grupo, expuso_en,
              (SELECT COUNT(*) FROM evaluaciones e WHERE e.evaluado_id = participantes.id) AS n_eval
         FROM participantes WHERE sesion_id = ? ORDER BY nombre, id`
    ).all(sesionId);
    if (!s || s.modalidad !== 'grupal') {
      return participantes.map((p) => ({
        id: p.id,
        etiqueta: p.nombre,
        matricula: p.matricula,
        detalle: p.expuso_en ? `${p.n_eval} evaluaciones` : '',
        expuesto: !!p.expuso_en,
        tipo: 'persona',
      }));
    }
    const items = [];
    for (const g of q.gruposDe(sesionId)) {
      const miembros = participantes.filter((p) => p.grupo === g.nombre);
      if (!miembros.length) continue;
      items.push({
        id: miembros[0].id,
        etiqueta: g.nombre,
        detalle: miembros.map((m) => m.nombre).join(', '),
        expuesto: miembros.every((m) => m.expuso_en),
        tipo: 'grupo',
      });
    }
    for (const p of participantes.filter((x) => !x.grupo)) {
      items.push({
        id: p.id,
        etiqueta: `Sin grupo: ${p.nombre}`,
        detalle: '',
        expuesto: !!p.expuso_en,
        tipo: 'persona',
      });
    }
    return items;
  },

  // ---------- Rúbricas ----------
  rubrica: (id) => db.prepare('SELECT * FROM rubricas WHERE id = ?').get(id),
  sesionesDeRubrica: (id) =>
    db.prepare('SELECT id, nombre FROM sesiones WHERE rubrica_id = ? OR rubrica_defensa_id = ? OR rubrica_autoeval_id = ? ORDER BY fecha DESC').all(id, id, id),
  copiarRubrica: (origenId, nombre, profesorId = null) =>
    tx(() => {
      const tipo = q.rubrica(origenId)?.tipo || 'trabajo';
      const id = Number(db.prepare('INSERT INTO rubricas (nombre, general, profesor_id, tipo) VALUES (?, 0, ?, ?)').run(nombre, profesorId, tipo).lastInsertRowid);
      db.prepare(
        `INSERT INTO criterios (rubrica_id, nombre, descripcion, puntos, p1, p2, p3, p4, p5, d1, d2, d3, d4, d5, orden, activo, bloque)
         SELECT ?, nombre, descripcion, puntos, p1, p2, p3, p4, p5, d1, d2, d3, d4, d5, orden, activo, bloque FROM criterios WHERE rubrica_id = ?`
      ).run(id, origenId);
      return id;
    }),
  usarRubrica: (sesionId, rubricaId) => db.prepare('UPDATE sesiones SET rubrica_id = ? WHERE id = ?').run(rubricaId, sesionId),
  // rubricaId null = "Ninguna". Al activar la Defensa se anota desde cuándo se exige.
  usarRubricaInstrumento: (sesionId, tipo, rubricaId) => {
    const { columna } = instrumentoDe(tipo);
    if (tipo === 'trabajo' && !rubricaId) throw errorDatos('El Trabajo no se puede desactivar.');
    if (tipo === 'defensa') {
      db.prepare(
        `UPDATE sesiones SET defensa_desde = CASE WHEN ? IS NULL THEN NULL WHEN rubrica_defensa_id IS NULL THEN datetime('now') ELSE defensa_desde END
          WHERE id = ?`
      ).run(rubricaId, sesionId);
    }
    db.prepare(`UPDATE sesiones SET ${columna} = ? WHERE id = ?`).run(rubricaId, sesionId);
  },
  borrarRubricaSiHuerfana: (id) => {
    const r = q.rubrica(id);
    if (!r || r.general) return;
    if (!q.sesionesDeRubrica(id).length) db.prepare('DELETE FROM rubricas WHERE id = ?').run(id);
  },

  // ---------- Criterios ----------
  criteriosActivos: (rubricaId) => db.prepare('SELECT * FROM criterios WHERE rubrica_id = ? AND activo = 1 ORDER BY orden, id').all(rubricaId),
  todosCriterios: (rubricaId) => db.prepare('SELECT * FROM criterios WHERE rubrica_id = ? ORDER BY activo DESC, orden, id').all(rubricaId),
  sumaActivos: (rubricaId) => db.prepare('SELECT COALESCE(SUM(puntos),0) AS s FROM criterios WHERE rubrica_id = ? AND activo = 1').get(rubricaId).s,
  guardarRubrica: (rubricaId, filas) =>
    tx(() => {
      const upd = db.prepare('UPDATE criterios SET nombre = ?, descripcion = ?, puntos = ?, p1 = ?, p2 = ?, p3 = ?, p4 = ?, p5 = ?, d1 = ?, d2 = ?, d3 = ?, d4 = ?, d5 = ?, orden = ?, activo = ?, bloque = COALESCE(?, bloque) WHERE id = ? AND rubrica_id = ?');
      const ins = db.prepare('INSERT INTO criterios (rubrica_id, nombre, descripcion, puntos, p1, p2, p3, p4, p5, d1, d2, d3, d4, d5, orden, activo, bloque) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const f of filas) {
        const a = f.activo ? 1 : 0;
        const [p1, p2, p3, p4, p5] = f.pts;
        const desc = (f.desc || []).concat(['', '', '', '', '']).slice(0, 5);
        if (f.id) upd.run(f.nombre, f.descripcion, p5, p1, p2, p3, p4, p5, ...desc, f.orden, a, f.bloque ?? null, f.id, rubricaId);
        else ins.run(rubricaId, f.nombre, f.descripcion, p5, p1, p2, p3, p4, p5, ...desc, f.orden, a, f.bloque ?? 'trabajo');
      }
    }),
  criterio: (id) => db.prepare('SELECT * FROM criterios WHERE id = ?').get(id),
  borrarCriterio: (id) => db.prepare('DELETE FROM criterios WHERE id = ?').run(id),

  // ---------- Participantes ----------
  participantePorId: (id) =>
    db.prepare(
      `SELECT p.*, s.nombre AS sesion_nombre, s.fecha AS sesion_fecha, s.abierta, s.rubrica_id, s.umbral, s.expositor_id,
              s.modalidad, s.formacion, s.calificacion_grupo, s.max_grupo, s.formacion_abierta,
              s.rubrica_defensa_id, s.rubrica_autoeval_id, s.tardia_abierta
         FROM participantes p JOIN sesiones s ON s.id = p.sesion_id WHERE p.id = ?`
    ).get(id),
  // Todas las inscripciones de una matrícula (puede estar en varias sesiones): abiertas y recientes primero
  inscripcionesDe: (matricula) =>
    db.prepare(
      `SELECT p.*, s.nombre AS sesion_nombre, s.abierta, s.fecha AS sesion_fecha
         FROM participantes p JOIN sesiones s ON s.id = p.sesion_id
        WHERE p.matricula = ? ORDER BY s.abierta DESC, s.fecha DESC, s.id DESC`
    ).all(matricula),
  // Inscripciones de una cuenta: abiertas y recientes primero
  inscripcionesDeCuenta: (cuentaId) =>
    db.prepare(
      `SELECT p.*, s.nombre AS sesion_nombre, s.abierta, s.fecha AS sesion_fecha
         FROM participantes p JOIN sesiones s ON s.id = p.sesion_id
        WHERE p.cuenta_id = ? ORDER BY s.abierta DESC, s.fecha DESC, s.id DESC`
    ).all(cuentaId),
  // Une una cuenta a una sesión (con el código). Si la lista del profesor ya tenía una fila sin cuenta con esa
  // matrícula, la reclama; si no, crea una nueva. Devuelve el id de la inscripción.
  // tope: máximo de participantes de la sesión (0 = sin tope). Devuelve -1 si habría que crear una fila y está llena.
  unirCuentaASesion: (sesionId, cuentaId, nombre, matricula, tope = 0) =>
    tx(() => {
      const ya = db.prepare('SELECT id FROM participantes WHERE sesion_id = ? AND cuenta_id = ?').get(sesionId, cuentaId);
      if (ya) return ya.id;
      const fila = db.prepare('SELECT id, cuenta_id FROM participantes WHERE sesion_id = ? AND matricula = ?').get(sesionId, matricula);
      if (fila && fila.cuenta_id == null) {
        db.prepare('UPDATE participantes SET cuenta_id = ? WHERE id = ?').run(cuentaId, fila.id);
        return fila.id;
      }
      if (fila) return null; // esa matrícula ya es de otra cuenta
      if (tope && db.prepare('SELECT COUNT(*) AS n FROM participantes WHERE sesion_id = ?').get(sesionId).n >= tope) return -1;
      return Number(db.prepare('INSERT INTO participantes (sesion_id, nombre, matricula, cuenta_id) VALUES (?, ?, ?, ?)').run(sesionId, nombre, matricula, cuentaId).lastInsertRowid);
    }),
  contarParticipantes: (sesionId) => db.prepare('SELECT COUNT(*) AS n FROM participantes WHERE sesion_id = ?').get(sesionId).n,
  // Invitaciones por correo; participante_id: si ese correo ya se unió a la sesión con su cuenta
  invitacionesDe: (sesionId) =>
    db.prepare(
      `SELECT i.*, (SELECT p.id FROM participantes p JOIN profesores c ON c.id = p.cuenta_id
                     WHERE p.sesion_id = i.sesion_id AND c.correo = i.correo) AS participante_id
         FROM invitaciones i WHERE i.sesion_id = ? ORDER BY i.creado_en DESC, i.id DESC`
    ).all(sesionId),
  correosUnidos: (sesionId) =>
    db.prepare('SELECT c.correo FROM participantes p JOIN profesores c ON c.id = p.cuenta_id WHERE p.sesion_id = ?').all(sesionId).map((x) => x.correo.toLowerCase()),
  crearInvitacion: (sesionId, correo) =>
    db.prepare('INSERT OR IGNORE INTO invitaciones (sesion_id, correo) VALUES (?, ?)').run(sesionId, correo).changes > 0,
  marcarInvitacionEnviada: (sesionId, correo) =>
    db.prepare("UPDATE invitaciones SET enviada_en = datetime('now') WHERE sesion_id = ? AND correo = ?").run(sesionId, correo),
  borrarInvitacion: (sesionId, id) => db.prepare('DELETE FROM invitaciones WHERE sesion_id = ? AND id = ?').run(sesionId, id),
  participanteEnSesion: (sesionId, matricula) =>
    db.prepare('SELECT * FROM participantes WHERE sesion_id = ? AND matricula = ?').get(sesionId, matricula),
  crearParticipante: (sesionId, nombre, matricula) =>
    Number(db.prepare('INSERT INTO participantes (sesion_id, nombre, matricula) VALUES (?, ?, ?)').run(sesionId, nombre, matricula).lastInsertRowid),
  actualizarParticipante: (id, nombre, matricula) =>
    db.prepare('UPDATE participantes SET nombre = ?, matricula = ? WHERE id = ?').run(nombre, matricula, id),
  // clave: hash "scrypt$…" o null para volver a la contraseña inicial (la matrícula)
  guardarClaveParticipante: (id, clave) => db.prepare('UPDATE participantes SET clave = ?, clave_version = clave_version + 1 WHERE id = ?').run(clave, id),
  // Olvidó su contraseña: se borra en todas sus sesiones (una matrícula tiene una sola) y se cierran sus ingresos abiertos
  borrarClaveMatricula: (matricula) =>
    db.prepare('UPDATE participantes SET clave = NULL, clave_version = clave_version + 1 WHERE matricula = ?').run(matricula),
  // Cambia la contraseña en todas las inscripciones de la matrícula que compartían la anterior
  cambiarClaveMatricula: (matricula, anterior, nueva) =>
    db.prepare('UPDATE participantes SET clave = ?, clave_version = clave_version + 1 WHERE matricula = ? AND clave = ?').run(nueva, matricula, anterior),
  marcarTutorialVisto: (id) => db.prepare('UPDATE participantes SET tutorial_visto = 1 WHERE id = ?').run(id),
  marcarNovedadesVisto: (cuentaId, version) => db.prepare('UPDATE participantes SET novedades_visto = MAX(novedades_visto, ?) WHERE cuenta_id = ?').run(version, cuentaId),
  leerConfig: (k) => db.prepare('SELECT valor FROM config WHERE clave = ?').get(k)?.valor ?? null,
  escribirConfig: (k, v) => db.prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').run(k, String(v)),
  marcarIngreso: (id) => db.prepare("UPDATE participantes SET ultimo_ingreso = datetime('now') WHERE id = ?").run(id),
  borrarParticipante: (id) =>
    tx(() => {
      // Si quien se borra abrió la ronda, la ronda se cierra
      db.prepare('DELETE FROM ronda_actual WHERE sesion_id IN (SELECT id FROM sesiones WHERE expositor_id = ?)').run(id);
      db.prepare('UPDATE sesiones SET expositor_id = NULL WHERE expositor_id = ?').run(id);
      db.prepare('DELETE FROM participantes WHERE id = ?').run(id);
    }),
  // Agrega varias filas {nombre, matricula} a la lista de una sesión. Las matrículas que ya están se actualizan
  // solo si se pide; si no, se informan como omitidas.
  importarLista: (sesionId, filas, actualizar) =>
    tx(() => {
      const r = { agregados: 0, actualizados: 0, sinCambios: 0 };
      const buscar = db.prepare('SELECT id, nombre FROM participantes WHERE sesion_id = ? AND matricula = ?');
      const ins = db.prepare('INSERT INTO participantes (sesion_id, nombre, matricula) VALUES (?, ?, ?)');
      const upd = db.prepare('UPDATE participantes SET nombre = ? WHERE id = ?');
      for (const f of filas) {
        const ya = buscar.get(sesionId, f.matricula);
        if (!ya) { ins.run(sesionId, f.nombre, f.matricula); r.agregados++; }
        else if (actualizar && ya.nombre !== f.nombre) { upd.run(f.nombre, ya.id); r.actualizados++; }
        else r.sinCambios++;
      }
      return r;
    }),

  // ---------- Evaluaciones ----------
  // tipo: 'trabajo' (por defecto) o 'defensa', las dos evaluaciones entre compañeros
  evaluacionDe: (evaluadorId, evaluadoId, tipo) =>
    db.prepare(`SELECT * FROM ${instrumentoDe(tipo).tabla} WHERE evaluador_id = ? AND evaluado_id = ?`).get(evaluadorId, evaluadoId),
  autoevalDe: (participanteId) => db.prepare('SELECT * FROM autoevaluaciones WHERE participante_id = ?').get(participanteId),
  // { criterio_id: opcion } de un envío
  seleccionesDe: (id, tipo) => {
    const i = instrumentoDe(tipo);
    return Object.fromEntries(db.prepare(`SELECT criterio_id, opcion FROM ${i.detalle} WHERE ${i.fk} = ?`).all(id).map((r) => [r.criterio_id, r.opcion]));
  },
  // selecciones: { criterio_id: opcion 1..5 }. evaluadoId puede ser un id o una lista (una nota igual para cada integrante).
  // Devuelve null si falta calificar algún criterio activo. Repetir la llamada actualiza, sin duplicar.
  guardarEvaluacion: (evaluadorId, evaluadoId, rubricaId, selecciones, comentario = '', tipo = 'trabajo') =>
    tx(() => {
      const i = instrumentoDe(tipo);
      const ids = [...new Set((Array.isArray(evaluadoId) ? evaluadoId : [evaluadoId]).map(Number))].filter((id) => id && id !== Number(evaluadorId));
      if (!ids.length) return null;
      const nota = calificar(rubricaId, selecciones);
      if (!nota) return null;
      const upd = db.prepare(`UPDATE ${i.tabla} SET puntaje_total = ?, comentario = ?, actualizado_en = datetime('now') WHERE id = ?`);
      const borrar = db.prepare(`DELETE FROM ${i.detalle} WHERE ${i.fk} = ?`);
      const crear = db.prepare(`INSERT INTO ${i.tabla} (evaluador_id, evaluado_id, puntaje_total, comentario) VALUES (?, ?, ?, ?)`);
      const ins = db.prepare(`INSERT INTO ${i.detalle} (${i.fk}, criterio_id, opcion, puntos) VALUES (?, ?, ?, ?)`);
      for (const id of ids) {
        const existente = q.evaluacionDe(evaluadorId, id, tipo);
        let evId;
        if (existente) {
          evId = existente.id;
          upd.run(nota.total, comentario, evId);
          borrar.run(evId);
        } else {
          evId = crear.run(evaluadorId, id, nota.total, comentario).lastInsertRowid;
        }
        nota.validos.forEach((v) => ins.run(evId, v.id, v.op, v.pts));
      }
      return nota.total;
    }),
  // La autoevaluación se envía una sola vez: null si ya existe o falta algún criterio
  guardarAutoevaluacion: (participanteId, rubricaId, selecciones, comentario = '') =>
    tx(() => {
      const p = q.participantePorId(participanteId);
      const nota = p && !q.autoevalDe(participanteId) ? calificar(rubricaId, selecciones) : null;
      if (!nota) return null;
      const id = db.prepare('INSERT INTO autoevaluaciones (participante_id, sesion_id, rubrica_id, puntaje_total, comentario) VALUES (?, ?, ?, ?, ?)')
        .run(participanteId, p.sesion_id, rubricaId, nota.total, comentario).lastInsertRowid;
      const ins = db.prepare('INSERT INTO autoevaluacion_criterios (autoevaluacion_id, criterio_id, opcion, puntos) VALUES (?, ?, ?, ?)');
      nota.validos.forEach((v) => ins.run(id, v.id, v.op, v.pts));
      return nota.total;
    }),
  borrarEvaluacion: (id, tipo) => db.prepare(`DELETE FROM ${instrumentoDe(tipo).tabla} WHERE id = ?`).run(id),
  // Profesor dueño de un envío (el de la sesión de quien lo recibió)
  profesorDeEvaluacion: (id, tipo) => {
    const i = instrumentoDe(tipo);
    return db.prepare(
      `SELECT s.profesor_id FROM ${i.tabla} e JOIN participantes p ON p.id = e.${i.persona} JOIN sesiones s ON s.id = p.sesion_id WHERE e.id = ?`
    ).get(id)?.profesor_id ?? null;
  },
  // Borra las evaluaciones y reinicia las rondas (nadie ha expuesto) de una sesión o de todas
  borrarEvaluaciones: (f = {}) =>
    tx(() => {
      db.exec(`DELETE FROM evaluaciones WHERE evaluado_id IN (SELECT p.id FROM participantes p WHERE 1=1 ${filtro(f)})`);
      db.exec(`DELETE FROM defensa_evaluaciones WHERE evaluado_id IN (SELECT p.id FROM participantes p WHERE 1=1 ${filtro(f)})`);
      db.exec(`DELETE FROM autoevaluaciones WHERE participante_id IN (SELECT p.id FROM participantes p WHERE 1=1 ${filtro(f)})`);
      db.exec(`DELETE FROM presencias WHERE expositor_id IN (SELECT p.id FROM participantes p WHERE 1=1 ${filtro(f)})`);
      db.exec(`UPDATE participantes SET expuso_en = NULL, ronda_cerrada_en = NULL WHERE 1=1 ${filtro(f, 'participantes')}`);
      const deSesion = (col) => (f.sesionId ? ` AND ${col} = ${Number(f.sesionId)}` : '') +
        (f.profesorId ? ` AND ${col} IN (SELECT id FROM sesiones WHERE profesor_id = ${Number(f.profesorId)})` : '');
      db.exec(`DELETE FROM ronda_actual WHERE 1=1 ${deSesion('sesion_id')}`);
      db.exec(`UPDATE sesiones SET expositor_id = NULL WHERE 1=1 ${deSesion('id')}`);
    }),
  // Observaciones que recibió alguien, sin datos del autor y en orden alfabético para no delatarlo
  comentariosDe: (id, tipo) =>
    db.prepare(`SELECT comentario FROM ${instrumentoDe(tipo).tabla} WHERE evaluado_id = ? AND comentario <> '' ORDER BY comentario`).all(id).map((r) => r.comentario),

  // Compañeros de la misma sesión, con lo que el visitante ya les dio
  listaParaEvaluador: (u) =>
    db.prepare(
      `SELECT p.id, p.nombre, p.expuso_en, p.grupo,
              (SELECT COUNT(*) FROM evaluaciones e WHERE e.evaluado_id = p.id) AS n_eval,
              (SELECT puntaje_total FROM evaluaciones e WHERE e.evaluado_id = p.id AND e.evaluador_id = ?) AS mi_puntaje,
              (SELECT puntaje_total FROM defensa_evaluaciones d WHERE d.evaluado_id = p.id AND d.evaluador_id = ?) AS mi_defensa
         FROM participantes p WHERE p.sesion_id = ? AND p.id <> ? ORDER BY p.nombre`
    ).all(u.id, u.id, u.sesion_id, u.id),

  resultados: (f = {}) =>
    db.prepare(
      `SELECT p.id, p.nombre, p.matricula, p.creado_en, p.ultimo_ingreso, p.sesion_id, p.expuso_en, p.grupo, (p.cuenta_id IS NOT NULL) AS clave_propia,
              s.nombre AS sesion_nombre, s.fecha AS sesion_fecha, s.umbral,
              COUNT(e.id) AS n_eval,
              ROUND(AVG(e.puntaje_total), 2) AS promedio,
              (SELECT COUNT(*) FROM evaluaciones h WHERE h.evaluador_id = p.id) AS hechas,
              (SELECT COUNT(*) FROM defensa_evaluaciones d WHERE d.evaluado_id = p.id) AS n_defensa,
              (SELECT ROUND(AVG(d.puntaje_total), 2) FROM defensa_evaluaciones d WHERE d.evaluado_id = p.id) AS promedio_defensa,
              (SELECT puntaje_total FROM autoevaluaciones a WHERE a.participante_id = p.id) AS autoeval,
              s.rubrica_defensa_id, s.rubrica_autoeval_id
         FROM participantes p
         JOIN sesiones s ON s.id = p.sesion_id
         LEFT JOIN evaluaciones e ON e.evaluado_id = p.id
        WHERE 1=1 ${filtro(f)}
        GROUP BY p.id
        ORDER BY ${f.orden === 'nombre' ? 'p.nombre' : 'promedio IS NULL, promedio DESC, p.nombre'}`
    ).all(),

  resultadoDe: (id, tipo) => {
    const i = instrumentoDe(tipo);
    return db.prepare(`SELECT COUNT(*) AS n_eval, ROUND(AVG(puntaje_total), 2) AS promedio FROM ${i.tabla} WHERE ${i.persona} = ?`).get(id);
  },

  desgloseDe: (id, rubricaId, tipo) => q.rendimientoCriterios(rubricaId, `AND p.id = ${Number(id)}`, tipo),

  // Por criterio activo: n calificaciones, puntos promedio, % del máximo y cuántas veces se eligió cada opción
  rendimientoCriterios: (rubricaId, where = '', tipo = 'trabajo') => {
    const i = instrumentoDe(tipo);
    const criterios = q.criteriosActivos(rubricaId);
    const filas = db.prepare(
      `SELECT ec.criterio_id, ec.opcion, COUNT(*) AS n, SUM(ec.puntos) AS pts
         FROM ${i.detalle} ec JOIN ${i.tabla} e ON e.id = ec.${i.fk}
         JOIN participantes p ON p.id = e.${i.persona}
        WHERE 1=1 ${where} GROUP BY ec.criterio_id, ec.opcion`
    ).all();
    return criterios.map((c) => {
      const conteo = [0, 0, 0, 0, 0];
      let n = 0, pts = 0;
      filas.filter((f) => f.criterio_id === c.id).forEach((f) => { conteo[f.opcion - 1] += f.n; n += f.n; pts += f.pts; });
      const promedio = n ? redondear(pts / n) : null;
      return {
        id: c.id, nombre: c.nombre, descripcion: c.descripcion, puntos: c.puntos, opciones: puntosDe(c),
        n, conteo, promedio, pct: n && c.puntos ? Math.round((pts / n / c.puntos) * 100) : 0,
        frecuente: n ? ESCALA[conteo.indexOf(Math.max(...conteo))] : null,
      };
    });
  },

  // Registro de evaluaciones; `persona` limita a las hechas o recibidas por alguien
  evaluaciones: (f = {}, persona, tipo = 'trabajo') => {
    const i = instrumentoDe(tipo);
    if (tipo === 'autoeval') return q.autoevaluaciones(f, persona);
    return db.prepare(
      `SELECT e.id, e.puntaje_total, e.comentario, e.creado_en, e.actualizado_en, e.evaluador_id, e.evaluado_id,
              (SELECT GROUP_CONCAT(ec.criterio_id || ':' || ec.opcion || ':' || ec.puntos) FROM ${i.detalle} ec WHERE ec.evaluacion_id = e.id) AS selecciones,
              (SELECT GROUP_CONCAT(c.nombre || ': ' || CASE ec.opcion ${ESCALA_SQL} END || ' (' || (ec.opcion - 1) || '), ' || printf('%g', ec.puntos) || ' pts', ' · ')
                 FROM ${i.detalle} ec JOIN criterios c ON c.id = ec.criterio_id
                WHERE ec.evaluacion_id = e.id ORDER BY c.orden) AS criterios,
              a.nombre AS evaluador, a.matricula AS evaluador_mat,
              b.nombre AS evaluado, b.matricula AS evaluado_mat,
              s.nombre AS sesion_nombre
         FROM ${i.tabla} e
         JOIN participantes a ON a.id = e.evaluador_id
         JOIN participantes b ON b.id = e.evaluado_id
         JOIN sesiones s ON s.id = b.sesion_id
        WHERE 1=1 ${filtro(f, 'b')}
          ${persona ? `AND (e.evaluador_id = ${Number(persona)} OR e.evaluado_id = ${Number(persona)})` : ''}
        ORDER BY e.actualizado_en DESC`
    ).all();
  },
  // Autoevaluaciones con la misma forma que `evaluaciones`: quien evalúa y quien es evaluado son la misma persona
  autoevaluaciones: (f = {}, persona) =>
    db.prepare(
      `SELECT e.id, e.puntaje_total, e.comentario, e.creado_en, e.actualizado_en, e.participante_id AS evaluador_id, e.participante_id AS evaluado_id,
              (SELECT GROUP_CONCAT(ec.criterio_id || ':' || ec.opcion || ':' || ec.puntos) FROM autoevaluacion_criterios ec WHERE ec.autoevaluacion_id = e.id) AS selecciones,
              (SELECT GROUP_CONCAT(c.nombre || ': ' || CASE ec.opcion ${ESCALA_SQL} END || ' (' || (ec.opcion - 1) || '), ' || printf('%g', ec.puntos) || ' pts', ' · ')
                 FROM autoevaluacion_criterios ec JOIN criterios c ON c.id = ec.criterio_id
                WHERE ec.autoevaluacion_id = e.id ORDER BY c.orden) AS criterios,
              b.nombre AS evaluador, b.matricula AS evaluador_mat, b.nombre AS evaluado, b.matricula AS evaluado_mat,
              s.nombre AS sesion_nombre
         FROM autoevaluaciones e
         JOIN participantes b ON b.id = e.participante_id
         JOIN sesiones s ON s.id = b.sesion_id
        WHERE 1=1 ${filtro(f, 'b')} ${persona ? `AND b.id = ${Number(persona)}` : ''}
        ORDER BY e.actualizado_en DESC`
    ).all(),

  // ---------- Estadística ----------
  // Una fila por evaluación y criterio de la sesión. En la autoevaluación, quien evalúa es el mismo participante.
  filasEstadistica: (sesionId, tipo = 'trabajo') => {
    const i = instrumentoDe(tipo);
    return db.prepare(
      `SELECT e.id AS evaluacion_id, ${tipo === 'autoeval' ? `e.${i.persona}` : 'e.evaluador_id'} AS evaluador_id, e.${i.persona} AS evaluado_id,
              e.${i.persona} AS participante_id, e.puntaje_total, e.actualizado_en,
              ec.criterio_id, ec.opcion, ec.puntos, c.nombre AS criterio, c.puntos AS puntos_max
         FROM ${i.tabla} e
         JOIN participantes p ON p.id = e.${i.persona}
         LEFT JOIN ${i.detalle} ec ON ec.${i.fk} = e.id
         LEFT JOIN criterios c ON c.id = ec.criterio_id
        WHERE p.sesion_id = ?
        ORDER BY e.id, c.orden, c.id`
    ).all(sesionId);
  },
  participantesEstadistica: (sesionId) =>
    db.prepare('SELECT id, nombre, matricula, grupo, expuso_en FROM participantes WHERE sesion_id = ? ORDER BY nombre, id').all(sesionId),

  // ---------- Dashboard ----------
  cumplimientoCriterios: (rubricaId, f = {}) => q.rendimientoCriterios(rubricaId, filtro(f)),
  evaluacionesPorDia: (f = {}) =>
    db.prepare(
      `SELECT date(e.creado_en) AS dia, COUNT(*) AS n
         FROM evaluaciones e JOIN participantes p ON p.id = e.evaluado_id
        WHERE 1=1 ${filtro(f)} GROUP BY dia ORDER BY dia`
    ).all(),
  conteos: (f = {}) =>
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM participantes p WHERE 1=1 ${filtro(f)}) AS participantes,
              (SELECT COUNT(*) FROM evaluaciones e JOIN participantes p ON p.id = e.evaluado_id WHERE 1=1 ${filtro(f)}) AS evaluaciones,
              (SELECT COUNT(DISTINCT e.evaluador_id) FROM evaluaciones e JOIN participantes p ON p.id = e.evaluado_id WHERE 1=1 ${filtro(f)}) AS evaluadores_activos`
    ).get(),
};

module.exports = { INSTRUMENTOS, filtro, db, q };
