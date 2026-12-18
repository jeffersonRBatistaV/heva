// v18: Trabajo, Defensa y Autoevaluación
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const ExcelJS = require('exceljs');

const raiz = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hev-instr-'));
const dbPath = path.join(dir, 'http.db');
process.env.DB_PATH = path.join(dir, 'unidad.db');
const { db, q } = require('../db');

const port = 44000 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
const ENV = {
  ...process.env, DB_PATH: dbPath, PORT: String(port), ADMIN_EMAIL: 'profe@test.local', ADMIN_PASSWORD: 'clave-test-123',
  SESSION_SECRET: 'secreto-de-prueba-largo', EXIGIR_CONFIRMACION: '0', TOPE_SESIONES_ABIERTAS: '0', TOPE_ESTUDIANTES: '0', EXIGIR_CAMBIO_CLAVE: '0', MARGEN_MINUTOS: '5',
};
const node = (codigo, env) => {
  const r = spawnSync(process.execPath, ['-e', codigo], { cwd: raiz, env });
  assert.equal(r.status, 0, r.stderr.toString());
};
const consultar = (ruta, sql, ...args) => {
  const d = new DatabaseSync(ruta, { readOnly: true });
  try { return d.prepare(sql).all(...args); } finally { d.close(); }
};
const sql = (texto, ...args) => consultar(dbPath, texto, ...args);

function cliente() {
  const jar = new Map();
  return {
    async fetch(ruta, opts = {}) {
      const headers = new Headers(opts.headers || {});
      const cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
      if (cookie) headers.set('cookie', cookie);
      const res = await fetch(base + ruta, { ...opts, headers, redirect: 'manual' });
      for (const c of res.headers.getSetCookie?.() || []) {
        const par = c.split(';')[0];
        const i = par.indexOf('=');
        if (i > 0) jar.set(par.slice(0, i), par.slice(i + 1));
      }
      return res;
    },
    post(ruta, datos = {}) {
      return this.fetch(ruta, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(datos) });
    },
    async texto(ruta) {
      let res = await this.fetch(ruta);
      for (let n = 5; n-- && res.status >= 300 && res.status < 400;) res = await this.fetch(res.headers.get('location'));
      assert.equal(res.status, 200, ruta);
      return res.text();
    },
  };
}

let servidor;
test.before(async () => {
  servidor = spawn(process.execPath, ['server.js'], { cwd: raiz, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let salida = '';
  servidor.stderr.on('data', (b) => { salida += b; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(salida || 'el servidor no arrancó')), 20000);
    servidor.stdout.on('data', (b) => { salida += b; if (salida.includes('Heteroevaluación')) { clearTimeout(t); resolve(); } });
    servidor.on('exit', () => { clearTimeout(t); reject(new Error(salida)); });
  });
});
test.after(() => servidor.kill());

const suma = (tipo, bloque) => {
  const prof = Number(db.prepare("INSERT INTO profesores (correo, clave) VALUES (?, 'x')").run(`${tipo}${bloque || ''}@t.local`).lastInsertRowid);
  return q.criteriosActivos(q.rubricaGeneralDe(prof, tipo)).filter((c) => !bloque || c.bloque === bloque).reduce((s, c) => s + c.puntos, 0);
};

test('las tres rúbricas generales suman 100 y la autoevaluación reparte 50 y 50', () => {
  for (const tipo of ['trabajo', 'defensa', 'autoeval']) assert.equal(suma(tipo), 100, tipo);
  assert.equal(suma('autoeval', 'trabajo'), 50);
  assert.equal(suma('autoeval', 'defensa'), 50);
});

test('en cada nivel la rúbrica suma exacto, aunque haya pesos como 2.5', () => {
  const prof = Number(db.prepare("INSERT INTO profesores (correo, clave) VALUES ('niveles@t.local', 'x')").run().lastInsertRowid);
  for (const tipo of ['trabajo', 'defensa', 'autoeval']) {
    const criterios = q.criteriosActivos(q.rubricaGeneralDe(prof, tipo));
    ['p1', 'p2', 'p3', 'p4', 'p5'].forEach((k, nivel) => {
      const total = Math.round(criterios.reduce((s, c) => s + c[k], 0) * 100) / 100;
      assert.equal(total, nivel * 25, `${tipo} ${k}`);
    });
  }
});

