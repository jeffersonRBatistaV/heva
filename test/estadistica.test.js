// Pestaña Estadística: cálculos (contra valores de SciPy y de Shrout y Fleiss), análisis de una sesión y rutas
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const raiz = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hev-est-'));
const dbPath = path.join(dir, 'http.db');
process.env.DB_PATH = path.join(dir, 'unidad.db');
const { db, q } = require('../db');
const est = require('../estadistica');

const cerca = (a, b, tol = 1e-4, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≠ ${b}`);

test('descriptiva igual que R/Excel', () => {
  const x = [72, 85, 90, 64, 88, 79, 95, 70, 83, 77, 91];
  assert.equal(est.cuantil(x, 0.25), 74.5);
  assert.equal(est.mediana(x), 83);
  assert.equal(est.cuantil(x, 0.75), 89);
  cerca(est.desviacion(x), 9.778455);
  cerca(est.asimetria(x), -0.384256);
  cerca(est.mediaRecortada(x, 0.1), 81.666667);
  cerca(est.mediaRecortada(x), 82, 1e-9, 'al 20 %');
  const ic = est.icMedia(x);
  cerca(ic.inf, 74.7035, 1e-3);
  cerca(ic.sup, 87.8420, 1e-3);
  assert.equal(est.desviacion([5]), null);
});

test('t de Student, correlaciones e IC de Fisher', () => {
  cerca(est.tCritico(1), 12.7062);
  cerca(est.tCritico(4), 2.7764);
  cerca(est.tCritico(45), 2.0141, 1e-3);
  cerca(est.tCritico(100), 1.9840, 1e-3);
  const x = [72, 85, 90, 64, 88, 79, 95, 70, 83, 77, 91], y = [70, 80, 92, 60, 85, 85, 97, 68, 80, 80, 90];
  cerca(est.pearson(x, y), 0.953661);
  cerca(est.spearman(x, y), 0.933395);
  cerca(est.spearman([1, 2, 2, 3, 4, 4, 4, 5], [2, 1, 3, 3, 5, 4, 6, 6]), 0.900778, 1e-5, 'empates');
  const ic = est.icFisher(est.pearson(x, y), 11);
  cerca(ic.inf, 0.826750);
  cerca(ic.sup, 0.988206);
  assert.equal(est.pearson([1, 1, 1], [1, 2, 3]), null, 'sin varianza');
  assert.deepEqual(est.regresion([1, 2, 3], [2, 4, 6]), { pendiente: 2, intercepto: 0 });
});

test('ICC, Spearman-Brown y alfa de Cronbach', () => {
  // Shrout y Fleiss (1979), tabla 2: ICC(1,1) = .17 e ICC(1,4) = .44
  const sf = est.icc1([[9, 2, 5, 8], [6, 1, 3, 2], [8, 4, 6, 8], [7, 1, 2, 6], [10, 5, 6, 9], [6, 2, 4, 7]]);
  cerca(sf.icc, 0.1657, 1e-3);
  cerca(sf.icck, 0.4428, 1e-3);
  // Desbalanceado, comparado con el ANOVA de SciPy
  const d = est.icc1([[80, 85, 90], [60, 65], [70, 75, 72, 68], [95, 90, 92]]);
  cerca(d.F, 37.235214);
  cerca(d.n0, 2.944444);
  cerca(d.icc, 0.924848);
  cerca(d.icck, 0.973144);
  assert.equal(est.nivelIcc(0.4), 'pobre');
  assert.equal(est.nivelIcc(0.8), 'buena');
  cerca(est.confiabilidadCon(0.1657, 4), 0.4427, 1e-3);
  assert.equal(est.evaluadoresPara(0.2, 0.8), 16);
  assert.equal(est.evaluadoresPara(-0.1, 0.8), null);
  const M = [[4, 3, 5, 4], [2, 2, 3, 2], [5, 4, 5, 5], [3, 3, 2, 3], [4, 5, 4, 4], [1, 2, 2, 1]];
  cerca(est.cronbach(M), 0.943590);
  est.cronbachSin(M).forEach((a, i) => cerca(a, [0.890274, 0.961612, 0.948387, 0.890274][i]));
});

// Selecciones { criterio_id: opcion } que varían entre criterios (sin efecto halo), o todas iguales
const criteriosDe = (rubricaId) => q.criteriosActivos(rubricaId);
const niveles = (crits, base, igual = false) =>
  Object.fromEntries(crits.map((c, i) => [c.id, igual ? base : Math.max(1, Math.min(5, base - (i % 2)))]));

test('sesión individual: evaluador generoso, halo, favores mutuos y orden', () => {
  const prof = Number(db.prepare("INSERT INTO profesores (correo, clave) VALUES ('est@t.local', 'x')").run().lastInsertRowid);
  const rub = q.rubricaGeneralDe(prof);
  const s = q.crearSesion('Análisis', '2026-12-01', rub, 70, { profesorId: prof });
  const nombres = ['Ana', 'Beto', 'Carla', 'Dani', 'Eva', 'Fito', 'Gabo'];
  const ids = Object.fromEntries(nombres.map((n, i) => [n, q.crearParticipante(s, n, `MAT${i}`)]));
  const base = { Ana: 5, Beto: 4, Carla: 5, Dani: 3, Eva: 3, Fito: 4, Gabo: 4 };
  const crits = criteriosDe(rub);
  for (const de of nombres) {
    for (const a of nombres) {
      if (de === a) continue;
      let sel = niveles(crits, base[a]);
      if (de === 'Gabo') sel = niveles(crits, 5, true);
      if ((de === 'Dani' && a === 'Eva') || (de === 'Eva' && a === 'Dani')) sel = niveles(crits, 5, true);
      assert.ok(q.guardarEvaluacion(ids[de], ids[a], rub, sel) != null);
    }
  }
  nombres.forEach((n, i) => db.prepare('UPDATE participantes SET expuso_en = ? WHERE id = ?').run(`2026-12-01 10:0${i}:00`, ids[n]));

  const sesion = q.sesion(s);
  const a = est.analizarSesion({
    sesion, tipo: 'trabajo', participantes: q.participantesEstadistica(s), filas: q.filasEstadistica(s, 'trabajo'),
    criterios: crits, auto: null, criteriosAuto: [],
  });
  assert.equal(a.notas.notasIndividuales, 42);
  assert.equal(a.notas.descriptiva.n, 7);
  assert.ok(a.notas.icc && a.notas.icc.icc > 0);
  const gabo = a.evaluadores.filas.find((f) => f.nombre === 'Gabo');
  assert.ok(gabo.etiquetas.includes('generoso'), JSON.stringify(gabo));
  assert.ok(gabo.etiquetas.includes('halo'));
  assert.ok(!a.evaluadores.filas.find((f) => f.nombre === 'Ana').etiquetas.includes('halo'));
  assert.deepEqual(a.evaluadores.reciprocas.map((r) => [r.a, r.b].sort()), [['Dani', 'Eva']]);
  assert.equal(a.evaluadores.orden.n, 7);
  assert.equal(a.rubrica.k, crits.length);
  assert.equal(a.rubrica.n, 42);
  assert.ok(a.rubrica.alfa != null);

  // CSV anónimo: códigos, sin nombres ni matrículas, una fila por evaluación y criterio
  const csv = est.csvSesion({ sesion, participantes: q.participantesEstadistica(s), filas: { trabajo: q.filasEstadistica(s, 'trabajo') }, anonimo: true });
  const lineas = csv.trim().split('\r\n');
  assert.equal(lineas[0], 'sesion,instrumento,evaluacion,evaluador,evaluado,grupo,orden_exposicion,criterio,nivel,puntos,puntos_max,puntaje_total,fecha');
  assert.equal(lineas.length - 1, 42 * crits.length);
  for (const n of nombres) assert.ok(!csv.includes(n), n);
  assert.ok(!csv.includes('MAT'), 'sin matrículas');
  assert.match(lineas[1], /^Análisis,trabajo,1,E0[1-7],E0[1-7],,\d,/);
});

test('sesión grupal por grupo: cada evaluador cuenta una vez por grupo', () => {
  const prof = Number(db.prepare("INSERT INTO profesores (correo, clave) VALUES ('grupos@t.local', 'x')").run().lastInsertRowid);
  const rub = q.rubricaGeneralDe(prof);
  const s = q.crearSesion('Grupal', '2026-12-01', rub, 70, { profesorId: prof, modalidad: 'grupal', calificacion_grupo: 'grupo' });
  const p = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((n) => q.crearParticipante(s, n, `G${n}`));
  ['Alfa', 'Alfa', 'Beta', 'Beta', 'Gama', 'Gama'].forEach((g, i) => db.prepare('UPDATE participantes SET grupo = ? WHERE id = ?').run(g, p[i]));
  const crits = criteriosDe(rub);
  const grupos = [[p[0], p[1]], [p[2], p[3]], [p[4], p[5]]];
  grupos.forEach((g, gi) => grupos.forEach((otro, oi) => {
    if (gi === oi) return;
    for (const de of g) q.guardarEvaluacion(de, otro, rub, niveles(crits, 3 + oi));
  }));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM evaluaciones e JOIN participantes x ON x.id = e.evaluado_id WHERE x.sesion_id = ?').get(s).n, 24);
  const a = est.analizarSesion({
    sesion: q.sesion(s), tipo: 'trabajo', participantes: q.participantesEstadistica(s), filas: q.filasEstadistica(s, 'trabajo'),
    criterios: crits, auto: null, criteriosAuto: [],
  });
  assert.equal(a.porGrupo, true);
  assert.equal(a.notas.notasIndividuales, 12, '6 evaluadores × 2 grupos');
  assert.deepEqual(a.notas.filas.map((f) => [f.nombre, f.n]).sort(), [['Alfa', 4], ['Beta', 4], ['Gama', 4]]);
});

// ---------- Rutas ----------
const port = 45600 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
const ENV = {
  ...process.env, DB_PATH: dbPath, PORT: String(port), ADMIN_EMAIL: 'profe@test.local', ADMIN_PASSWORD: 'clave-test-123',
  SESSION_SECRET: 'secreto-de-prueba-largo', EXIGIR_CONFIRMACION: '0', TOPE_SESIONES_ABIERTAS: '0', TOPE_ESTUDIANTES: '0', EXIGIR_CAMBIO_CLAVE: '0',
};
const node = (codigo) => {
  const r = spawnSync(process.execPath, ['-e', codigo], { cwd: raiz, env: ENV });
  assert.equal(r.status, 0, r.stderr.toString());
};
const sql = (texto, ...args) => {
  const d = new DatabaseSync(dbPath, { readOnly: true });
  try { return d.prepare(texto).all(...args); } finally { d.close(); }
};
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

test('página y CSV de Estadística, aislados por profesor', async () => {
  const profe = cliente();
  assert.equal((await profe.post('/entrar-admin', { correo: 'profe@test.local', clave: 'clave-test-123' })).status, 302);
  const res = await profe.post('/admin/sesiones', { nombre: 'Datos', fecha: '2026-12-01', rubrica: 'general', umbral: '80', modalidad: 'individual' });
  const ruta = res.headers.get('location');
  const sesionId = Number(ruta.split('/').pop());

  // Sin evaluaciones la página lo dice
  let pagina = await (await profe.fetch(`/admin/estadistica?sesion=${sesionId}`)).text();
  assert.match(pagina, /Aún no hay evaluaciones de Trabajo/);

  for (const [nombre, matricula] of [['Ana Pérez', 'DAT01'], ['Beto Gil', 'DAT02'], ['Carla Ruiz', 'DAT03'], ['Dani Sosa', 'DAT04']]) {
    await profe.post(`${ruta}/participantes`, { nombre, matricula });
  }
  node(`const { q } = require('./db');
    const s = q.sesion(${sesionId});
    const ps = q.participantesEstadistica(s.id);
    const crits = q.criteriosActivos(s.rubrica_id);
    ps.forEach((de, i) => ps.forEach((a, j) => { if (de.id !== a.id) q.guardarEvaluacion(de.id, a.id, s.rubrica_id, Object.fromEntries(crits.map((c, k) => [c.id, 2 + ((i + j + k) % 4)]))); }));`);
  const nCrit = sql('SELECT COUNT(*) AS n FROM criterios WHERE rubrica_id = (SELECT rubrica_id FROM sesiones WHERE id = ?) AND activo = 1', sesionId)[0].n;

  pagina = await (await profe.fetch(`/admin/estadistica?sesion=${sesionId}`)).text();
  for (const t of ['ICC(1)', 'Qué tan segura es cada nota', 'Cada evaluador frente al consenso', 'α de Cronbach', 'data-chart="cajas"', 'Ana Pérez']) assert.ok(pagina.includes(t), t);

  const csvRes = await profe.fetch(`/admin/estadistica.csv?sesion=${sesionId}`);
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get('content-type'), /text\/csv/);
  const csv = await csvRes.text();
  const lineas = csv.replace(/^﻿/, '').trim().split('\r\n');
  assert.match(lineas[0], /^sesion,instrumento,evaluacion,evaluador,evaluador_matricula,evaluado,evaluado_matricula,/);
  assert.equal(lineas.length - 1, 12 * nCrit);
  assert.ok(csv.includes('Ana Pérez') && csv.includes('DAT01'));

  const anon = await (await profe.fetch(`/admin/estadistica.csv?sesion=${sesionId}&anonimo=1`)).text();
  for (const t of ['Ana', 'Beto', 'Carla', 'Dani', 'DAT0']) assert.ok(!anon.includes(t), t);
  assert.equal(anon.replace(/^﻿/, '').trim().split('\r\n').length - 1, 12 * nCrit);

  // Otro profesor no ve la sesión: la página pide elegir una y el CSV redirige
  node("require('./auth').solicitarCuenta('Otro','otro@test.local','clave-test-123')");
  const otro = cliente();
  await otro.post('/entrar-admin', { correo: 'otro@test.local', clave: 'clave-test-123' });
  const ajena = await (await otro.fetch(`/admin/estadistica?sesion=${sesionId}`)).text();
  assert.ok(!ajena.includes('Ana Pérez'));
  assert.match(ajena, /Elige una sesión/);
  const csvAjeno = await otro.fetch(`/admin/estadistica.csv?sesion=${sesionId}`);
  assert.equal(csvAjeno.status, 302);
});
