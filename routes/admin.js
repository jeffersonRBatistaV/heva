const express = require('express');
const { db, q, INSTRUMENTOS } = require('../db');
const { generarExcel } = require('../excel');
const auth = require('../auth');
const rateLimit = require('express-rate-limit');
const { enviarPlantilla } = require('../correo');
const multer = require('multer');
const { ESCALA, redondear } = require('../escala');
const { leerLista, plantilla, limpiarNombre, limpiarMatricula, matriculaValida } = require('../importar');
const est = require('../estadistica');
const crypto = require('crypto');

const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

const r = express.Router();

// Cualquier cuenta activa del panel. Con la contraseña inicial o temporal, lo único permitido es cambiarla.
// El administrador general solo gestiona cuentas: no entra a las páginas de los profesores.
const enConfiguracion = (req) => req.path === '/configuracion' || req.path === '/configuracion/clave' || req.path === '/configuracion/correo';
function requiereCuenta(req, res, next) {
  if (!req.profesor) return res.redirect('/');
  if (auth.debeCambiar(req.profesor) && !enConfiguracion(req)) return res.redirect('/admin/configuracion');
  next();
}
// Un profesor, con sus sesiones, estudiantes y rúbricas
// El administrador general puede entrar al panel de cualquier cuenta para dar soporte ("Ver su panel"):
// mientras req.session.verComo esté puesto, actúa con las sesiones y datos de esa cuenta.
function requiereAdmin(req, res, next) {
  requiereCuenta(req, res, () => {
    if (req.profesor.rol === 'admin') {
      const otro = req.session.verComo ? auth.cuenta(req.session.verComo) : null;
      if (!otro || otro.rol !== 'profesor') {
        req.session.verComo = null;
        return res.redirect('/admin/profesores');
      }
      req.pid = otro.id;
      res.locals.verComo = otro;
      res.locals.esAdminGeneral = false; // el menú es el de su panel
      return next();
    }
    req.pid = req.profesor.id;
    next();
  });
}
function requiereAdminGeneral(req, res, next) {
  requiereCuenta(req, res, () => {
    if (req.profesor.rol !== 'admin') return res.redirect('/admin');
    next();
  });
}

// Lo de otro profesor se trata como inexistente
const sesionMia = (req, id) => {
  const s = q.sesion(Number(id));
  return s && s.profesor_id === req.pid ? s : null;
};
const participanteMio = (req, id) => {
  const p = q.participantePorId(Number(id));
  return p && sesionMia(req, p.sesion_id) ? p : null;
};
const rubricaMia = (req, id) => {
  const rub = q.rubrica(Number(id));
  return rub && rub.profesor_id === req.pid ? rub : null;
};
const criterioMio = (req, id) => {
  const c = q.criterio(Number(id));
  return c && rubricaMia(req, c.rubrica_id) ? c : null;
};

const plural = (n, uno, varios) => `${n} ${Number(n) === 1 ? uno : varios}`;

// ---------- Topes por profesor (config.topeSesiones / topeEstudiantes; 0 = sin tope) ----------
const topes = (req) => req.app.locals.cfgEval;
// Motivo para no abrir otra sesión, o null. excluir: la sesión que se está abriendo
function motivoTopeSesiones(req, excluir = null) {
  const t = topes(req).topeSesiones;
  if (!t) return null;
  const abiertas = q.sesiones(req.pid).filter((x) => x.abierta && x.id !== excluir).length;
  return abiertas >= t ? `Puedes tener hasta ${t} ${t === 1 ? 'sesión abierta' : 'sesiones abiertas'} a la vez. Cierra una antes de abrir otra.` : null;
}
const cuposLibres = (req, sesionId) => {
  const t = topes(req).topeEstudiantes;
  return t ? Math.max(0, t - q.contarParticipantes(sesionId)) : Infinity;
};
const textoLlena = (req) => `La sesión llegó al máximo de ${topes(req).topeEstudiantes} estudiantes.`;

const cfg = () => ({
  nota: Number(process.env.NOTA_APROBACION || 80),
  min: Number(process.env.MIN_EVALUACIONES || 1),
});
function estadoDe(f) {
  const { nota, min } = cfg();
  if (f.n_eval < min || f.promedio == null) return 'pendiente';
  return f.promedio >= (f.umbral ?? nota) ? 'aprobado' : 'reprobado';
}

