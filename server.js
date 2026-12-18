const path = require('path');
const fs = require('fs');

const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

// Sin un secreto propio cualquiera podría falsificar las cookies de sesión: en producción no se arranca.
const SESSION_SECRET = (process.env.SESSION_SECRET || '').trim();
if (!SESSION_SECRET && process.env.NODE_ENV === 'production') {
  console.error('Falta SESSION_SECRET: defínelo en .env antes de arrancar en producción.');
  process.exit(1);
}

const express = require('express');
const cookieSession = require('cookie-session');
const rateLimit = require('express-rate-limit');
const { q } = require('./db');
const crypto = require('crypto');
const { cuenta, debeCambiar } = require('./auth');
const { ESCALA } = require('./escala');
const novedades = require('./novedades');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const config = {
  minEvaluaciones: Number(process.env.MIN_EVALUACIONES || 1),
  notaAprobacion: Number(process.env.NOTA_APROBACION || 80),
  // Para ver su resultado, el estudiante debe evaluar al menos este % de las rondas en que estuvo conectado…
  porcentajeParaVer: Number(process.env.PORCENTAJE_PARA_VER || 80),
  // …y haber estado conectado en más de este % de las rondas de la sesión
  presenciaMinima: Number(process.env.PRESENCIA_MINIMA || 50),
  // Minutos que siguen abiertos para evaluar después de cerrarse una ronda (solo para quien estaba conectado)
  margenMinutos: Number(process.env.MARGEN_MINUTOS || 5),
  // Heva: nombre de la plataforma, en la cabecera, los correos y los términos
  nombre: process.env.NOMBRE_PLATAFORMA || 'Heva',
  // Correo de contacto que aparece en los términos (opcional)
  contacto: process.env.CORREO_CONTACTO || '',
  // Hay que abrir el enlace del correo antes de usar la cuenta. EXIGIR_CONFIRMACION=0 lo desactiva (QA, pruebas)
  exigirConfirmacion: process.env.EXIGIR_CONFIRMACION !== '0',
  // Topes por profesor; 0 = sin tope
  topeSesiones: Number(process.env.TOPE_SESIONES_ABIERTAS ?? 3),
  topeEstudiantes: Number(process.env.TOPE_ESTUDIANTES ?? 30),
};

if (!SESSION_SECRET) {
  console.warn('⚠ Define SESSION_SECRET en .env (usando un valor inseguro de desarrollo).');
}

const ASSET_VER = Date.now().toString(36);

// 2026-11-17 → 17/11/2026
function fecha(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function iniciales(nombre) {
  const p = String(nombre || '').trim().split(/\s+/);
  return ((p[0]?.[0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}

const ICONOS = {
  check: '<path d="M4 10.5l3.5 3.5L16 5.5"/>',
  x: '<path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/>',
  reloj: '<circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.5 2"/>',
  flecha: '<path d="M12 5l-5 5 5 5"/>',
  buscar: '<circle cx="9" cy="9" r="5.5"/><path d="M13.2 13.2L17 17"/>',
  descargar: '<path d="M10 3.5v9M6 9l4 4 4-4M4 16.5h12"/>',
  mas: '<path d="M10 4.5v11M4.5 10h11"/>',
  basura: '<path d="M4.5 6h11M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6"/>',
  alerta: '<path d="M10 3.5l7 12.5H3z"/><path d="M10 8.5v3.2M10 14h.01"/>',
  chispa: '<path d="M9 2.5l1.5 4 4 1.5-4 1.5L9 13.5 7.5 9.5l-4-1.5 4-1.5z"/><path d="M15 12l.7 1.8 1.8.7-1.8.7L15 17l-.7-1.8-1.8-.7 1.8-.7z"/>',
};
function icono(nombre, tam = 16) {
  return `<svg width="${tam}" height="${tam}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONOS[nombre] || ''}</svg>`;
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Encabezados de seguridad del navegador. Los scripts en línea llevan un nonce distinto por petición.
app.use((req, res, next) => {
  const nonce = crypto.randomBytes(16).toString('base64');
  res.locals.nonce = nonce;
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}' https://cdn.jsdelivr.net`,
      "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=31536000',
  });
  next();
});

app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.use(express.urlencoded({ extended: true, limit: '50kb' }));
app.use(
  cookieSession({
    name: 'hev',
    secret: SESSION_SECRET || 'dev-secret',
    maxAge: 1000 * 60 * 60 * 24 * 180,
    sameSite: 'lax',
    httpOnly: true,
  })
);
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: Number(process.env.LIMITE_PETICIONES || 600), // por IP y minuto; un aula comparte IP
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // Las consultas de estado en vivo (cada pocos segundos por estudiante) no cuentan: un aula entera comparte IP
    skip: (req) => req.method === 'GET' && /^\/(estado\.json|admin\/sesion\/\d+\/ronda\.json)$/.test(req.path),
  })
);

