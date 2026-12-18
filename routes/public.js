const express = require('express');
const rateLimit = require('express-rate-limit');
const { q, INSTRUMENTOS } = require('../db');
const {
  verificarCuenta, normalizarCorreo, debeCambiar, solicitarCuenta, cuenta, cuentaPorCorreo, cambiarClave, marcarIngresoCuenta,
  marcarTutorialVisto, marcarNovedadesVisto, crearToken, verToken, usarToken, marcarVerificado, sinConfirmar,
} = require('../auth');
const { enviarPlantilla } = require('../correo');
const { ultimaVersion } = require('../novedades');

const r = express.Router();

// Páginas del estudiante: hace falta una cuenta y haber elegido una de sus sesiones
function requiereUsuario(req, res, next) {
  if (!req.usuario) return res.redirect(req.profesor ? '/elegir-sesion' : '/');
  next();
}
// Solo hace falta haber entrado con la cuenta
function requiereCuentaPublica(req, res, next) {
  if (!req.profesor) return res.redirect('/');
  next();
}

// Sin espacios, sin tildes y en mayúsculas: la matrícula no distingue mayúsculas ni tildes
const limpiarMatricula = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '').toUpperCase().slice(0, 30);
const matriculaValida = (m) => /^[A-Z0-9-]{3,30}$/.test(m);

// modo: 'entrar' o 'registro'. `fija`: llegó con el enlace de una sesión.
function pantallaIngreso(res, extra = {}, status = 200) {
  res.status(status).render('inicio', {
    modo: 'entrar', error: null, errorRegistro: null, aviso: null,
    correo: '', registro: {}, fija: null,
    ...extra,
  });
}

// Dirección pública para los enlaces de los correos
const urlBase = (req) => (process.env.URL_PUBLICA || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
function enviarConfirmacion(req, c, codigo = null) {
  const t = crearToken(c.id, 'confirmar', 48, codigo || null);
  return enviarPlantilla(c.correo, 'confirmar', { p: cfg(req).nombre, nombre: c.nombre, url: `${urlBase(req)}/confirmar/${t}` });
}
// "Revisa tu correo": tras registrarse, al entrar sin haber confirmado o al pedir otro enlace
const pantallaRevisa = (res, extra = {}, status = 200) =>
  res.status(status).render('revisa-correo', { titulo: 'Revisa tu correo', texto: '', correo: '', codigo: '', ...extra });

r.get('/', (req, res) => {
  if (req.profesor) return res.redirect(req.profesor.rol === 'admin' ? '/admin/profesores' : req.usuario ? '/participantes' : '/elegir-sesion');
  pantallaIngreso(res, { modo: req.query.modo === 'registro' ? 'registro' : 'entrar' });
});

// Enlace para compartir una sesión: /s/CODIGO. Con la cuenta abierta, entra o pide confirmar para unirse.
r.get('/s/:codigo', (req, res) => {
  const fija = q.sesionPorCodigo(req.params.codigo);
  if (!fija) {
    return res.status(404).render('mensaje', { titulo: 'Enlace no válido', texto: 'Este enlace de sesión no existe o fue reemplazado. Pide el enlace actual a tu profesor.' });
  }
  if (req.profesor) {
    const p = q.inscripcionesDeCuenta(req.profesor.id).find((x) => x.sesion_id === fija.id);
    if (p) {
      elegirInscripcionActual(req, p);
      return res.redirect('/participantes');
    }
    return pantallaUnirse(res, { sesion: fija });
  }
  pantallaIngreso(res, { fija, modo: req.query.modo === 'registro' ? 'registro' : 'entrar' });
});

function pantallaUnirse(res, extra = {}, status = 200) {
  res.status(status).render('unirse', { sesion: null, codigo: '', matricula: '', error: null, ...extra });
}

// ¿Puede esta cuenta unirse a la sesión? Devuelve el motivo si no.
function motivoNoUnirse(req, s) {
  if (!s) return 'Ese código no corresponde a ninguna sesión. Revisa que esté bien escrito o pide el enlace a tu profesor.';
  if (!s.abierta) return `La sesión ${s.nombre} está cerrada: ya no admite estudiantes nuevos.`;
  if (s.profesor_id === req.profesor.id) return 'Esa sesión es tuya: la manejas desde el panel del profesor.';
  if (req.profesor.rol === 'admin') return 'La cuenta del administrador general no participa en sesiones.';
  return null;
}

// Unirse a una sesión con su código (y, si se quiere, la matrícula que usa en esa institución)
r.post('/unirse', requiereCuentaPublica, (req, res) => {
  const codigo = String(req.body.codigo || '').trim().toUpperCase().slice(0, 20);
  const matricula = limpiarMatricula(req.body.matricula);
  const s = q.sesionPorCodigo(codigo);
  const fallo = (error) => pantallaUnirse(res, { sesion: s && s.abierta ? s : null, codigo, matricula, error }, 400);
  const motivo = motivoNoUnirse(req, s);
  if (motivo) return fallo(motivo);
  if (matricula && !matriculaValida(matricula)) return fallo('La matrícula solo puede tener letras, números o guiones (de 3 a 30).');
  // Sin matrícula, el identificador de la inscripción es el correo de la cuenta
  const id = q.unirCuentaASesion(s.id, req.profesor.id, req.profesor.nombre, matricula || req.profesor.correo.toUpperCase(), cfg(req).topeEstudiantes);
  if (id === -1) return fallo(`La sesión ${s.nombre} ya tiene el máximo de ${cfg(req).topeEstudiantes} estudiantes. Avísale a tu profesor.`);
  if (!id) return fallo(`La matrícula ${matricula} ya la usa otra persona en esta sesión. Revísala o pide ayuda a tu profesor.`);
  elegirInscripcionActual(req, q.participantePorId(id));
  req.session.flash = `Te uniste a ${s.nombre}.`;
  res.redirect('/participantes');
});

r.get('/elegir-sesion', requiereCuentaPublica, (req, res) => {
  if (req.profesor.rol === 'admin') return res.redirect('/admin/profesores');
  res.render('elegir-sesion', {
    inscripciones: q.inscripcionesDeCuenta(req.profesor.id).map((p) => ({
      ...p, resumenRonda: q.resumenRonda(p.sesion_id, cfg(req).margenMinutos),
    })),
    actual: req.session.participanteId,
    misSesiones: q.sesiones(req.profesor.id).length,
  });
});

r.post('/elegir-sesion', requiereCuentaPublica, (req, res) => {
  const id = Number(req.body.sesion_id);
  const p = q.inscripcionesDeCuenta(req.profesor.id).find((x) => x.sesion_id === id);
  if (!p) {
    return res.status(403).render('mensaje', {
      titulo: 'Sesión no disponible',
      texto: 'No estás inscrito en esa sesión. Para unirte, usa el código o el enlace que te dio tu profesor.',
      enlace: '/elegir-sesion',
      enlaceTexto: 'Ver mis sesiones',
    });
  }
  elegirInscripcionActual(req, p);
  res.redirect('/participantes');
});

function elegirInscripcionActual(req, p) {
  req.session.participanteId = p.id;
  req.session.pres = null;
  q.marcarIngreso(p.id);
  req.session.flash = `Ahora estás en ${p.sesion_nombre || q.participantePorId(p.id).sesion_nombre}.`;
}

function abrirCuenta(req, c) {
  req.session.cuentaId = c.id;
  req.session.cuentaVer = c.clave_version;
  req.session.participanteId = null;
  req.session.pres = null;
  marcarIngresoCuenta(c.id);
}
// Tras entrar o registrarse: si vino con el enlace de una sesión, sigue a ella; si no, a su inicio
function destinoTrasEntrar(c, fija) {
  if (debeCambiar(c)) return '/admin/configuracion'; // contraseña inicial o temporal: hay que cambiarla
  if (c.rol === 'admin') return '/admin/profesores';
  return fija ? `/s/${fija.codigo}` : '/elegir-sesion';
}

// Intentos fallidos por correo, no por IP: un aula entera comparte IP
const limiteEntrar = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `entrar|${normalizarCorreo(req.body.correo)}`,
  handler: (req, res) => pantallaIngreso(res, {
    correo: normalizarCorreo(req.body.correo),
    fija: req.body.codigo ? q.sesionPorCodigo(req.body.codigo) : null,
    error: 'Demasiados intentos fallidos con este correo. Espera 15 minutos y vuelve a intentarlo.',
  }, 429),
});