// Segunda validación en el servidor: el texto escrito en la ventana debe coincidir
const normTxt = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
function confirmado(req, esperado) {
  if (normTxt(req.body.confirmacion) === normTxt(esperado)) return true;
  req.session.flashError = `No se eliminó nada: para confirmar hay que escribir exactamente "${esperado}".`;
  return false;
}
// Umbral de aprobación: número entre 1 y 100 (acepta coma decimal)
function leerUmbral(v) {
  const n = Math.round(Number(String(v ?? '').replace(',', '.')) * 100) / 100;
  return Number.isFinite(n) && n >= 1 && n <= 100 ? n : null;
}
const esFecha = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const texto = (s, n = 120) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
// Dirección base de los enlaces para compartir: la fija de .env si existe, para no depender del encabezado Host
const origen = (req) => (process.env.URL_PUBLICA || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
const hoy = () => new Date().toISOString().slice(0, 10);

// Lee ?sesion= ; `porDefecto` elige la sesión más reciente si no se indicó ninguna
function leerFiltro(req, porDefecto) {
  const sesiones = q.sesiones(req.pid);
  let sesionId = Number(req.query.sesion) || null;
  if (!sesionId && porDefecto && req.query.sesion === undefined && sesiones.length) sesionId = sesiones[0].id;
  const sesion = sesionId ? sesionMia(req, sesionId) : null;
  if (!sesion) sesionId = null;
  // profesorId va siempre: las consultas solo ven las sesiones de este profesor
  return { sesionId, sesion, sesiones, profesorId: req.pid, qs: sesionId ? `?sesion=${sesionId}` : '?sesion=0' };
}

// Datos comunes del panel. El administrador general no tiene sesiones: no se calcula nada de ningún profesor.
function base(req, seccion, filtro) {
  if (!req.pid) return { seccion, filtro: filtro || null, cuentas: null, rubricaGeneralId: null };
  const c = q.conteos({ profesorId: req.pid });
  return {
    seccion, filtro: filtro || null,
    cuentas: { sesiones: q.sesiones(req.pid).length, participantes: c.participantes, evaluaciones: c.evaluaciones },
    rubricaGeneralId: q.rubricaGeneralDe(req.pid),
  };
}

r.get('/login', (req, res) => res.redirect(req.profesor ? '/admin' : '/'));

// ---------- Dashboard ----------
r.get('/', requiereAdmin, (req, res) => {
  const f = leerFiltro(req, true);
  const { nota } = cfg();
  const conteos = q.conteos(f);
  const resultados = q.resultados(f).map((x) => ({ ...x, estado: estadoDe(x) }));
  const conNota = resultados.filter((x) => x.promedio != null);
  const media = (xs) => (xs.length ? Math.round((xs.reduce((s, x) => s + x.promedio, 0) / xs.length) * 10) / 10 : null);
  const cuenta = (e) => resultados.filter((x) => x.estado === e).length;
  const estados = { aprobado: cuenta('aprobado'), reprobado: cuenta('reprobado'), pendiente: cuenta('pendiente') };
  const definidos = estados.aprobado + estados.reprobado;

  const tramos = Array.from({ length: 10 }, (_, i) => ({ etiqueta: i === 9 ? '90–100' : `${i * 10}–${i * 10 + 9}`, n: 0, nombres: [] }));
  conNota.forEach((x) => {
    const i = Math.min(9, Math.floor(x.promedio / 10));
    tramos[i].n++;
    tramos[i].nombres.push(x.nombre);
  });

  const criterios = f.sesion
    ? q.cumplimientoCriterios(f.sesion.rubrica_id, f).map((c) => ({ nombre: c.nombre, puntos: c.puntos, promedio: c.promedio, n: c.n, conteo: c.conteo, pct: c.pct }))
    : null;

  // Con "Todas las sesiones": comparación de promedios entre sesiones (por fecha)
  const porSesion = !f.sesion
    ? [...f.sesiones].reverse().map((s) => {
        const rs = resultados.filter((x) => x.sesion_id === s.id);
        const cn = rs.filter((x) => x.promedio != null);
        return { nombre: s.nombre, fecha: s.fecha, n: media(cn) ?? 0, participantes: rs.length, conNota: cn.length, umbral: s.umbral };
      })
    : null;

  res.render('admin/dashboard', {
    ...base(req, 'dashboard', f),
    conteos, promedioGeneral: media(conNota), estados, definidos, nota: f.sesion ? f.sesion.umbral : null,
    sinEvaluar: resultados.filter((x) => x.n_eval === 0).length,
    tasaAprobacion: definidos ? Math.round((estados.aprobado / definidos) * 100) : null,
    mejores: conNota.slice(0, 5),
    necesitan: [...resultados].sort((a, b) => a.n_eval - b.n_eval || a.nombre.localeCompare(b.nombre)).slice(0, 5),
    datos: { tramos, criterios, porDia: q.evaluacionesPorDia(f), porSesion, umbral: f.sesion ? f.sesion.umbral : null },
  });
});

// ---------- Estadística ----------
// Instrumentos con notas de compañeros: Trabajo siempre y Defensa si la sesión la usa
const instrumentosEstadistica = (s) => ['trabajo', 'defensa'].filter((t) => t === 'trabajo' || s[INSTRUMENTOS[t].columna]);

r.get('/estadistica', requiereAdmin, (req, res) => {
  const f = leerFiltro(req, true);
  const s = f.sesion;
  const disponibles = s ? instrumentosEstadistica(s) : ['trabajo'];
  const instrumento = disponibles.includes(req.query.instrumento) ? req.query.instrumento : 'trabajo';
  const analisis = s ? est.analizarSesion({
    sesion: s, tipo: instrumento,
    participantes: q.participantesEstadistica(s.id),
    filas: q.filasEstadistica(s.id, instrumento),
    criterios: q.criteriosActivos(s[INSTRUMENTOS[instrumento].columna]),
    auto: s.rubrica_autoeval_id ? q.filasEstadistica(s.id, 'autoeval') : null,
    criteriosAuto: s.rubrica_autoeval_id ? q.criteriosActivos(s.rubrica_autoeval_id) : [],
  }) : null;
  res.render('admin/estadistica', {
    ...base(req, 'estadistica', f), instrumento, analisis, escala: ESCALA,
    instrumentos: disponibles.map((tipo) => ({ tipo, nombre: INSTRUMENTOS[tipo].nombre })),
  });
});

// Datos crudos en formato largo para R, SPSS o Excel: una fila por evaluación y criterio
r.get('/estadistica.csv', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.query.sesion);
  if (!s) return res.redirect('/admin/estadistica');
  const anonimo = req.query.anonimo === '1';
  const tipos = TIPOS.filter((t) => s[INSTRUMENTOS[t].columna]);
  const csv = est.csvSesion({
    sesion: s, participantes: q.participantesEstadistica(s.id), anonimo,
    filas: Object.fromEntries(tipos.map((t) => [t, q.filasEstadistica(s.id, t)])),
    azar: () => crypto.randomInt(2 ** 32) / 2 ** 32,
  });
  const slug = s.nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="datos-${slug || 'sesion'}${anonimo ? '-anonimo' : ''}-${hoy()}.csv"`);
  res.send('﻿' + csv);
});

// ---------- Sesiones ----------
const sesionesConRonda =(req) => q.sesiones(req.pid).map((s) => ({ ...s, resumenRonda: q.resumenRonda(s.id, req.app.locals.cfgEval.margenMinutos) }));

r.get('/sesiones', requiereAdmin, (req, res) => {
  res.render('admin/sesiones', { ...base(req, 'sesiones'), sesiones: sesionesConRonda(req), hoy: hoy(), error: null, origen: origen(req) });
});

r.post('/sesiones', requiereAdmin, (req, res) => {
  const nombre = texto(req.body.nombre);
  const fecha = req.body.fecha;
  const pintar = (error) => res.status(400).render('admin/sesiones', {
    ...base(req, 'sesiones'), sesiones: sesionesConRonda(req), hoy: fecha || hoy(), error, origen: origen(req), form: req.body,
  });
  if (!nombre || !esFecha(fecha)) return pintar('La sesión necesita un nombre y una fecha.');
  const tope = motivoTopeSesiones(req);
  if (tope) return pintar(tope);
  try {
    const rg = q.rubricaGeneralDe(req.pid);
    const rubricaId = req.body.rubrica === 'propia' ? q.copiarRubrica(rg, `Rúbrica de ${nombre}`, req.pid) : rg;
    // Defensa y Autoevaluación: general (por defecto), propia (copia) o ninguna
    const otra = (tipo) => {
      const valor = req.body[campoRubrica(tipo)];
      if (valor === 'ninguna') return null;
      const general = q.rubricaGeneralDe(req.pid, tipo);
      return valor === 'propia' ? q.copiarRubrica(general, `${INSTRUMENTOS[tipo].nombre} de ${nombre}`, req.pid) : general;
    };
    const id = q.crearSesion(nombre, fecha, rubricaId, leerUmbral(req.body.umbral) ?? 80, {
      profesorId: req.pid,
      rubricaDefensaId: otra('defensa'),
      rubricaAutoevalId: otra('autoeval'),
      modalidad: req.body.modalidad,
      formacion: req.body.formacion,
      calificacion_grupo: req.body.calificacion_grupo,
      max_grupo: req.body.max_grupo,
    });
    req.session.flash = `Sesión "${nombre}" creada. Comparte su enlace con los estudiantes.`;
    res.redirect(`/admin/sesion/${id}`);
  } catch (e) {
    if (e.codigo !== 'DATOS') throw e;
    pintar(e.message);
  }
});

const TIPOS = Object.keys(INSTRUMENTOS);
// Campo del formulario de cada instrumento: rubrica, rubrica_defensa, rubrica_autoeval
const campoRubrica = (tipo) => (tipo === 'trabajo' ? 'rubrica' : `rubrica_${tipo}`);

// Cómo está cada instrumento en una sesión, para el panel de rúbricas
function instrumentosDe(s) {
  const envios = {
    trabajo: q.evaluaciones({ sesionId: s.id }).length,
    defensa: q.evaluaciones({ sesionId: s.id }, null, 'defensa').length,
    autoeval: q.autoevaluaciones({ sesionId: s.id }).length,
  };
  return TIPOS.map((tipo) => {
    const rubricaId = s[INSTRUMENTOS[tipo].columna] || null;
    const rub = rubricaId ? q.rubrica(rubricaId) : null;
    return {
      tipo, nombre: INSTRUMENTOS[tipo].nombre, campo: campoRubrica(tipo), rubricaId,
      valor: !rub ? 'ninguna' : rub.general ? 'general' : 'propia',
      criterios: rub ? q.criteriosActivos(rubricaId) : [],
      suma: rub ? q.sumaActivos(rubricaId) : 0,
      envios: envios[tipo],
    };
  });
}

function vistaSesion(req, res, s, extra = {}, status = 200) {
  const importe = req.session.importe || null;
  req.session.importe = null;
  res.status(status).render('admin/sesion', {
    ...base(req, 'sesiones'), s, importe,
    lista: q.resultados({ sesionId: s.id, orden: 'nombre' }).map((x) => ({ ...x, estado: estadoDe(x) })),
    instrumentos: instrumentosDe(s),
    criterios: q.criteriosActivos(s.rubrica_id), suma: q.sumaActivos(s.rubrica_id),
    ronda: q.estadoRonda(s.id),
    resumenRonda: q.resumenRonda(s.id, req.app.locals.cfgEval.margenMinutos),
    cola: q.colaExposicion(s.id),
    grupos: s.modalidad === 'grupal' ? q.gruposDe(s.id) : [],
    sinGrupo: s.modalidad === 'grupal' ? q.sinGrupo(s.id) : [],
    error: null, origen: origen(req),
    invitaciones: q.invitacionesDe(s.id),
    ...extra,
  });
}

r.get('/sesion/:id', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  vistaSesion(req, res, s);
});

r.post('/sesion/:id', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  const nombre = texto(req.body.nombre);
  if (!nombre || !esFecha(req.body.fecha)) return vistaSesion(req, res, s, { error: 'La sesión necesita un nombre y una fecha válidos.' }, 400);
  const modalidad = req.body.modalidad === 'grupal' ? 'grupal' : 'individual';
  const calificacion = req.body.calificacion_grupo === 'integrante' ? 'integrante' : 'grupo';
  const eraGrupal = s.modalidad === 'grupal';
  const cambiaAIndividual = eraGrupal && modalidad === 'individual';
  const cambiaCalificacion = (eraGrupal || modalidad === 'grupal') && (s.calificacion_grupo || 'grupo') !== calificacion && modalidad === 'grupal';
  if (s.n_envios > 0 && (cambiaAIndividual || cambiaCalificacion) && req.body.confirmar_cambio !== '1') {
    req.session.flashError = 'Esta sesión ya tiene evaluaciones. Confirma el cambio antes de guardar: los grupos y las notas ya hechas se conservan.';
    return res.redirect(`/admin/sesion/${s.id}#datos`);
  }
  const reabre = req.body.abierta === '1' && !s.abierta;
  if (reabre && motivoTopeSesiones(req, s.id)) return vistaSesion(req, res, s, { error: motivoTopeSesiones(req, s.id) }, 400);
  try {
    q.guardarAjustesSesion(s.id, {
      nombre, fecha: req.body.fecha, abierta: req.body.abierta === '1',
      modalidad, formacion: req.body.formacion, calificacion_grupo: calificacion, max_grupo: req.body.max_grupo,
      tardia_abierta: req.body.tardia_abierta === '1',
    });
  } catch (e) {
    if (e.codigo !== 'DATOS') throw e;
    req.session.flashError = e.message;
    return res.redirect(`/admin/sesion/${s.id}#datos`);
  }
  if (req.body.abierta !== '1') q.cerrarRonda(s.id);
  req.session.flash = 'Sesión actualizada.';
  res.redirect(`/admin/sesion/${s.id}#datos`);
});

