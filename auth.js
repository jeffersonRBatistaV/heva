// Cuentas del panel: cada profesor tiene la suya (tabla `profesores`) con correo y contraseña cifrada (scrypt + sal).
// Versión abierta: cualquiera crea su cuenta de profesor y entra al momento. El administrador general (rol 'admin')
// no aprueba nada: solo puede desactivar, reactivar o restablecer cuentas.
// El primer profesor sale del administrador que había antes (tabla `config`) o, en una base nueva, de ADMIN_EMAIL y
// ADMIN_PASSWORD en .env. El administrador general se crea con scripts/crear-admin.js.
const crypto = require('crypto');
const { db, q } = require('./db');

const leer = (k) => db.prepare('SELECT valor FROM config WHERE clave = ?').get(k)?.valor ?? null;

function cifrar(clave) {
  const sal = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(clave), sal, 64);
  return `scrypt$${sal.toString('hex')}$${h.toString('hex')}`;
}

// Compara una contraseña con un hash "scrypt$sal$hash"
function coincide(clave, guardada) {
  if (!guardada) return false;
  const [, salHex, hHex] = String(guardada).split('$');
  if (!salHex || !hHex) return false;
  const h = crypto.scryptSync(String(clave || ''), Buffer.from(salHex, 'hex'), 64);
  return crypto.timingSafeEqual(h, Buffer.from(hHex, 'hex'));
}
// Se compara contra este hash cuando el correo no existe, para que el tiempo no delate qué correos hay
const HASH_FALSO = cifrar(crypto.randomBytes(16).toString('hex'));

// Correo: no distingue mayúsculas ni espacios
const normalizarCorreo = (s) => String(s || '').trim().toLowerCase().slice(0, 120);
const correoValido = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const limpiarNombre = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);

function errorCuenta(mensaje) {
  const e = new Error(mensaje);
  e.codigo = 'CUENTA';
  return e;
}

const cuenta = (id) => (id ? db.prepare('SELECT * FROM profesores WHERE id = ?').get(id) : null);
const cuentaPorCorreo = (correo) => db.prepare('SELECT * FROM profesores WHERE correo = ?').get(normalizarCorreo(correo));

// Devuelve la cuenta si el correo y la contraseña son correctos (en cualquier estado), o null
function verificarCuenta(correo, clave) {
  const c = cuentaPorCorreo(correo);
  const ok = coincide(clave, c ? c.clave : HASH_FALSO);
  return ok && c ? c : null;
}

// ¿Hay que cambiar la contraseña antes de usar el panel? EXIGIR_CAMBIO_CLAVE=0 lo desactiva (p. ej. en QA)
const debeCambiar = (c) => !!c && process.env.EXIGIR_CAMBIO_CLAVE !== '0' && c.debe_cambiar === 1;

// temporal: la contraseña la puso otra persona (el administrador o la inicial) y hay que cambiarla al entrar
function cambiarClave(id, nueva, temporal = false) {
  db.prepare('UPDATE profesores SET clave = ?, debe_cambiar = ?, clave_version = clave_version + 1 WHERE id = ?').run(cifrar(nueva), temporal ? 1 : 0, id);
}

function cambiarCorreo(id, nuevo) {
  const correo = normalizarCorreo(nuevo);
  if (!correoValido(correo)) throw errorCuenta('Escribe un correo válido, por ejemplo nombre@correo.com.');
  const otro = cuentaPorCorreo(correo);
  if (otro && otro.id !== id) throw errorCuenta('Ese correo ya lo usa otra cuenta.');
  db.prepare('UPDATE profesores SET correo = ? WHERE id = ?').run(correo, id);
}

// Registro libre: la cuenta queda activa al momento. Sirve para crear sesiones y para unirse a las de otros.
// verificado: false si debe confirmar el correo antes de usarla
function solicitarCuenta(nombre, correo, clave, { verificado = true } = {}) {
  const n = limpiarNombre(nombre), c = normalizarCorreo(correo);
  if (!n) throw errorCuenta('Escribe tu nombre completo.');
  if (!correoValido(c)) throw errorCuenta('Escribe un correo válido, por ejemplo nombre@correo.com.');
  if (String(clave || '').length < 8) throw errorCuenta('La contraseña debe tener al menos 8 caracteres.');
  if (cuentaPorCorreo(c)) throw errorCuenta('Ya hay una cuenta con ese correo. Si es tuya, entra con tu contraseña.');
  // Sus copias de las rúbricas se crean la primera vez que abre el panel (q.rubricaGeneralDe)
  return Number(db.prepare(
    "INSERT INTO profesores (nombre, correo, clave, rol, estado, aprobado_en, verificado, terminos_en) VALUES (?, ?, ?, 'profesor', 'activo', datetime('now'), ?, datetime('now'))"
  ).run(n, c, cifrar(clave), verificado ? 1 : 0).lastInsertRowid);
}