function entrar(req, res) {
  const fija = req.body.codigo ? q.sesionPorCodigo(req.body.codigo) : null;
  const correo = normalizarCorreo(req.body.correo);
  const fallo = (error, status) => pantallaIngreso(res, { correo, fija, error }, status);
  const c = verificarCuenta(req.body.correo, req.body.clave);
  if (!c) return fallo('El correo o la contraseña no son correctos.', 401);
  // Solo con la contraseña correcta se dice en qué estado está la cuenta
  if (c.estado !== 'activo') return fallo('Tu cuenta está desactivada. Escríbele al administrador de la plataforma.', 403);
  if (sinConfirmar(c)) {
    return pantallaRevisa(res, {
      titulo: 'Falta confirmar tu correo', correo: c.correo, codigo: fija ? fija.codigo : '',
      texto: `Antes de usar la cuenta, abre el enlace que enviamos a ${c.correo}. Si no lo encuentras (revisa también el correo no deseado), pide otro.`,
    }, 403);
  }
  abrirCuenta(req, c);
  res.redirect(destinoTrasEntrar(c, fija));
}
r.post('/entrar', limiteEntrar, entrar);
r.post('/entrar-admin', limiteEntrar, entrar); // ruta de antes: el ingreso ya es uno solo

// Crear cuenta: nombre, correo y contraseña. Queda activa al momento.
// Por IP: un aula entera comparte la conexión y se registra a la vez, así que el límite es holgado
const limiteRegistro = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.LIMITE_REGISTROS_HORA || 100),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => pantallaIngreso(res, { modo: 'registro', errorRegistro: 'Demasiadas cuentas creadas desde esta conexión. Vuelve a intentarlo en una hora.' }, 429),
});
r.post('/registro', limiteRegistro, async (req, res) => {
  const { nombre, correo, clave, repetir } = req.body;
  const fija = req.body.codigo ? q.sesionPorCodigo(req.body.codigo) : null;
  const registro = { nombre: String(nombre || '').slice(0, 80), correo: normalizarCorreo(correo) };
  const fallo = (errorRegistro) => pantallaIngreso(res, { modo: 'registro', errorRegistro, registro, fija }, 400);
  if (clave !== repetir) return fallo('Las dos contraseñas no coinciden. Escríbela igual en ambos campos.');
  if (req.body.terminos !== '1') return fallo('Para crear la cuenta, acepta los términos y la política de privacidad.');
  const exigir = cfg(req).exigirConfirmacion;
  let id;
  try {
    id = solicitarCuenta(nombre, correo, clave, { verificado: !exigir });
  } catch (e) {
    if (e.codigo !== 'CUENTA') throw e;
    return fallo(e.message);
  }
  const c = cuenta(id);
  if (exigir) {
    await enviarConfirmacion(req, c, fija ? fija.codigo : null);
    return pantallaRevisa(res, {
      titulo: 'Confirma tu correo', correo: c.correo, codigo: fija ? fija.codigo : '',
      texto: `Tu cuenta está creada. Te enviamos un enlace a ${c.correo}: ábrelo para empezar. Si no llega en unos minutos, revisa el correo no deseado o pide otro.`,
    });
  }
  abrirCuenta(req, c);
  req.session.flash = `Listo, ${c.nombre}: tu cuenta está creada.`;
  res.redirect(destinoTrasEntrar(c, fija));
});
r.post('/solicitar-cuenta', (req, res) => res.redirect(307, '/registro'));

