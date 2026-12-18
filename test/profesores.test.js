// Varios profesores: cada uno solicita su cuenta, el administrador general la acepta, y cada profesor ve y cambia
// solo sus propias sesiones, estudiantes, rúbricas y evaluaciones.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { RUBRICA_TRABAJO } = require('../rubrica-trabajo');
const { DatabaseSync } = require('node:sqlite');
const ExcelJS = require('exceljs');

const raiz = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hev-profes-'));
const dbPath = path.join(dir, 'profes.db');
const port = 41500 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const ENV = {
  ...process.env, DB_PATH: dbPath, PORT: String(port), ADMIN_EMAIL: 'ana.prof@test.local', ADMIN_PASSWORD: 'clave-inicial-1',
  SESSION_SECRET: 'secreto-de-prueba-largo', EXIGIR_CONFIRMACION: '0', TOPE_SESIONES_ABIERTAS: '0', TOPE_ESTUDIANTES: '0',
};
delete ENV.EXIGIR_CAMBIO_CLAVE; // se prueba el cambio obligatorio de la contraseña inicial y de la temporal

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
      const cuerpo = new URLSearchParams();
      for (const [k, v] of Object.entries(datos)) (Array.isArray(v) ? v : [v]).forEach((x) => cuerpo.append(k, x));
      return this.fetch(ruta, { method: 'POST', headers: FORM, body: cuerpo });
    },
    async texto(ruta) {
      let res = await this.fetch(ruta);
      for (let n = 5; n-- && res.status >= 300 && res.status < 400;) res = await this.fetch(res.headers.get('location'));
      return res.text();
    },
  };
}
const leerDB = (sql, ...args) => {
  const d = new DatabaseSync(dbPath, { readOnly: true });
  try { return d.prepare(sql).get(...args); } finally { d.close(); }
};
const destino = (res) => res.headers.get('location');

let servidor, tempAdmin;
const admin = cliente(), ana = cliente(), beto = cliente();
const ids = {};

test.before(async () => {
  // El administrador general se crea con el script, antes de arrancar
  const r = spawnSync(process.execPath, ['scripts/crear-admin.js', 'jefe@test.local'], { cwd: raiz, env: ENV });
  assert.equal(r.status, 0, r.stderr.toString());
  tempAdmin = r.stdout.toString().match(/solo se muestra ahora\): (\S+)/)[1];
  servidor = spawn(process.execPath, ['server.js'], { cwd: raiz, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let salida = '';
  servidor.stdout.on('data', (b) => { salida += b; });
  servidor.stderr.on('data', (b) => { salida += b; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(salida || 'el servidor no arrancó')), 20000);
    servidor.stdout.on('data', () => { if (salida.includes('Heteroevaluación')) { clearTimeout(t); resolve(); } });
    servidor.on('exit', () => { clearTimeout(t); reject(new Error(salida)); });
  });
});
test.after(() => { if (servidor) servidor.kill(); });

test('el administrador general entra con la temporal, debe cambiarla y solo ve la gestión de cuentas', async () => {
  let res = await admin.post('/entrar-admin', { correo: 'jefe@test.local', clave: tempAdmin });
  assert.equal(destino(res), '/admin/configuracion');
  assert.equal(destino(await admin.fetch('/admin/profesores')), '/admin/configuracion', 'antes de cambiarla solo puede ir a Configuración');
  res = await admin.post('/admin/configuracion/clave', { actual: tempAdmin, nueva: 'jefe-clave-99', repetir: 'jefe-clave-99' });
  assert.equal(destino(res), '/admin/profesores');
  const pagina = await admin.texto('/admin/profesores');
  assert.match(pagina, /ana\.prof@test\.local/, 'el profesor de antes aparece con acceso');
  assert.match(pagina, /Administración general/);
  assert.match(pagina, /window\.NOVEDADES_PENDIENTES = true/);
  assert.match(pagina, /Novedades de esta actualización/);
  assert.match(pagina, /Cuentas activas/);
  assert.equal((await admin.post('/novedades/visto')).status, 204);
  assert.equal(leerDB("SELECT novedades_visto FROM profesores WHERE correo = 'jefe@test.local'").novedades_visto, 2);
  assert.doesNotMatch(await admin.texto('/admin/profesores'), /window\.NOVEDADES_PENDIENTES = true/);
  for (const ruta of ['/admin', '/admin/sesiones', '/admin/participantes', '/admin/evaluaciones', '/admin/exportar.xlsx']) {
    assert.equal(destino(await admin.fetch(ruta)), '/admin/profesores', `${ruta} no es para el administrador general`);
  }
});