// ---------- Enlaces de un solo uso (por correo) ----------
const hashToken = (t) => crypto.createHash('sha256').update(String(t || '')).digest('hex');
// Crea un enlace nuevo; los anteriores del mismo tipo de esa cuenta dejan de valer
function crearToken(cuentaId, tipo, horas, dato = null) {
  const t = crypto.randomBytes(32).toString('base64url');
  db.prepare("UPDATE tokens SET usado_en = datetime('now') WHERE cuenta_id = ? AND tipo = ? AND usado_en IS NULL").run(cuentaId, tipo);
  db.prepare(`INSERT INTO tokens (hash, cuenta_id, tipo, dato, expira_en) VALUES (?, ?, ?, ?, datetime('now', ?))`)
    .run(hashToken(t), cuentaId, tipo, dato, `+${Number(horas)} hours`);
  return t;
}
// El token vigente (sin usar ni vencido) o null
const verToken = (t, tipo) =>
  db.prepare("SELECT * FROM tokens WHERE hash = ? AND tipo = ? AND usado_en IS NULL AND expira_en > datetime('now')").get(hashToken(t), tipo) || null;
// Lo marca como usado y lo devuelve (o null si ya no vale)
function usarToken(t, tipo) {
  const fila = verToken(t, tipo);
  if (!fila) return null;
  const r = db.prepare("UPDATE tokens SET usado_en = datetime('now') WHERE hash = ? AND usado_en IS NULL").run(fila.hash);
  return r.changes ? fila : null;
}
const marcarVerificado = (id) => db.prepare('UPDATE profesores SET verificado = 1 WHERE id = ?').run(id);
// ¿Le falta confirmar el correo para poder usar la cuenta?
function sinConfirmar(c) {
  return !!c && c.verificado !== 1 && process.env.EXIGIR_CONFIRMACION !== '0';
}

// ---------- Acciones del administrador general ----------
const profesores = () =>
  db.prepare(
    `SELECT p.id, p.nombre, p.correo, p.rol, p.estado, p.creado_en, p.aprobado_en, p.ultimo_ingreso, p.verificado,
            (SELECT COUNT(*) FROM sesiones s WHERE s.profesor_id = p.id) AS n_sesiones,
            (SELECT COUNT(*) FROM participantes x WHERE x.cuenta_id = p.id) AS n_inscripciones
       FROM profesores p WHERE p.rol = 'profesor'
      ORDER BY p.estado = 'pendiente' DESC, p.ultimo_ingreso IS NULL, p.ultimo_ingreso DESC, p.nombre, p.id`
  ).all();

function profesorDeAdmin(id) {
  const c = cuenta(id);
  if (!c || c.rol !== 'profesor') throw errorCuenta('Esa cuenta no existe.');
  return c;
}
function aceptar(id) {
  const c = profesorDeAdmin(id);
  if (c.estado !== 'pendiente') throw errorCuenta(`${c.nombre} ya no está pendiente.`);
  db.prepare("UPDATE profesores SET estado = 'activo', aprobado_en = datetime('now') WHERE id = ?").run(id);
  for (const tipo of ['trabajo', 'defensa', 'autoeval']) q.rubricaGeneralDe(id, tipo); // sus copias de las rúbricas
  return c;
}
function rechazar(id) {
  const c = profesorDeAdmin(id);
  if (c.estado !== 'pendiente') throw errorCuenta(`${c.nombre} ya no está pendiente.`);
  db.prepare("DELETE FROM profesores WHERE id = ? AND estado = 'pendiente'").run(id);
  return c;
}
// Desactivar cierra sus ingresos abiertos; sus sesiones y datos quedan intactos
function desactivar(id) {
  const c = profesorDeAdmin(id);
  db.prepare("UPDATE profesores SET estado = 'desactivado', clave_version = clave_version + 1 WHERE id = ?").run(id);
  return c;
}
function reactivar(id) {
  const c = profesorDeAdmin(id);
  if (c.estado !== 'desactivado') throw errorCuenta(`${c.nombre} no está desactivado.`);
  db.prepare("UPDATE profesores SET estado = 'activo' WHERE id = ?").run(id);
  return c;
}
// Contraseña temporal para quien la olvidó: se muestra una vez y hay que cambiarla al entrar
function restablecer(id) {
  const c = profesorDeAdmin(id);
  const temporal = crypto.randomBytes(9).toString('base64url');
  cambiarClave(id, temporal, true);
  return { cuenta: c, temporal };
}
function crearAdmin(correo) {
  const c = normalizarCorreo(correo);
  if (!correoValido(c)) throw errorCuenta('Escribe un correo válido.');
  if (cuentaPorCorreo(c)) throw errorCuenta('Ya hay una cuenta con ese correo.');
  const temporal = crypto.randomBytes(9).toString('base64url');
  db.prepare("INSERT INTO profesores (nombre, correo, clave, rol, estado, debe_cambiar, aprobado_en, verificado) VALUES ('Administrador general', ?, ?, 'admin', 'activo', 1, datetime('now'), 1)").run(c, cifrar(temporal));
  return temporal;
}
const marcarIngresoCuenta = (id) => db.prepare("UPDATE profesores SET ultimo_ingreso = datetime('now') WHERE id = ?").run(id);
const marcarTutorialVisto = (id) => db.prepare('UPDATE profesores SET tutorial_visto = 1 WHERE id = ?').run(id);
// Guarda la última versión de novedades vista (ver novedades.js)
const marcarNovedadesVisto = (id, version) => db.prepare('UPDATE profesores SET novedades_visto = MAX(novedades_visto, ?) WHERE id = ?').run(version, id);