// Pedir otro enlace de confirmación. La respuesta es la misma exista o no la cuenta.
const limiteCorreos = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `correo|${req.path}|${normalizarCorreo(req.body.correo)}`,
  handler: (req, res) => res.status(429).render('mensaje', { titulo: 'Demasiados intentos', texto: 'Ya pediste varios enlaces para este correo. Espera una hora y vuelve a intentarlo.' }),
});
r.post('/confirmar/reenviar', limiteCorreos, async (req, res) => {
  const c = cuentaPorCorreo(req.body.correo);
  const codigo = q.sesionPorCodigo(req.body.codigo)?.codigo || '';
  if (c && c.estado === 'activo' && sinConfirmar(c)) await enviarConfirmacion(req, c, codigo);
  pantallaRevisa(res, {
    titulo: 'Revisa tu correo', correo: normalizarCorreo(req.body.correo), codigo,
    texto: 'Si hay una cuenta con ese correo y falta confirmarla, te enviamos un enlace nuevo. Los anteriores ya no sirven.',
  });
});

r.get('/confirmar/:token', (req, res) => {
  const f = usarToken(req.params.token, 'confirmar');
  const c = f && cuenta(f.cuenta_id);
  if (!c || c.estado !== 'activo') {
    return res.status(400).render('mensaje', {
      titulo: 'Enlace vencido o ya usado',
      texto: 'Este enlace de confirmación ya no sirve. Entra con tu correo y tu contraseña para pedir otro.',
      enlace: '/', enlaceTexto: 'Ir a entrar',
    });
  }
  marcarVerificado(c.id);
  abrirCuenta(req, c);
  req.session.flash = `Correo confirmado. Te damos la bienvenida, ${c.nombre}.`;
  res.redirect(destinoTrasEntrar(c, f.dato ? q.sesionPorCodigo(f.dato) : null));
});

// Olvidé mi contraseña: llega un enlace de un solo uso, válido 1 hora
r.get('/recuperar', (req, res) => res.render('recuperar', { correo: '', enviado: false }));
r.post('/recuperar', limiteCorreos, async (req, res) => {
  const correo = normalizarCorreo(req.body.correo);
  const c = cuentaPorCorreo(correo);
  if (c && c.estado === 'activo') {
    const t = crearToken(c.id, 'recuperar', 1);
    await enviarPlantilla(c.correo, 'recuperar', { p: cfg(req).nombre, nombre: c.nombre, url: `${urlBase(req)}/restablecer/${t}` });
  }
  res.render('recuperar', { correo, enviado: true });
});

const enlaceRecuperarVencido = (res) => res.status(400).render('mensaje', {
  titulo: 'Enlace vencido o ya usado',
  texto: 'Este enlace para crear una contraseña nueva ya no sirve. Pide otro: vale 1 hora y se usa una sola vez.',
  enlace: '/recuperar', enlaceTexto: 'Pedir otro enlace',
});
r.get('/restablecer/:token', (req, res) => {
  if (!verToken(req.params.token, 'recuperar')) return enlaceRecuperarVencido(res);
  res.render('restablecer', { token: req.params.token, error: null });
});
r.post('/restablecer/:token', (req, res) => {
  const { nueva, repetir } = req.body;
  const fallo = (error) => res.status(400).render('restablecer', { token: req.params.token, error });
  if (!verToken(req.params.token, 'recuperar')) return enlaceRecuperarVencido(res);
  if (String(nueva || '').length < 8) return fallo('La contraseña debe tener al menos 8 caracteres.');
  if (nueva !== repetir) return fallo('Las dos contraseñas no coinciden.');
  const f = usarToken(req.params.token, 'recuperar');
  if (!f) return enlaceRecuperarVencido(res);
  cambiarClave(f.cuenta_id, nueva); // cierra los ingresos abiertos con la contraseña anterior
  marcarVerificado(f.cuenta_id); // abrir el enlace prueba que el correo es suyo
  const c = cuenta(f.cuenta_id);
  if (c.estado !== 'activo') return res.redirect('/');
  abrirCuenta(req, c);
  req.session.flash = 'Contraseña nueva guardada. Tus otros ingresos se cerraron.';
  res.redirect(destinoTrasEntrar(c, null));
});

r.get('/terminos', (req, res) => res.render('terminos'));

// Cambiar la contraseña: es la de la cuenta, en Configuración
r.get('/crear-clave', (req, res) => res.redirect(req.profesor ? '/admin/configuracion' : '/'));

// Marca el tutorial como visto (estudiante o profesor) para no volver a abrirlo solo. ?panel=1: se vio en el panel.
r.post('/tutorial/visto', (req, res) => {
  if (req.usuario && req.query.panel !== '1') q.marcarTutorialVisto(req.usuario.id);
  else if (req.profesor) marcarTutorialVisto(req.profesor.id);
  res.status(204).end();
});

