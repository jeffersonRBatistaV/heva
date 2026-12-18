// Rondas improvisadas: en una sesión individual el profesor elige a varias personas a la vez y cada compañero
// las evalúa una por una, como un grupo con "una calificación para cada integrante" pero sin armar grupos.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');

const raiz = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hev-rondas-'));
process.env.DB_PATH = path.join(dir, 'unit.db');
process.env.SESSION_SECRET = 'secreto-de-prueba-largo';
process.env.ADMIN_EMAIL = 'profe@test.local';
process.env.ADMIN_PASSWORD = 'clave-test-123';

const { q, db } = require('../db');

const selecciones = (rubricaId, opcion = 5) => Object.fromEntries(q.criteriosActivos(rubricaId).map((c) => [c.id, opcion]));
const gente = (sesion, nombres, prefijo) => nombres.map((n, i) => q.crearParticipante(sesion, n, `${prefijo}${i + 1}`));
const ids = (lista) => lista.map((m) => m.id).sort((a, b) => a - b);
const NOMBRES = ['Ana Pérez', 'Beto Ruiz', 'Carla Gómez', 'Darío Solís', 'Elena Vega'];

test('una ronda improvisada reúne a varias personas y todas quedan como "ya expusieron"', () => {
  const rubrica = q.rubricaGeneralId();
  const s = q.crearSesion('Improvisada', '2026-11-25', rubrica, 80);
  const [ana, beto, carla, dario, elena] = gente(s, NOMBRES, 'RA');
  q.abrirRonda(s, [carla, ana, beto]);
  assert.deepEqual(ids(q.miembrosRonda(s)), ids([{ id: ana }, { id: beto }, { id: carla }]));
  for (const id of [ana, beto, carla]) assert.ok(q.participantePorId(id).expuso_en);
  assert.equal(q.participantePorId(dario).expuso_en, null);
  assert.equal(q.sesion(s).expositor_id, carla, 'el primero de la lista queda como expositor_id');

  const r = q.estadoRonda(s);
  assert.equal(r.multiple, true);
  assert.equal(r.porIntegrante, true);
  assert.equal(r.grupo, null);
  assert.equal(r.esperadas, 2, 'solo evalúan quienes no exponen en la ronda');
  assert.deepEqual(r.faltan.map((p) => p.id).sort((a, b) => a - b), [dario, elena].sort((a, b) => a - b));
  assert.equal(r.faltan[0].total, 3);
  assert.equal(q.estadoRonda(s).miembros.length, 3);
});

test('cada evaluador califica a cada expositor por separado y cuenta como hecho al evaluar a todos', () => {
  const rubrica = q.rubricaGeneralId();
  const s = q.crearSesion('Por separado', '2026-11-25', rubrica, 80);
  const [ana, beto, carla, dario, elena] = gente(s, NOMBRES, 'RB');
  q.abrirRonda(s, [ana, beto, carla]);
  q.guardarEvaluacion(dario, ana, rubrica, selecciones(rubrica, 5), '');
  q.guardarEvaluacion(dario, beto, rubrica, selecciones(rubrica, 3), '');
  let r = q.estadoRonda(s);
  const fila = r.faltan.find((p) => p.id === dario);
  assert.equal(fila.hechos, 2);
  assert.equal(fila.total, 3);
  q.guardarEvaluacion(dario, carla, rubrica, selecciones(rubrica, 4), '');
  r = q.estadoRonda(s);
  assert.ok(r.evaluaron.some((p) => p.id === dario));
  assert.equal(r.completa, false, 'Elena todavía no evaluó');
  assert.notEqual(q.evaluacionDe(dario, ana).puntaje_total, q.evaluacionDe(dario, beto).puntaje_total, 'son evaluaciones distintas');
  for (const id of [ana, beto, carla]) assert.ok(q.evaluacionDe(dario, id));
  assert.equal(q.evaluacionDe(elena, ana), undefined);
});

