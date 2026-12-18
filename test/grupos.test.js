const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');

const raiz = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hev-'));
process.env.DB_PATH = path.join(dir, 'unit.db');
process.env.SESSION_SECRET = 'secreto-de-prueba-largo';
process.env.ADMIN_EMAIL = 'profe@test.local';
process.env.ADMIN_PASSWORD = 'clave-test-123';

const { q, db } = require('../db');

function selecciones(rubricaId, opcion = 5) {
  return Object.fromEntries(q.criteriosActivos(rubricaId).map((c) => [c.id, opcion]));
}

test('la migración v15 no toca sesiones ni evaluaciones ya guardadas', () => {
  const dbPath = path.join(dir, 'vieja.db');
  const raw = new DatabaseSync(dbPath);
  raw.exec(`
    CREATE TABLE rubricas (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, general INTEGER NOT NULL DEFAULT 0, creado_en TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE sesiones (
      id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, fecha TEXT NOT NULL,
      rubrica_id INTEGER NOT NULL, abierta INTEGER NOT NULL DEFAULT 1, codigo TEXT,
      umbral REAL NOT NULL DEFAULT 80, modo TEXT NOT NULL DEFAULT 'turnos', expositor_id INTEGER,
      creado_en TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE participantes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, sesion_id INTEGER NOT NULL, nombre TEXT NOT NULL,
      matricula TEXT NOT NULL COLLATE NOCASE, creado_en TEXT NOT NULL DEFAULT (datetime('now')),
      ultimo_ingreso TEXT, UNIQUE (sesion_id, matricula)
    );
    CREATE TABLE criterios (
      id INTEGER PRIMARY KEY AUTOINCREMENT, rubrica_id INTEGER NOT NULL, nombre TEXT NOT NULL DEFAULT '',
      descripcion TEXT NOT NULL DEFAULT '', puntos REAL NOT NULL, p1 REAL, p2 REAL, p3 REAL, p4 REAL, p5 REAL,
      d1 TEXT NOT NULL DEFAULT '', d2 TEXT NOT NULL DEFAULT '', d3 TEXT NOT NULL DEFAULT '', d4 TEXT NOT NULL DEFAULT '', d5 TEXT NOT NULL DEFAULT '',
      orden INTEGER NOT NULL DEFAULT 0, activo INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE evaluaciones (
      id INTEGER PRIMARY KEY AUTOINCREMENT, evaluador_id INTEGER NOT NULL, evaluado_id INTEGER NOT NULL,
      puntaje_total REAL NOT NULL, creado_en TEXT NOT NULL DEFAULT (datetime('now')),
      actualizado_en TEXT NOT NULL DEFAULT (datetime('now')), comentario TEXT NOT NULL DEFAULT '',
      UNIQUE (evaluador_id, evaluado_id)
    );
    CREATE TABLE evaluacion_criterios (
      evaluacion_id INTEGER NOT NULL, criterio_id INTEGER NOT NULL, opcion INTEGER NOT NULL DEFAULT 5,
      puntos REAL NOT NULL DEFAULT 0, PRIMARY KEY (evaluacion_id, criterio_id)
    );
    INSERT INTO rubricas (nombre, general) VALUES ('General', 1);
    INSERT INTO sesiones (nombre, fecha, rubrica_id, codigo) VALUES ('Defensa vieja', '2026-01-15', 1, 'VIEJA1');
    INSERT INTO participantes (sesion_id, nombre, matricula) VALUES (1, 'Ana Pérez', 'A001'), (1, 'Beto Ruiz', 'B001');
    INSERT INTO evaluaciones (evaluador_id, evaluado_id, puntaje_total) VALUES (2, 1, 88);
  `);
  raw.close();
  const corrida = spawnSync(process.execPath, ['-e', "require('./db.js')"], {
    cwd: raiz,
    env: { ...process.env, DB_PATH: dbPath },
  });
  assert.equal(corrida.status, 0, corrida.stderr.toString());
  const luego = new DatabaseSync(dbPath);
  const cols = luego.prepare('PRAGMA table_info(sesiones)').all().map((c) => c.name);
  assert.ok(cols.includes('modalidad'));
  assert.ok(cols.includes('formacion_abierta'));
  const s = luego.prepare('SELECT nombre, modalidad, formacion, calificacion_grupo, max_grupo FROM sesiones WHERE codigo = ?').get('VIEJA1');
  assert.equal(s.nombre, 'Defensa vieja');
  assert.equal(s.modalidad, 'individual');
  assert.equal(s.formacion, 'profesor');
  assert.equal(s.calificacion_grupo, 'grupo');
  assert.equal(s.max_grupo, 3);
  const ana = luego.prepare('SELECT nombre, grupo FROM participantes WHERE matricula = ?').get('A001');
  assert.equal(ana.nombre, 'Ana Pérez');
  assert.equal(ana.grupo, null);
  assert.equal(luego.prepare('SELECT puntaje_total FROM evaluaciones WHERE evaluado_id = 1').get().puntaje_total, 88);
  luego.close();
});