r.post('/novedades/visto', (req, res) => {
  if (req.usuario && req.query.panel !== '1') q.marcarNovedadesVisto(req.profesor.id, ultimaVersion('estudiante'));
  else if (req.profesor) marcarNovedadesVisto(req.profesor.id, ultimaVersion(req.profesor.rol === 'admin' ? 'admin' : 'profesor'));
  res.status(204).end();
});

r.post('/salir', (req, res) => {
  req.session.participanteId = null;
  req.session.cuentaId = null;
  res.redirect('/');
});

function juntarNombres(nombres) {
  if (nombres.length <= 1) return nombres[0] || '';
  if (nombres.length === 2) return `${nombres[0]} y ${nombres[1]}`;
  return `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`;
}

// La evaluación es siempre por turnos. En una sesión grupal, la ronda es de un grupo entero.
// Firma del estado que ve el estudiante: si cambia (ronda, sesión o su grupo), su pantalla se recarga.
const firma = (u) => {
  const n = u.modalidad === 'grupal' && u.grupo ? q.miembrosDe(u.id).length : 0;
  // Quienes exponen: en una ronda improvisada cambian aunque el primero sea el mismo
  const exponen = q.miembrosRonda(u.sesion_id).map((m) => m.id).join('.');
  return `${u.abierta ? 1 : 0}|${u.expositor_id || ''}|${exponen}|${u.formacion_abierta ? 1 : 0}|${u.grupo || ''}|${n}|${u.rubrica_defensa_id || ''}|${u.rubrica_autoeval_id || ''}|${u.tardia_abierta ? 1 : 0}`;
};

const cfg = (req) => req.app.locals.cfgEval;

// Presencia: si hay una ronda abierta de otro grupo, el estudiante cuenta como conectado en ella.
// Se marca su presencia frente a cada integrante del grupo que expone. No se marca en su propio grupo.
// La cookie recuerda el último expositor marcado para no escribir en la base en cada consulta.
function marcarPresencia(req) {
  const u = req.usuario;
  if (!u || !u.abierta || !u.expositor_id) return;
  const miembros = q.miembrosRonda(u.sesion_id);
  const marca = `${u.expositor_id}:${miembros.map((m) => m.id).sort((a, b) => a - b).join(',')}`;
  if (req.session.pres === marca) return;
  if (miembros.some((m) => m.id === u.id)) return;
  for (const m of miembros) q.marcarPresencia(u.id, m.id);
  req.session.pres = marca;
}

// Instrumentos entre compañeros de la sesión del estudiante
const paresDe = (u) => (u.rubrica_defensa_id ? ['trabajo', 'defensa'] : ['trabajo']);
const rubricaDe = (u, tipo) => u[INSTRUMENTOS[tipo].columna];
// Lo que le falta enviar de un compañero que ya expuso
const faltaDe = (x, pares) => pares.filter((t) => (t === 'defensa' ? !x.evaluado_defensa : !x.evaluado));
// Una ronda cuenta como evaluada con el Trabajo y, si esa ronda la exige, también la Defensa
const completa = (x) => x.evaluado && (!x.defensa_requerida || x.evaluado_defensa);

// Avance hacia "Mi resultado". Cuentan las rondas de compañeros que ya expusieron:
// hay que haber estado conectado en más de presenciaMinima % de ellas, evaluar al menos porcentajeParaVer % de
// aquellas en que estuvo y, quien ya expuso, enviar su autoevaluación. El profesor puede desbloquear a mano.
function avance(u, c, rondas = q.rondasDe(u, c.margenMinutos)) {
  const total = rondas.length;
  const presentes = rondas.filter((x) => x.presente).length;
  // Solo suman las rondas en que estuvo: evaluar tarde una a la que faltó no infla el porcentaje
  const hechas = rondas.filter((x) => x.presente && completa(x)).length;
  const requeridas = Math.ceil((presentes * c.porcentajeParaVer) / 100 - 1e-9);
  const presenciaOk = presentes * 100 > total * c.presenciaMinima;
  // Rondas a las que tiene que haber estado para cumplir la presencia mínima
  const presenciaRequerida = Math.floor((total * c.presenciaMinima) / 100) + 1;
  const evalOk = hechas >= requeridas;
  const autoevalPendiente = !!u.rubrica_autoeval_id && !!u.expuso_en && !q.autoevalDe(u.id);
  const manual = !!u.resultado_desbloqueado;
  const habilitado = total === 0 || manual || (presenciaOk && evalOk && !autoevalPendiente);
  let motivo = null;
  if (!habilitado) {
    if (!presenciaOk) motivo = 'poca-presencia';
    else if (evalOk) motivo = 'falta-autoeval';
    // Con el Trabajo al día, lo que falta es la Defensa
    else motivo = rondas.filter((x) => x.presente && x.evaluado).length >= requeridas ? 'falta-defensa' : 'falta-evaluar';
  }
  return {
    total, presentes, hechas, requeridas, faltan: Math.max(0, requeridas - hechas),
    presenciaRequerida: Math.min(total, presenciaRequerida), manual, habilitado, motivo, autoevalPendiente,
  };
}