test('la migración activa los instrumentos solo en sesiones abiertas y no revive "Ninguna"', () => {
  const vieja = path.join(dir, 'vieja.db');
  const env = { ...ENV, DB_PATH: vieja };
  node("require('./auth')", env);
  // Estado anterior a v18: sin instrumentos y sin la marca
  const raw = new DatabaseSync(vieja);
  raw.exec(`
    UPDATE sesiones SET rubrica_defensa_id = NULL, rubrica_autoeval_id = NULL, defensa_desde = NULL;
    DELETE FROM config WHERE clave = 'v18_rubricas_sembradas';
    INSERT INTO sesiones (nombre, fecha, rubrica_id, codigo, abierta, profesor_id)
      SELECT 'Abierta', '2026-01-16', r.id, 'ABIER1', 1, p.id FROM rubricas r, profesores p WHERE r.general = 1 AND r.tipo = 'trabajo' AND p.rol = 'profesor' LIMIT 1;
    INSERT INTO sesiones (nombre, fecha, rubrica_id, codigo, abierta, profesor_id) SELECT 'Cerrada', '2026-01-15', rubrica_id, 'CERRA1', 0, profesor_id FROM sesiones LIMIT 1;
  `);
  raw.close();
  node("require('./auth')", env);
  const filas = consultar(vieja, 'SELECT abierta, rubrica_defensa_id AS d, rubrica_autoeval_id AS a, defensa_desde FROM sesiones ORDER BY abierta DESC');
  assert.ok(filas[0].d && filas[0].a && filas[0].defensa_desde);
  assert.deepEqual([filas[1].d, filas[1].a], [null, null]);
  const otra = new DatabaseSync(vieja);
  otra.exec('UPDATE sesiones SET rubrica_defensa_id = NULL');
  otra.close();
  node("require('./auth')", env);
  assert.ok(consultar(vieja, 'SELECT rubrica_defensa_id AS d FROM sesiones').every((s) => s.d === null));
});

test('las rondas cerradas antes de activar la Defensa no la exigen', () => {
  const prof = Number(db.prepare("INSERT INTO profesores (correo, clave) VALUES ('desde@t.local', 'x')").run().lastInsertRowid);
  const s = q.crearSesion('Ya empezada', '2026-11-25', q.rubricaGeneralDe(prof), 80, { profesorId: prof });
  const [ana, beto] = ['Ana', 'Beto'].map((n, i) => q.crearParticipante(s, n, `D${i}`));
  q.abrirRonda(s, ana);
  q.cerrarRonda(s);
  db.prepare("UPDATE participantes SET ronda_cerrada_en = datetime('now', '-1 day') WHERE id = ?").run(ana);
  q.usarRubricaInstrumento(s, 'defensa', q.rubricaGeneralDe(prof, 'defensa'));
  const vista = () => q.rondasDe(q.participantePorId(beto), 5)[0].defensa_requerida;
  assert.equal(vista(), false);
  q.abrirRonda(s, ana); // vuelve a exponer: ahora sí se exige
  assert.equal(vista(), true);
});