test('cualquiera crea su cuenta y entra al momento, sin aprobación', async () => {
  let res = await beto.post('/registro', { nombre: 'Beto Ruiz', correo: 'Beto.Prof@Test.local', clave: 'beto-clave-1', repetir: 'beto-clave-1', terminos: '1' });
  assert.equal(destino(res), '/elegir-sesion');
  res = await cliente().post('/registro', { nombre: 'Otro', correo: 'beto.prof@test.local', clave: 'otra-clave-1', repetir: 'otra-clave-1', terminos: '1' });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Ya hay una cuenta con ese correo/);
  res = await cliente().post('/registro', { nombre: 'Corta', correo: 'corta@test.local', clave: 'corta', repetir: 'corta', terminos: '1' });
  assert.equal(res.status, 400);

  res = await cliente().post('/entrar', { correo: 'beto.prof@test.local', clave: 'mala-clave-1' });
  assert.equal(res.status, 401);
  res = await beto.post('/entrar', { correo: 'beto.prof@test.local', clave: 'beto-clave-1' });
  assert.equal(destino(res), '/elegir-sesion');
  ids.beto = leerDB("SELECT id FROM profesores WHERE correo = 'beto.prof@test.local'").id;
  assert.equal(leerDB('SELECT estado FROM profesores WHERE id = ?', ids.beto).estado, 'activo');
  assert.match(await admin.texto('/admin/profesores'), /Beto Ruiz/);
  // Su copia de la rúbrica se crea la primera vez que abre el panel
  assert.equal((await beto.fetch('/admin')).status, 200);
  const rub = leerDB('SELECT r.id, (SELECT COUNT(*) FROM criterios c WHERE c.rubrica_id = r.id) AS n FROM rubricas r WHERE r.profesor_id = ? AND r.general = 1', ids.beto);
  assert.ok(rub && rub.n === RUBRICA_TRABAJO.length, 'recibió su copia de la rúbrica general');
});

test('el profesor de antes conserva su cuenta: entra con la inicial y debe cambiarla', async () => {
  let res = await ana.post('/entrar-admin', { correo: 'ana.prof@test.local', clave: 'clave-inicial-1' });
  assert.equal(destino(res), '/admin/configuracion');
  res = await ana.post('/admin/configuracion/clave', { actual: 'clave-inicial-1', nueva: 'ana-clave-nueva', repetir: 'ana-clave-nueva' });
  assert.equal(destino(res), '/admin');
  assert.equal(leerDB("SELECT debe_cambiar FROM profesores WHERE correo = 'ana.prof@test.local'").debe_cambiar, 0);
  const pagina = await ana.texto('/admin');
  assert.match(pagina, /window\.NOVEDADES_PENDIENTES = true/);
  assert.match(pagina, /Bienvenido a Heva/, 'una cuenta nueva ve solo la última versión');
  assert.doesNotMatch(pagina, /Nueva pestaña Estadística/);
  assert.doesNotMatch(pagina, /Entras con tu cuenta de profesor/);
  assert.equal((await ana.post('/novedades/visto')).status, 204);
  assert.equal(leerDB("SELECT novedades_visto FROM profesores WHERE correo = 'ana.prof@test.local'").novedades_visto, 3);
  assert.match(await ana.texto('/admin'), /window\.NOVEDADES_PENDIENTES = false/);
  // Tras reiniciar no vuelve a pedirla: ya no depende del .env
  assert.equal(leerDB("SELECT COUNT(*) AS n FROM sesiones WHERE profesor_id IS NULL").n, 0);
});