// Avisos para el estudiante: lo que aún puede enviar de rondas cerradas (margen o evaluación tardía)
// y riesgo de bloquear su resultado
function avisosDe(u, c) {
  if (!u || !u.abierta) return [];
  const rondas = q.rondasDe(u, c.margenMinutos);
  const pares = paresDe(u);
  const avisos = [];
  for (const x of rondas) {
    const falta = faltaDe(x, pares);
    if (!falta.length || x.abierta) continue;
    // Si ya envió uno de los dos instrumentos, el aviso dice cuál falta
    const pendiente = falta.length < pares.length ? (falta[0] === 'defensa' ? 'la Defensa' : 'el Trabajo') : null;
    const base = { id: x.id, nombre: x.nombre, instrumento: falta[0], pendiente };
    if (x.margen_seg && x.presente) avisos.push({ tipo: 'margen', ...base, segundos: x.margen_seg });
    else if (u.tardia_abierta) avisos.push({ tipo: 'tardia', ...base });
  }
  const a = avance(u, c, rondas);
  if (a.manual || !q.porExponer(u)) return avisos;
  // Si falta a la próxima ronda, ¿sigue con más de la mitad de presencia?
  const conUnaMas = rondas.length + 1;
  // Desde la segunda ronda: con 0 o 1 rondas el aviso solo asustaría
  if (a.total >= 2 && a.presentes * 100 <= conUnaMas * c.presenciaMinima) {
    avisos.push({ tipo: 'presencia', presentes: a.presentes, total: a.total });
  } else if ((a.habilitado || a.motivo === 'falta-autoeval') && a.total > 0) {
    // Si estando presente en la próxima ronda no la evalúa, ¿se bloquea?
    const req1 = Math.ceil(((a.presentes + 1) * c.porcentajeParaVer) / 100 - 1e-9);
    if (a.hechas < req1) avisos.push({ tipo: 'limite' });
  }
  return avisos;
}

// Integrantes que reciben nota: solo quienes ya expusieron
const expositoresDe = (participanteId) => q.miembrosDe(participanteId).filter((m) => m.expuso_en);

// Se califica a quien expone: una persona, o cualquier integrante del grupo de la ronda. Nadie evalúa a su propio grupo.
const rondaAbiertaPara = (u, evaluado) => {
  if (!u.expositor_id) return false;
  const miembros = q.miembrosRonda(u.sesion_id);
  if (miembros.some((m) => m.id === u.id)) return false;
  return miembros.some((m) => m.id === evaluado.id && m.expuso_en);
};

// Qué puede hacer con un compañero en un instrumento. En su ronda abierta: enviar o corregir. Cerrada la ronda,
// solo enviar lo que falte (dentro del margen si estaba conectado, o mientras dure la evaluación tardía).
function permisoInstrumento(u, evaluado, tipo, c) {
  const nada = { crear: false, editar: false };
  if (!u.abierta || !paresDe(u).includes(tipo)) return nada;
  const existente = !!q.evaluacionDe(u.id, evaluado.id, tipo);
  if (rondaAbiertaPara(u, evaluado)) return { crear: !existente, editar: existente };
  const x = q.rondasDe(u, c.margenMinutos).find((r) => r.id === evaluado.id);
  if (!x || x.abierta) return nada;
  const aTiempo = (x.margen_seg && x.presente) || !!u.tardia_abierta;
  return { crear: !existente && !!aTiempo, editar: false };
}
const puede = (perm) => perm.crear || perm.editar;

// Ronda improvisada (sesión individual con varios expositores a la vez): se califica a cada uno por separado,
// pasando de uno a otro. Con un solo expositor no hay nada que recorrer, y quien expone no evalúa en la ronda.
function rondaImprovisadaDe(u, evaluado, tipo) {
  const miembros = q.miembrosRonda(u.sesion_id).filter((m) => m.expuso_en);
  if (miembros.length < 2 || miembros.some((m) => m.id === u.id) || !miembros.some((m) => m.id === evaluado.id)) return null;
  const pasos = miembros.map((m) => ({ id: m.id, nombre: m.nombre, hecho: !!q.evaluacionDe(u.id, m.id, tipo), actual: m.id === evaluado.id }));
  return {
    improvisada: true,
    modo: 'integrante',
    nombre: null,
    nombres: juntarNombres(miembros.map((m) => m.nombre)),
    pasos,
    pos: Math.max(1, pasos.findIndex((p) => p.actual) + 1),
    total: miembros.length,
  };
}

// Datos para evaluar a un grupo: el modo (todo el grupo o integrante a integrante) y el avance entre integrantes.
function grupoEvalDe(u, evaluado, tipo) {
  if (u.modalidad !== 'grupal') return rondaImprovisadaDe(u, evaluado, tipo);
  if (!evaluado.grupo) return null;
  const miembros = expositoresDe(evaluado.id);
  const pasos = miembros.map((m) => ({
    id: m.id,
    nombre: m.nombre,
    hecho: !!q.evaluacionDe(u.id, m.id, tipo),
    actual: m.id === evaluado.id,
  }));
  return {
    modo: u.calificacion_grupo === 'integrante' ? 'integrante' : 'grupo',
    nombre: evaluado.grupo,
    nombres: juntarNombres(miembros.map((m) => m.nombre)),
    pasos,
    pos: Math.max(1, pasos.findIndex((p) => p.actual) + 1),
    total: miembros.length,
  };
}