// ---------- Arranque: el primer profesor ----------
// Con una base de antes, el administrador que había (tabla config) pasa a ser el primer profesor con su misma
// contraseña. En una base nueva se toma de .env. Las sesiones y rúbricas sin dueño quedan a su nombre.
{
  const aviso = [];
  // Heva: en una base nueva no se crea ninguna cuenta; cada quien crea la suya. Solo se crea un primer profesor
  // si viene de una base anterior (tabla config) o si .env trae ADMIN_EMAIL.
  if (!db.prepare("SELECT 1 FROM profesores WHERE rol = 'profesor' LIMIT 1").get() && (leer('admin_correo') || process.env.ADMIN_EMAIL)) {
    let correo = leer('admin_correo');
    let clave = leer('admin_clave');
    if (!correo) {
      correo = normalizarCorreo(process.env.ADMIN_EMAIL || 'admin@example.com');
      if (!process.env.ADMIN_EMAIL) aviso.push(`correo: ${correo}`);
    }
    let debe = leer('admin_debe_cambiar') === '1';
    if (!clave) {
      let inicial = String(process.env.ADMIN_PASSWORD || '');
      if (inicial.length < 8) {
        inicial = crypto.randomBytes(12).toString('base64url');
        aviso.push(`contraseña: ${inicial}`);
      }
      clave = cifrar(inicial);
      debe = true;
    }
    // Si su contraseña sigue siendo la de .env, es la inicial: tendrá que cambiarla
    if (process.env.ADMIN_PASSWORD && coincide(process.env.ADMIN_PASSWORD, clave)) debe = true;
    db.prepare(
      `INSERT INTO profesores (nombre, correo, clave, rol, estado, clave_version, debe_cambiar, tutorial_visto, aprobado_en, verificado)
       VALUES ('Profesor', ?, ?, 'profesor', 'activo', ?, ?, ?, datetime('now'), 1)`
    ).run(normalizarCorreo(correo), clave, Number(leer('admin_version') || 1), debe ? 1 : 0, leer('admin_tutorial_visto') === '1' ? 1 : 0);
    if (aviso.length) console.log(`Acceso inicial del profesor (cámbialo en Configuración): ${aviso.join(' · ')}`);
  }
  const primero = db.prepare("SELECT id FROM profesores WHERE rol = 'profesor' ORDER BY id LIMIT 1").get()?.id;
  if (primero) {
    db.prepare('UPDATE sesiones SET profesor_id = ? WHERE profesor_id IS NULL').run(primero);
    db.prepare('UPDATE rubricas SET profesor_id = ? WHERE profesor_id IS NULL').run(primero);
  }

  // v18, una sola vez: las sesiones abiertas reciben Defensa y Autoevaluación; las cerradas quedan solo con Trabajo,
  // para no cambiar resultados ya publicados. La marca evita reactivar después lo que el profesor ponga en "Ninguna".
  // Va aquí y no en db.js porque en una base antigua las sesiones aún no tenían profesor.
  if (q.leerConfig('v18_rubricas_sembradas') !== '1') {
    for (const pr of db.prepare("SELECT id FROM profesores WHERE rol = 'profesor'").all()) {
      const defensa = q.rubricaGeneralDe(pr.id, 'defensa');
      const autoeval = q.rubricaGeneralDe(pr.id, 'autoeval');
      db.prepare(
        `UPDATE sesiones SET rubrica_defensa_id = ?, rubrica_autoeval_id = ?, defensa_desde = datetime('now')
          WHERE profesor_id = ? AND abierta = 1`
      ).run(defensa, autoeval, pr.id);
    }
    q.escribirConfig('v18_rubricas_sembradas', '1');
  }
}

module.exports = {
  cifrar, coincide, normalizarCorreo, correoValido,
  cuenta, cuentaPorCorreo, verificarCuenta, debeCambiar, cambiarClave, cambiarCorreo, solicitarCuenta,
  crearToken, verToken, usarToken, marcarVerificado, sinConfirmar,
  profesores, aceptar, rechazar, desactivar, reactivar, restablecer, crearAdmin, marcarIngresoCuenta, marcarTutorialVisto, marcarNovedadesVisto,
};