r.post('/sesion/:id/estado', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (s && !s.abierta && motivoTopeSesiones(req, s.id)) {
    req.session.flashError = motivoTopeSesiones(req, s.id);
  } else if (s) {
    q.actualizarSesion(s.id, s.nombre, s.fecha, !s.abierta);
    if (s.abierta) q.cerrarRonda(s.id);
    req.session.flash = s.abierta ? `"${s.nombre}" cerrada: ya no acepta registros ni evaluaciones.` : `"${s.nombre}" abierta.`;
  }
  res.redirect(req.body.volver === 'lista' ? '/admin/sesiones' : `/admin/sesion/${req.params.id}`);
});

r.post('/sesion/:id/borrar', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  if (!confirmado(req, s.nombre)) return res.redirect(req.body.volver === 'lista' ? '/admin/sesiones' : `/admin/sesion/${s.id}`);
  q.borrarSesion(s.id);
  req.session.flash = `Sesión "${s.nombre}" eliminada con sus participantes y evaluaciones.`;
  res.redirect('/admin/sesiones');
});

r.post('/sesion/:id/enlace', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (s) {
    q.regenerarCodigo(s.id);
    req.session.flash = 'Enlace nuevo generado. El anterior ya no funciona.';
  }
  res.redirect(`/admin/sesion/${req.params.id}#compartir`);
});

const juntarNombres = (nombres) => (nombres.length <= 1 ? nombres[0] || '' : `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`);