// Estado en vivo para la actualización automática de la pantalla del estudiante
r.get('/estado.json', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.usuario) return res.status(401).json({ error: 'sin sesión' });
  const u = req.usuario;
  marcarPresencia(req);
  const avisos = avisosDe(u, cfg(req));
  const miembros = q.miembrosRonda(u.sesion_id);
  const idsMiembros = miembros.map((m) => m.id);
  const propio = idsMiembros.includes(u.id);
  const abiertos = u.abierta && u.expositor_id && !propio ? idsMiembros : [];
  const tarde = avisos.filter((a) => a.tipo === 'margen' || a.tipo === 'tardia');
  const evaluables = [...abiertos, ...tarde.map((a) => a.id)];
  // "id:instrumento" que todavía se pueden enviar, para la página de evaluar
  const pares = paresDe(u);
  const rondas = q.rondasDe(u, cfg(req).margenMinutos);
  const envios = [
    ...abiertos.flatMap((id) => pares.map((t) => `${id}:${t}`)),
    ...tarde.flatMap((a) => faltaDe(rondas.find((x) => x.id === a.id), pares).map((t) => `${a.id}:${t}`)),
  ];
  res.json({ firma: firma(u), abierta: !!u.abierta, expositor: u.expositor_id || null, miembros: idsMiembros, evaluables, envios, avisos });
});

r.get('/instructivo', (req, res) => res.render('instructivo'));

r.get('/participantes', requiereUsuario, (req, res) => {
  marcarPresencia(req);
  const u = req.usuario;
  const pares = paresDe(u);
  const rondas = q.rondasDe(u, cfg(req).margenMinutos);
  const grupal = u.modalidad === 'grupal';
  const porId = new Map(rondas.map((x) => [x.id, x]));
  const lista = q.listaParaEvaluador(u).map((p) => {
    const notas = pares.map((t) => ({ tipo: t, nombre: INSTRUMENTOS[t].nombre, nota: t === 'defensa' ? p.mi_defensa : p.mi_puntaje }));
    const falta = notas.filter((n) => n.nota == null).map((n) => n.tipo);
    const x = porId.get(p.id);
    return {
      ...p, notas, falta,
      completo: !falta.length,
      empezado: falta.length < notas.length,
      // Ronda cerrada y aún puede enviar lo que falta
      tarde: !!(u.abierta && falta.length && x && !x.abierta && ((x.margen_seg && x.presente) || u.tardia_abierta)),
    };
  });
  const miembrosExp = q.miembrosRonda(u.sesion_id);
  const exp = u.expositor_id ? q.participantePorId(u.expositor_id) : null;
  const ronda = exp ? {
    yo: miembrosExp.some((m) => m.id === u.id),
    grupo: grupal && exp.grupo ? exp.grupo : null,
    miembros: miembrosExp,
    multiple: !grupal && miembrosExp.length > 1,
    nombres: juntarNombres(miembrosExp.map((m) => m.nombre)),
  } : null;
  const grupos = grupal ? q.gruposDe(u.sesion_id).map((g) => ({ ...g, lleno: g.miembros.length >= u.max_grupo })) : [];
  const miGrupo = u.grupo ? (grupos.find((g) => g.nombre === u.grupo) || { nombre: u.grupo, miembros: q.miembrosDe(u.id), lleno: false }) : null;
  const puedeFormar = grupal && u.formacion === 'estudiantes' && !!Number(u.formacion_abierta);
  res.render('participantes', {
    lista, ronda, grupos, miGrupo, puedeFormar, grupal,
    resumenRonda: q.resumenRonda(u.sesion_id, cfg(req).margenMinutos),
    firma: firma(u), avance: avance(u, cfg(req), rondas), rondas, pares,
    autoeval: u.rubrica_autoeval_id && u.expuso_en ? { hecha: !!q.autoevalDe(u.id) } : null,
  });
});

// Formación de grupos por los estudiantes. 403 si no corresponde; si se puede, vuelve a la lista con un aviso.
function motivoFormacion(u) {
  if (u.modalidad !== 'grupal') return 'Esta sesión es individual.';
  if (u.formacion !== 'estudiantes') return 'En esta sesión los grupos los forma tu profesor.';
  if (!Number(u.formacion_abierta)) return 'La formación de grupos está cerrada.';
  return null;
}
function prohibidoGrupo(res, mensaje) {
  return res.status(403).render('mensaje', {
    titulo: 'No puedes cambiar de grupo',
    texto: mensaje,
    enlace: '/participantes',
    enlaceTexto: 'Volver a tu sesión',
  });
}
function conFormacion(req, res, fn) {
  const motivo = motivoFormacion(req.usuario);
  if (motivo) return prohibidoGrupo(res, motivo);
  try { fn(); }
  catch (e) {
    if (e.codigo !== 'DATOS') throw e;
    req.session.flashError = e.message;
  }
  res.redirect('/participantes');
}

r.post('/grupo/crear', requiereUsuario, (req, res) => {
  conFormacion(req, res, () => {
    const nombre = q.crearGrupo(req.usuario.sesion_id, [req.usuario.id]);
    req.session.flash = `Creaste ${nombre}. Ya eres integrante.`;
  });
});

r.post('/grupo/unirme', requiereUsuario, (req, res) => {
  conFormacion(req, res, () => {
    q.ponerEnGrupo(req.usuario.sesion_id, req.usuario.id, req.body.grupo);
    req.session.flash = `Te uniste a ${String(req.body.grupo || '').trim()}.`;
  });
});

r.post('/grupo/salir', requiereUsuario, (req, res) => {
  conFormacion(req, res, () => {
    q.quitarDeGrupo(req.usuario.sesion_id, req.usuario.id);
    req.session.flash = 'Saliste del grupo.';
  });
});

function evaluadoValido(req) {
  const ev = q.participantePorId(Number(req.params.id));
  if (!ev || ev.id === req.usuario.id || ev.sesion_id !== req.usuario.sesion_id) return null;
  return ev;
}