test('preparación: Ana crea una sesión con estudiantes y una evaluación', async () => {
  let res = await ana.post('/admin/sesiones', { nombre: 'Sesión de Ana', fecha: '2026-11-25', rubrica: 'propia', umbral: '80', modalidad: 'individual' });
  ids.rutaA = new URL(destino(res), base).pathname;
  ids.sesionA = Number(ids.rutaA.split('/').pop());
  await ana.post(`${ids.rutaA}/participantes`, { nombre: 'Carla Gómez', matricula: 'PA1' });
  await ana.post(`${ids.rutaA}/participantes`, { nombre: 'Darío Solís', matricula: 'PA2' });
  const carla = cliente(), dario = cliente();
  const codigoA = leerDB(`SELECT codigo FROM sesiones WHERE id = ${ids.sesionA}`).codigo;
  for (const [http, m, n] of [[carla, 'PA1', 'Carla Gómez'], [dario, 'PA2', 'Darío Solís']]) {
    await http.post('/registro', { nombre: n, correo: `${m}@test.local`, clave: 'secreto12', repetir: 'secreto12', terminos: '1' });
    await http.post('/unirse', { codigo: codigoA, matricula: m });
  }
  ids.carla = leerDB("SELECT id FROM participantes WHERE matricula = 'PA1'").id;
  await ana.post(`${ids.rutaA}/ronda`, { participantes: [ids.carla] });
  const form = await dario.texto(`/evaluar/${ids.carla}`);
  const cuerpo = {};
  for (const c of new Set([...form.matchAll(/name="c_(\d+)"/g)].map((m) => m[1]))) cuerpo[`c_${c}`] = '5';
  await dario.post(`/evaluar/${ids.carla}`, cuerpo);
  const ev = leerDB('SELECT id FROM evaluaciones WHERE evaluado_id = ?', ids.carla);
  assert.ok(ev, 'Darío evaluó a Carla');
  ids.evaluacion = ev.id;
  ids.rubricaA = leerDB('SELECT rubrica_id FROM sesiones WHERE id = ?', ids.sesionA).rubrica_id;
  ids.criterioA = leerDB('SELECT id FROM criterios WHERE rubrica_id = ? LIMIT 1', ids.rubricaA).id;
  ids.rubricaGeneralA = leerDB('SELECT id FROM rubricas WHERE profesor_id = (SELECT profesor_id FROM sesiones WHERE id = ?) AND general = 1', ids.sesionA).id;
});