// Quienes exponen según el formulario: uno o varios (selección múltiple en las sesiones individuales).
// Devuelve { ids, ps } o { error }. En una sesión grupal se elige un grupo por ronda (basta un integrante).
function expositoresDelFormulario(req, s) {
  const ids = [...new Set([].concat(req.body.participantes ?? req.body.participante ?? []).map(Number))].filter(Boolean);
  if (!ids.length) return { error: 'Elige a quien expone.' };
  if (s.modalidad === 'grupal' && ids.length > 1) return { error: 'En una sesión grupal se elige un grupo por ronda.' };
  const ps = ids.map((id) => q.participantePorId(id));
  if (ps.some((p) => !p || p.sesion_id !== s.id)) return { error: 'Elige a quienes exponen entre los participantes de esta sesión.' };
  return { ids, ps };
}

function anunciarRonda(s, ps) {
  const p = ps[0];
  if (s.modalidad === 'grupal' && p.grupo) {
    const nombres = q.miembrosDe(p.id).map((m) => m.nombre).join(', ');
    return `Ronda abierta: los compañeros ya pueden evaluar a ${p.grupo} (${nombres}).`;
  }
  if (ps.length > 1) return `Ronda abierta: los compañeros ya pueden evaluar a ${juntarNombres(ps.map((x) => x.nombre))}, uno por uno.`;
  return `Ronda abierta: los compañeros ya pueden evaluar a ${p.nombre}.`;
}

function abrirRondaDe(req, s) {
  if (!s.abierta) {
    req.session.flashError = 'La sesión está cerrada. Ábrela para iniciar una ronda.';
    return;
  }
  const { ids, ps, error } = expositoresDelFormulario(req, s);
  if (error) {
    req.session.flashError = error;
    return;
  }
  q.abrirRonda(s.id, ids);
  req.session.flash = anunciarRonda(s, ps);
}

// ---------- Rondas: el profesor abre la evaluación de quien expone ----------
r.post('/sesion/:id/ronda', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  try { abrirRondaDe(req, s); }
  catch (e) {
    if (e.codigo !== 'DATOS') throw e;
    req.session.flashError = e.message;
  }
  res.redirect(`/admin/sesion/${s.id}`);
});

r.post('/sesion/:id/ronda/cerrar', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  const ronda = q.estadoRonda(s.id);
  q.cerrarRonda(s.id);
  if (ronda.expositor) {
    const quien = ronda.grupo || (ronda.multiple ? juntarNombres(ronda.miembros.map((m) => m.nombre)) : ronda.expositor.nombre);
    const faltan = Math.max(0, ronda.esperadas - ronda.recibidas);
    const m = req.app.locals.cfgEval.margenMinutos;
    req.session.flash = `Ronda de ${quien} cerrada: ${ronda.recibidas} la evaluaron` +
      (faltan ? `, ${faltan} no. Quienes estaban conectados tienen ${m} min para hacerlo.` : '.');
  }
  res.redirect(`/admin/sesion/${s.id}`);
});

// Cierra la ronda actual y abre la elegida en un solo paso
r.post('/sesion/:id/ronda/siguiente', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  try {
    if (!s.abierta) {
      req.session.flashError = 'La sesión está cerrada. Ábrela para iniciar una ronda.';
      return res.redirect(`/admin/sesion/${s.id}`);
    }
    const { ids, ps, error } = expositoresDelFormulario(req, s);
    if (error) {
      req.session.flashError = error;
      return res.redirect(`/admin/sesion/${s.id}`);
    }
    q.cerrarRonda(s.id);
    q.abrirRonda(s.id, ids);
    req.session.flash = anunciarRonda(s, ps);
  } catch (e) {
    if (e.codigo !== 'DATOS') throw e;
    req.session.flashError = e.message;
  }
  res.redirect(`/admin/sesion/${s.id}`);
});

// Avance de la ronda en vivo para el panel del profesor
r.get('/sesion/:id/ronda.json', requiereAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const s = sesionMia(req, req.params.id);
  const ronda = s ? q.estadoRonda(s.id) : null;
  if (!ronda) return res.status(404).json({ error: 'sesión no encontrada' });
  const breve = (lista) => lista.map(({ id, nombre, hechos, total }) => ({ id, nombre, hechos, total }));
  res.json({
    expositorId: ronda.expositor ? ronda.expositor.id : null,
    expositorIds: ronda.miembros.map((m) => m.id),
    recibidas: ronda.recibidas,
    esperadas: ronda.esperadas,
    completa: ronda.completa,
    porIntegrante: ronda.porIntegrante,
    evaluaron: breve(ronda.evaluaron),
    faltan: breve(ronda.faltan),
  });
});

// ---------- Grupos (solo sesiones grupales) ----------
function sesionGrupal(req, res) {
  const s = sesionMia(req, req.params.id);
  if (!s) { res.redirect('/admin/sesiones'); return null; }
  if (s.modalidad !== 'grupal') {
    req.session.flashError = 'Esta sesión es individual. Los grupos solo se usan cuando la exposición es grupal.';
    res.redirect(`/admin/sesion/${s.id}`);
    return null;
  }
  return s;
}
function conGrupos(req, res, fn) {
  const s = sesionGrupal(req, res);
  if (!s) return;
  try { fn(s); }
  catch (e) {
    if (e.codigo !== 'DATOS') throw e;
    req.session.flashError = e.message;
  }
  res.redirect(`/admin/sesion/${s.id}#grupos`);
}

r.post('/sesion/:id/grupos', requiereAdmin, (req, res) => {
  conGrupos(req, res, (s) => {
    const ids = [].concat(req.body.integrantes || []);
    const nombre = q.crearGrupo(s.id, ids);
    req.session.flash = `${nombre} creado.`;
  });
});

r.post('/sesion/:id/grupos/agregar', requiereAdmin, (req, res) => {
  conGrupos(req, res, (s) => {
    q.ponerEnGrupo(s.id, Number(req.body.participante), req.body.grupo);
    req.session.flash = 'Agregado al grupo.';
  });
});

r.post('/sesion/:id/grupos/quitar', requiereAdmin, (req, res) => {
  conGrupos(req, res, (s) => {
    q.quitarDeGrupo(s.id, Number(req.body.participante));
    req.session.flash = 'Quitado del grupo.';
  });
});

r.post('/sesion/:id/grupos/renombrar', requiereAdmin, (req, res) => {
  conGrupos(req, res, (s) => {
    q.renombrarGrupo(s.id, req.body.actual, req.body.nombre);
    req.session.flash = 'Grupo renombrado.';
  });
});

