// Heva abierta: una cuenta por persona con su correo. Cualquiera la crea y entra al momento; la misma cuenta
// crea sesiones (panel) y se une a las de otros con el código, reclamando su fila si el profesor ya lo tenía en la lista.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');

const raiz = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hev-cuentas-'));
const dbPath = path.join(dir, 'cuentas.db');
const port = 43500 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const ENV = {
  ...process.env, DB_PATH: dbPath, PORT: String(port), ADMIN_EMAIL: 'profe@test.local', ADMIN_PASSWORD: 'clave-profe-1', EXIGIR_CAMBIO_CLAVE: '0',
  SESSION_SECRET: 'secreto-de-prueba-largo',
  // Con confirmación por correo y topes; los correos se escriben en un archivo para leer los enlaces
  EXIGIR_CONFIRMACION: '1', CORREO_TRANSPORTE: 'archivo', CORREO_ARCHIVO: path.join(dir, 'correos.jsonl'),
  TOPE_SESIONES_ABIERTAS: '3', TOPE_ESTUDIANTES: '5', URL_PUBLICA: '',
};
delete ENV.URL_PUBLICA;
// Correos enviados a una dirección (el último al final)
const correosPara = (para) => {
  try {
    return fs.readFileSync(ENV.CORREO_ARCHIVO, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.para === para);
  } catch { return []; }
};
const enlaceEn = (para, ruta) => {
  const m = correosPara(para).at(-1);
  const e = m && m.texto.match(new RegExp(`https?://[^\\s]+(${ruta}[^\\s]*)`));
  assert.ok(e, `no llegó un enlace ${ruta} a ${para}`);
  return e[1];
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

let servidor;
const profe = cliente();
const s = {};

test.before(async () => {
  servidor = spawn(process.execPath, ['server.js'], { cwd: raiz, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let salida = '';
  servidor.stdout.on('data', (b) => { salida += b; });
  servidor.stderr.on('data', (b) => { salida += b; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(salida || 'el servidor no arrancó')), 20000);
    servidor.stdout.on('data', () => { if (salida.includes('Heteroevaluación en')) { clearTimeout(t); resolve(); } });
    servidor.on('exit', () => { clearTimeout(t); reject(new Error(salida)); });
  });
  assert.equal((await profe.post('/entrar', { correo: 'profe@test.local', clave: 'clave-profe-1' })).status, 302);
  for (const [k, nombre] of [['a', 'Sesión A'], ['b', 'Sesión B']]) {
    const res = await profe.post('/admin/sesiones', { nombre, fecha: '2026-12-20', rubrica: 'general', umbral: '70', modalidad: 'individual' });
    s[k] = Number(destino(res).split('/').pop());
    s[`cod${k}`] = leerDB('SELECT codigo FROM sesiones WHERE id = ?', s[k]).codigo;
  }
  // La lista de la sesión A ya trae a Carla por su matrícula
  await profe.post(`/admin/sesion/${s.a}/participantes`, { nombre: 'Carla de la lista', matricula: 'CA-100' });
});
test.after(() => servidor?.kill());

// Crea la cuenta y la confirma con el enlace del correo. res: la respuesta al abrir el enlace.
async function cuentaNueva(nombre, correo, extra = {}) {
  const http = cliente();
  const alta = await http.post('/registro', { nombre, correo, clave: 'secreto12', repetir: 'secreto12', terminos: '1', ...extra });
  assert.equal(alta.status, 200);
  const res = await http.fetch(enlaceEn(correo, '/confirmar/'));
  return { http, res };
}

test('crear cuenta entra al momento; sin código va a Mis sesiones', async () => {
  const { http, res } = await cuentaNueva('Ana Pérez', 'ana@test.local');
  assert.equal(destino(res), '/elegir-sesion');
  const pagina = await http.texto('/elegir-sesion');
  assert.match(pagina, /Unirme a una sesión/);
  assert.match(pagina, /Ir al panel del profesor/);
  assert.equal(destino(await http.fetch('/participantes')), '/elegir-sesion', 'sin sesión elegida no hay página de estudiante');
  assert.equal(leerDB("SELECT ultimo_ingreso IS NOT NULL AS si FROM profesores WHERE correo = 'ana@test.local'").si, 1);
});

test('con el enlace de la sesión: crea su cuenta, confirma y se une', async () => {
  const { http, res } = await cuentaNueva('Beto Ruiz', 'beto@test.local', { codigo: s.coda });
  assert.equal(destino(res), `/s/${s.coda}`);
  assert.match(await http.texto(`/s/${s.coda}`), /Unirme a Sesión A/);
  const union = await http.post('/unirse', { codigo: s.coda });
  assert.equal(destino(union), '/participantes');
  const fila = leerDB('SELECT nombre, matricula, cuenta_id FROM participantes WHERE sesion_id = ? AND nombre = ?', s.a, 'Beto Ruiz');
  assert.equal(fila.matricula, 'BETO@TEST.LOCAL', 'sin matrícula, se identifica por su correo');
  assert.ok(fila.cuenta_id);
  assert.equal((await http.fetch('/participantes')).status, 200);
  // Volver a unirse no duplica
  await http.post('/unirse', { codigo: s.coda });
  assert.equal(leerDB('SELECT COUNT(*) AS n FROM participantes WHERE cuenta_id = ?', fila.cuenta_id).n, 1);
  // Con la cuenta abierta, el enlace lo lleva directo a la sesión
  assert.equal(destino(await http.fetch(`/s/${s.coda}`)), '/participantes');
});

test('con la matrícula de la lista reclama su fila; otra cuenta ya no puede', async () => {
  const carla = (await cuentaNueva('Carla Gómez', 'carla@test.local')).http;
  assert.equal(destino(await carla.post('/unirse', { codigo: s.coda, matricula: ' ca-100 ' })), '/participantes');
  const fila = leerDB("SELECT id, nombre, cuenta_id FROM participantes WHERE matricula = 'CA-100'");
  assert.equal(fila.nombre, 'Carla de la lista', 'conserva su fila (y el nombre que puso el profesor)');
  assert.equal(leerDB("SELECT COUNT(*) AS n FROM participantes WHERE nombre = 'Carla Gómez'").n, 0, 'no se creó otra fila');
  const intruso = (await cuentaNueva('Intruso', 'intruso@test.local')).http;
  const res = await intruso.post('/unirse', { codigo: s.coda, matricula: 'CA-100' });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /ya la usa otra persona/);
  assert.equal(leerDB('SELECT cuenta_id FROM participantes WHERE id = ?', fila.id).cuenta_id, fila.cuenta_id);
});

