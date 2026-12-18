/* Gráficos SVG del dashboard (sin librerías).
   Especificación: barras ≤ 24px con extremo redondeado 4px y base recta, rejilla de 1px,
   una sola serie (sin leyenda), etiqueta solo en el valor máximo, tooltip al pasar o enfocar. */
(function () {
  const nodo = document.getElementById('datos-dashboard');
  if (!nodo) return;
  const datos = JSON.parse(nodo.textContent);
  const NS = 'http://www.w3.org/2000/svg';

  function el(tag, attrs, padre) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (padre) padre.appendChild(e);
    return e;
  }
  function texto(padre, x, y, t, attrs) {
    const e = el('text', Object.assign({ x, y }, attrs || {}), padre);
    e.textContent = t;
    return e;
  }
  // Barra vertical: esquinas superiores redondeadas, base recta
  function columna(x, y, w, h) {
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  // Barra horizontal: extremo derecho redondeado, base izquierda recta
  function fila(x, y, w, h) {
    const r = Math.min(4, h / 2, w);
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  }
  function pasos(max) {
    if (max <= 4) return { tope: Math.max(1, max), paso: 1 };
    const paso = Math.ceil(max / 4);
    return { tope: paso * 4, paso };
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function tooltip(cont) {
    const t = document.createElement('div');
    t.className = 'tip';
    t.setAttribute('role', 'status');
    cont.appendChild(t);
    return {
      mostrar(html, x, y) {
        t.innerHTML = html;
        t.classList.add('on');
        const cw = cont.clientWidth, tw = t.offsetWidth, th = t.offsetHeight;
        let left = x + 14, top = y - th - 10;
        if (left + tw > cw) left = Math.max(0, x - tw - 14);
        if (top < -10) top = y + 16;
        t.style.left = left + 'px';
        t.style.top = top + 'px';
      },
      ocultar() { t.classList.remove('on'); },
    };
  }

  function conectar(hit, cont, tip, html, marca, centro) {
    const enfocar = (ev) => {
      marca && marca.parentNode.querySelectorAll('.mark').forEach((m) => m !== marca && m.classList.add('dim'));
      const rc = cont.getBoundingClientRect();
      if (ev && ev.clientX != null) tip.mostrar(html, ev.clientX - rc.left, ev.clientY - rc.top);
      else tip.mostrar(html, centro[0], centro[1]);
    };
    const salir = () => {
      marca && marca.parentNode.querySelectorAll('.mark').forEach((m) => m.classList.remove('dim'));
      tip.ocultar();
    };
    hit.addEventListener('pointermove', enfocar);
    hit.addEventListener('pointerleave', salir);
    hit.addEventListener('focus', () => enfocar(null));
    hit.addEventListener('blur', salir);
  }

  function vacio(cont, msg) {
    cont.innerHTML = `<div class="vacio" style="padding:48px 12px"><span>${esc(msg)}</span></div>`;
  }

  // ---------- Columnas (histograma y evaluaciones por día) ----------
  function columnas(cont, items, opts) {
    cont.innerHTML = '';
    const W = Math.max(280, cont.clientWidth), H = opts.alto || 230;
    const m = { t: 22, r: 8, b: 30, l: 30 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const max = Math.max(0, ...items.map((d) => d.n));
    const { tope, paso } = opts.escala ? { tope: opts.escala, paso: opts.escala / 4 } : pasos(max);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': cont.getAttribute('aria-label') || '' }, cont);
    const tip = tooltip(cont);
    const y = (v) => m.t + ih - (v / tope) * ih;

    for (let v = 0; v <= tope; v += paso) {
      el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === 0 ? 'base-l' : 'grid-l' }, svg);
      texto(svg, m.l - 8, y(v) + 4, v, { 'text-anchor': 'end', class: 'num' });
    }
    const banda = iw / items.length;
    const bw = Math.min(24, banda * 0.62);
    const cadaN = Math.max(1, Math.ceil(items.length / Math.floor(iw / 46)));
    const iMax = items.findIndex((d) => d.n === max && max > 0);
    const marcas = el('g', {}, svg);

    items.forEach((d, i) => {
      const cx = m.l + banda * i + banda / 2;
      if (d.n > 0) {
        const h = Math.max(2, (d.n / tope) * ih);
        el('path', { d: columna(cx - bw / 2, m.t + ih - h, bw, h), class: 'mark' }, marcas);
      }
      // La última etiqueta siempre se ve; la anterior se omite si quedaría pegada a ella
      const ult = items.length - 1;
      if (i === ult || (i % cadaN === 0 && ult - i >= cadaN)) texto(svg, cx, H - m.b + 18, d.etiqueta, { 'text-anchor': 'middle' });
      if (i === iMax) texto(svg, cx, y(d.n) - 7, d.n, { 'text-anchor': 'middle', class: 'valor-txt' });
      const hit = el('rect', { x: m.l + banda * i, y: m.t, width: banda, height: ih, class: 'hit', tabindex: 0, 'aria-label': `${d.etiqueta}: ${d.n}` }, svg);
      const marca = marcas.lastElementChild && d.n > 0 ? marcas.lastElementChild : null;
      conectar(hit, cont, tip, d.tip(d), marca, [cx, y(d.n)]);
    });

    if (opts.umbralY != null) {
      const uy = y(opts.umbralY);
      el('line', { x1: m.l, x2: W - m.r, y1: uy, y2: uy, class: 'umbral-l' }, svg);
      texto(svg, W - m.r, uy - 6, opts.umbralTxt, { 'text-anchor': 'end', class: 'umbral-t' });
    }
    if (opts.umbralX != null) {
      const ux = m.l + opts.umbralX * iw;
      el('line', { x1: ux, x2: ux, y1: m.t - 6, y2: m.t + ih, class: 'umbral-l' }, svg);
      texto(svg, ux + 6, m.t - 9, opts.umbralTxt, { 'text-anchor': ux > W * 0.75 ? 'end' : 'start', class: 'umbral-t' });
    }
  }

  // ---------- Barras horizontales (cumplimiento por criterio) ----------
  function barras(cont, items) {
    cont.innerHTML = '';
    const W = Math.max(280, cont.clientWidth);
    const fh = 46, bh = 12, valW = 44;
    const H = items.length * fh + 4;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': cont.getAttribute('aria-label') || '' }, cont);
    const tip = tooltip(cont);
    const iw = W - valW;
    const pistas = el('g', {}, svg);
    const marcas = el('g', {}, svg);
    const iMax = items.reduce((b, d, i) => (d.pct > items[b].pct ? i : b), 0);
    items.forEach((d, i) => {
      const y0 = i * fh;
      texto(svg, 0, y0 + 15, d.nombre.length > 46 ? d.nombre.slice(0, 45) + '…' : d.nombre, { class: 'nombre-txt' });
      el('rect', { x: 0, y: y0 + 24, width: iw, height: bh, rx: 4, class: 'track' }, pistas);
      const w = (d.pct / 100) * iw;
      if (w > 0) el('path', { d: fila(0, y0 + 24, Math.max(w, 4), bh), class: 'mark' }, marcas);
      texto(svg, W, y0 + 34, d.pct + '%', { 'text-anchor': 'end', class: 'valor-txt' + (i === iMax ? '' : '') });
      const hit = el('rect', { x: 0, y: y0, width: W, height: fh, class: 'hit', tabindex: 0, 'aria-label': `${d.nombre}: ${d.pct}%` }, svg);
      const marca = w > 0 ? marcas.lastElementChild : null;
      conectar(hit, cont, tip,
        `<strong>${esc(d.nombre)}</strong><div class="fila-t">Promedio <b>${d.promedio ?? '—'} de ${d.puntos} pts</b></div><div class="fila-t">Rendimiento <b>${d.pct}%</b></div>` + (window.ESCALA || []).map((t, i) => `<div class="fila-t">${t} <b>${d.conteo[i]}</b></div>`).join(''),
        marca, [Math.max(w, 20), y0 + 24]);
    });
  }

  const f1 = (x) => (x == null ? '—' : Number(x).toFixed(1));
  const f2 = (x) => (x == null ? '—' : Number(x).toFixed(2));
  const recorta = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  // ---------- Diagrama de caja horizontal (Estadística) ----------
  function cajas(cont, items, umbral) {
    cont.innerHTML = '';
    const W = Math.max(300, cont.clientWidth);
    const fh = 30, etW = Math.min(190, W * 0.32), m = { t: 8, r: 12, b: 26 };
    const H = m.t + items.length * fh + m.b;
    const iw = W - etW - m.r;
    const x = (v) => etW + (v / 100) * iw;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': cont.getAttribute('aria-label') || '' }, cont);
    const tip = tooltip(cont);
    for (let v = 0; v <= 100; v += 20) {
      el('line', { x1: x(v), x2: x(v), y1: m.t, y2: H - m.b, class: v === 0 ? 'base-l' : 'grid-l' }, svg);
      texto(svg, x(v), H - m.b + 16, v, { 'text-anchor': 'middle', class: 'num' });
    }
    const marcas = el('g', {}, svg);
    items.forEach((d, i) => {
      const cy = m.t + i * fh + fh / 2, b = d.caja;
      texto(svg, etW - 10, cy + 4, recorta(d.nombre, 26), { 'text-anchor': 'end', class: 'nombre-txt' });
      const g = el('g', { class: 'mark fila-caja' }, marcas);
      el('line', { x1: x(b.bigoteInf), x2: x(b.bigoteSup), y1: cy, y2: cy, class: 'bigote' }, g);
      [b.bigoteInf, b.bigoteSup].forEach((v) => el('line', { x1: x(v), x2: x(v), y1: cy - 5, y2: cy + 5, class: 'bigote' }, g));
      el('rect', { x: x(b.q1), y: cy - 8, width: Math.max(2, x(b.q3) - x(b.q1)), height: 16, rx: 3, class: 'caja-r' }, g);
      el('line', { x1: x(b.mediana), x2: x(b.mediana), y1: cy - 8, y2: cy + 8, class: 'mediana-l' }, g);
      const mx = x(d.media);
      el('path', { d: `M${mx},${cy - 4.5}L${mx + 4.5},${cy}L${mx},${cy + 4.5}L${mx - 4.5},${cy}Z`, class: 'media-p' }, g);
      b.atipicos.forEach((v) => el('circle', { cx: x(v), cy, r: 3.5, class: 'punto-out' }, g));
      const notas = d.notas.map((n) => `${esc(n.nombre)} <b>${n.nota}</b>`).join('<br>');
      const hit = el('rect', { x: 0, y: cy - fh / 2, width: W, height: fh, class: 'hit', tabindex: 0, 'aria-label': `${d.nombre}: mediana ${b.mediana}, media ${d.media}` }, svg);
      conectar(hit, cont, tip,
        `<strong>${esc(d.nombre)}</strong><div class="fila-t">Notas <b>${d.n}</b></div><div class="fila-t">Media <b>${f1(d.media)}</b></div><div class="fila-t">Mediana <b>${f1(b.mediana)}</b></div><div class="fila-t">Q1–Q3 <b>${f1(b.q1)}–${f1(b.q3)}</b></div><div class="fila-t">Mín.–máx. <b>${f1(b.min)}–${f1(b.max)}</b></div>` +
        (d.notas.length <= 12 ? `<div class="muted" style="margin-top:4px">${notas}</div>` : ''),
        g, [x(b.mediana), cy]);
    });
    if (umbral != null) {
      el('line', { x1: x(umbral), x2: x(umbral), y1: m.t - 4, y2: H - m.b, class: 'umbral-l' }, svg);
    }
  }

  // ---------- Dispersión con recta opcional (Estadística) ----------
  function dispersion(cont, puntos, opts) {
    cont.innerHTML = '';
    const W = Math.max(280, cont.clientWidth), H = opts.alto || 260;
    const m = { t: 14, r: 14, b: 40, l: 44 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const [x0, x1] = opts.dx, [y0, y1] = opts.dy;
    const x = (v) => m.l + ((v - x0) / (x1 - x0)) * iw;
    const y = (v) => m.t + ih - ((v - y0) / (y1 - y0)) * ih;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': cont.getAttribute('aria-label') || '' }, cont);
    const tip = tooltip(cont);
    opts.ticksY.forEach((v) => {
      el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'grid-l' }, svg);
      texto(svg, m.l - 8, y(v) + 4, v, { 'text-anchor': 'end', class: 'num' });
    });
    opts.ticksX.forEach((v) => texto(svg, x(v), H - m.b + 16, v, { 'text-anchor': 'middle', class: 'num' }));
    el('line', { x1: m.l, x2: W - m.r, y1: m.t + ih, y2: m.t + ih, class: 'base-l' }, svg);
    texto(svg, m.l + iw / 2, H - 4, opts.ejeX, { 'text-anchor': 'middle' });
    texto(svg, 12, m.t + ih / 2, opts.ejeY, { 'text-anchor': 'middle', transform: `rotate(-90 12 ${m.t + ih / 2})` });
    if (opts.identidad) {
      const a = Math.max(x0, y0), b = Math.min(x1, y1);
      el('line', { x1: x(a), y1: y(a), x2: x(b), y2: y(b), class: 'identidad' }, svg);
      texto(svg, x(b) - 4, y(b) + 14, 'y = x', { 'text-anchor': 'end' });
    }
    if (opts.recta) {
      const r = opts.recta, ya = r.intercepto + r.pendiente * x0, yb = r.intercepto + r.pendiente * x1;
      el('line', { x1: x(x0), y1: y(ya), x2: x(x1), y2: y(yb), class: 'recta' }, svg);
    }
    if (opts.umbralY != null) el('line', { x1: m.l, x2: W - m.r, y1: y(opts.umbralY), y2: y(opts.umbralY), class: 'umbral-l' }, svg);
    const marcas = el('g', {}, svg);
    puntos.forEach((p) => {
      const c = el('circle', { cx: x(p.x), cy: y(p.y), r: 5, class: 'mark' }, marcas);
      const hit = el('circle', { cx: x(p.x), cy: y(p.y), r: 11, class: 'hit', tabindex: 0, 'aria-label': p.aria }, svg);
      conectar(hit, cont, tip, p.tip, c, [x(p.x), y(p.y)]);
    });
  }
  // Marcas de eje «redondas» (paso 1, 2 o 5 por potencia de 10, nunca menor que 1)
  const pasosDe = (a, b, n) => {
    const bruto = Math.max((b - a) / n, 1e-9), p10 = 10 ** Math.floor(Math.log10(bruto));
    const paso = Math.max(1, [1, 2, 5, 10].map((k) => k * p10).find((s) => s >= bruto));
    const t = [];
    for (let v = Math.ceil(a / paso) * paso; v <= b + 1e-9; v += paso) t.push(v);
    return t;
  };

  // ---------- Mapa de calor de correlaciones (Estadística) ----------
  function calor(cont, nombres, matriz) {
    cont.innerHTML = '';
    const k = nombres.length;
    const W = Math.max(280, cont.clientWidth);
    const etW = Math.min(230, W * 0.36);
    const cel = Math.max(22, Math.min(46, (W - etW) / k));
    const H = 22 + k * cel;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': cont.getAttribute('aria-label') || '' }, cont);
    const tip = tooltip(cont);
    for (let j = 0; j < k; j++) texto(svg, etW + j * cel + cel / 2, 14, `C${j + 1}`, { 'text-anchor': 'middle' });
    const marcas = el('g', {}, svg);
    for (let i = 0; i < k; i++) {
      const y0 = 22 + i * cel;
      texto(svg, etW - 8, y0 + cel / 2 + 4, `C${i + 1}. ${recorta(nombres[i], 30)}`, { 'text-anchor': 'end', class: 'nombre-txt' });
      for (let j = 0; j < k; j++) {
        const r = matriz[i][j];
        const fuerza = r == null ? 0 : Math.round(Math.abs(r) * 100);
        const rect = el('rect', { x: etW + j * cel + 1, y: y0 + 1, width: cel - 2, height: cel - 2, rx: 3, class: 'mark celda' + (r != null && r < 0 ? ' neg' : '') }, marcas);
        rect.style.setProperty('--f', fuerza + '%');
        if (cel >= 32 && r != null) texto(svg, etW + j * cel + cel / 2, y0 + cel / 2 + 4, r.toFixed(2).replace(/^(-?)0\./, '$1.'), { 'text-anchor': 'middle', class: 'celda-t' + (fuerza > 55 ? ' inv' : '') });
        const hit = el('rect', { x: etW + j * cel, y: y0, width: cel, height: cel, class: 'hit', tabindex: i === j ? -1 : 0, 'aria-label': `C${i + 1} y C${j + 1}: r = ${f2(r)}` }, svg);
        conectar(hit, cont, tip, `<strong>r = ${f2(r)}</strong><div class="muted">C${i + 1}. ${esc(nombres[i])}<br>C${j + 1}. ${esc(nombres[j])}</div>`, rect, [etW + j * cel + cel / 2, y0 + cel / 2]);
      }
    }
  }

  // ---------- Montaje ----------
  const fmtDia = (iso) => { const [a, m, d] = iso.split('-'); return `${d}/${m}`; };
  const render = {
    cajas(c) {
      if (!datos.cajas || !datos.cajas.length) return vacio(c, 'Aparecerá cuando haya notas.');
      cajas(c, datos.cajas, datos.umbral);
    },
    orden(c) {
      const o = datos.orden;
      if (!o) return vacio(c, 'Hace falta que expongan al menos 4.');
      const ys = o.puntos.map((p) => p.y);
      const y0 = Math.max(0, Math.floor((Math.min(...ys) - 5) / 10) * 10), y1 = Math.min(100, Math.ceil((Math.max(...ys) + 5) / 10) * 10);
      dispersion(c, o.puntos.map((p) => ({ x: p.x, y: p.y, aria: `Turno ${p.x}: ${p.nombre}, ${p.y}`, tip: `<strong>${esc(p.nombre)}</strong><div class="fila-t">Turno <b>${p.x}</b></div><div class="fila-t">Promedio <b>${f1(p.y)}</b></div>` })), {
        dx: [0.5, o.n + 0.5], dy: [y0, y1], ticksX: pasosDe(1, o.n, 8), ticksY: pasosDe(y0, y1, 4),
        ejeX: 'Turno de exposición', ejeY: 'Promedio', recta: o.pendiente != null ? o : null, umbralY: datos.umbral >= y0 && datos.umbral <= y1 ? datos.umbral : null,
      });
    },
    auto(c) {
      const ps = datos.auto;
      if (!ps || !ps.length) return vacio(c, 'Aparecerá cuando haya autoevaluaciones.');
      const todos = ps.flatMap((p) => [p.yo, p.ellos]);
      const a = Math.max(0, Math.floor((Math.min(...todos) - 5) / 10) * 10);
      dispersion(c, ps.map((p) => ({ x: p.ellos, y: p.yo, aria: `${p.nombre}: se puso ${p.yo}, le dieron ${p.ellos}`, tip: `<strong>${esc(p.nombre)}</strong><div class="fila-t">Se puso <b>${f1(p.yo)}</b></div><div class="fila-t">Le dieron <b>${f1(p.ellos)}</b></div><div class="fila-t">Diferencia <b>${p.dif > 0 ? '+' : ''}${f1(p.dif)}</b></div>` })), {
        dx: [a, 100], dy: [a, 100], ticksX: pasosDe(a, 100, 5), ticksY: pasosDe(a, 100, 5), identidad: true,
        ejeX: 'Nota de los compañeros (%)', ejeY: 'Autoevaluación (%)', alto: 300,
      });
    },
    calor(c) {
      const d = datos.calor;
      if (!d || d.nombres.length < 2) return vacio(c, 'Hacen falta al menos dos criterios.');
      if (!d.matriz.some((fila, i) => fila.some((r, j) => i !== j && r != null))) return vacio(c, 'Aparecerá cuando haya al menos 3 evaluaciones completas con variación.');
      calor(c, d.nombres, d.matriz);
    },
    histograma(c) {
      if (!datos.tramos.some((t) => t.n)) return vacio(c, 'Aparecerá cuando haya participantes con evaluaciones.');
      columnas(c, datos.tramos.map((t) => Object.assign({}, t, {
        tip: (d) => `<strong>Promedio ${d.etiqueta}</strong><div class="fila-t">Participantes <b>${d.n}</b></div>` +
          (d.nombres.length ? `<div class="muted" style="margin-top:4px">${d.nombres.slice(0, 6).map(esc).join(', ')}${d.nombres.length > 6 ? '…' : ''}</div>` : ''),
      })), datos.umbral != null ? { umbralX: datos.umbral / 100, umbralTxt: `Mínimo ${datos.umbral}` } : {});
    },
    sesiones(c) {
      columnas(c, datos.porSesion.map((g) => ({
        etiqueta: g.nombre.length > 14 ? g.nombre.slice(0, 13) + '…' : g.nombre, n: g.n,
        tip: () => `<strong>${esc(g.nombre)}</strong><div class="fila-t">Promedio <b>${g.conNota ? g.n : '—'}</b></div><div class="fila-t">Participantes <b>${g.participantes}</b></div><div class="fila-t">Con nota <b>${g.conNota}</b></div><div class="fila-t">Mínimo <b>${g.umbral}</b></div>`,
      })), { escala: 100 });
    },
    criterios(c) {
      if (!datos.criterios) return vacio(c, 'Elige una sesión en el filtro para ver sus criterios.');
      if (!datos.criterios.length) return vacio(c, 'No hay criterios activos.');
      if (!datos.criterios.some((x) => x.n)) return vacio(c, 'Aparecerá cuando se registre la primera evaluación.');
      barras(c, datos.criterios);
    },
    dias(c) {
      if (!datos.porDia.length) return vacio(c, 'Aparecerá cuando se registre la primera evaluación.');
      // Completa los días sin evaluaciones entre el primero y el último (máx. 60)
      const ini = new Date(datos.porDia[0].dia + 'T00:00:00Z'), fin = new Date(datos.porDia[datos.porDia.length - 1].dia + 'T00:00:00Z');
      const mapa = Object.fromEntries(datos.porDia.map((d) => [d.dia, d.n]));
      const items = [];
      for (let t = ini; t <= fin; t = new Date(t.getTime() + 864e5)) {
        const iso = t.toISOString().slice(0, 10);
        items.push({ dia: iso, etiqueta: fmtDia(iso), n: mapa[iso] || 0 });
      }
      const ult = items.slice(-60);
      while (ult.length < 7) {
        const p = new Date(new Date(ult[0].dia + 'T00:00:00Z').getTime() - 864e5).toISOString().slice(0, 10);
        ult.unshift({ dia: p, etiqueta: fmtDia(p), n: 0 });
      }
      columnas(c, ult.map((d) => Object.assign(d, { tip: (x) => `<strong>${x.dia.split('-').reverse().join('/')}</strong><div class="fila-t">Evaluaciones <b>${x.n}</b></div>` })), { alto: 200 });
    },
  };

  const charts = document.querySelectorAll('[data-chart]');
  const dibujar = () => charts.forEach((c) => render[c.dataset.chart] && render[c.dataset.chart](c));
  dibujar();
  let ancho = window.innerWidth, t;
  window.addEventListener('resize', () => {
    if (Math.abs(window.innerWidth - ancho) < 4) return;
    ancho = window.innerWidth;
    clearTimeout(t);
    t = setTimeout(dibujar, 120);
  });
})();
