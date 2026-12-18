// Estadística de la heteroevaluación para la pestaña «Estadística» del panel.
// Funciones puras y sin dependencias. Las definiciones son las de R y Excel, para que el profesor pueda verificarlas:
// cuantiles tipo 7 (R por defecto, CUARTIL.INC), DE muestral (n − 1), asimetría de COEFICIENTE.ASIMETRIA,
// media recortada de mean(x, trim = 0.2) y Spearman con rangos promedio en los empates (cor(method = "spearman")).

const suma = (xs) => xs.reduce((s, x) => s + x, 0);
const media = (xs) => (xs.length ? suma(xs) / xs.length : null);
const ordenar = (xs) => [...xs].sort((a, b) => a - b);
const r2 = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

// Cuantil tipo 7: interpola entre los valores ordenados en la posición (n − 1)·p
function cuantil(xs, p) {
  if (!xs.length) return null;
  const o = ordenar(xs);
  const h = (o.length - 1) * p;
  const i = Math.floor(h);
  return i + 1 < o.length ? o[i] + (h - i) * (o[i + 1] - o[i]) : o[i];
}
const mediana = (xs) => cuantil(xs, 0.5);

function varianza(xs) {
  if (xs.length < 2) return null;
  const m = media(xs);
  return suma(xs.map((x) => (x - m) ** 2)) / (xs.length - 1);
}
const desviacion = (xs) => (xs.length < 2 ? null : Math.sqrt(varianza(xs)));

// n/((n−1)(n−2)) · Σ((x − x̄)/s)³
function asimetria(xs) {
  const n = xs.length;
  const s = desviacion(xs);
  if (n < 3 || !s) return null;
  const m = media(xs);
  return (n / ((n - 1) * (n - 2))) * suma(xs.map((x) => ((x - m) / s) ** 3));
}

// Quita floor(n·recorte) valores de cada extremo
function mediaRecortada(xs, recorte = 0.2) {
  if (!xs.length) return null;
  const k = Math.floor(xs.length * recorte);
  return media(ordenar(xs).slice(k, xs.length - k));
}

// t de Student para un IC del 95 % (cuantil 0,975). Tabla exacta hasta gl = 30; después se interpola en 1/gl.
const T975 = [null, 12.7062, 4.3027, 3.1824, 2.7764, 2.5706, 2.4469, 2.3646, 2.306, 2.2622, 2.2281, 2.201, 2.1788, 2.1604,
  2.1448, 2.1314, 2.1199, 2.1098, 2.1009, 2.093, 2.086, 2.0796, 2.0739, 2.0687, 2.0639, 2.0595, 2.0555, 2.0518, 2.0484, 2.0452, 2.0423];
const T975_COLA = [[30, 2.0423], [40, 2.0211], [60, 2.0003], [120, 1.9799], [Infinity, 1.96]];
function tCritico(gl) {
  if (!(gl >= 1)) return null;
  if (gl <= 30 && Number.isInteger(gl)) return T975[gl];
  for (let i = 1; i < T975_COLA.length; i++) {
    const [g0, t0] = T975_COLA[i - 1], [g1, t1] = T975_COLA[i];
    if (gl <= g1) {
      const w = (1 / g0 - 1 / gl) / (1 / g0 - 1 / g1);
      return t0 + w * (t1 - t0);
    }
  }
  return 1.96;
}

// IC 95 % de la media con t de Student
function icMedia(xs) {
  const n = xs.length;
  if (n < 2) return null;
  const m = media(xs), s = desviacion(xs);
  const e = tCritico(n - 1) * (s / Math.sqrt(n));
  return { media: m, inf: m - e, sup: m + e, margen: e };
}