test('no se une a un código inválido, a una sesión cerrada ni a la suya', async () => {
  const dani = (await cuentaNueva('Dani Solís', 'dani@test.local')).http;
  let res = await dani.post('/unirse', { codigo: 'NOEXISTE' });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /no corresponde a ninguna sesión/);
  await profe.post(`/admin/sesion/${s.b}/estado`); // alterna: queda cerrada
  assert.equal(leerDB('SELECT abierta FROM sesiones WHERE id = ?', s.b).abierta, 0);
  res = await dani.post('/unirse', { codigo: s.codb });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /está cerrada/);
  res = await profe.post('/unirse', { codigo: s.coda });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Esa sesión es tuya/);
  assert.equal((await cliente().post('/unirse', { codigo: s.coda })).status, 302, 'sin cuenta, al inicio');
});

test('una cuenta es profesor y estudiante: en el panel actúa como profesor', async () => {
  const { http } = await cuentaNueva('Elena Mora', 'elena@test.local');
  await http.post('/unirse', { codigo: s.coda });
  assert.equal((await http.fetch('/admin/sesiones')).status, 200);
  const res = await http.post('/admin/sesiones', { nombre: 'De Elena', fecha: '2026-12-21', rubrica: 'general', umbral: '70', modalidad: 'individual' });
  const suya = Number(destino(res).split('/').pop());
  assert.equal(leerDB('SELECT p.correo FROM sesiones s JOIN profesores p ON p.id = s.profesor_id WHERE s.id = ?', suya).correo, 'elena@test.local');
  // Sigue en su sesión de estudiante al volver
  assert.equal((await http.fetch('/participantes')).status, 200);
  // Elegir una sesión que no es suya no funciona
  assert.equal((await http.post('/elegir-sesion', { sesion_id: s.b })).status, 403);
});