test('grupos, evaluaciones repetidas y estado de la ronda', () => {
  const rubrica = q.rubricaGeneralId();
  const sesion = q.crearSesion('Grupal', '2026-11-21', rubrica, 80, {
    modalidad: 'grupal', formacion: 'estudiantes', calificacion_grupo: 'grupo', max_grupo: 2,
  });
  assert.throws(
    () => q.crearSesion('Mala', '2026-11-21', rubrica, 80, { modalidad: 'grupal', max_grupo: 11 }),
    /2 a 10/
  );
  const ana = q.crearParticipante(sesion, 'Ana Pérez', 'GA1');
  const beto = q.crearParticipante(sesion, 'Beto Ruiz', 'GB1');
  const carla = q.crearParticipante(sesion, 'Carla Gómez', 'GC1');
  const dario = q.crearParticipante(sesion, 'Darío Solís', 'GD1');
  assert.deepEqual(q.miembrosDe(ana).map((m) => m.id), [ana]);

  assert.equal(q.crearGrupo(sesion, [ana, beto]), 'Grupo 1');
  assert.equal(q.miembrosDe(ana).length, 2);
  assert.equal(q.miembrosDe(beto).length, 2);
  assert.throws(() => q.crearGrupo(sesion, [carla, dario, ana]), /hasta 2/);
  assert.throws(() => q.ponerEnGrupo(sesion, carla, 'Grupo 1'), /lleno/);
  assert.equal(q.crearGrupo(sesion, [carla]), 'Grupo 2');
  assert.equal(q.siguienteNombreGrupo(sesion), 'Grupo 3');
  q.disolverGrupo(sesion, 'Grupo 2');
  assert.equal(q.participantePorId(carla).grupo, null);
  assert.equal(q.siguienteNombreGrupo(sesion), 'Grupo 2');
  q.quitarDeGrupo(sesion, beto);
  q.ponerEnGrupo(sesion, carla, 'Grupo 1');
  assert.throws(() => q.ponerEnGrupo(sesion, dario, 'Grupo 1'), /lleno/);
  q.quitarDeGrupo(sesion, carla);
  q.ponerEnGrupo(sesion, beto, 'Grupo 1');
  q.renombrarGrupo(sesion, 'Grupo 1', 'Equipo azul');
  assert.equal(q.participantePorId(ana).grupo, 'Equipo azul');
  assert.throws(() => q.renombrarGrupo(sesion, 'Equipo azul', '   '), /vacío/);
  const otro = q.crearGrupo(sesion, [carla]);
  assert.throws(() => q.renombrarGrupo(sesion, 'Equipo azul', otro), /Ya hay un grupo/);

  const sel = selecciones(rubrica, 5);
  const total = q.guardarEvaluacion(dario, [ana, beto, carla], rubrica, sel, 'Bien');
  assert.ok(total > 0);
  for (const id of [ana, beto, carla]) {
    const ev = q.evaluacionDe(dario, id);
    assert.equal(ev.puntaje_total, total);
    assert.equal(ev.comentario, 'Bien');
  }
  const antes = db.prepare('SELECT COUNT(*) AS n FROM evaluaciones WHERE evaluador_id = ?').get(dario).n;
  const otra = q.guardarEvaluacion(dario, [ana, beto, carla], rubrica, selecciones(rubrica, 4), 'Mejor');
  assert.notEqual(otra, total);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM evaluaciones WHERE evaluador_id = ?').get(dario).n, antes);
  assert.equal(q.evaluacionDe(dario, beto).puntaje_total, otra);

  q.borrarEvaluaciones({ sesionId: sesion });
  assert.equal(q.sesion(sesion).formacion_abierta, 1);
  assert.equal(q.resumenRonda(sesion, 5).estado, 'sin-ronda');
  q.abrirRonda(sesion, ana);
  assert.ok(q.participantePorId(ana).expuso_en);
  assert.ok(q.participantePorId(beto).expuso_en);
  assert.equal(q.participantePorId(carla).expuso_en, null);
  assert.equal(q.sesion(sesion).formacion_abierta, 0);
  assert.equal(q.resumenRonda(sesion, 5).texto, 'Ronda abierta: Equipo azul');

  const ronda = q.estadoRonda(sesion);
  assert.equal(ronda.grupo, 'Equipo azul');
  assert.equal(ronda.miembros.length, 2);
  assert.deepEqual(ronda.evaluaron.map((p) => p.id), []);
  assert.ok(ronda.faltan.some((p) => p.id === dario));
  assert.ok(ronda.faltan.some((p) => p.id === carla));
  assert.ok(!ronda.faltan.some((p) => p.id === ana || p.id === beto));
  q.guardarEvaluacion(dario, ana, rubrica, sel, '');
  const luego = q.estadoRonda(sesion);
  assert.deepEqual(luego.evaluaron.map((p) => p.id), [dario]);
  assert.ok(luego.faltan.every((p) => p.id !== dario));

  q.guardarAjustesSesion(sesion, {
    nombre: 'Grupal', fecha: '2026-11-21', abierta: true,
    modalidad: 'grupal', formacion: 'estudiantes', calificacion_grupo: 'integrante', max_grupo: 2,
  });
  const porPersona = q.estadoRonda(sesion);
  assert.equal(porPersona.porIntegrante, true);
  const darioFila = porPersona.faltan.find((p) => p.id === dario);
  assert.equal(darioFila.hechos, 1);
  assert.equal(darioFila.total, 2);
  q.guardarEvaluacion(dario, beto, rubrica, sel, '');
  assert.ok(q.estadoRonda(sesion).evaluaron.some((p) => p.id === dario));

  const lista = q.listaParaEvaluador(q.participantePorId(dario));
  assert.ok(lista.every((p) => 'grupo' in p));
  const resultados = q.resultados({ sesionId: sesion });
  assert.ok(resultados.every((p) => 'grupo' in p));
  q.cerrarRonda(sesion);
  const cerrada = q.resumenRonda(sesion, 5);
  assert.equal(cerrada.estado, 'cerrada');
  assert.match(cerrada.texto, /^Ronda cerrada( · \d+ min de margen)?$/);
});