function pearson(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = media(xs), my = media(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

// Rangos 1..n con el rango promedio en los empates
function rangos(xs) {
  const idx = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(xs.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
const spearman = (xs, ys) => pearson(rangos(xs), rangos(ys));

// IC 95 % de una correlación con la transformación z de Fisher
function icFisher(r, n) {
  if (r == null || n < 4) return null;
  const z = Math.atanh(Math.max(-0.999999, Math.min(0.999999, r)));
  const e = 1.96 / Math.sqrt(n - 3);
  return { inf: Math.tanh(z - e), sup: Math.tanh(z + e) };
}

// Recta de mínimos cuadrados y = a + b·x
function regresion(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const mx = media(xs), my = media(ys);
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  if (!sxx) return null;
  const b = sxy / sxx;
  return { pendiente: b, intercepto: my - b * mx };
}

// ICC de un factor (Shrout y Fleiss): ICC(1) es la concordancia de un evaluador cualquiera e ICC(1,k) la del promedio,
// que es lo que se usa como nota. Con grupos desbalanceados, k es el n₀ del ANOVA.
function icc1(grupos) {
  const gs = grupos.filter((g) => g.length);
  const a = gs.length;
  const N = suma(gs.map((g) => g.length));
  if (a < 2 || N - a < 1) return null;
  const M = suma(gs.map(suma)) / N;
  const medias = gs.map(media);
  const ssb = suma(gs.map((g, i) => g.length * (medias[i] - M) ** 2));
  const ssw = suma(gs.map((g, i) => suma(g.map((x) => (x - medias[i]) ** 2))));
  const msb = ssb / (a - 1), msw = ssw / (N - a);
  const n0 = (N - suma(gs.map((g) => g.length ** 2)) / N) / (a - 1);
  if (!msb && !msw) return null;
  return {
    icc: (msb - msw) / (msb + (n0 - 1) * msw),
    icck: msb ? (msb - msw) / msb : null,
    n0, F: msw ? msb / msw : null, glEntre: a - 1, glDentro: N - a, grupos: a, notas: N,
  };
}

// Interpretación de Koo y Li (2016)
function nivelIcc(x) {
  if (x == null) return null;
  return x < 0.5 ? 'pobre' : x < 0.75 ? 'moderada' : x < 0.9 ? 'buena' : 'excelente';
}

// Spearman-Brown: confiabilidad del promedio de k evaluadores, y cuántos hacen falta para llegar a una meta
const confiabilidadCon = (rho, k) => (rho == null ? null : (k * rho) / (1 + (k - 1) * rho));
function evaluadoresPara(rho, meta) {
  if (rho == null || rho <= 0) return null;
  if (rho >= meta) return 1;
  return Math.ceil((meta * (1 - rho)) / (rho * (1 - meta)) - 1e-9);
}

// α de Cronbach. filas: una por evaluación, con los puntos de cada criterio (mismo orden en todas).
function cronbach(filas) {
  const k = filas.length ? filas[0].length : 0;
  if (k < 2 || filas.length < 3) return null;
  const col = (j) => filas.map((f) => f[j]);
  const vt = varianza(filas.map(suma));
  if (!vt) return null;
  return (k / (k - 1)) * (1 - suma(Array.from({ length: k }, (_, j) => varianza(col(j)))) / vt);
}
// α al quitar cada criterio
const cronbachSin = (filas) => (filas.length ? filas[0].map((_, j) => cronbach(filas.map((f) => f.filter((_, i) => i !== j)))) : []);

// Resumen de cinco números con bigotes de Tukey (1,5·RIC) para el diagrama de caja
function caja(xs) {
  if (!xs.length) return null;
  const q1 = cuantil(xs, 0.25), q3 = cuantil(xs, 0.75), ric = q3 - q1;
  const dentro = xs.filter((x) => x >= q1 - 1.5 * ric && x <= q3 + 1.5 * ric);
  return {
    min: Math.min(...xs), q1, mediana: mediana(xs), q3, max: Math.max(...xs),
    bigoteInf: Math.min(...dentro), bigoteSup: Math.max(...dentro),
    atipicos: xs.filter((x) => x < q1 - 1.5 * ric || x > q3 + 1.5 * ric),
  };
}

function descriptiva(xs) {
  if (!xs.length) return null;
  const m = media(xs), s = desviacion(xs);
  return {
    n: xs.length, media: r2(m), mediana: r2(mediana(xs)), de: r2(s),
    q1: r2(cuantil(xs, 0.25)), q3: r2(cuantil(xs, 0.75)), min: r2(Math.min(...xs)), max: r2(Math.max(...xs)),
    cv: s != null && m ? r2((s / m) * 100, 1) : null, asimetria: r2(asimetria(xs)),
  };
}

// ---------- Armado de la página ----------
// Una «unidad» es lo que recibe la nota: la persona, o el grupo cuando la sesión grupal califica por grupo.
// En ese caso la misma nota está guardada en cada integrante y se cuenta una sola vez por evaluador y grupo.
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

function unidadesDe(sesion, participantes) {
  const porGrupo = sesion.modalidad === 'grupal' && sesion.calificacion_grupo !== 'integrante';
  const unidadDe = new Map();
  const unidades = new Map();
  for (const p of participantes) {
    const clave = porGrupo && p.grupo ? `g:${p.grupo}` : `p:${p.id}`;
    unidadDe.set(p.id, clave);
    if (!unidades.has(clave)) unidades.set(clave, { clave, nombre: porGrupo && p.grupo ? p.grupo : p.nombre, esGrupo: porGrupo && !!p.grupo, ids: [], integrantes: [], expuso_en: null });
    const u = unidades.get(clave);
    u.ids.push(p.id);
    u.integrantes.push(p.nombre);
    if (p.expuso_en && (!u.expuso_en || p.expuso_en < u.expuso_en)) u.expuso_en = p.expuso_en;
  }
  // Orden de exposición: 1, 2, 3… según la primera vez que expuso cada unidad
  [...unidades.values()].filter((u) => u.expuso_en)
    .sort((a, b) => (a.expuso_en < b.expuso_en ? -1 : a.expuso_en > b.expuso_en ? 1 : a.nombre.localeCompare(b.nombre)))
    .forEach((u, i) => { u.orden = i + 1; });
  return { porGrupo, unidadDe, unidades };
}

// filas: una por evaluación y criterio (evaluacion_id, evaluador_id, evaluado_id, puntaje_total, criterio_id, opcion, puntos)
function evaluacionesDe(filas, unidadDe) {
  const porId = new Map();
  for (const f of filas) {
    if (!porId.has(f.evaluacion_id)) porId.set(f.evaluacion_id, { id: f.evaluacion_id, evaluador: f.evaluador_id, evaluado: f.evaluado_id, nota: f.puntaje_total, criterios: new Map() });
    if (f.criterio_id != null) porId.get(f.evaluacion_id).criterios.set(f.criterio_id, { opcion: f.opcion, puntos: f.puntos });
  }
  const vistas = new Set();
  const lista = [];
  for (const e of [...porId.values()].sort((a, b) => a.id - b.id)) {
    e.unidad = unidadDe.get(e.evaluado);
    if (!e.unidad) continue;
    const clave = `${e.evaluador}|${e.unidad}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    lista.push(e);
  }
  return lista;
}

function analizarNotas({ unidades, evaluaciones, umbral, nombres }) {
  const porUnidad = new Map([...unidades.keys()].map((k) => [k, []]));
  evaluaciones.forEach((e) => porUnidad.get(e.unidad)?.push(e));

  const filas = [...unidades.values()].map((u) => {
    const evs = porUnidad.get(u.clave);
    const xs = evs.map((e) => e.nota);
    const ic = icMedia(xs);
    const m = media(xs), md = mediana(xs);
    // Quién la movió: la nota más alejada de la media de los demás
    let movio = null;
    if (xs.length >= 3 && m != null && Math.abs(m - md) >= 5) {
      for (const e of evs) {
        const otros = evs.filter((o) => o !== e).map((o) => o.nota);
        const d = e.nota - media(otros);
        if (!movio || Math.abs(d) > Math.abs(movio.desvio)) movio = { evaluador: e.evaluador, nombre: nombres.get(e.evaluador) || '—', nota: e.nota, desvio: r2(d, 1) };
      }
    }
    return {
      clave: u.clave, nombre: u.nombre, esGrupo: u.esGrupo, integrantes: u.integrantes, ids: u.ids, orden: u.orden || null,
      n: xs.length, media: r2(m), de: r2(desviacion(xs)), mediana: r2(md), recortada: r2(mediaRecortada(xs)),
      icInf: ic ? r2(Math.max(0, ic.inf), 1) : null, icSup: ic ? r2(Math.min(100, ic.sup), 1) : null, margen: ic ? r2(ic.margen, 1) : null,
      noConcluyente: !!ic && umbral != null && ic.inf < umbral && ic.sup >= umbral,
      pocas: xs.length > 0 && xs.length < 3,
      movio,
      caja: caja(xs), notas: evs.map((e) => ({ nota: e.nota, nombre: nombres.get(e.evaluador) || '—' })),
    };
  });

  const conNota = filas.filter((f) => f.n);
  const icc = icc1(conNota.map((f) => porUnidad.get(f.clave).map((e) => e.nota)));
  const kActual = conNota.length ? media(conNota.map((f) => f.n)) : null;
  return {
    descriptiva: descriptiva(conNota.map((f) => media(porUnidad.get(f.clave).map((e) => e.nota)))),
    notasIndividuales: evaluaciones.length,
    filas: filas.sort((a, b) => (b.media ?? -1) - (a.media ?? -1) || a.nombre.localeCompare(b.nombre)),
    icc: icc && {
      icc: r2(icc.icc), icck: r2(icc.icck), n0: r2(icc.n0, 1), F: r2(icc.F), glEntre: icc.glEntre, glDentro: icc.glDentro,
      nivel: nivelIcc(icc.icc), nivelK: nivelIcc(icc.icck),
    },
    kActual: r2(kActual, 1),
    spearmanBrown: icc && icc.icc > 0 ? {
      para07: evaluadoresPara(icc.icc, 0.7), para08: evaluadoresPara(icc.icc, 0.8), para09: evaluadoresPara(icc.icc, 0.9),
      tabla: [3, 5, 10, 15, 20].map((k) => ({ k, confiabilidad: r2(confiabilidadCon(icc.icc, k)) })),
    } : null,
  };
}

// Sesgos de los evaluadores. d = nota − media de los demás evaluadores de la misma unidad.
function analizarEvaluadores({ unidades, evaluaciones, nombres, unidadDe, criterios }) {
  const porUnidad = new Map();
  evaluaciones.forEach((e) => { if (!porUnidad.has(e.unidad)) porUnidad.set(e.unidad, []); porUnidad.get(e.unidad).push(e); });
  const activos = criterios.map((c) => c.id);

  const atipicas = [];
  for (const e of evaluaciones) {
    const otros = porUnidad.get(e.unidad).filter((o) => o !== e).map((o) => o.nota);
    e.desvio = otros.length >= 2 ? e.nota - media(otros) : null;
    const s = desviacion(otros);
    if (otros.length >= 3 && e.desvio != null && Math.abs(e.desvio) >= 10 && (!s || Math.abs(e.desvio) > 2 * s)) {
      atipicas.push({ evaluador: e.evaluador, de: nombres.get(e.evaluador) || '—', a: unidades.get(e.unidad)?.nombre || '—', nota: e.nota, consenso: r2(media(otros), 1), desvio: r2(e.desvio, 1) });
    }
    // Halo: el mismo nivel en todos los criterios activos
    const ops = activos.map((id) => e.criterios.get(id)?.opcion).filter((x) => x != null);
    e.halo = ops.length >= 2 && ops.length === activos.length && ops.every((o) => o === ops[0]);
  }

  const porEvaluador = new Map();
  evaluaciones.forEach((e) => { if (!porEvaluador.has(e.evaluador)) porEvaluador.set(e.evaluador, []); porEvaluador.get(e.evaluador).push(e); });
  const filas = [...porEvaluador.entries()].map(([id, evs]) => {
    const ds = evs.map((e) => e.desvio).filter((d) => d != null);
    const notas = evs.map((e) => e.nota);
    return {
      id, nombre: nombres.get(id) || '—', n: evs.length, media: r2(media(notas), 1), de: r2(desviacion(notas), 1),
      sesgo: ds.length ? media(ds) : null, nSesgo: ds.length,
      halo: evs.length ? Math.round((evs.filter((e) => e.halo).length / evs.length) * 100) : 0,
    };
  });
  // z del sesgo entre los evaluadores con al menos 3 comparaciones
  const comparables = filas.filter((f) => f.nSesgo >= 3);
  const ms = media(comparables.map((f) => f.sesgo)), ss = desviacion(comparables.map((f) => f.sesgo));
  for (const f of filas) {
    f.z = f.nSesgo >= 3 && ss ? r2((f.sesgo - ms) / ss) : null;
    f.etiquetas = [];
    if (f.z != null && f.z <= -1.5 && f.sesgo <= -5) f.etiquetas.push('severo');
    if (f.z != null && f.z >= 1.5 && f.sesgo >= 5) f.etiquetas.push('generoso');
    if (f.n >= 3 && f.halo >= 80) f.etiquetas.push('halo');
    if (f.n >= 3 && f.de != null && f.de < 1) f.etiquetas.push('plano');
    f.sesgo = r2(f.sesgo, 1);
  }
  filas.sort((a, b) => (b.etiquetas.length - a.etiquetas.length) || Math.abs(b.z ?? 0) - Math.abs(a.z ?? 0) || a.nombre.localeCompare(b.nombre));

  // Reciprocidad: A le pone a B y B a A, las dos por encima del consenso
  const desvioDe = new Map(evaluaciones.filter((e) => e.desvio != null).map((e) => [`${e.evaluador}|${e.unidad}`, e]));
  const reciprocas = [];
  const ids = [...porEvaluador.keys()];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j];
      if (unidadDe.get(a) === unidadDe.get(b)) continue;
      const ab = desvioDe.get(`${a}|${unidadDe.get(b)}`), ba = desvioDe.get(`${b}|${unidadDe.get(a)}`);
      // Se descuenta la generosidad habitual de cada uno (su desvío medio con los demás), para no señalar a quien es generoso con todos
      const propio = (e) => { const ds = porEvaluador.get(e.evaluador).filter((o) => o !== e && o.desvio != null).map((o) => o.desvio); return e.desvio - (ds.length ? media(ds) : 0); };
      if (ab && ba && ab.desvio >= 10 && ba.desvio >= 10 && propio(ab) >= 10 && propio(ba) >= 10) {
        reciprocas.push({ a: nombres.get(a) || '—', b: nombres.get(b) || '—', notaAB: ab.nota, desvioAB: r2(ab.desvio, 1), notaBA: ba.nota, desvioBA: r2(ba.desvio, 1) });
      }
    }
  }

  // Efecto del orden de exposición sobre el promedio
  const expuestas = [...unidades.values()].filter((u) => u.orden && porUnidad.has(u.clave))
    .map((u) => ({ nombre: u.nombre, x: u.orden, y: media(porUnidad.get(u.clave).map((e) => e.nota)) }))
    .sort((a, b) => a.x - b.x);
  let orden = null;
  if (expuestas.length >= 4) {
    const xs = expuestas.map((p) => p.x), ys = expuestas.map((p) => p.y);
    const r = pearson(xs, ys), ic = icFisher(r, xs.length), rec = regresion(xs, ys);
    orden = {
      n: xs.length, r: r2(r), icInf: ic && r2(ic.inf), icSup: ic && r2(ic.sup), pendiente: rec && r2(rec.pendiente), intercepto: rec && r2(rec.intercepto),
      efecto: !!ic && (ic.inf > 0 || ic.sup < 0),
      puntos: expuestas.map((p) => ({ ...p, y: r2(p.y, 1) })),
    };
  }
  return { filas, atipicas: atipicas.sort((a, b) => Math.abs(b.desvio) - Math.abs(a.desvio)), reciprocas, orden };
}

// Calidad de la rúbrica: confiabilidad interna, criterios que no distinguen y criterios redundantes
function analizarRubrica({ evaluaciones, criterios }) {
  const completas = evaluaciones.filter((e) => criterios.every((c) => e.criterios.has(c.id)));
  const filas = completas.map((e) => criterios.map((c) => e.criterios.get(c.id).puntos));
  const alfa = cronbach(filas);
  const sin = cronbachSin(filas);
  const items = criterios.map((c, j) => {
    const ops = completas.map((e) => e.criterios.get(c.id).opcion);
    const conteo = [0, 0, 0, 0, 0];
    ops.forEach((o) => { if (o >= 1 && o <= 5) conteo[o - 1]++; });
    const modal = ops.length ? Math.max(...conteo) / ops.length : 0;
    const deNivel = desviacion(ops);
    return {
      id: c.id, nombre: c.nombre, puntos: c.puntos, n: ops.length, conteo,
      media: r2(media(filas.map((f) => f[j])), 1), modal: Math.round(modal * 100), deNivel: r2(deNivel),
      alfaSin: r2(sin[j]),
      noDistingue: ops.length >= 5 && (modal >= 0.8 || (deNivel != null && deNivel < 0.5)),
    };
  });
  const matriz = criterios.map((_, i) => criterios.map((__, j) => (i === j ? 1 : r2(pearson(filas.map((f) => f[i]), filas.map((f) => f[j]))))));
  const redundantes = [];
  for (let i = 0; i < criterios.length; i++) {
    for (let j = i + 1; j < criterios.length; j++) {
      if (matriz[i][j] != null && matriz[i][j] >= 0.9) redundantes.push({ a: criterios[i].nombre, b: criterios[j].nombre, r: matriz[i][j] });
    }
  }
  return { n: completas.length, k: criterios.length, alfa: r2(alfa), items, matriz, nombres: criterios.map((c) => c.nombre), redundantes };
}

// Autoevaluación frente a compañeros: el bloque del instrumento en la autoevaluación (en %) contra la nota de los compañeros
function analizarAutoevaluacion({ tipo, unidades, unidadDe, evaluaciones, criterios, auto, criteriosAuto, nombres }) {
  const bloque = criteriosAuto.filter((c) => (c.bloque || 'trabajo') === tipo);
  if (!bloque.length) return null;
  const maxBloque = suma(bloque.map((c) => c.puntos));
  const porUnidad = new Map();
  evaluaciones.forEach((e) => { if (!porUnidad.has(e.unidad)) porUnidad.set(e.unidad, []); porUnidad.get(e.unidad).push(e); });

  // Criterios de compañeros emparejados por nombre con los del bloque
  const peerPorNombre = new Map(criterios.map((c) => [normalizar(c.nombre), c]));
  const pares = bloque.map((c) => ({ auto: c, peer: peerPorNombre.get(normalizar(c.nombre)) })).filter((p) => p.peer);

  const personas = [];
  for (const a of auto) {
    const recibidas = porUnidad.get(unidadDe.get(a.participante_id)) || [];
    if (!recibidas.length || !maxBloque) continue;
    const propios = bloque.map((c) => a.criterios.get(c.id)).filter(Boolean);
    if (propios.length !== bloque.length) continue;
    const yo = (suma(propios.map((x) => x.puntos)) / maxBloque) * 100;
    const ellos = media(recibidas.map((e) => e.nota));
    const porCriterio = pares.map(({ auto: ca, peer: cp }) => {
      const pts = recibidas.map((e) => e.criterios.get(cp.id)?.puntos).filter((x) => x != null);
      return pts.length && ca.puntos && cp.puntos
        ? { nombre: cp.nombre, yo: (a.criterios.get(ca.id).puntos / ca.puntos) * 100, ellos: (media(pts) / cp.puntos) * 100 }
        : null;
    });
    personas.push({ id: a.participante_id, nombre: nombres.get(a.participante_id) || '—', yo, ellos, dif: yo - ellos, porCriterio });
  }
  if (!personas.length) return { n: 0 };

  const xs = personas.map((p) => p.ellos), ys = personas.map((p) => p.yo), ds = personas.map((p) => p.dif);
  const rP = pearson(xs, ys), rS = spearman(xs, ys);
  const icP = icFisher(rP, personas.length), icS = icFisher(rS, personas.length);
  const icDif = icMedia(ds);

  // Dunning-Kruger: diferencia media por cuartil de la nota de los compañeros
  let cuartiles = null;
  if (personas.length >= 8) {
    const c1 = cuantil(xs, 0.25), c2 = cuantil(xs, 0.5), c3 = cuantil(xs, 0.75);
    const de = (p) => (p.ellos <= c1 ? 0 : p.ellos <= c2 ? 1 : p.ellos <= c3 ? 2 : 3);
    cuartiles = [0, 1, 2, 3].map((i) => {
      const g = personas.filter((p) => de(p) === i);
      return { etiqueta: `Q${i + 1}`, n: g.length, dif: g.length ? r2(media(g.map((p) => p.dif)), 1) : null, nombres: g.map((p) => p.nombre) };
    });
  }

  const criteriosDif = pares.map((par, j) => {
    const vals = personas.map((p) => p.porCriterio[j]).filter(Boolean);
    return vals.length ? {
      nombre: par.peer.nombre, n: vals.length,
      yo: r2(media(vals.map((v) => v.yo)), 1), ellos: r2(media(vals.map((v) => v.ellos)), 1), dif: r2(media(vals.map((v) => v.yo - v.ellos)), 1),
    } : null;
  }).filter(Boolean).sort((a, b) => b.dif - a.dif);

  return {
    n: personas.length,
    pearson: r2(rP), pearsonInf: icP && r2(icP.inf), pearsonSup: icP && r2(icP.sup),
    spearman: r2(rS), spearmanInf: icS && r2(icS.inf), spearmanSup: icS && r2(icS.sup),
    sesgo: r2(media(ds), 1), sesgoInf: icDif && r2(icDif.inf, 1), sesgoSup: icDif && r2(icDif.sup, 1),
    personas: personas.map((p) => ({ id: p.id, nombre: p.nombre, yo: r2(p.yo, 1), ellos: r2(p.ellos, 1), dif: r2(p.dif, 1) })).sort((a, b) => b.dif - a.dif),
    cuartiles, criterios: criteriosDif,
  };
}

// Todo lo de una sesión e instrumento. Recibe datos ya leídos de la base.
function analizarSesion({ sesion, tipo, participantes, filas, criterios, auto, criteriosAuto }) {
  const nombres = new Map(participantes.map((p) => [p.id, p.nombre]));
  const { porGrupo, unidadDe, unidades } = unidadesDe(sesion, participantes);
  const evaluaciones = evaluacionesDe(filas, unidadDe);
  const base = { unidades, evaluaciones, nombres, unidadDe, criterios };
  return {
    porGrupo,
    notas: analizarNotas({ ...base, umbral: sesion.umbral }),
    evaluadores: analizarEvaluadores(base),
    rubrica: analizarRubrica(base),
    autoevaluacion: auto ? analizarAutoevaluacion({ ...base, tipo, auto: autoevaluacionesDe(auto), criteriosAuto }) : null,
  };
}

// filas de autoevaluación (participante_id, criterio_id, opcion, puntos) → [{ participante_id, criterios: Map }]
function autoevaluacionesDe(filas) {
  const porId = new Map();
  for (const f of filas) {
    if (!porId.has(f.participante_id)) porId.set(f.participante_id, { participante_id: f.participante_id, criterios: new Map() });
    if (f.criterio_id != null) porId.get(f.participante_id).criterios.set(f.criterio_id, { opcion: f.opcion, puntos: f.puntos });
  }
  return [...porId.values()];
}

// ---------- CSV en formato largo ----------
// Una fila por evaluación y criterio, para R (read.csv), SPSS o Excel. En las sesiones grupales calificadas por grupo
// la misma nota aparece en cada integrante: la columna «grupo» permite contarla una vez.
// anonimo: códigos al azar (E01…, G01…) que cambian en cada descarga y son coherentes dentro del archivo.
const NOMBRE_INSTRUMENTO = { trabajo: 'trabajo', defensa: 'defensa', autoeval: 'autoevaluacion' };
function celda(v) {
  if (v == null) return '';
  let s = String(v);
  // Evita que Excel interprete un texto como fórmula
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csvSesion({ sesion, participantes, filas, anonimo = false, azar = Math.random }) {
  const { unidades, unidadDe } = unidadesDe(sesion, participantes);
  const barajar = (xs) => {
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(azar() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const ancho = Math.max(2, String(participantes.length).length);
  const codigo = new Map(barajar(participantes).map((p, i) => [p.id, `E${String(i + 1).padStart(ancho, '0')}`]));
  const grupos = [...new Set(participantes.map((p) => p.grupo).filter(Boolean))];
  const codGrupo = new Map(barajar(grupos).map((g, i) => [g, `G${String(i + 1).padStart(2, '0')}`]));
  const persona = new Map(participantes.map((p) => [p.id, p]));
  const quien = (id) => (anonimo ? codigo.get(id) : persona.get(id)?.nombre) ?? '';
  const matricula = (id) => persona.get(id)?.matricula ?? '';
  const grupo = (id) => { const g = persona.get(id)?.grupo; return g ? (anonimo ? codGrupo.get(g) : g) : ''; };
  const orden = (id) => unidades.get(unidadDe.get(id))?.orden ?? '';

  const columnas = anonimo
    ? ['sesion', 'instrumento', 'evaluacion', 'evaluador', 'evaluado', 'grupo', 'orden_exposicion', 'criterio', 'nivel', 'puntos', 'puntos_max', 'puntaje_total', 'fecha']
    : ['sesion', 'instrumento', 'evaluacion', 'evaluador', 'evaluador_matricula', 'evaluado', 'evaluado_matricula', 'grupo', 'orden_exposicion', 'criterio', 'nivel', 'puntos', 'puntos_max', 'puntaje_total', 'fecha'];
  const lineas = [columnas.join(',')];
  let n = 0;
  for (const [tipo, lista] of Object.entries(filas)) {
    const numero = new Map();
    for (const f of lista) {
      if (f.criterio_id == null) continue;
      if (!numero.has(f.evaluacion_id)) numero.set(f.evaluacion_id, ++n);
      const fila = {
        sesion: sesion.nombre, instrumento: NOMBRE_INSTRUMENTO[tipo] || tipo, evaluacion: numero.get(f.evaluacion_id),
        evaluador: quien(f.evaluador_id), evaluador_matricula: matricula(f.evaluador_id),
        evaluado: quien(f.evaluado_id), evaluado_matricula: matricula(f.evaluado_id),
        grupo: grupo(f.evaluado_id), orden_exposicion: orden(f.evaluado_id),
        criterio: f.criterio, nivel: f.opcion - 1, puntos: f.puntos, puntos_max: f.puntos_max, puntaje_total: f.puntaje_total,
        fecha: f.actualizado_en,
      };
      lineas.push(columnas.map((c) => celda(fila[c])).join(','));
    }
  }
  return lineas.join('\r\n') + '\r\n';
}

module.exports = {
  media, mediana, cuantil, varianza, desviacion, asimetria, mediaRecortada, tCritico, icMedia,
  pearson, spearman, rangos, icFisher, regresion, icc1, nivelIcc, confiabilidadCon, evaluadoresPara,
  cronbach, cronbachSin, caja, descriptiva, unidadesDe, evaluacionesDe, analizarSesion, csvSesion,
};