test('el ingreso es uno solo con correo; las cookies de otra cuenta no sirven', async () => {
  const { http } = await cuentaNueva('Fabi Luna', 'fabi@test.local');
  await http.post('/salir');
  assert.equal((await http.post('/entrar', { correo: 'FABI@test.local ', clave: 'mal' })).status, 401);
  const res = await http.post('/entrar', { correo: 'FABI@test.local ', clave: 'secreto12' });
  assert.equal(destino(res), '/elegir-sesion');
  const conEnlace = await cliente().post('/entrar', { correo: 'fabi@test.local', clave: 'secreto12', codigo: s.coda });
  assert.equal(destino(conEnlace), `/s/${s.coda}`);
});

test('crear cuenta exige aceptar los términos y confirmar el correo', async () => {
  const http = cliente();
  let res = await http.post('/registro', { nombre: 'Gabi Paz', correo: 'gabi@test.local', clave: 'secreto12', repetir: 'secreto12' });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /acepta los términos/);
  res = await http.post('/registro', { nombre: 'Gabi Paz', correo: 'gabi@test.local', clave: 'secreto12', repetir: 'secreto12', terminos: '1' });
  assert.match(await res.text(), /Te enviamos un enlace a gabi@test\.local/);
  assert.equal(destino(await http.fetch('/elegir-sesion')), '/', 'sin confirmar no ha entrado');
  res = await http.post('/entrar', { correo: 'gabi@test.local', clave: 'secreto12' });
  assert.equal(res.status, 403);
  assert.match(await res.text(), /Falta confirmar tu correo/);
  // Pedir otro: el enlace anterior deja de servir
  const viejo = enlaceEn('gabi@test.local', '/confirmar/');
  await http.post('/confirmar/reenviar', { correo: 'gabi@test.local' });
  const nuevo = enlaceEn('gabi@test.local', '/confirmar/');
  assert.notEqual(viejo, nuevo);
  assert.equal((await http.fetch(viejo)).status, 400);
  assert.equal(destino(await http.fetch(nuevo)), '/elegir-sesion');
  assert.equal((await http.fetch(nuevo)).status, 400, 'se usa una sola vez');
  assert.equal(destino(await cliente().post('/entrar', { correo: 'gabi@test.local', clave: 'secreto12' })), '/elegir-sesion');
  // Reenviar a un correo que no existe responde igual
  assert.match(await (await cliente().post('/confirmar/reenviar', { correo: 'nadie@test.local' })).text(), /Si hay una cuenta con ese correo/);
  assert.equal(correosPara('nadie@test.local').length, 0);
});

test('recuperar la contraseña por correo', async () => {
  const { http } = await cuentaNueva('Hugo Rey', 'hugo@test.local');
  let res = await cliente().post('/recuperar', { correo: 'HUGO@test.local' });
  assert.match(await res.text(), /te enviamos un enlace/);
  const enlace = enlaceEn('hugo@test.local', '/restablecer/');
  const otro = cliente();
  assert.equal((await otro.fetch(enlace)).status, 200);
  res = await otro.post(enlace, { nueva: 'corta', repetir: 'corta' });
  assert.equal(res.status, 400);
  res = await otro.post(enlace, { nueva: 'nueva-clave-1', repetir: 'nueva-clave-1' });
  assert.equal(destino(res), '/elegir-sesion');
  assert.equal((await otro.fetch(enlace)).status, 400, 'se usa una sola vez');
  assert.equal(destino(await http.fetch('/elegir-sesion')), '/', 'el ingreso con la contraseña anterior se cerró');
  assert.equal((await cliente().post('/entrar', { correo: 'hugo@test.local', clave: 'secreto12' })).status, 401);
  assert.equal(destino(await cliente().post('/entrar', { correo: 'hugo@test.local', clave: 'nueva-clave-1' })), '/elegir-sesion');
  // A un correo sin cuenta no se envía nada, pero la respuesta es la misma
  assert.match(await (await cliente().post('/recuperar', { correo: 'nadie2@test.local' })).text(), /te enviamos un enlace/);
  assert.equal(correosPara('nadie2@test.local').length, 0);
});