test('en sesión individual se ignoran los grupos guardados', () => {
  const rubrica = q.rubricaGeneralId();
  const sesion = q.crearSesion('Mixta', '2026-11-22', rubrica, 80, {
    modalidad: 'grupal', formacion: 'profesor', calificacion_grupo: 'grupo', max_grupo: 3,
  });
  const ana = q.crearParticipante(sesion, 'Ana Pérez', 'IA1');
  const beto = q.crearParticipante(sesion, 'Beto Ruiz', 'IB1');
  const carla = q.crearParticipante(sesion, 'Carla Gómez', 'IC1');
  q.crearGrupo(sesion, [ana, beto]);
  q.guardarAjustesSesion(sesion, {
    nombre: 'Mixta', fecha: '2026-11-22', abierta: true, modalidad: 'individual',
  });
  assert.equal(q.participantePorId(ana).grupo, 'Grupo 1');
  q.abrirRonda(sesion, ana);
  assert.ok(q.participantePorId(ana).expuso_en);
  assert.equal(q.participantePorId(beto).expuso_en, null);
  assert.equal(q.estadoRonda(sesion).grupo, null);
  const betoU = q.participantePorId(beto);
  const rondas = q.rondasDe(betoU, 15);
  assert.ok(rondas.some((r) => r.id === ana));
  assert.equal(q.miembrosDe(ana).length, 1);
  assert.equal(q.miembrosDe(ana)[0].id, ana);
});