test('recorrido: dos evaluaciones por ronda, margen, evaluación tardía y autoevaluación', async () => {
  const profe = cliente();
  assert.equal((await profe.post('/entrar-admin', { correo: 'profe@test.local', clave: 'clave-test-123' })).status, 302);
  let res = await profe.post('/admin/sesiones', { nombre: 'Tres notas', fecha: '2026-11-25', rubrica: 'general', umbral: '80', modalidad: 'individual' });
  const ruta = res.headers.get('location');
  const sesionId = Number(ruta.split('/').pop());
  const sesion = () => sql('SELECT * FROM sesiones WHERE id = ?', sesionId)[0];
  assert.ok(sesion().rubrica_defensa_id && sesion().rubrica_autoeval_id, 'por defecto usa las tres generales');

  const gente = {};
  for (const [nombre, matricula] of [['Ana', 'IA1'], ['Beto', 'IB1'], ['Carla', 'IC1']]) {
    await profe.post(`${ruta}/participantes`, { nombre, matricula });
    const http = cliente();
    assert.equal((await http.post('/registro', { nombre, correo: `${matricula}@test.local`, clave: 'secreto12', repetir: 'secreto12', terminos: '1' })).status, 302);
    assert.equal((await http.post('/unirse', { codigo: sesion().codigo, matricula })).status, 302);
    const id = sql('SELECT id FROM participantes WHERE matricula = ?', matricula)[0].id;
    await http.post('/elegir-sesion', { sesion_id: sesionId });
    gente[nombre] = { http, id };
  }
  const { Ana, Beto, Carla } = gente;
  const opciones = (rubricaId, n) => Object.fromEntries(
    sql('SELECT id FROM criterios WHERE rubrica_id = ? AND activo = 1', rubricaId).map((c) => [`c_${c.id}`, n]));
  const enviar = (quien, a, tipo, n = 5) => quien.http.post(`/evaluar/${a.id}`,
    { instrumento: tipo, ...opciones(tipo === 'defensa' ? sesion().rubrica_defensa_id : sesion().rubrica_id, n) });
  const nota = (tabla, de, a) => sql(`SELECT puntaje_total AS p FROM ${tabla} WHERE evaluador_id = ? AND evaluado_id = ?`, de.id, a.id)[0]?.p;

  // Autoevaluarse antes de exponer no se puede
  assert.equal((await Ana.http.fetch('/autoevaluacion')).status, 302);

  await profe.post(`${ruta}/ronda`, { participantes: Ana.id });
  await Beto.http.fetch('/estado.json'); // Beto está presente; Carla no
  assert.match(await Beto.http.texto(`/evaluar/${Ana.id}`), /Expone ahora/);
  assert.match(await Beto.http.texto(`/evaluar/${Ana.id}`), /window\.UMBRAL = 80/, 'el Trabajo se compara con el mínimo');
  await enviar(Beto, Ana, 'trabajo', 4);
  assert.match(await Beto.http.texto(`/evaluar/${Ana.id}?instrumento=defensa`), /name="instrumento" value="defensa"/);
  assert.equal((await (await profe.fetch(`${ruta}/ronda.json`)).json()).recibidas, 0, 'falta la Defensa');
  await enviar(Beto, Ana, 'trabajo', 5);
  assert.equal(nota('evaluaciones', Beto, Ana), 100, 'con la ronda abierta se corrige');

  await profe.post(`${ruta}/ronda/cerrar`);
  await enviar(Beto, Ana, 'trabajo', 1);
  assert.equal(nota('evaluaciones', Beto, Ana), 100, 'cerrada la ronda no se cambia, ni en el margen');
  assert.match(await Beto.http.texto('/mi-resultado'), /Termina de evaluar/);
  const tardeDefensa = await Beto.http.texto(`/evaluar/${Ana.id}?instrumento=defensa`);
  assert.doesNotMatch(tardeDefensa, /Expone ahora/, 'su ronda ya se cerró');
  assert.match(tardeDefensa, /Su ronda ya se cerró/);
  await enviar(Beto, Ana, 'defensa', 4);
  assert.equal(nota('defensa_evaluaciones', Beto, Ana), 75, 'en el margen se envía lo que falta');

  await enviar(Carla, Ana, 'trabajo');
  assert.equal(nota('evaluaciones', Carla, Ana), undefined, 'ausente sin evaluación tardía');
  await profe.post(ruta, { nombre: 'Tres notas', fecha: '2026-11-25', abierta: '1', modalidad: 'individual', tardia_abierta: '1' });
  assert.match(await Carla.http.texto('/participantes'), /Evaluación tardía abierta/);
  await enviar(Carla, Ana, 'trabajo');
  await enviar(Carla, Ana, 'defensa');
  assert.equal(nota('defensa_evaluaciones', Carla, Ana), 100);
  await enviar(Carla, Ana, 'defensa', 1);
  assert.equal(nota('defensa_evaluaciones', Carla, Ana), 100);

  // Autoevaluación: una sola vez, aunque la sesión esté cerrada
  await profe.post(`${ruta}/estado`);
  const formAuto = await Ana.http.texto('/autoevaluacion');
  assert.match(formAuto, /Tu trabajo escrito[\s\S]*Tu defensa/);
  assert.doesNotMatch(formAuto, /window\.UMBRAL|class="umbral"/, 'la autoevaluación no tiene mínimo');
  const auto = (n) => Ana.http.post('/autoevaluacion', opciones(sesion().rubrica_autoeval_id, n));
  await auto(5);
  await auto(1);
  assert.deepEqual(sql('SELECT puntaje_total AS p FROM autoevaluaciones').map((x) => x.p), [100]);
  const w = new DatabaseSync(dbPath);
  w.prepare('UPDATE participantes SET resultado_desbloqueado = 1 WHERE id = ?').run(Ana.id);
  w.close();
  const resultadoAna = await Ana.http.texto('/mi-resultado');
  assert.match(resultadoAna, /2 compañeros te calificaron/);
  assert.doesNotMatch(resultadoAna, /1 compañero te calificaron/);

  // Panel y Excel
  assert.match(await profe.texto(`/admin/participante/${Ana.id}`), /Autoevaluación: 100/);
  assert.match(await profe.texto(`/admin/evaluaciones?sesion=${sesionId}&instrumento=defensa`), /Carla/);
  assert.match(await profe.texto(ruta), /name="rubrica_autoeval"/);
  assert.match(await profe.texto(`/admin/rubrica/${sesion().rubrica_autoeval_id}`), /name="bloque"/);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(Buffer.from(await (await profe.fetch(`/admin/exportar.xlsx?sesion=${sesionId}`)).arrayBuffer()));
  const hojas = libro.worksheets.map((w) => w.name);
  for (const h of ['Defensa', 'Autoevaluación', 'Por criterio (Defensa)', 'Rúbrica (Autoevaluación)']) assert.ok(hojas.includes(h), h);

  // Otro profesor no ve ni borra lo nuevo
  node("require('./auth').solicitarCuenta('Otro','otro@test.local','clave-test-123')", ENV);
  const otro = cliente();
  await otro.post('/entrar-admin', { correo: 'otro@test.local', clave: 'clave-test-123' });
  for (const [instrumento, tabla] of [['defensa', 'defensa_evaluaciones'], ['autoeval', 'autoevaluaciones']]) {
    const antes = sql(`SELECT id FROM ${tabla}`);
    await otro.post(`/admin/evaluacion/${antes[0].id}/borrar`, { instrumento });
    assert.equal(sql(`SELECT id FROM ${tabla}`).length, antes.length);
    assert.doesNotMatch(await otro.texto(`/admin/evaluaciones?sesion=${sesionId}&instrumento=${instrumento}`), /Carla/);
  }

  // Cambiar una rúbrica con envíos pide confirmación; borrar evaluaciones limpia los tres
  const anterior = sesion().rubrica_defensa_id;
  await profe.post(`${ruta}/rubrica`, { rubrica_defensa: 'ninguna' });
  assert.equal(sesion().rubrica_defensa_id, anterior);
  await profe.post('/admin/reiniciar-evaluaciones', { sesion: sesionId, confirmacion: 'BORRAR' });
  for (const t of ['evaluaciones', 'defensa_evaluaciones', 'autoevaluaciones']) assert.equal(sql(`SELECT * FROM ${t}`).length, 0, t);
  await profe.post(`${ruta}/rubrica`, { rubrica_defensa: 'ninguna' });
  assert.equal(sesion().rubrica_defensa_id, null);
});