test('invitar por correo: llega el enlace, se ve quién se unió y respeta el tope', async () => {
  const res = await profe.post(`/admin/sesion/${s.a}/invitar`, { correos: 'inv1@test.local, mal-correo\ninv2@test.local\ninv1@test.local' });
  assert.equal(destino(res), `/admin/sesion/${s.a}#compartir`);
  assert.match(correosPara('inv1@test.local')[0].texto, new RegExp(`/s/${s.coda}`));
  assert.equal(correosPara('inv1@test.local').length, 1, 'repetido en la lista: un solo correo');
  const { http } = await cuentaNueva('Invitada Uno', 'inv1@test.local', { codigo: s.coda });
  await http.post('/unirse', { codigo: s.coda });
  const pagina = await profe.texto(`/admin/sesion/${s.a}`);
  assert.match(pagina, /inv1@test\.local<\/td>\s*<td><span class="chip-info abierta">/);
  assert.match(pagina, /inv2@test\.local/);
});

test('topes: estudiantes por sesión y sesiones abiertas por profesor', async () => {
  // A: Carla (lista), Beto, Elena e Invitada Uno = 4; inv2 está invitada y pendiente
  const n = () => leerDB('SELECT COUNT(*) AS n FROM participantes WHERE sesion_id = ?', s.a).n;
  assert.equal(n(), 4);
  let res = await profe.post(`/admin/sesion/${s.a}/invitar`, { correos: 'inv3@test.local' });
  assert.equal(correosPara('inv3@test.local').length, 0, 'el cupo que queda es de la invitación pendiente');
  await profe.post(`/admin/sesion/${s.a}/participantes`, { nombre: 'Quinta Persona', matricula: 'QP-500' });
  assert.equal(n(), 5);
  await profe.post(`/admin/sesion/${s.a}/participantes`, { nombre: 'Sexta Persona', matricula: 'SP-600' });
  assert.equal(n(), 5, 'el profesor no pasa del tope');
  const { http } = await cuentaNueva('Llega Tarde', 'tarde@test.local');
  res = await http.post('/unirse', { codigo: s.coda });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /máximo de 5 estudiantes/);
  // Quien ya está en la lista sí puede ocupar su lugar aunque esté llena
  assert.equal(destino(await http.post('/unirse', { codigo: s.coda, matricula: 'QP-500' })), '/participantes');

  // Sesiones: A abierta, B cerrada; se pueden abrir 2 más y no una cuarta, ni reabrir B
  const crear = (nombre) => profe.post('/admin/sesiones', { nombre, fecha: '2026-12-22', rubrica: 'general', umbral: '70', modalidad: 'individual' });
  assert.match(destino(await crear('Sesión C')), /\/admin\/sesion\/\d+/);
  assert.match(destino(await crear('Sesión D')), /\/admin\/sesion\/\d+/);
  res = await crear('Sesión E');
  assert.equal(res.status, 400);
  assert.match(await res.text(), /hasta 3 sesiones abiertas/);
  await profe.post(`/admin/sesion/${s.b}/estado`);
  assert.equal(leerDB('SELECT abierta FROM sesiones WHERE id = ?', s.b).abierta, 0, 'no se reabre por encima del tope');
});

test('el administrador general ve el panel de cualquier cuenta y la lista con el último ingreso', async () => {
  const r = spawnSync(process.execPath, ['scripts/crear-admin.js', 'jefe@test.local'], { cwd: raiz, env: ENV });
  assert.equal(r.status, 0, r.stderr.toString());
  const temporal = r.stdout.toString().match(/solo se muestra ahora\): (\S+)/)[1];
  const jefe = cliente();
  assert.equal(destino(await jefe.post('/entrar', { correo: 'jefe@test.local', clave: temporal })), '/admin/profesores');
  const lista = await jefe.texto('/admin/profesores');
  assert.match(lista, /profe@test\.local · 4 sesiones · en 0 sesiones como estudiante · último ingreso/);
  assert.equal(destino(await jefe.fetch('/admin/sesiones')), '/admin/profesores');
  const idProfe = leerDB("SELECT id FROM profesores WHERE correo = 'profe@test.local'").id;
  assert.equal(destino(await jefe.post(`/admin/profesor/${idProfe}/ver`)), '/admin');
  const panel = await jefe.texto('/admin/sesiones');
  assert.match(panel, /Viendo el panel de/);
  assert.match(panel, /Sesión A/);
  assert.equal(destino(await jefe.post('/admin/ver/salir')), '/admin/profesores');
  assert.equal(destino(await jefe.fetch('/admin/sesiones')), '/admin/profesores');
  // Un profesor no puede usarlo
  await profe.post(`/admin/profesor/${idProfe}/ver`);
  assert.doesNotMatch(await profe.texto('/admin/sesiones'), /Viendo el panel de/);
});