test('nadie entra a un grupo que ya expuso, ni quien lo evaluó ni quien no', () => {
  const rubrica = q.rubricaGeneralId();
  const sel = selecciones(rubrica, 5);
  const sesion = q.crearSesion('Nota grupal', '2026-11-23', rubrica, 80, {
    modalidad: 'grupal', formacion: 'profesor', calificacion_grupo: 'grupo', max_grupo: 3,
  });
  const elena = q.crearParticipante(sesion, 'Elena Vega', 'NE1');
  const fabio = q.crearParticipante(sesion, 'Fabio Núñez', 'NF1');
  const gina = q.crearParticipante(sesion, 'Gina Ortiz', 'NG1');
  const hugo = q.crearParticipante(sesion, 'Hugo Paz', 'NH1');
  q.crearGrupo(sesion, [elena, fabio]);
  q.abrirRonda(sesion, elena);
  q.guardarEvaluacion(gina, [elena, fabio], rubrica, sel, '');
  q.formacionVentana(sesion, true);
  assert.throws(() => q.ponerEnGrupo(sesion, hugo, 'Grupo 1'), /ya expuso/);
  assert.throws(() => q.ponerEnGrupo(sesion, gina, 'Grupo 1'), /ya expuso/);
  // Los que no han expuesto sí se mueven
  assert.equal(q.crearGrupo(sesion, [hugo]), 'Grupo 2');
  q.ponerEnGrupo(sesion, gina, 'Grupo 2');
  q.quitarDeGrupo(sesion, gina);
  // Al vaciar las evaluaciones nadie ha expuesto y los grupos se desbloquean
  q.cerrarRonda(sesion);
  q.borrarEvaluaciones({ sesionId: sesion });
  q.ponerEnGrupo(sesion, gina, 'Grupo 1');
  assert.equal(q.participantePorId(gina).grupo, 'Grupo 1');
});

test('quien ya expuso no cambia de grupo', () => {
  const rubrica = q.rubricaGeneralId();
  const sel = selecciones(rubrica, 5);
  const sesion = q.crearSesion('Bloqueo', '2026-11-24', rubrica, 80, {
    modalidad: 'grupal', formacion: 'estudiantes', calificacion_grupo: 'grupo', max_grupo: 3,
  });
  const ana = q.crearParticipante(sesion, 'Ana Pérez', 'BA1');
  const beto = q.crearParticipante(sesion, 'Beto Ruiz', 'BB1');
  const gina = q.crearParticipante(sesion, 'Gina Ortiz', 'BG1');
  q.crearGrupo(sesion, [ana, beto]);
  q.formacionVentana(sesion, true);
  q.abrirRonda(sesion, ana);
  q.guardarEvaluacion(gina, ana, rubrica, sel, '');
  q.formacionVentana(sesion, true);
  assert.throws(() => q.quitarDeGrupo(sesion, beto), /ya expuso/);
  assert.throws(() => q.disolverGrupo(sesion, 'Grupo 1'), /ya expuso/);
  q.renombrarGrupo(sesion, 'Grupo 1', 'Equipo azul');
  assert.deepEqual(q.miembrosDe(ana).map((m) => m.id), [ana, beto]);
  // Quien expuso solo tampoco entra después a un grupo, nuevo o existente
  const hugo = q.crearParticipante(sesion, 'Hugo Paz', 'BH1');
  const grupoDeGina = q.crearGrupo(sesion, [gina]);
  q.abrirRonda(sesion, hugo);
  q.guardarEvaluacion(gina, hugo, rubrica, sel, '');
  assert.throws(() => q.ponerEnGrupo(sesion, hugo, grupoDeGina), /ya expuso/);
  q.disolverGrupo(sesion, grupoDeGina);
  assert.throws(() => q.crearGrupo(sesion, [gina, hugo]), /ya expuso/);
  assert.equal(q.participantePorId(gina).grupo, null);
});