test('al cerrar la ronda todos los expositores quedan con margen para evaluar tarde', () => {
  const rubrica = q.rubricaGeneralId();
  const s = q.crearSesion('Cierre', '2026-11-25', rubrica, 80);
  const [ana, beto, carla, dario] = gente(s, NOMBRES, 'RC');
  q.abrirRonda(s, [ana, beto, carla]);
  const abierta = q.rondasDe(q.participantePorId(dario), 15);
  for (const id of [ana, beto, carla]) assert.equal(abierta.find((x) => x.id === id).abierta, true);
  q.cerrarRonda(s);
  assert.deepEqual(q.miembrosRonda(s), []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ronda_actual WHERE sesion_id = ?').get(s).n, 0);
  const cerrada = q.rondasDe(q.participantePorId(dario), 15);
  for (const id of [ana, beto, carla]) {
    assert.equal(cerrada.find((x) => x.id === id).abierta, false);
    assert.ok(cerrada.find((x) => x.id === id).margen_seg > 0);
  }
});

test('la ronda siguiente cierra solo a quienes no vuelven a ser elegidos', () => {
  const rubrica = q.rubricaGeneralId();
  const s = q.crearSesion('Siguiente', '2026-11-25', rubrica, 80);
  const [ana, beto, carla, dario] = gente(s, NOMBRES, 'RD');
  q.abrirRonda(s, [ana, beto, carla]);
  q.abrirRonda(s, [carla, dario]);
  assert.ok(q.participantePorId(ana).ronda_cerrada_en);
  assert.ok(q.participantePorId(beto).ronda_cerrada_en);
  assert.equal(q.participantePorId(carla).ronda_cerrada_en, null);
  assert.equal(q.participantePorId(dario).ronda_cerrada_en, null);
  assert.deepEqual(ids(q.miembrosRonda(s)), ids([{ id: carla }, { id: dario }]));
});

test('se puede elegir de nuevo a quien ya expuso y su evaluación se corrige sin duplicarse', () => {
  const rubrica = q.rubricaGeneralId();
  const s = q.crearSesion('Repite', '2026-11-25', rubrica, 80);
  const [ana, beto, carla, dario] = gente(s, NOMBRES, 'RE');
  q.abrirRonda(s, [ana, beto]);
  q.guardarEvaluacion(dario, ana, rubrica, selecciones(rubrica, 5), '');
  const expusoAntes = q.participantePorId(ana).expuso_en;
  q.cerrarRonda(s);
  q.abrirRonda(s, [ana, carla]);
  assert.equal(q.participantePorId(ana).expuso_en, expusoAntes, 'no cambia cuándo expuso por primera vez');
  assert.equal(q.participantePorId(ana).ronda_cerrada_en, null);
  const cuantas = () => db.prepare('SELECT COUNT(*) AS n FROM evaluaciones WHERE evaluador_id = ?').get(dario).n;
  const antes = cuantas();
  q.guardarEvaluacion(dario, ana, rubrica, selecciones(rubrica, 2), 'Corrijo');
  assert.equal(cuantas(), antes);
  assert.equal(q.evaluacionDe(dario, ana).comentario, 'Corrijo');
});

test('elegir mal no abre la ronda: sin nadie, de otra sesión o varios grupos', () => {
  const rubrica = q.rubricaGeneralId();
  const s = q.crearSesion('Validaciones', '2026-11-25', rubrica, 80);
  const [ana, beto] = gente(s, NOMBRES, 'RF');
  const otra = q.crearSesion('Otra', '2026-11-25', rubrica, 80);
  const [intruso] = gente(otra, ['Intruso Ajeno'], 'RX');
  q.abrirRonda(s, [ana]);
  assert.throws(() => q.abrirRonda(s, []), /Elige a quien expone/);
  assert.throws(() => q.abrirRonda(s, [beto, intruso]), /de esta sesión/);
  assert.deepEqual(ids(q.miembrosRonda(s)), [ana], 'la ronda abierta sigue igual');

  const sg = q.crearSesion('Grupal', '2026-11-25', rubrica, 80, { modalidad: 'grupal', max_grupo: 3 });
  const [g1, g2] = gente(sg, ['Gina Uno', 'Hugo Dos'], 'RG');
  assert.throws(() => q.abrirRonda(sg, [g1, g2]), /un grupo por ronda/);
  q.abrirRonda(sg, g1);
  assert.deepEqual(ids(q.miembrosRonda(sg)), [g1]);
});

test('borrar participantes o evaluaciones no deja una ronda a medias', () => {
  const rubrica = q.rubricaGeneralId();
  const s = q.crearSesion('Borrados', '2026-11-25', rubrica, 80);
  const [ana, beto, carla] = gente(s, NOMBRES, 'RH');
  q.abrirRonda(s, [ana, beto, carla]);
  q.borrarParticipante(beto);
  assert.deepEqual(ids(q.miembrosRonda(s)), ids([{ id: ana }, { id: carla }]), 'la ronda sigue con quienes quedan');
  q.borrarParticipante(ana);
  assert.deepEqual(q.miembrosRonda(s), [], 'si se borra a quien la abrió, la ronda se cierra');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ronda_actual WHERE sesion_id = ?').get(s).n, 0);

  const [dario, elena] = gente(s, ['Darío Solís', 'Elena Vega'], 'RI');
  q.abrirRonda(s, [dario, elena]);
  q.borrarEvaluaciones({ sesionId: s });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ronda_actual WHERE sesion_id = ?').get(s).n, 0);
  assert.equal(q.sesion(s).expositor_id, null);
});

// ---------- Recorrido completo por HTTP ----------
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

const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
function formulario(obj) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) v.forEach((x) => body.append(k, x));
    else body.set(k, v);
  }
  return body;
}