r.post('/sesion/:id/grupos/disolver', requiereAdmin, (req, res) => {
  conGrupos(req, res, (s) => {
    q.disolverGrupo(s.id, req.body.grupo);
    req.session.flash = 'Grupo disuelto. Sus integrantes quedaron sin grupo.';
  });
});

r.post('/sesion/:id/grupos/formacion', requiereAdmin, (req, res) => {
  conGrupos(req, res, (s) => {
    const abierta = req.body.abierta === '1';
    q.formacionVentana(s.id, abierta);
    req.session.flash = abierta
      ? 'Ventana de formación abierta.'
      : 'Ventana de formación cerrada. Solo tú puedes mover integrantes.';
  });
});

r.post('/sesion/:id/rubrica', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  const mensajes = [];
  if (req.body.umbral !== undefined) {
    const u = leerUmbral(req.body.umbral);
    if (u == null) {
      req.session.flashError = 'El mínimo para aprobar debe ser un número entre 1 y 100.';
      return res.redirect(`/admin/sesion/${s.id}#rubrica`);
    }
    if (u !== s.umbral) { q.cambiarUmbral(s.id, u); mensajes.push(`Mínimo para aprobar: ${u} puntos.`); }
  }
  const cambios = instrumentosDe(s).filter((i) => {
    const pedido = req.body[i.campo];
    const validos = i.tipo === 'trabajo' ? ['general', 'propia'] : ['general', 'propia', 'ninguna'];
    return validos.includes(pedido) && pedido !== i.valor;
  });
  if (cambios.some((i) => i.envios > 0) && req.body.confirmar_cambio !== '1') {
    req.session.flashError = 'Ese instrumento ya tiene envíos. Confirma el cambio de rúbrica antes de guardar.';
    return res.redirect(`/admin/sesion/${s.id}#rubrica`);
  }
  for (const i of cambios) {
    const pedido = req.body[i.campo];
    const general = q.rubricaGeneralDe(req.pid, i.tipo);
    const nueva = pedido === 'ninguna' ? null
      : pedido === 'general' ? general
        : q.copiarRubrica(general, `${i.tipo === 'trabajo' ? 'Rúbrica' : i.nombre} de ${s.nombre}`, req.pid);
    q.usarRubricaInstrumento(s.id, i.tipo, nueva);
    if (i.rubricaId) q.borrarRubricaSiHuerfana(i.rubricaId);
    mensajes.push(pedido === 'ninguna' ? `${i.nombre} desactivada.`
      : pedido === 'general' ? `${i.nombre}: la sesión usa la rúbrica general.`
        : `${i.nombre}: la sesión tiene su propia rúbrica, copiada de la general.`);
  }
  req.session.flash = mensajes.length ? mensajes.join(' ') : 'Sin cambios en la rúbrica ni en el mínimo para aprobar.';
  res.redirect(`/admin/sesion/${s.id}#rubrica`);
});

// ---------- Lista de participantes de una sesión ----------
r.post('/sesion/:id/participantes', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  const nombre = limpiarNombre(req.body.nombre);
  const matricula = limpiarMatricula(req.body.matricula);
  if (!nombre || !matricula) req.session.flashError = 'Escribe el nombre completo y la matrícula.';
  else if (!matriculaValida(matricula)) req.session.flashError = 'La matrícula solo puede tener letras, números o guiones (de 3 a 30).';
  else if (q.participanteEnSesion(s.id, matricula)) req.session.flashError = `La matrícula ${matricula} ya está en esta sesión.`;
  else if (!cuposLibres(req, s.id)) req.session.flashError = textoLlena(req);
  else {
    q.crearParticipante(s.id, nombre, matricula);
    req.session.flash = `${nombre} agregado a la lista.`;
  }
  res.redirect(`/admin/sesion/${s.id}#lista`);
});

// ---------- Invitaciones por correo ----------
// Cada correo recibe el enlace de la sesión; quien abra el enlace entra o crea su cuenta y se une.
const limiteInvitar = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `invitar|${req.session.cuentaId}`,
  handler: (req, res) => {
    req.session.flashError = 'Enviaste muchas invitaciones en poco tiempo. Espera una hora y vuelve a intentarlo.';
    res.redirect(`/admin/sesion/${Number(req.params.id) || ''}#compartir`);
  },
});
r.post('/sesion/:id/invitar', requiereAdmin, limiteInvitar, async (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  const volver = `/admin/sesion/${s.id}#compartir`;
  const escritos = [...new Set(String(req.body.correos || '').split(/[\s,;]+/).map(auth.normalizarCorreo).filter(Boolean))];
  const validos = escritos.filter(auth.correoValido);
  const malos = escritos.length - validos.length;
  if (!s.abierta) req.session.flashError = 'La sesión está cerrada: ábrela antes de invitar.';
  else if (!validos.length) req.session.flashError = malos ? 'Ninguno de los correos es válido. Escribe uno por línea, por ejemplo nombre@correo.com.' : 'Escribe al menos un correo.';
  else if (validos.length > 100) req.session.flashError = 'Puedes invitar hasta 100 correos a la vez.';
  if (req.session.flashError) return res.redirect(volver);

  const invitados = new Set(q.invitacionesDe(s.id).map((i) => i.correo.toLowerCase()));
  const unidos = new Set(q.correosUnidos(s.id));
  const pendientes = q.invitacionesDe(s.id).filter((i) => !i.participante_id).length;
  const nuevos = validos.filter((c) => !invitados.has(c) && !unidos.has(c));
  const libres = Math.max(0, cuposLibres(req, s.id) - pendientes);
  const aEnviar = nuevos.slice(0, libres);
  let enviados = 0;
  for (const c of aEnviar) {
    q.crearInvitacion(s.id, c);
    const ok = await enviarPlantilla(c, 'invitacion', { p: topes(req).nombre, profesor: req.profesor.nombre, sesion: s.nombre, url: `${origen(req)}/s/${s.codigo}` });
    if (ok) { q.marcarInvitacionEnviada(s.id, c); enviados++; }
  }
  const notas = [];
  if (validos.length - nuevos.length) notas.push(`${plural(validos.length - nuevos.length, 'ya estaba invitado o unido', 'ya estaban invitados o unidos')}`);
  if (nuevos.length > aEnviar.length) notas.push(`${plural(nuevos.length - aEnviar.length, 'no cupo', 'no cupieron')} (máximo ${topes(req).topeEstudiantes} estudiantes por sesión)`);
  if (malos) notas.push(`${plural(malos, 'correo no válido', 'correos no válidos')}`);
  if (aEnviar.length - enviados) notas.push(`${plural(aEnviar.length - enviados, 'no se pudo enviar', 'no se pudieron enviar')}; revisa la configuración del correo`);
  const resumen = `${plural(enviados, 'invitación enviada', 'invitaciones enviadas')}.${notas.length ? ' ' + notas.join('; ') + '.' : ''}`;
  if (enviados) req.session.flash = resumen; else req.session.flashError = resumen;
  res.redirect(volver);
});