test('al cerrar la ronda queda el margen para evaluar tarde', () => {
  const rubrica = q.rubricaGeneralId();
  for (const [modalidad, i] of [['individual', 0], ['grupal', 1]]) {
    const sesion = q.crearSesion(`Margen ${modalidad}`, '2026-11-24', rubrica, 80, { modalidad, max_grupo: 3 });
    const ana = q.crearParticipante(sesion, 'Ana Pérez', `MA${i}`);
    const beto = q.crearParticipante(sesion, 'Beto Ruiz', `MB${i}`);
    const gina = q.crearParticipante(sesion, 'Gina Ortiz', `MG${i}`);
    const hugo = q.crearParticipante(sesion, 'Hugo Paz', `MH${i}`);
    if (modalidad === 'grupal') q.crearGrupo(sesion, [ana, beto]);
    const ronda = () => q.rondasDe(q.participantePorId(gina), 15).find((r) => r.id === ana);
    q.abrirRonda(sesion, ana);
    assert.equal(ronda().abierta, true);
    assert.equal(ronda().margen_seg, null);
    // Sin ninguna ronda abierta
    q.cerrarRonda(sesion);
    assert.equal(ronda().abierta, false);
    assert.ok(ronda().margen_seg > 0, `${modalidad}: margen sin ronda abierta`);
    // Con la ronda de alguien sin grupo abierta
    q.abrirRonda(sesion, hugo);
    assert.ok(ronda().margen_seg > 0, `${modalidad}: margen con otra ronda abierta`);
  }
});

test('cambiar la modalidad cierra la ronda de todo el grupo', () => {
  const rubrica = q.rubricaGeneralId();
  const sesion = q.crearSesion('Cambio', '2026-11-24', rubrica, 80, { modalidad: 'grupal', max_grupo: 3 });
  const ana = q.crearParticipante(sesion, 'Ana Pérez', 'CA1');
  const beto = q.crearParticipante(sesion, 'Beto Ruiz', 'CB1');
  q.crearGrupo(sesion, [ana, beto]);
  const ajustes = { nombre: 'Cambio', fecha: '2026-11-24', abierta: true };
  q.abrirRonda(sesion, ana);
  // Un valor inválido no cambia nada; guardar sin cambiar la modalidad no cierra la ronda
  assert.throws(() => q.guardarAjustesSesion(sesion, { ...ajustes, modalidad: 'grupal', max_grupo: 11 }), /2 a 10/);
  q.guardarAjustesSesion(sesion, { ...ajustes, modalidad: 'grupal', max_grupo: 3 });
  assert.equal(q.sesion(sesion).expositor_id, ana);
  q.guardarAjustesSesion(sesion, { ...ajustes, modalidad: 'individual' });
  assert.equal(q.sesion(sesion).expositor_id, null);
  assert.ok(q.participantePorId(ana).ronda_cerrada_en);
  assert.ok(q.participantePorId(beto).ronda_cerrada_en);
  // Y al revés: los del grupo que no han expuesto no heredan la ronda individual
  const carla = q.crearParticipante(sesion, 'Carla Gómez', 'CC1');
  q.abrirRonda(sesion, carla);
  q.guardarAjustesSesion(sesion, { ...ajustes, modalidad: 'grupal', max_grupo: 3 });
  assert.equal(q.sesion(sesion).expositor_id, null);
  assert.ok(q.participantePorId(carla).ronda_cerrada_en);
});

function cliente() {
  const jar = new Map();
  return {
    async fetch(url, opts = {}) {
      const headers = new Headers(opts.headers || {});
      const cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
      if (cookie) headers.set('cookie', cookie);
      const res = await fetch(url, { ...opts, headers, redirect: 'manual' });
      for (const c of res.headers.getSetCookie?.() || []) {
        const par = c.split(';')[0];
        const i = par.indexOf('=');
        if (i > 0) jar.set(par.slice(0, i), par.slice(i + 1));
      }
      return res;
    },
  };
}

async function seguir(http, res, n = 5) {
  let actual = res;
  while (n-- && actual.status >= 300 && actual.status < 400) {
    const loc = actual.headers.get('location');
    if (!loc) break;
    actual = await http.fetch(new URL(loc, actual.url || 'http://127.0.0.1'));
  }
  return actual;
}

function formulario(obj) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) v.forEach((x) => body.append(k, x));
    else body.set(k, v);
  }
  return body;
}