const limpiarComentario = (s) => String(s || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 600);

// Instrumento pedido (?instrumento= o el campo del formulario); null si la sesión no tiene Defensa
function instrumentoPedido(req) {
  const tipo = (req.query.instrumento ?? req.body?.instrumento) === 'defensa' ? 'defensa' : 'trabajo';
  return paresDe(req.usuario).includes(tipo) ? tipo : null;
}
const sufijo = (tipo) => (tipo === 'defensa' ? '?instrumento=defensa' : '');

function sinDefensa(req, res) {
  req.session.flashError = 'Esta sesión no tiene evaluación de la Defensa.';
  return res.redirect('/participantes');
}

r.get('/evaluar/:id', requiereUsuario, (req, res) => {
  const evaluado = evaluadoValido(req);
  if (!evaluado) {
    req.session.flash = 'Solo puedes evaluar a compañeros de tu sesión, y no a ti mismo.';
    return res.redirect('/participantes');
  }
  const u = req.usuario;
  const tipo = instrumentoPedido(req);
  if (!tipo) return sinDefensa(req, res);
  marcarPresencia(req);
  const ev = q.evaluacionDe(u.id, evaluado.id, tipo);
  const perm = permisoInstrumento(u, evaluado, tipo, cfg(req));
  const pestanas = paresDe(u).map((t) => ({
    tipo: t, nombre: INSTRUMENTOS[t].nombre, actual: t === tipo, hecho: !!q.evaluacionDe(u.id, evaluado.id, t),
    abierta: puede(permisoInstrumento(u, evaluado, t, cfg(req))),
  }));
  // Sin permiso y sin envío previo no hay nada que mostrar (salvo que la otra pestaña sí tenga algo)
  if (!puede(perm) && !ev && !pestanas.some((x) => x.hecho || x.abierta)) {
    req.session.flashError = evaluado.expuso_en
      ? `La ronda de ${evaluado.nombre} ya se cerró y terminó el tiempo para evaluarla.`
      : `${evaluado.nombre} aún no expone. Podrás evaluar su trabajo cuando tu profesor abra su ronda.`;
    return res.redirect('/participantes');
  }
  res.render('evaluar', {
    evaluado,
    instrumento: tipo,
    pestanas,
    sufijo: sufijo(tipo),
    grupoEval: grupoEvalDe(u, evaluado, tipo),
    criterios: q.criteriosActivos(rubricaDe(u, tipo)),
    selecciones: ev ? q.seleccionesDe(ev.id, tipo) : {},
    comentario: ev ? ev.comentario : '',
    existente: !!ev,
    bloqueada: !puede(perm),
    enRonda: !!u.abierta && rondaAbiertaPara(u, evaluado),
    cerrada: !u.abierta,
    firma: firma(u),
  });
});

r.post('/evaluar/:id', requiereUsuario, (req, res) => {
  const evaluado = evaluadoValido(req);
  if (!evaluado) return res.redirect('/participantes');
  const u = req.usuario;
  if (!u.abierta) {
    req.session.flash = 'La sesión está cerrada; ya no se pueden registrar evaluaciones.';
    return res.redirect('/participantes');
  }
  const tipo = instrumentoPedido(req);
  if (!tipo) return sinDefensa(req, res);
  const perm = permisoInstrumento(u, evaluado, tipo, cfg(req));
  if (!puede(perm)) {
    req.session.flashError = q.evaluacionDe(u.id, evaluado.id, tipo)
      ? `La ronda de ${evaluado.nombre} se cerró: lo que ya enviaste no se puede cambiar. No se guardó.`
      : `La ronda de ${evaluado.nombre} se cerró y terminó el tiempo para evaluarla (${cfg(req).margenMinutos} min). No se guardó.`;
    return res.redirect('/participantes');
  }
  // Cada criterio llega como c_<id> = opción elegida (1 = No aceptable … 5 = Excelente; nivel 0 a 4)
  const selecciones = {};
  for (const [k, v] of Object.entries(req.body)) if (/^c_\d+$/.test(k)) selecciones[k.slice(2)] = Number(v);
  const comentario = limpiarComentario(req.body.comentario);
  const improvisada = !!grupoEvalDe(u, evaluado, tipo)?.improvisada;
  const grupal = u.modalidad === 'grupal' && evaluado.grupo;
  const porGrupo = grupal && u.calificacion_grupo !== 'integrante';
  let destinos = porGrupo ? expositoresDe(evaluado.id).map((m) => m.id) : [evaluado.id];
  // Fuera de la ronda abierta no se pisa lo que un integrante ya tenía
  if (porGrupo && !rondaAbiertaPara(u, evaluado)) destinos = destinos.filter((id) => !q.evaluacionDe(u.id, id, tipo));
  const total = q.guardarEvaluacion(u.id, destinos, rubricaDe(u, tipo), selecciones, comentario, tipo);
  if (total == null) {
    req.session.flashError = 'Califica todos los criterios antes de enviar la evaluación.';
    return res.redirect(`/evaluar/${evaluado.id}${sufijo(tipo)}`);
  }
  const conDefensa = !!u.rubrica_defensa_id;
  const que = !conDefensa ? 'de ' : tipo === 'defensa' ? 'de la Defensa de ' : 'del Trabajo de ';
  // Si del mismo compañero falta el otro instrumento, se recuerda en el aviso
  const otro = paresDe(u).find((t) => t !== tipo && !q.evaluacionDe(u.id, evaluado.id, t));
  const recordar = otro ? ` Te falta ${otro === 'defensa' ? 'la Defensa' : 'el Trabajo'}.` : '';
  if (porGrupo) {
    req.session.flash = `Guardaste la evaluación ${que}${evaluado.grupo} (${total}/100). Tu calificación cuenta igual para cada integrante.${recordar}`;
    return res.redirect('/participantes');
  }
  const porIntegrante = grupal && u.calificacion_grupo === 'integrante';
  if (porIntegrante || improvisada) {
    const miembros = porIntegrante ? expositoresDe(evaluado.id) : q.miembrosRonda(u.sesion_id).filter((m) => m.expuso_en);
    const siguiente = miembros.find((m) => !q.evaluacionDe(u.id, m.id, tipo));
    if (siguiente) {
      req.session.flash = `Guardaste la evaluación ${que}${evaluado.nombre} (${total}/100). Sigue con ${siguiente.nombre}.`;
      return res.redirect(`/evaluar/${siguiente.id}${sufijo(tipo)}`);
    }
    if (porIntegrante) {
      req.session.flash = (miembros.length === 1
        ? `Evaluaste al integrante de ${evaluado.grupo}.`
        : `Evaluaste a los ${miembros.length} integrantes del ${evaluado.grupo}.`) + recordar;
    } else {
      req.session.flash = `Evaluaste a los ${miembros.length} expositores. Puedes corregir a cualquiera mientras la ronda siga abierta.${recordar}`;
    }
    return res.redirect('/participantes');
  }
  req.session.flash = `Guardaste la evaluación ${que}${evaluado.nombre} (${total}/100).${recordar || ' Espera a que tu profesor abra la siguiente ronda.'}`;
  res.redirect('/participantes');
});