test('Beto no ve nada de Ana', async () => {
  for (const pagina of ['/admin', '/admin/sesiones', '/admin/participantes', '/admin/evaluaciones', `/admin?sesion=${ids.sesionA}`, `/admin/participantes?sesion=${ids.sesionA}`]) {
    const html = await beto.texto(pagina);
    assert.doesNotMatch(html, /Sesión de Ana|Carla Gómez|Darío Solís/, `${pagina} muestra datos de Ana`);
  }
  for (const ruta of [ids.rutaA, `/admin/participante/${ids.carla}`, `/admin/rubrica/${ids.rubricaA}`, `/admin/rubrica/${ids.rubricaGeneralA}`]) {
    const res = await beto.fetch(ruta);
    assert.equal(res.status, 302, `${ruta} debería redirigir`);
    assert.doesNotMatch(await beto.texto(ruta), /Sesión de Ana|Carla Gómez/);
  }
  // El avance en vivo de una ronda ajena no se entrega
  const vivo = await beto.fetch(`${ids.rutaA}/ronda.json`);
  assert.equal(vivo.status, 404);
  assert.doesNotMatch(await vivo.text(), /Carla|Darío/);
  // Su exportación a Excel no trae filas de Ana
  const res = await beto.fetch(`/admin/exportar.xlsx?sesion=${ids.sesionA}`);
  assert.equal(res.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
  const textos = [];
  wb.eachSheet((ws) => ws.eachRow((fila) => textos.push(JSON.stringify(fila.values))));
  assert.doesNotMatch(textos.join(' '), /Carla|Darío|PA1|Sesión de Ana/);
});

test('Beto no puede cambiar nada de Ana', async () => {
  const antes = () => ({
    expositor: leerDB('SELECT expositor_id FROM sesiones WHERE id = ?', ids.sesionA).expositor_id,
    nombre: leerDB('SELECT nombre FROM sesiones WHERE id = ?', ids.sesionA).nombre,
    participantes: leerDB('SELECT COUNT(*) AS n FROM participantes WHERE sesion_id = ?', ids.sesionA).n,
    claveCarla: leerDB('SELECT clave FROM participantes WHERE id = ?', ids.carla).clave,
    nombreCarla: leerDB('SELECT nombre FROM participantes WHERE id = ?', ids.carla).nombre,
    criterio: leerDB('SELECT COUNT(*) AS n FROM criterios WHERE id = ?', ids.criterioA).n,
    criterioNombre: leerDB('SELECT nombre FROM criterios WHERE id = ?', ids.criterioA).nombre,
    evaluaciones: leerDB('SELECT COUNT(*) AS n FROM evaluaciones e JOIN participantes p ON p.id = e.evaluado_id WHERE p.sesion_id = ?', ids.sesionA).n,
    umbral: leerDB('SELECT umbral FROM sesiones WHERE id = ?', ids.sesionA).umbral,
  });
  const inicial = antes();
  const ataques = [
    [`${ids.rutaA}`, { nombre: 'Robada', fecha: '2026-11-25', abierta: '1', modalidad: 'individual' }],
    [`${ids.rutaA}/estado`, {}],
    [`${ids.rutaA}/ronda/cerrar`, {}],
    [`${ids.rutaA}/ronda`, { participantes: [ids.carla] }],
    [`${ids.rutaA}/participantes`, { nombre: 'Intruso', matricula: 'INT1' }],
    [`${ids.rutaA}/rubrica`, { umbral: '10' }],
    [`${ids.rutaA}/borrar`, { confirmacion: 'Sesión de Ana' }],
    [`/admin/participante/${ids.carla}/editar`, { nombre: 'Cambiada', matricula: 'PA1' }],
    [`/admin/participante/${ids.carla}/borrar`, { confirmacion: 'PA1' }],
    [`/admin/criterio/${ids.criterioA}/borrar`, {}],
    [`/admin/rubrica/${ids.rubricaA}`, { id: ids.criterioA, nombre: 'Hackeado', p1: '0', p2: '1', p3: '2', p4: '3', p5: '100', key: ids.criterioA, activo: ids.criterioA }],
    [`/admin/evaluacion/${ids.evaluacion}/borrar`, {}],
    ['/admin/reiniciar-evaluaciones', { confirmacion: 'BORRAR', sesion: ids.sesionA }],
    ['/admin/reiniciar-evaluaciones', { confirmacion: 'BORRAR' }],
  ];
  for (const [ruta, datos] of ataques) {
    const res = await beto.post(ruta, datos);
    assert.ok(res.status === 302 || res.status === 400, `${ruta}: ${res.status}`);
    assert.deepEqual(antes(), inicial, `${ruta} cambió datos de Ana`);
  }
});

test('Ana sí puede trabajar con lo suyo', async () => {
  const html = await ana.texto(ids.rutaA);
  assert.match(html, /Carla Gómez/);
  const res = await ana.post(`/admin/evaluacion/${ids.evaluacion}/borrar`, { volver: '/admin/evaluaciones' });
  assert.equal(res.status, 302);
  assert.equal(leerDB('SELECT COUNT(*) AS n FROM evaluaciones WHERE id = ?', ids.evaluacion).n, 0);
});

test('desactivar cierra sus ingresos; reactivar los permite de nuevo', async () => {
  await admin.post(`/admin/profesor/${ids.beto}/desactivar`);
  assert.equal(destino(await beto.fetch('/admin')), '/', 'su sesión abierta se cerró');
  let res = await cliente().post('/entrar-admin', { correo: 'beto.prof@test.local', clave: 'beto-clave-1' });
  assert.equal(res.status, 403);
  assert.match(await res.text(), /desactivada/);
  await admin.post(`/admin/profesor/${ids.beto}/reactivar`);
  res = await beto.post('/entrar-admin', { correo: 'beto.prof@test.local', clave: 'beto-clave-1' });
  assert.equal(destino(res), '/elegir-sesion');
});

test('restablecer da una temporal que se ve una vez y obliga a cambiarla', async () => {
  await admin.post(`/admin/profesor/${ids.beto}/clave`);
  const pagina = await admin.texto('/admin/profesores');
  const temporal = pagina.match(/class="clave-temporal mono">([^<]+)</)[1].trim();
  assert.doesNotMatch(await admin.texto('/admin/profesores'), /clave-temporal/, 'solo se muestra una vez');
  assert.equal(destino(await beto.fetch('/admin')), '/', 'la sesión vieja se cerró');
  assert.equal((await cliente().post('/entrar-admin', { correo: 'beto.prof@test.local', clave: 'beto-clave-1' })).status, 401);
  const res = await beto.post('/entrar-admin', { correo: 'beto.prof@test.local', clave: temporal });
  assert.equal(destino(res), '/admin/configuracion');
  assert.equal(destino(await beto.fetch('/admin/sesiones')), '/admin/configuracion');
});

test('el administrador general no se puede tocar desde la lista ni un profesor llega a sus páginas', async () => {
  const idJefe = leerDB("SELECT id FROM profesores WHERE rol = 'admin'").id;
  await admin.post(`/admin/profesor/${idJefe}/desactivar`);
  assert.equal(leerDB('SELECT estado FROM profesores WHERE id = ?', idJefe).estado, 'activo');
  assert.equal(destino(await ana.fetch('/admin/profesores')), '/admin');
  const res = await ana.post(`/admin/profesor/${ids.beto}/desactivar`);
  assert.equal(destino(res), '/admin');
  assert.equal(leerDB('SELECT estado FROM profesores WHERE id = ?', ids.beto).estado, 'activo');
});

test('migración: el administrador de una base anterior pasa a ser el primer profesor, con su contraseña y sus sesiones', () => {
  const vieja = path.join(dir, 'vieja.db');
  const env = { ...ENV, DB_PATH: vieja, ADMIN_PASSWORD: 'la-de-env-1', ADMIN_EMAIL: 'otro@test.local' };
  // 1) Una base con el esquema actual de datos pero sin cuentas, como la de producción antes de esta versión
  assert.equal(spawnSync(process.execPath, ['-e', "require('./db.js')"], { cwd: raiz, env }).status, 0);
  const sal = crypto.randomBytes(16);
  const hash = `scrypt$${sal.toString('hex')}$${crypto.scryptSync('su-clave-propia', sal, 64).toString('hex')}`;
  const d = new DatabaseSync(vieja);
  d.exec("DELETE FROM profesores; UPDATE sesiones SET profesor_id = NULL; UPDATE rubricas SET profesor_id = NULL");
  const poner = d.prepare('INSERT OR REPLACE INTO config (clave, valor) VALUES (?, ?)');
  poner.run('admin_correo', 'profe.antiguo@escuela.example');
  poner.run('admin_clave', hash);
  poner.run('admin_version', '3');
  poner.run('admin_tutorial_visto', '1');
  d.close();
  // 2) Arranca la versión nueva
  const r = spawnSync(process.execPath, ['-e', "require('./auth.js')"], { cwd: raiz, env });
  assert.equal(r.status, 0, r.stderr.toString());
  const db = new DatabaseSync(vieja, { readOnly: true });
  const p = db.prepare("SELECT * FROM profesores WHERE rol = 'profesor'").all();
  assert.equal(p.length, 1);
  assert.equal(p[0].correo, 'profe.antiguo@escuela.example');
  assert.equal(p[0].clave, hash, 'misma contraseña');
  assert.equal(p[0].clave_version, 3);
  assert.equal(p[0].tutorial_visto, 1);
  assert.equal(p[0].novedades_visto, 0);
  assert.equal(p[0].estado, 'activo');
  assert.equal(p[0].debe_cambiar, 0, 'su contraseña no es la del .env');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sesiones WHERE profesor_id IS NOT ? ').get(p[0].id).n, 0, 'todas las sesiones son suyas');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rubricas WHERE profesor_id IS NOT ?').get(p[0].id).n, 0, 'todas las rúbricas son suyas');
  db.close();
  // 3) Arrancar otra vez no cambia nada
  assert.equal(spawnSync(process.execPath, ['-e', "require('./auth.js')"], { cwd: raiz, env }).status, 0);
  const otra = new DatabaseSync(vieja, { readOnly: true });
  assert.equal(otra.prepare('SELECT COUNT(*) AS n FROM profesores').get().n, 1);
  otra.close();
});