test('en grupo, fuera de la ronda no se pisa lo que un integrante ya tenía', async () => {
  const profe = cliente();
  await profe.post('/entrar-admin', { correo: 'profe@test.local', clave: 'clave-test-123' });
  const res = await profe.post('/admin/sesiones', {
    nombre: 'Grupal', fecha: '2026-11-25', rubrica: 'general', umbral: '80', modalidad: 'grupal',
    formacion: 'profesor', calificacion_grupo: 'grupo', max_grupo: '3', rubrica_autoeval: 'ninguna',
  });
  const ruta = res.headers.get('location');
  const sesionId = Number(ruta.split('/').pop());
  const ids = [];
  const clientes = [];
  for (const matricula of ['GA1', 'GB1', 'GC1']) {
    await profe.post(`${ruta}/participantes`, { nombre: matricula, matricula });
    const http = cliente();
    await http.post('/registro', { nombre: matricula, correo: `${matricula}@test.local`, clave: 'secreto12', repetir: 'secreto12', terminos: '1' });
    await http.post('/unirse', { codigo: sql('SELECT codigo FROM sesiones WHERE id = ?', sesionId)[0].codigo, matricula });
    clientes.push(http);
    ids.push(sql('SELECT id FROM participantes WHERE matricula = ?', matricula)[0].id);
  }
  await profe.fetch(`${ruta}/grupos`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams([['integrantes', ids[0]], ['integrantes', ids[1]]]) });
  await profe.post(`${ruta}/ronda`, { participantes: ids[0] });
  const juez = clientes[2];
  await juez.fetch('/estado.json');
  const s = sql('SELECT * FROM sesiones WHERE id = ?', sesionId)[0];
  const opciones = (n) => Object.fromEntries(sql('SELECT id FROM criterios WHERE rubrica_id = ?', s.rubrica_defensa_id).map((c) => [`c_${c.id}`, n]));
  await juez.post(`/evaluar/${ids[0]}`, { instrumento: 'defensa', ...opciones(5) });
  const w = new DatabaseSync(dbPath);
  w.prepare('DELETE FROM defensa_evaluaciones WHERE evaluado_id = ?').run(ids[1]);
  w.close();
  await profe.post(`${ruta}/ronda/cerrar`);
  await juez.post(`/evaluar/${ids[1]}`, { instrumento: 'defensa', ...opciones(1) });
  const notas = sql('SELECT evaluado_id AS id, puntaje_total AS p FROM defensa_evaluaciones WHERE evaluado_id IN (?, ?) ORDER BY evaluado_id', ids[0], ids[1]);
  assert.deepEqual(notas.map((n) => n.p), [100, 0]);
});