test('recorrido HTTP: grupos, ronda y evaluación', async () => {
  const dbPath = path.join(dir, 'http.db');
  const port = 36000 + Math.floor(Math.random() * 2000);
  const servidor = spawn(process.execPath, ['server.js'], {
    cwd: raiz,
    env: {
      ...process.env,
      DB_PATH: dbPath,
      PORT: String(port),
      ADMIN_EMAIL: 'profe@test.local',
      ADMIN_PASSWORD: 'clave-test-123',
      SESSION_SECRET: 'secreto-de-prueba-largo', EXIGIR_CONFIRMACION: '0', TOPE_SESIONES_ABIERTAS: '0', TOPE_ESTUDIANTES: '0', EXIGIR_CONFIRMACION: '0', TOPE_SESIONES_ABIERTAS: '0', TOPE_ESTUDIANTES: '0',
      EXIGIR_CAMBIO_CLAVE: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let salida = '';
  servidor.stdout.on('data', (b) => { salida += b; });
  servidor.stderr.on('data', (b) => { salida += b; });
  const base = `http://127.0.0.1:${port}`;
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(salida || 'el servidor no arrancó')), 20000);
      servidor.stdout.on('data', () => {
        if (salida.includes('Heteroevaluación')) { clearTimeout(t); resolve(); }
      });
      servidor.on('exit', () => { clearTimeout(t); reject(new Error(salida)); });
    });

    const profe = cliente();
    let res = await profe.fetch(`${base}/entrar-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formulario({ correo: 'profe@test.local', clave: 'clave-test-123' }),
    });
    assert.equal(res.status, 302);

    res = await profe.fetch(`${base}/admin/sesiones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formulario({
        nombre: 'Sección grupal', fecha: '2026-11-21', rubrica: 'general', umbral: '80',
        modalidad: 'grupal', formacion: 'estudiantes', calificacion_grupo: 'grupo', max_grupo: '2',
        rubrica_defensa: 'ninguna', rubrica_autoeval: 'ninguna', // solo Trabajo; ver instrumentos.test.js
      }),
    });
    assert.equal(res.status, 302);
    const sesionUrl = new URL(res.headers.get('location'), base);
    const sesionId = sesionUrl.pathname.split('/').pop();

    const gente = [
      ['Ana Pérez', 'HA1'],
      ['Beto Ruiz', 'HB1'],
      ['Carla Gómez', 'HC1'],
      ['Darío Solís', 'HD1'],
    ];
    for (const [nombre, matricula] of gente) {
      res = await profe.fetch(`${base}/admin/sesion/${sesionId}/participantes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formulario({ nombre, matricula }),
      });
      assert.equal(res.status, 302);
    }

    async function estudiante(matricula, nombre, sid = sesionId) {
      const http = cliente();
      const alta = await http.fetch(`${base}/registro`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formulario({ nombre, correo: `${matricula}@test.local`, clave: 'secreto12', repetir: 'secreto12', terminos: '1' }),
      });
      assert.equal(alta.status, 302, await alta.text());
      const codigo = new DatabaseSync(dbPath, { readOnly: true }).prepare('SELECT codigo FROM sesiones WHERE id = ?').get(sid).codigo;
      const union = await http.fetch(`${base}/unirse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formulario({ codigo, matricula }),
      });
      assert.equal(union.status, 302, await union.text());
      return http;
    }
    const ana = await estudiante('HA1', 'Ana Pérez');
    const beto = await estudiante('HB1', 'Beto Ruiz');
    const carla = await estudiante('HC1', 'Carla Gómez');
    const dario = await estudiante('HD1', 'Darío Solís');

    res = await ana.fetch(`${base}/grupo/crear`, { method: 'POST' });
    assert.equal(res.status, 302);
    res = await seguir(ana, await ana.fetch(`${base}/participantes`));
    let html = await res.text();
    assert.match(html, /Tu grupo: Grupo 1/);

    const unir = (http) => http.fetch(`${base}/grupo/unirme`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formulario({ grupo: 'Grupo 1' }),
    });
    const [rb, rc] = await Promise.all([unir(beto), unir(carla)]);
    const cuerpos = await Promise.all([seguir(beto, rb).then((r) => r.text()), seguir(carla, rc).then((r) => r.text())]);
    const unidos = cuerpos.filter((t) => t.includes('Tu grupo: Grupo 1')).length;
    const rechazados = cuerpos.filter((t) => t.includes('lleno') || t.includes('ya tiene grupo') || t.includes('Elige un grupo')).length;
    assert.equal(unidos, 1);
    assert.equal(rechazados, 1);

    const pagina = await (await seguir(profe, await profe.fetch(`${base}/admin/sesion/${sesionId}`))).text();
    assert.match(pagina, /Grupos/);
    assert.match(pagina, /Abrir ronda/);
    assert.match(pagina, /id="ronda"/);

    const individual = await profe.fetch(`${base}/admin/sesiones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formulario({
        nombre: 'Sección individual', fecha: '2026-11-21', rubrica: 'general', umbral: '80', modalidad: 'individual',
        rubrica_defensa: 'ninguna', rubrica_autoeval: 'ninguna', // solo Trabajo; ver instrumentos.test.js
      }),
    });
    const indId = new URL(individual.headers.get('location'), base).pathname.split('/').pop();
    await profe.fetch(`${base}/admin/sesion/${indId}/participantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formulario({ nombre: 'Elena Mora', matricula: 'HE1' }),
    });
    const elena = await estudiante('HE1', 'Elena Mora', indId);
    const noGrupal = await elena.fetch(`${base}/grupo/crear`, { method: 'POST' });
    assert.equal(noGrupal.status, 403);

    const fuera = cuerpos[0].includes('Tu grupo: Grupo 1') ? carla : beto;
    const dentro = cuerpos[0].includes('Tu grupo: Grupo 1') ? beto : carla;
    const panel = await (await seguir(profe, await profe.fetch(`${base}/admin/sesion/${sesionId}`))).text();
    // En una sesión grupal el selector (con buscador) elige un solo grupo: botones de opción
    assert.match(panel, /data-selector-expositores data-multiple="0"/);
    assert.match(panel, /data-selector-buscar/);
    const opcion = panel.match(/<input type="radio" name="participante" value="(\d+)"[^>]*>\s*<span><strong>Grupo 1</);
    assert.ok(opcion, panel.slice(panel.indexOf('Por exponer'), panel.indexOf('Por exponer') + 500));
    await profe.fetch(`${base}/admin/sesion/${sesionId}/ronda`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formulario({ participante: opcion[1] }),
    });
    const cerrado = await fuera.fetch(`${base}/grupo/salir`, { method: 'POST' });
    assert.equal(cerrado.status, 403);

    await profe.fetch(`${base}/admin/sesion/${sesionId}/grupos/formacion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formulario({ abierta: '1' }),
    });
    const reabierto = await seguir(fuera, await fuera.fetch(`${base}/grupo/crear`, { method: 'POST' }));
    assert.equal(reabierto.status, 200);
    assert.match(await reabierto.text(), /Tu grupo: Grupo/);

    const vista = await seguir(dario, await dario.fetch(`${base}/participantes`));
    const lista = await vista.text();
    assert.match(lista, /Ahora expone Grupo 1/);
    const enlace = lista.match(/href="\/evaluar\/(\d+)"/);
    assert.ok(enlace);
    const formEval = await (await seguir(dario, await dario.fetch(`${base}/evaluar/${enlace[1]}`))).text();
    assert.match(formEval, /Evalúas al Grupo 1/);
    assert.match(formEval, /cuenta igual para cada integrante/);
    const cuerpo = new URLSearchParams();
    for (const id of new Set([...formEval.matchAll(/name="c_(\d+)"/g)].map((m) => m[1]))) cuerpo.set(`c_${id}`, '5');
    const envio = await seguir(dario, await dario.fetch(`${base}/evaluar/${enlace[1]}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: cuerpo,
    }));
    assert.match(await envio.text(), /cuenta igual para cada integrante/);

    const propio = await dentro.fetch(`${base}/evaluar/${enlace[1]}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: cuerpo,
    });
    const propioHtml = await (await seguir(dentro, propio)).text();
    assert.match(propioHtml, /no se guardó|propio grupo|se cerró|Solo puedes evaluar/i);

    const vivo = await (await profe.fetch(`${base}/admin/sesion/${sesionId}/ronda.json`)).json();
    assert.ok(Array.isArray(vivo.evaluaron));
    assert.ok(Array.isArray(vivo.faltan));
    assert.ok(vivo.evaluaron.some((p) => /Darío/.test(p.nombre)));

    const otra = vivo.faltan[0] || vivo.evaluaron[0];
    assert.ok(otra);
    const sig = await profe.fetch(`${base}/admin/sesion/${sesionId}/ronda/siguiente`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formulario({ participante: String(otra.id) }),
    });
    assert.equal(sig.status, 302);
    const despues = await (await profe.fetch(`${base}/admin/sesion/${sesionId}/ronda.json`)).json();
    assert.notEqual(despues.expositorId, vivo.expositorId);
  } finally {
    servidor.kill();
  }
});