// Usuario actual + helpers para las vistas
app.use((req, res, next) => {
  // Cuenta del panel (profesor o administrador general). Si se desactivó o cambió su contraseña, el ingreso se cierra.
  // Las cookies de antes (un solo administrador, sin cuenta) ya no valen: hay que volver a entrar una vez.
  if (req.session.admin) req.session.admin = undefined;
  let prof = req.session.cuentaId ? cuenta(req.session.cuentaId) : null;
  if (prof && (prof.estado !== 'activo' || prof.clave_version !== req.session.cuentaVer)) prof = null;
  if (!prof) req.session.cuentaId = null;
  req.profesor = prof;
  // La inscripción en la que trabaja como estudiante: debe ser de esta misma cuenta.
  // En el panel (/admin) actúa como profesor, así que ahí no hay inscripción activa (se conserva para cuando vuelva).
  let u = prof && req.session.participanteId ? q.participantePorId(req.session.participanteId) : null;
  if (u && u.cuenta_id !== prof.id) u = null;
  if (!u) req.session.participanteId = null;
  req.usuario = u && !req.path.startsWith('/admin') ? u : null;
  res.locals.usuario = req.usuario;
  res.locals.esAdmin = !!prof;
  res.locals.cuenta = prof;
  res.locals.esAdminGeneral = !!prof && prof.rol === 'admin';
  res.locals.cambioObligatorio = debeCambiar(prof);
  // ¿Falta mostrar el tutorial a esta persona? (solo la primera vez que entra)
  const enPanel = !!prof && req.path.startsWith('/admin');
  res.locals.tutorialPendiente = req.usuario ? !req.usuario.tutorial_visto : enPanel ? prof.rol === 'profesor' && !prof.tutorial_visto && !debeCambiar(prof) : false;
  // Novedades por versión: solo lo publicado después de lo último que vio
  const publicoNovedades = req.usuario ? 'estudiante' : enPanel ? (prof.rol === 'admin' ? 'admin' : 'profesor') : null;
  res.locals.novedades = publicoNovedades ? novedades.pendientes(publicoNovedades, (req.usuario || prof).novedades_visto) : [];
  res.locals.novedadesPendientes = res.locals.novedades.length > 0;
  res.locals.config = config;
  res.locals.ruta = req.path;
  res.locals.estado = (r) => {
    if (!r || r.n_eval < config.minEvaluaciones || r.promedio == null) return 'pendiente';
    return r.promedio >= (r.umbral ?? config.notaAprobacion) ? 'aprobado' : 'reprobado';
  };
  res.locals.escala = ESCALA;
  res.locals.fecha = fecha;
  res.locals.iniciales = iniciales;
  // "1 evaluación" / "3 evaluaciones"
  res.locals.plural = (n, uno, varios) => `${n} ${Number(n) === 1 ? uno : varios}`;
  res.locals.icono = icono;
  res.locals.assetVer = ASSET_VER;
  res.locals.flash = req.session.flash || null;
  res.locals.flashError = req.session.flashError || null;
  req.session.flashError = null;
  req.session.flash = null;
  next();
});

// Anti-CSRF: un POST solo se acepta si viene de esta misma página. Los navegadores siempre envían Origin
// en los POST, también desde otros subdominios del mismo sitio, que SameSite=Lax no frena.
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origen = req.get('origin');
  let ok;
  if (origen) {
    try { ok = new URL(origen).host === req.get('host'); } catch { ok = false; }
  } else {
    ok = (req.get('sec-fetch-site') || 'same-origin') === 'same-origin';
  }
  if (ok) return next();
  res.status(403).render('mensaje', { titulo: 'Solicitud rechazada', texto: 'La solicitud no vino desde esta página. Vuelve a la aplicación e inténtalo de nuevo.' });
});
app.locals.cfgEval = config;
const publico = require('./routes/public');
// Avisos del estudiante (rondas que aún puede evaluar, riesgo de bloquear su resultado) en la cabecera de cada página
app.use((req, res, next) => {
  res.locals.avisos = req.usuario && req.method === 'GET' && !req.path.endsWith('.json') ? publico.avisosDe(req.usuario, config) : [];
  next();
});
app.use('/', publico);
app.use('/admin', require('./routes/admin'));

app.use((req, res) => res.status(404).render('mensaje', { titulo: 'No encontrado', texto: 'La página no existe.' }));
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).render('mensaje', { titulo: 'Error', texto: 'Ocurrió un error inesperado.' });
});

app.listen(PORT, '127.0.0.1', () => console.log(`Heteroevaluación en http://localhost:${PORT}`));