// ---------- Autoevaluación: una sola vez, después de exponer (aunque la sesión ya esté cerrada) ----------
function motivoSinAutoeval(u) {
  if (!u.rubrica_autoeval_id) return 'Esta sesión no tiene autoevaluación.';
  if (!u.expuso_en) return 'Aún no has expuesto; podrás autoevaluarte después de tu ronda.';
  return null;
}

r.get('/autoevaluacion', requiereUsuario, (req, res) => {
  const u = req.usuario;
  const motivo = motivoSinAutoeval(u);
  if (motivo) {
    req.session.flashError = motivo;
    return res.redirect('/participantes');
  }
  const ev = q.autoevalDe(u.id);
  const criterios = q.criteriosActivos(u.rubrica_autoeval_id);
  res.render('autoevaluacion', {
    bloques: [
      { titulo: 'Tu trabajo escrito', criterios: criterios.filter((c) => c.bloque !== 'defensa') },
      { titulo: 'Tu defensa', criterios: criterios.filter((c) => c.bloque === 'defensa') },
    ].filter((b) => b.criterios.length),
    total: criterios.length,
    selecciones: ev ? q.seleccionesDe(ev.id, 'autoeval') : {},
    comentario: ev ? ev.comentario : '',
    existente: !!ev,
  });
});

r.post('/autoevaluacion', requiereUsuario, (req, res) => {
  const u = req.usuario;
  const motivo = motivoSinAutoeval(u);
  if (motivo) {
    req.session.flashError = motivo;
    return res.redirect('/participantes');
  }
  if (q.autoevalDe(u.id)) {
    req.session.flashError = 'Ya enviaste tu autoevaluación; no se puede modificar.';
    return res.redirect('/autoevaluacion');
  }
  const selecciones = {};
  for (const [k, v] of Object.entries(req.body)) if (/^c_\d+$/.test(k)) selecciones[k.slice(2)] = Number(v);
  const total = q.guardarAutoevaluacion(u.id, u.rubrica_autoeval_id, selecciones, limpiarComentario(req.body.comentario));
  if (total == null) {
    req.session.flashError = 'Califica todos los criterios antes de enviar.';
    return res.redirect('/autoevaluacion');
  }
  req.session.flash = `Autoevaluación enviada (${total}/100).`;
  res.redirect('/mi-resultado');
});

// Los estudiantes solo ven su propio resultado; la página general de resultados ya no existe para ellos
r.get('/resultados', (req, res) => res.redirect(req.usuario ? '/mi-resultado' : '/'));

r.get('/mi-resultado', requiereUsuario, (req, res) => {
  const u = req.usuario;
  const a = avance(u, cfg(req));
  // Sin cumplir la regla no se envía ningún dato del resultado
  if (!a.habilitado) return res.render('mi-resultado', { avance: a, resumen: null, desglose: [], comentarios: [], defensa: null, autoeval: null });
  const defensa = u.rubrica_defensa_id ? {
    resumen: q.resultadoDe(u.id, 'defensa'),
    desglose: q.desgloseDe(u.id, u.rubrica_defensa_id, 'defensa'),
    comentarios: q.comentariosDe(u.id, 'defensa'),
  } : null;
  const autoeval = u.rubrica_autoeval_id ? {
    envio: q.autoevalDe(u.id) || null,
    puedeEnviar: !!u.expuso_en,
    desglose: q.desgloseDe(u.id, u.rubrica_autoeval_id, 'autoeval'),
  } : null;
  res.render('mi-resultado', {
    avance: a,
    resumen: q.resultadoDe(u.id),
    desglose: q.desgloseDe(u.id, u.rubrica_id),
    comentarios: q.comentariosDe(u.id),
    defensa,
    autoeval,
  });
});

r.avisosDe = avisosDe;
r.avance = avance;
module.exports = r;