r.post('/sesion/:id/invitacion/:inv/borrar', requiereAdmin, (req, res) => {
  const s = sesionMia(req, req.params.id);
  if (!s) return res.redirect('/admin/sesiones');
  q.borrarInvitacion(s.id, Number(req.params.inv));
  req.session.flash = 'Invitación quitada.';
  res.redirect(`/admin/sesion/${s.id}#compartir`);
});

r.post('/sesion/:id/importar', requiereAdmin, (req, res, next) => {
  subida.single('archivo')(req, res, async (err) => {
    const s = sesionMia(req, req.params.id);
    if (!s) return res.redirect('/admin/sesiones');
    const volver = `/admin/sesion/${s.id}#lista`;
    if (err) {
      req.session.flashError = err.code === 'LIMIT_FILE_SIZE' ? 'El archivo pesa más de 2 MB.' : 'No se pudo recibir el archivo.';
      return res.redirect(volver);
    }
    if (!req.file) {
      req.session.flashError = 'Elige un archivo Excel (.xlsx) o CSV para importar.';
      return res.redirect(volver);
    }
    try {
      const { validas: todas, omitidas, conEncabezado } = await leerLista(req.file.buffer, req.file.originalname);
      // Tope de estudiantes: las filas que ya están se actualizan; de las nuevas entran solo las que caben
      let libres = cuposLibres(req, s.id);
      const validas = todas.filter((f) => q.participanteEnSesion(s.id, f.matricula) || libres-- > 0);
      if (validas.length < todas.length) {
        req.session.flashError = `${textoLlena(req)} No se agregaron ${plural(todas.length - validas.length, 'fila', 'filas')} del archivo.`;
      }
      const r = q.importarLista(s.id, validas, req.body.actualizar === '1');
      req.session.importe = {
        archivo: String(req.file.originalname).slice(0, 80), conEncabezado,
        ...r, omitidas: omitidas.slice(0, 12), totalOmitidas: omitidas.length,
      };
      if (!validas.length && !omitidas.length) req.session.flashError = 'El archivo no tiene filas con datos.';
    } catch (e) {
      req.session.flashError = e.message || 'No se pudo leer el archivo.';
    }
    res.redirect(volver);
  });
});

r.post('/participante/:id/editar', requiereAdmin, (req, res) => {
  const p = participanteMio(req, req.params.id);
  if (!p) return res.redirect('/admin/participantes');
  const nombre = limpiarNombre(req.body.nombre);
  const matricula = limpiarMatricula(req.body.matricula);
  const otro = matricula ? q.participanteEnSesion(p.sesion_id, matricula) : null;
  if (!nombre || !matricula) req.session.flashError = 'El nombre y la matrícula no pueden quedar vacíos.';
  else if (!matriculaValida(matricula)) req.session.flashError = 'La matrícula solo puede tener letras, números o guiones (de 3 a 30).';
  else if (otro && otro.id !== p.id) req.session.flashError = `La matrícula ${matricula} ya la tiene ${otro.nombre} en esta sesión.`;
  else {
    q.actualizarParticipante(p.id, nombre, matricula);
    req.session.flash = 'Participante actualizado.';
  }
  res.redirect(String(req.body.volver || '').startsWith('/admin/') ? req.body.volver : `/admin/sesion/${p.sesion_id}#lista`);
});

r.get('/plantilla.xlsx', requiereAdmin, async (req, res) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="plantilla-participantes.xlsx"');
  res.send(Buffer.from(await plantilla()));
});

// ---------- Rúbricas ----------
r.get('/rubrica', requiereAdmin, (req, res) => res.redirect(`/admin/rubrica/${q.rubricaGeneralDe(req.pid)}`));

function vistaRubrica(req, res, rub, extra = {}, status = 200) {
  res.status(status).render('admin/rubrica', {
    generales: TIPOS.map((tipo) => ({ tipo, nombre: INSTRUMENTOS[tipo].nombre, id: q.rubricaGeneralDe(req.pid, tipo) })),
    ...base(req, rub.general ? 'rubrica' : 'sesiones'),
    rub,
    usadaPor: q.sesionesDeRubrica(rub.id),
    criterios: q.todosCriterios(rub.id),
    suma: q.sumaActivos(rub.id),
    error: null,
    ...extra,
  });
}

r.get('/rubrica/:id', requiereAdmin, (req, res) => {
  const rub = rubricaMia(req, req.params.id);
  if (!rub) return res.redirect('/admin/rubrica');
  vistaRubrica(req, res, rub);
});