test('recorrido HTTP: el profesor elige a varios, los estudiantes los evalúan uno por uno', async () => {
  const dbPath = path.join(dir, 'http.db');
  const port = 38000 + Math.floor(Math.random() * 1500);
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
      servidor.stdout.on('data', () => { if (salida.includes('Heteroevaluación')) { clearTimeout(t); resolve(); } });
      servidor.on('exit', () => { clearTimeout(t); reject(new Error(salida)); });
    });

    const profe = cliente();
    const post = (http, ruta, datos = {}) => http.fetch(`${base}${ruta}`, { method: 'POST', headers: FORM, body: formulario(datos) });
    let res = await post(profe, '/entrar-admin', { correo: 'profe@test.local', clave: 'clave-test-123' });
    assert.equal(res.status, 302);
    res = await post(profe, '/admin/sesiones', { nombre: 'Individual', fecha: '2026-11-25', rubrica: 'general', umbral: '80', modalidad: 'individual',
      rubrica_defensa: 'ninguna', rubrica_autoeval: 'ninguna' }); // solo Trabajo; los otros instrumentos van en instrumentos.test.js
    assert.equal(res.status, 302);
    const ruta = new URL(res.headers.get('location'), base).pathname; // /admin/sesion/<id>
    const sesionId = ruta.split('/').pop();

    const matriculas = ['QA1', 'QB1', 'QC1', 'QD1', 'QE1'];
    for (const [i, nombre] of NOMBRES.entries()) {
      res = await post(profe, `${ruta}/participantes`, { nombre, matricula: matriculas[i] });
      assert.equal(res.status, 302);
    }
    const estudiantes = [];
    for (const [i, nombre] of NOMBRES.entries()) {
      const http = cliente();
      const alta = await post(http, '/registro', { nombre, correo: `${matriculas[i]}@test.local`, clave: 'secreto12', repetir: 'secreto12', terminos: '1' });
      assert.equal(alta.status, 302, await alta.text());
      const codigo = new DatabaseSync(dbPath, { readOnly: true }).prepare('SELECT codigo FROM sesiones WHERE id = ?').get(sesionId).codigo;
      assert.equal((await post(http, '/unirse', { codigo, matricula: matriculas[i] })).status, 302);
      estudiantes.push(http);
    }
    const [ana, beto, , dario, elena] = estudiantes;

    // El selector tiene buscador y casillas: se pueden marcar varias personas
    const panel = await (await seguir(profe, await profe.fetch(`${base}${ruta}`))).text();
    assert.match(panel, /data-selector-expositores data-multiple="1"/);
    assert.match(panel, /data-selector-buscar/);
    const idDe = (nombre) => {
      const m = panel.match(new RegExp(`<input type="checkbox" name="participantes" value="(\\d+)"[^>]*>\\s*<span><strong>${nombre}<`));
      assert.ok(m, `no aparece ${nombre} en el selector`);
      return m[1];
    };
    const [idAna, idBeto, idCarla, idDario, idElena] = NOMBRES.map(idDe);

    // Abrir la ronda con tres personas
    res = await post(profe, `${ruta}/ronda`, { participantes: [idAna, idBeto, idCarla] });
    assert.equal(res.status, 302);
    const vivo = await (await profe.fetch(`${base}${ruta}/ronda.json`)).json();
    assert.equal(vivo.expositorIds.length, 3);
    assert.equal(vivo.porIntegrante, true);
    assert.equal(vivo.esperadas, 2);
    const abierto = await (await seguir(profe, await profe.fetch(`${base}${ruta}`))).text();
    assert.match(abierto, /Exponen 3 personas/);

    // Quien evalúa ve a los tres y pasa de uno a otro
    const lista = await (await seguir(dario, await dario.fetch(`${base}/participantes`))).text();
    assert.match(lista, /Ahora exponen/);
    assert.match(lista, /Llevas 0 de 3/);
    const rubrica = async (http, id) => {
      const html = await (await seguir(http, await http.fetch(`${base}/evaluar/${id}`))).text();
      const cuerpo = new URLSearchParams();
      for (const c of new Set([...html.matchAll(/name="c_(\d+)"/g)].map((m) => m[1]))) cuerpo.set(`c_${c}`, '5');
      return { html, cuerpo };
    };
    let paso = await rubrica(dario, idAna);
    assert.match(paso.html, /Expositor 1 de 3: Ana Pérez/);
    assert.match(paso.html, /Expositores de la ronda/);
    const enviar = (http, id, cuerpo) => http.fetch(`${base}/evaluar/${id}`, { method: 'POST', headers: FORM, body: cuerpo });
    res = await enviar(dario, idAna, paso.cuerpo);
    assert.equal(res.headers.get('location'), `/evaluar/${idBeto}`, 'tras Ana sigue Beto');
    paso = await rubrica(dario, idBeto);
    assert.match(paso.html, /Expositor 2 de 3: Beto Ruiz/);
    res = await enviar(dario, idBeto, paso.cuerpo);
    assert.equal(res.headers.get('location'), `/evaluar/${idCarla}`);
    paso = await rubrica(dario, idCarla);
    res = await enviar(dario, idCarla, paso.cuerpo);
    assert.equal(res.headers.get('location'), '/participantes');
    const fin = await (await seguir(dario, res)).text();
    assert.match(fin, /Evaluaste a los 3 expositores/);

    // Quien expone no evalúa a los otros de su ronda
    const suPantalla = await (await seguir(ana, await ana.fetch(`${base}/participantes`))).text();
    assert.match(suPantalla, /Estás exponiendo/);
    assert.match(suPantalla, /No evalúas en ella/);
    paso = await rubrica(dario, idBeto); // el cuerpo con los criterios sirve para cualquiera
    res = await enviar(beto, idCarla, paso.cuerpo);
    const rechazo = await (await seguir(beto, res)).text();
    assert.match(rechazo, /se cerró y terminó el tiempo|Solo puedes evaluar/);

    // El panel del profesor ve quién terminó y quién falta
    const avance = await (await profe.fetch(`${base}${ruta}/ronda.json`)).json();
    assert.ok(avance.evaluaron.some((p) => /Darío/.test(p.nombre)));
    const faltaElena = avance.faltan.find((p) => /Elena/.test(p.nombre));
    assert.equal(faltaElena.hechos, 0);
    assert.equal(faltaElena.total, 3);

    // Siguiente ronda: Ana vuelve a ser elegida junto con Elena; Beto y Carla se cierran
    res = await post(profe, `${ruta}/ronda/siguiente`, { participantes: [idElena, idAna] });
    assert.equal(res.status, 302);
    const nueva = await (await profe.fetch(`${base}${ruta}/ronda.json`)).json();
    assert.deepEqual([...nueva.expositorIds].sort(), [Number(idAna), Number(idElena)].sort());
    const copia = new DatabaseSync(dbPath, { readOnly: true });
    const cerradaEn = (id) => copia.prepare('SELECT ronda_cerrada_en AS c FROM participantes WHERE id = ?').get(Number(id)).c;
    assert.ok(cerradaEn(idBeto) && cerradaEn(idCarla), 'Beto y Carla quedaron con margen');
    assert.equal(cerradaEn(idAna), null);
    // Dario puede corregir su evaluación de Ana, que vuelve a exponer
    const deNuevo = await rubrica(dario, idAna);
    assert.match(deNuevo.html, /Expositor 1 de 2: Ana Pérez/);
    assert.match(deNuevo.html, /Corrigiendo tu evaluación/);
    assert.equal(copia.prepare('SELECT COUNT(*) AS n FROM evaluaciones WHERE evaluador_id = (SELECT id FROM participantes WHERE matricula = ?)').get('QD1').n, 3);
    copia.close();

    // Sin elegir a nadie no se abre nada
    res = await post(profe, `${ruta}/ronda/siguiente`, { participantes: [] });
    assert.equal(res.status, 302);
    const sigue = await (await profe.fetch(`${base}${ruta}/ronda.json`)).json();
    assert.equal(sigue.expositorIds.length, 2, 'la ronda abierta no se cerró por un envío vacío');
    assert.ok(sesionId && idDario);
  } finally {
    servidor.kill();
  }
});