r.post('/rubrica/:id', requiereAdmin, (req, res) => {
  const rub = rubricaMia(req, req.params.id);
  if (!rub) return res.redirect('/admin/rubrica');
  const b = req.body;
  const arr = (k) => [].concat(b[k] ?? []);
  const ids = arr('id'), noms = arr('nombre'), descs = arr('descripcion'), ords = arr('orden'), keys = arr('key');
  const opc = [1, 2, 3, 4, 5].map((k) => arr('p' + k));
  const descs5 = [1, 2, 3, 4, 5].map((k) => arr('d' + k)); // descriptor de cada nivel
  const descriptor = (v) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, 1000);
  const activos = new Set(arr('activo').map(String));
  const bloques = arr('bloque'); // solo la rúbrica de autoevaluación los envía
  const filas = [];
  for (let i = 0; i < noms.length; i++) {
    const nombre = String(noms[i] || '').trim().slice(0, 120);
    const descripcion = String(descs[i] || '').replace(/\r\n/g, '\n').trim().slice(0, 2000);
    if (!nombre && !descripcion && !ids[i]) continue;
    const pts = opc.map((col) => redondear(Number(String(col[i] ?? '').replace(',', '.'))));
    const desc = descs5.map((col) => descriptor(col[i]));
    filas.push({ id: ids[i] ? Number(ids[i]) : null, nombre, descripcion, pts, p1: pts[0], p2: pts[1], p3: pts[2], p4: pts[3], p5: pts[4], desc, d1: desc[0], d2: desc[1], d3: desc[2], d4: desc[3], d5: desc[4], puntos: pts[4], orden: Number(ords[i]) || i + 1, activo: activos.has(String(keys[i] ?? ids[i])),
      bloque: rub.tipo === 'autoeval' ? (bloques[i] === 'defensa' ? 'defensa' : 'trabajo') : rub.tipo === 'defensa' ? 'defensa' : 'trabajo' });
  }
  const errores = [];
  if (filas.some((f) => !f.nombre)) errores.push('Todos los criterios necesitan nombre.');
  const malos = filas.filter((f) => f.pts.some((v) => !Number.isFinite(v) || v < 0) || !(f.pts[4] > 0));
  if (malos.length) errores.push(`Revisa los puntos de ${malos.map((f) => '"' + (f.nombre || 'sin nombre') + '"').join(', ')}: deben ser números de 0 en adelante y "${ESCALA[4]}" mayor que 0.`);
  const desordenados = filas.filter((f) => f.pts.some((v, k) => k > 0 && v < f.pts[k - 1]));
  if (desordenados.length) errores.push(`En ${desordenados.map((f) => '"' + f.nombre + '"').join(', ')} los puntos deben ir de menor a mayor, de "${ESCALA[0]}" a "${ESCALA[4]}".`);
  const suma = Math.round(filas.filter((f) => f.activo).reduce((s, f) => s + f.puntos, 0) * 100) / 100;
  if (Math.abs(suma - 100) > 0.001) errores.push(`Con "${ESCALA[4]}" en todos los criterios activos se deben obtener 100 puntos; ahora se obtienen ${suma}.`);
  if (errores.length) {
    return vistaRubrica(req, res, rub, { criterios: filas.map((f, i) => ({ ...f, id: f.id || '', _key: f.id || `nuevo${i}` })), suma, error: errores.join(' ') }, 400);
  }
  q.guardarRubrica(rub.id, filas);
  req.session.flash = 'Rúbrica guardada.';
  res.redirect(`/admin/rubrica/${rub.id}`);
});

r.post('/criterio/:id/borrar', requiereAdmin, (req, res) => {
  const c = criterioMio(req, req.params.id);
  if (!c) return res.redirect('/admin/rubrica');
  q.borrarCriterio(c.id);
  req.session.flash = 'Criterio eliminado. Revisa que los criterios activos sigan sumando 100.';
  res.redirect(`/admin/rubrica/${c.rubrica_id}`);
});

// ---------- Participantes ----------
r.get('/participantes', requiereAdmin, (req, res) => {
  const f = leerFiltro(req, false);
  res.render('admin/participantes', { ...base(req, 'participantes', f), filas: q.resultados(f).map((x) => ({ ...x, estado: estadoDe(x) })) });
});

r.get('/participante/:id', requiereAdmin, (req, res) => {
  const p = participanteMio(req, req.params.id);
  if (!p) return res.redirect('/admin/participantes');
  const resumen = q.resultadoDe(p.id);
  const evs = q.evaluaciones({}, p.id);
  res.render('admin/participante', {
    ...base(req, 'participantes'),
    p, resumen: { ...resumen, umbral: p.umbral }, estado: estadoDe({ ...resumen, umbral: p.umbral }),
    recibidas: evs.filter((e) => e.evaluado_id === p.id),
    hechas: evs.filter((e) => e.evaluador_id === p.id),
    defensa: p.rubrica_defensa_id ? (() => {
      const todas = q.evaluaciones({}, p.id, 'defensa');
      return {
        resumen: q.resultadoDe(p.id, 'defensa'),
        desglose: q.desgloseDe(p.id, p.rubrica_defensa_id, 'defensa'),
        recibidas: todas.filter((e) => e.evaluado_id === p.id),
        hechas: todas.filter((e) => e.evaluador_id === p.id),
      };
    })() : null,
    autoeval: p.rubrica_autoeval_id ? q.autoevaluaciones({}, p.id) : null,
    desglose: q.desgloseDe(p.id, p.rubrica_id),
    avance: require('./public').avance(p, req.app.locals.cfgEval),
  });
});

// Permitir (o quitar) que un estudiante vea su resultado aunque no cumpla la regla, p. ej. por una ausencia justificada
r.post('/participante/:id/resultado', requiereAdmin, (req, res) => {
  const p = participanteMio(req, req.params.id);
  if (!p) return res.redirect('/admin/participantes');
  const permitir = req.body.permitir === '1';
  q.desbloquearResultado(p.id, permitir);
  req.session.flash = permitir ? `${p.nombre} ya puede ver su resultado.` : `${p.nombre} vuelve a depender de la regla para ver su resultado.`;
  res.redirect(`/admin/participante/${p.id}`);
});

r.post('/participante/:id/borrar', requiereAdmin, (req, res) => {
  const p = participanteMio(req, req.params.id);
  if (!p) return res.redirect('/admin/participantes');
  const volver = /^\/admin\/(participantes|sesion\/)/.test(String(req.body.volver || '')) ? req.body.volver : '/admin/participantes';
  if (!confirmado(req, p.matricula)) return res.redirect(req.body.desde === 'detalle' ? `/admin/participante/${p.id}` : volver);
  q.borrarParticipante(p.id);
  req.session.flash = `${p.nombre} fue eliminado junto con sus evaluaciones.`;
  res.redirect(volver);
});

// ---------- Evaluaciones ----------
const leerTipo = (v) => (TIPOS.includes(v) ? v : 'trabajo');

r.get('/evaluaciones', requiereAdmin, (req, res) => {
  const f = leerFiltro(req, false);
  const instrumento = leerTipo(req.query.instrumento);
  res.render('admin/evaluaciones', {
    ...base(req, 'evaluaciones', f), instrumento, instrumentos: TIPOS.map((tipo) => ({ tipo, nombre: INSTRUMENTOS[tipo].nombre })),
    evaluaciones: q.evaluaciones(f, null, instrumento),
  });
});

r.post('/evaluacion/:id/borrar', requiereAdmin, (req, res) => {
  const id = Number(req.params.id);
  const tipo = leerTipo(req.body.instrumento);
  if (q.profesorDeEvaluacion(id, tipo) === req.pid) {
    q.borrarEvaluacion(id, tipo);
    req.session.flash = 'Evaluación eliminada.';
  }
  const volver = String(req.body.volver || '');
  res.redirect(volver.startsWith('/admin/') ? volver : '/admin/evaluaciones');
});

r.post('/reiniciar-evaluaciones', requiereAdmin, (req, res) => {
  // Sin sesión elegida, "todas" son solo las de este profesor
  const s = req.body.sesion ? sesionMia(req, req.body.sesion) : null;
  const f = { sesionId: s ? s.id : null, profesorId: req.pid };
  if (req.body.sesion && Number(req.body.sesion) && !s) return res.redirect('/admin/evaluaciones');
  const volver = '/admin/evaluaciones' + (f.sesionId ? `?sesion=${f.sesionId}` : '');
  if (!confirmado(req, 'BORRAR')) return res.redirect(volver);
  q.borrarEvaluaciones(f);
  req.session.flash = f.sesionId ? 'Se borraron las evaluaciones de la sesión y se reiniciaron sus rondas.' : 'Se borraron todas las evaluaciones y se reiniciaron las rondas.';
  res.redirect(volver);
});

// ---------- Configuración ----------
// error: del panel de contraseña; errorCorreo: del panel de correo
const vistaConfig = (req, res, extra = {}, status = 200) =>
  res.status(status).render('admin/configuracion', { ...base(req, 'configuracion'), error: null, errorCorreo: null, correo: req.profesor.correo, ...extra });

// Configuración de la propia cuenta: la usan profesores y el administrador general
r.get('/configuracion', requiereCuenta, (req, res) => vistaConfig(req, res));

r.post('/configuracion/correo', requiereCuenta, async (req, res) => {
  const nuevo = auth.normalizarCorreo(req.body.correo);
  const fallo = (errorCorreo) => vistaConfig(req, res, { errorCorreo }, 400);
  if (!auth.coincide(req.body.actual, req.profesor.clave)) return fallo('La contraseña actual no es correcta.');
  if (nuevo === req.profesor.correo) return fallo('Ese ya es tu correo.');
  try {
    auth.cambiarCorreo(req.profesor.id, nuevo);
  } catch (e) {
    if (e.codigo !== 'CUENTA') throw e;
    return fallo(e.message);
  }
  req.session.flash = `Correo actualizado. Desde ahora entras con ${nuevo}.`;
  // El correo nuevo también hay que confirmarlo (el administrador general no lo necesita)
  if (topes(req).exigirConfirmacion && req.profesor.rol !== 'admin') {
    db.prepare('UPDATE profesores SET verificado = 0 WHERE id = ?').run(req.profesor.id);
    const t = auth.crearToken(req.profesor.id, 'confirmar', 48);
    await enviarPlantilla(nuevo, 'confirmar', { p: topes(req).nombre, nombre: req.profesor.nombre, url: `${origen(req)}/confirmar/${t}` });
    req.session.flash += ' Te enviamos un enlace para confirmarlo: ábrelo antes de tu próximo ingreso.';
  }
  res.redirect('/admin/configuracion');
});

r.post('/configuracion/clave', requiereCuenta, (req, res) => {
  const { actual, nueva, repetir } = req.body;
  const fallo = (error) => vistaConfig(req, res, { error }, 400);
  if (!auth.coincide(actual, req.profesor.clave)) return fallo('La contraseña actual no es correcta.');
  if (String(nueva || '').length < 8) return fallo('La nueva contraseña debe tener al menos 8 caracteres.');
  if (nueva !== repetir) return fallo('La nueva contraseña y su repetición no coinciden.');
  if (nueva === actual) return fallo('La nueva contraseña debe ser distinta de la actual.');
  const eraObligatorio = auth.debeCambiar(req.profesor);
  auth.cambiarClave(req.profesor.id, nueva);
  req.session.cuentaVer = auth.cuenta(req.profesor.id).clave_version; // esta sesión sigue abierta; las demás se cierran
  req.session.flash = 'Contraseña actualizada. Tus otras sesiones abiertas se cerraron.';
  const inicio = req.profesor.rol === 'admin' ? '/admin/profesores' : '/admin';
  res.redirect(eraObligatorio ? inicio : '/admin/configuracion');
});

// ---------- Profesores (solo el administrador general) ----------
r.get('/profesores', requiereAdminGeneral, (req, res) => {
  const temporal = req.session.temporal || null; // contraseña temporal recién creada: se muestra una sola vez
  req.session.temporal = null;
  res.render('admin/profesores', { ...base(req, 'profesores'), profesores: auth.profesores(), temporal });
});

r.post('/profesor/:id/ver', requiereAdminGeneral, (req, res) => {
  const c = auth.cuenta(Number(req.params.id));
  if (!c || c.rol !== 'profesor') return res.redirect('/admin/profesores');
  req.session.verComo = c.id;
  req.session.flash = `Estás viendo el panel de ${c.nombre}. Lo que cambies se guarda en su cuenta.`;
  res.redirect('/admin');
});
r.post('/ver/salir', requiereAdminGeneral, (req, res) => {
  req.session.verComo = null;
  res.redirect('/admin/profesores');
});

function accionCuenta(req, res, fn) {
  try {
    fn(Number(req.params.id));
  } catch (e) {
    if (e.codigo !== 'CUENTA') throw e;
    req.session.flashError = e.message;
  }
  res.redirect('/admin/profesores');
}
r.post('/profesor/:id/aceptar', requiereAdminGeneral, (req, res) => accionCuenta(req, res, (id) => {
  const c = auth.aceptar(id);
  req.session.flash = `${c.nombre} ya puede entrar con ${c.correo}.`;
}));
r.post('/profesor/:id/rechazar', requiereAdminGeneral, (req, res) => accionCuenta(req, res, (id) => {
  const c = auth.rechazar(id);
  req.session.flash = `Solicitud de ${c.nombre} rechazada.`;
}));
r.post('/profesor/:id/desactivar', requiereAdminGeneral, (req, res) => accionCuenta(req, res, (id) => {
  const c = auth.desactivar(id);
  req.session.flash = `${c.nombre} quedó desactivado: ya no puede entrar. Sus sesiones y datos se conservan.`;
}));
r.post('/profesor/:id/reactivar', requiereAdminGeneral, (req, res) => accionCuenta(req, res, (id) => {
  const c = auth.reactivar(id);
  req.session.flash = `${c.nombre} puede volver a entrar.`;
}));
r.post('/profesor/:id/clave', requiereAdminGeneral, (req, res) => accionCuenta(req, res, (id) => {
  const { cuenta, temporal } = auth.restablecer(id);
  req.session.temporal = { nombre: cuenta.nombre, correo: cuenta.correo, clave: temporal };
}));

// ---------- Exportar a Excel ----------
r.get('/exportar.xlsx', requiereAdmin, async (req, res, next) => {
  try {
    const f = leerFiltro(req, false);
    const buf = await generarExcel(cfg(), estadoDe, f);
    const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
    const parte = f.sesion ? slug(f.sesion.nombre) : 'todas-las-sesiones';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="heteroevaluacion-${parte}-${hoy()}.xlsx"`);
    res.send(Buffer.from(buf));
  } catch (e) {
    next(e);
  }
});

module.exports = r;
