(function () {
  // Avisos flotantes: los de éxito se cierran solos; los de error se quedan hasta cerrarlos
  document.querySelectorAll('.toasts .flash').forEach((t) => {
    const cerrar = () => { t.classList.add('saliendo'); setTimeout(() => t.remove(), 260); };
    t.querySelector('.cerrar')?.addEventListener('click', cerrar);
    if (t.hasAttribute('data-auto')) setTimeout(cerrar, 6000);
  });

  const dlgNovedades = document.getElementById('dlg-novedades');
  if (dlgNovedades) {
    let marcado = false;
    let tutorialLanzado = false;
    const marcar = () => {
      if (marcado) return;
      marcado = true;
      window.NOVEDADES_PENDIENTES = false;
      fetch('/novedades/visto' + (location.pathname.startsWith('/admin') ? '?panel=1' : ''), { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(() => {});
    };
    dlgNovedades.addEventListener('close', () => {
      if (tutorialLanzado || !window.TUTORIAL_PENDIENTE || !window.iniciarTutorial) return;
      tutorialLanzado = true;
      window.TUTORIAL_PENDIENTE = false;
      fetch('/tutorial/visto' + (location.pathname.startsWith('/admin') ? '?panel=1' : ''), { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(() => {});
      setTimeout(window.iniciarTutorial, 300);
    });
    if (typeof dlgNovedades.showModal === 'function') dlgNovedades.showModal();
    else dlgNovedades.setAttribute('open', '');
    marcar();
  }

  // Pestañas de la página de sesión: muestran una sección a la vez y siguen el # de la dirección
  const pestanas = document.getElementById('pestanas-sesion');
  if (pestanas) {
    const paneles = [...document.querySelectorAll('[data-panel-pestana]')];
    const nombres = paneles.map((p) => p.dataset.panelPestana);
    const mostrar = (nombre, enfocar) => {
      if (!nombres.includes(nombre)) nombre = 'lista';
      paneles.forEach((p) => (p.hidden = p.dataset.panelPestana !== nombre));
      pestanas.querySelectorAll('[data-pestana]').forEach((a) => {
        const on = a.dataset.pestana === nombre;
        a.classList.toggle('on', on);
        on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
      });
      if (enfocar) pestanas.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    const desdeHash = (enfocar) => mostrar(location.hash.slice(1), enfocar);
    window.addEventListener('hashchange', () => desdeHash(true));
    desdeHash(false);
  }

  // El sello de "Mi resultado" se estampa con animación solo la primera vez que se ve
  const sello = document.querySelector('.sello.estampar');
  if (sello) {
    let visto = false;
    try { visto = localStorage.getItem('sello-visto') === '1'; localStorage.setItem('sello-visto', '1'); } catch (e) {}
    if (visto) sello.classList.remove('estampar');
  }

  // Evaluar con el teclado: 0 a 4 elige No aceptable…Excelente en el criterio actual y pasa al siguiente
  // (la opción interna es nivel + 1)
  const formEval = document.getElementById('form-eval');
  if (formEval && !formEval.querySelector('fieldset[disabled]')) {
    const criterios = [...formEval.querySelectorAll('.crit-escala')];
    document.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || !/^[0-4]$/.test(ev.key)) return;
      if (ev.target.matches('input:not([type=radio]), textarea, select')) return;
      const actual = criterios.find((c) => c.contains(document.activeElement)) || criterios.find((c) => !c.querySelector('input:checked')) || criterios[0];
      if (!actual) return;
      ev.preventDefault();
      const radio = actual.querySelector(`input[value="${Number(ev.key) + 1}"]`);
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      const sig = criterios[criterios.indexOf(actual) + 1];
      if (sig) { sig.querySelector('input').focus({ preventScroll: true }); sig.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      else document.getElementById('btn-enviar')?.focus();
    });
  }
  // Doble validación para acciones destructivas.
  // Botón: data-confirmar="Título" data-detalle="Qué se borra" [data-escribir="texto a teclear"] [data-accion="Eliminar"]
  // Paso 1: la ventana explica las consecuencias. Paso 2: hay que escribir el texto (si se pide) para habilitar el botón.
  const dlg = document.getElementById('dlg-confirmar');
  let pendiente = null;
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (dlg) {
    const titulo = dlg.querySelector('[data-d-titulo]'), detalle = dlg.querySelector('[data-d-detalle]');
    const bloque = dlg.querySelector('[data-d-escribir]'), objetivo = dlg.querySelector('[data-d-objetivo]');
    const entrada = dlg.querySelector('#d-entrada'), ok = dlg.querySelector('[data-d-ok]');
    const validar = () => { ok.disabled = !!pendiente?.dataset.escribir && norm(entrada.value) !== norm(pendiente.dataset.escribir); };
    entrada.addEventListener('input', validar);
    document.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-confirmar]');
      if (!b || b.dataset.confirmado) return;
      ev.preventDefault();
      pendiente = b;
      titulo.textContent = b.dataset.confirmar;
      detalle.textContent = b.dataset.detalle || 'Esta acción no se puede deshacer.';
      bloque.hidden = !b.dataset.escribir;
      objetivo.textContent = b.dataset.escribir || '';
      entrada.value = '';
      ok.textContent = b.dataset.accion || 'Eliminar';
      validar();
      dlg.showModal();
      (b.dataset.escribir ? entrada : dlg.querySelector('[data-d-cancelar]')).focus();
    });
    dlg.querySelector('[data-d-cancelar]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => { if (dlg.returnValue !== 'ok') pendiente = null; dlg.returnValue = ''; });
    ok.addEventListener('click', (ev) => {
      ev.preventDefault();
      if (ok.disabled || !pendiente) return;
      const b = pendiente, form = b.form || b.closest('form');
      if (form) {
        // El texto escrito viaja al servidor, que lo vuelve a verificar
        let h = form.querySelector('input[name=confirmacion]');
        if (!h) { h = document.createElement('input'); h.type = 'hidden'; h.name = 'confirmacion'; form.appendChild(h); }
        h.value = entrada.value;
        if (b.dataset.cambio) {
          let c = form.querySelector('input[name=confirmar_cambio]');
          if (!c) { c = document.createElement('input'); c.type = 'hidden'; c.name = 'confirmar_cambio'; form.appendChild(c); }
          c.value = '1';
        }
        b.dataset.confirmado = '1';
        dlg.returnValue = 'ok';
        dlg.close();
        const boton = b.type === 'submit' || b.tagName === 'BUTTON' ? b : undefined;
        if (typeof form.requestSubmit === 'function') form.requestSubmit(boton);
        else {
          // submit() no envía el nombre/valor del botón pulsado: se agrega a mano
          if (boton && boton.name) {
            const x = document.createElement('input'); x.type = 'hidden'; x.name = boton.name; x.value = boton.value; form.appendChild(x);
          }
          form.submit();
        }
      }
    });
  }

  // Copiar enlaces al portapapeles
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-copiar], [data-copiar-texto]');
    if (!b) return;
    const campo = b.dataset.copiar ? document.querySelector(b.dataset.copiar) : null;
    const valor = campo ? campo.value : b.dataset.copiarTexto;
    try { await navigator.clipboard.writeText(valor); }
    catch { if (campo) { campo.select(); document.execCommand('copy'); } }
    const orig = b.textContent;
    b.textContent = 'Copiado';
    setTimeout(() => (b.textContent = orig), 1800);
  });

  // Editar en línea una fila de la lista de participantes
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-editar]');
    if (!b) return;
    const fila = document.querySelector(`.fila-editar[data-de="${b.dataset.editar}"]`);
    if (!fila) return;
    fila.hidden = !fila.hidden;
    if (!fila.hidden) fila.querySelector('input[name=nombre]').focus();
  });

  // Pantalla de ingreso: Estudiante (Entrar / Registrarme) o Administrador
  const ingreso = document.getElementById('ingreso');
  if (ingreso) {
    const FOCO = { entrar: '#correo', registro: '#r-nombre' };
    ingreso.querySelectorAll('[data-modo]').forEach((b) =>
      b.addEventListener('click', () => {
        const modo = b.dataset.modo;
        // El botón "Estudiante" queda marcado tanto para entrar como para registrarse
        const grupo = modo === 'admin' || modo === 'solicitud' ? 'admin' : 'estudiante';
        ingreso.querySelectorAll('.conmutador [data-modo]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.modo === grupo)));
        ingreso.querySelectorAll('[data-panel]').forEach((p) => (p.hidden = p.dataset.panel !== modo));
        // La columna de la izquierda también cambia: descripción para el estudiante o para el profesor
        document.querySelectorAll('[data-lado]').forEach((l) => (l.hidden = !l.dataset.lado.split(' ').includes(modo)));
        ingreso.querySelector(FOCO[modo])?.focus();
      })
    );
  }

  // El filtro de sesión se aplica al cambiar
  document.querySelectorAll('form[data-autoenvio] select').forEach((s) =>
    s.addEventListener('change', () => {
      s.form.submit();
    })
  );

  // Búsqueda en listas y tablas
  const buscar = document.getElementById('buscar');
  if (buscar) {
    const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    buscar.addEventListener('input', () => {
      const v = norm(buscar.value.trim());
      document.querySelectorAll(buscar.dataset.filtro).forEach((n) => {
        if (!n.dataset.texto) return;
        n.hidden = v && !norm(n.dataset.texto).includes(v);
      });
    });
  }

  // Puntaje en vivo al evaluar
  const fe = document.getElementById('form-eval');
  if (fe) {
    const total = document.getElementById('total'), regla = document.getElementById('regla-eval'), ver = document.getElementById('veredicto');
    const umbral = window.UMBRAL ?? null; // sin mínimo (autoevaluación): no se dice si alcanza
    const grupos = [...fe.querySelectorAll('.crit-escala')];
    const calc = () => {
      let s = 0, faltan = 0;
      grupos.forEach((g) => {
        const el = g.querySelector('input[type=radio]:checked');
        const max = g.querySelector('.o5 input')?.dataset.p;
        g.classList.toggle('falta', !el);
        if (el) s += Number(el.dataset.p); else faltan++;
        g.querySelector('[data-obtenido]').textContent = `${el ? el.dataset.p : '—'} / ${max} pts`;
      });
      s = Math.round(s * 100) / 100;
      total.textContent = s;
      regla.style.setProperty('--v', Math.min(100, s));
      const ok = umbral !== null && s >= umbral;
      regla.classList.toggle('aprobado', ok && !faltan);
      regla.classList.toggle('reprobado', umbral !== null && !ok && !faltan);
      ver.innerHTML = faltan
        ? `<span class="muted">Falta${faltan === 1 ? '' : 'n'} ${faltan} criterio${faltan === 1 ? '' : 's'} por calificar</span>`
        : umbral === null
        ? `<span class="muted">Calificaste todos los criterios</span>`
        : `<span class="estado ${ok ? 'aprobado' : 'reprobado'}">${ok ? 'Alcanza' : 'No alcanza'} el mínimo de ${umbral}</span>`;
    };
    // Si intenta enviar con criterios sin calificar, lleva al primero que falta
    fe.addEventListener('submit', (ev) => {
      const pendiente = grupos.find((g) => !g.querySelector('input:checked'));
      if (pendiente) {
        ev.preventDefault();
        pendiente.classList.add('falta', 'resaltar');
        pendiente.scrollIntoView({ behavior: 'smooth', block: 'center' });
        pendiente.querySelector('input').focus({ preventScroll: true });
        setTimeout(() => pendiente.classList.remove('resaltar'), 1600);
      }
    });
    fe.addEventListener('change', calc);
    calc();
  }

  // Editor de rúbrica: tarjetas de criterio con los puntos de las cinco opciones
  const fr = document.getElementById('form-rubrica');
  if (fr) {
    const filas = document.getElementById('filas-rubrica');
    const suma = document.getElementById('suma'), num = document.getElementById('suma-num');
    let n = 0;
    const recalcular = () => {
      let s = 0;
      filas.querySelectorAll('.crit-card').forEach((card) => {
        const chk = card.querySelector('input[name=activo]');
        if (chk && chk.checked) s += Number(card.querySelector('input[name=p5]').value || 0);
        // Aviso visual si los puntos no van de menor a mayor
        const v = [1, 2, 3, 4, 5].map((k) => Number(card.querySelector('input[name=p' + k + ']').value || 0));
        card.classList.toggle('desordenado', v.some((x, k) => k > 0 && x < v[k - 1]));
      });
      s = Math.round(s * 100) / 100;
      num.textContent = s;
      suma.className = 'suma ' + (Math.abs(s - 100) < 0.001 ? 'ok' : 'mal');
    };
    document.getElementById('agregar-criterio').addEventListener('click', () => {
      const tpl = document.getElementById('tpl-criterio').content.firstElementChild.cloneNode(true);
      const key = 'nuevo_' + Date.now().toString(36) + (n++);
      tpl.querySelector('input[name=key]').value = key;
      tpl.querySelector('input[name=activo]').value = key;
      tpl.querySelector('input[name=orden]').value = filas.querySelectorAll('.crit-card').length + 1;
      filas.appendChild(tpl);
      tpl.querySelector('input[name=nombre]').focus();
      recalcular();
    });
    filas.addEventListener('click', (ev) => {
      const quitar = ev.target.closest('[data-quitar]');
      if (quitar) { quitar.closest('.crit-card').remove(); recalcular(); return; }
      const rep = ev.target.closest('[data-repartir]');
      if (rep) {
        const card = rep.closest('.crit-card');
        const max = Number(card.querySelector('input[name=p5]').value || 0);
        [0, 0.25, 0.5, 0.75].forEach((f, k) => (card.querySelector('input[name=p' + (k + 1) + ']').value = Math.round(max * f * 100) / 100));
        recalcular();
      }
    });
    fr.addEventListener('input', recalcular);
    fr.addEventListener('change', recalcular);
    recalcular();
  }

  // Modo claro / oscuro: alterna respecto del tema que se ve y lo recuerda en este navegador
  document.querySelectorAll('[data-tema-toggle]').forEach((b) => b.addEventListener('click', () => {
    const raiz = document.documentElement;
    const oscuro = raiz.dataset.theme ? raiz.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    raiz.dataset.theme = oscuro ? 'light' : 'dark';
    try { localStorage.setItem('tema', raiz.dataset.theme); } catch (e) { /* sin almacenamiento: vale para esta página */ }
  }));

  // Menú hamburguesa (celular): abre y cierra el bloque de navegación de su barra
  document.querySelectorAll('[data-menu-toggle]').forEach((b) => {
    const barra = b.closest('.top, .barra-movil');
    const fijar = (abierto) => { barra.classList.toggle('menu-abierto', abierto); b.setAttribute('aria-expanded', abierto); b.setAttribute('aria-label', abierto ? 'Cerrar menú' : 'Abrir menú'); };
    b.addEventListener('click', (e) => { e.stopPropagation(); fijar(!barra.classList.contains('menu-abierto')); });
    document.addEventListener('click', (e) => { if (barra.classList.contains('menu-abierto') && !barra.contains(e.target)) fijar(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && barra.classList.contains('menu-abierto')) { fijar(false); b.focus(); } });
  });

  // Menú de la cuenta: se cierra al hacer clic fuera o con Escape
  const perfil = document.querySelector('details.perfil');
  if (perfil) {
    document.addEventListener('click', (e) => { if (perfil.open && !perfil.contains(e.target)) perfil.open = false; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && perfil.open) { perfil.open = false; perfil.querySelector('summary').focus(); } });
  }

  // Avisos del estudiante (rondas que aún puede evaluar, riesgo de bloquear su resultado).
  // Se dibujan con textContent: los nombres vienen de la base y no se interpretan como HTML.
  const avisosEl = document.getElementById('avisos');
  const ICO = {
    reloj: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.5 2"/></svg>',
    alerta: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5l7 12.5H3z"/><path d="M10 8.5v3.2M10 14h.01"/></svg>',
  };
  const mmss = (seg) => `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')}`;
  const nodo = (tag, txt, cls) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };
  function pintarAvisos(lista) {
    if (!avisosEl) return;
    avisosEl.replaceChildren();
    for (const a of lista) {
      const d = nodo('div', null, 'aviso-est' + (a.tipo === 'margen' ? ' urgente' : ''));
      d.insertAdjacentHTML('beforeend', a.tipo === 'margen' ? ICO.reloj : ICO.alerta);
      const t = nodo('span');
      if (a.tipo === 'margen') {
        d.dataset.seg = a.segundos;
        const cuenta = nodo('strong', mmss(a.segundos), 'num'); cuenta.dataset.cuenta = '';
        t.append('Se cerró la ronda de ', nodo('strong', a.nombre), a.pendiente ? ` y te falta enviar ${a.pendiente}. Tienes ` : ' y no lo evaluaste. Tienes ', cuenta, ' para hacerlo.');
        d.append(t);
        const btn = nodo('a', 'Evaluar a ' + a.nombre.split(' ')[0], 'btn chico'); btn.href = '/evaluar/' + a.id + (a.instrumento === 'defensa' ? '?instrumento=defensa' : '');
        d.append(btn);
      } else if (a.tipo === 'tardia') {
        t.append(a.pendiente ? `Evaluación tardía abierta: te falta enviar ${a.pendiente} de ` : 'Evaluación tardía abierta: te falta evaluar a ', nodo('strong', a.nombre), '.');
        d.append(t);
        const btn = nodo('a', 'Evaluar a ' + a.nombre.split(' ')[0], 'btn chico');
        btn.href = '/evaluar/' + a.id + (a.instrumento === 'defensa' ? '?instrumento=defensa' : '');
        d.append(btn);
      } else if (a.tipo === 'presencia') {
        t.append('Has estado conectado en ', nodo('strong', `${a.presentes} de ${a.total}`), ' rondas. Si faltas a la próxima, no podrás ver tu nota hasta que vuelvas a estar en más de la mitad: mantén abierta esta página durante las exposiciones.');
        d.append(t);
      } else {
        t.textContent = 'Si dejas de evaluar a una persona más, tu resultado se bloqueará.';
        d.append(t);
      }
      avisosEl.append(d);
    }
    marcarFin();
  }
  // Cuenta regresiva del margen: cada aviso guarda su hora de fin según los segundos que mandó el servidor
  function marcarFin() {
    if (!avisosEl) return;
    const ahora = Date.now();
    avisosEl.querySelectorAll('[data-seg]').forEach((d) => { d.dataset.fin = ahora + Number(d.dataset.seg) * 1000; delete d.dataset.seg; });
  }
  if (avisosEl) {
    marcarFin();
    setInterval(() => {
      avisosEl.querySelectorAll('[data-fin]').forEach((d) => {
        const seg = Math.max(0, Math.round((Number(d.dataset.fin) - Date.now()) / 1000));
        const c = d.querySelector('[data-cuenta]');
        if (c) c.textContent = mmss(seg);
        if (seg <= 0) d.remove();
      });
    }, 1000);
  }

  // Actualización en vivo del estudiante: cuando el profesor abre o cierra una ronda (o la sesión), la lista se recarga sola.
  // En la página de evaluar (data-solo-avisar) no se recarga, para no perder lo marcado: se avisa y se bloquea el envío
  // cuando ya no se puede enviar (ronda cerrada y fuera del margen). En las demás páginas solo se actualizan los avisos.
  const vivo = document.getElementById('vivo');
  if (vivo || avisosEl) {
    let firma = vivo ? vivo.dataset.firma : null, parado = false, vueltasOcultas = 0;
    const soloAvisar = vivo && vivo.hasAttribute('data-solo-avisar');
    const evaluado = vivo ? Number(vivo.dataset.evaluado) || null : null;
    const revisar = async () => {
      if (parado) return;
      // Con la pestaña oculta se consulta cada 30 s, solo para seguir contando como conectado
      if (document.hidden && ++vueltasOcultas % 6) return;
      try {
        const r = await fetch('/estado.json', { cache: 'no-store', headers: { Accept: 'application/json' } });
        if (r.status === 401) { parado = true; return; }
        if (!r.ok) return;
        const d = await r.json();
        if (document.hidden) return;
        pintarAvisos(d.avisos || []);
        if (!vivo) return;
        if (soloAvisar) {
          // ¿Todavía se puede enviar la evaluación de este compañero?
          if (!d.abierta || !(d.envios || []).includes(`${evaluado}:${vivo.dataset.instrumento || 'trabajo'}`)) {
            parado = true;
            const aviso = document.getElementById('aviso-ronda');
            if (aviso) { aviso.hidden = false; aviso.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
            const b = document.getElementById('btn-enviar');
            if (b) b.disabled = true;
          }
          return;
        }
        if (d.firma !== firma) { parado = true; location.reload(); }
      } catch (e) { /* sin conexión: se reintenta en la siguiente vuelta */ }
    };
    setInterval(revisar, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { vueltasOcultas = 0; revisar(); } });
  }

  // En el celular las listas del panel empiezan plegadas
  if (window.matchMedia('(max-width: 700px)').matches) {
    document.querySelectorAll('.ronda-lista').forEach((d) => { d.open = false; });
  }

  // Tipo de exposición: las opciones de grupo solo aparecen si la sesión es grupal
  document.querySelectorAll('input[name=modalidad]').forEach((radio) => {
    const form = radio.form;
    if (!form || form.dataset.modalidadLista) return;
    form.dataset.modalidadLista = '1';
    const bloque = form.querySelector('[data-opciones-grupo]');
    const sync = () => {
      const grupal = form.querySelector('input[name=modalidad]:checked')?.value === 'grupal';
      if (bloque) bloque.hidden = !grupal;
    };
    form.querySelectorAll('input[name=modalidad]').forEach((rd) => rd.addEventListener('change', sync));
    sync();
  });

  // Aviso antes de pasar a individual o de cambiar cómo se califica, si ya hay evaluaciones
  const ajustes = document.getElementById('form-ajustes');
  if (ajustes) {
    const btn = document.getElementById('btn-guardar-ajustes');
    const sensible = () => {
      if (Number(ajustes.dataset.evals) <= 0) return false;
      const modalidad = ajustes.querySelector('input[name=modalidad]:checked')?.value;
      const cal = ajustes.querySelector('input[name=calificacion_grupo]:checked')?.value;
      const aIndividual = ajustes.dataset.modalidadInicial === 'grupal' && modalidad === 'individual';
      const cambiaCal = modalidad === 'grupal' && cal && cal !== ajustes.dataset.calificacionInicial;
      return aIndividual || cambiaCal;
    };
    const marcar = () => {
      if (!btn) return;
      if (sensible()) {
        btn.dataset.confirmar = '¿Guardar este cambio?';
        btn.dataset.detalle = 'La sesión ya tiene evaluaciones. Los grupos y las notas ya guardadas se conservan.';
        btn.dataset.accion = 'Guardar';
        btn.dataset.cambio = '1';
      } else {
        delete btn.dataset.confirmar;
        delete btn.dataset.detalle;
        delete btn.dataset.accion;
        delete btn.dataset.cambio;
      }
    };
    ajustes.addEventListener('change', marcar);
    marcar();
  }

  // Aviso antes de cambiar la rúbrica de un instrumento que ya tiene envíos
  const rubricasSesion = document.getElementById('form-rubrica-sesion');
  if (rubricasSesion) {
    const btn = document.getElementById('btn-guardar-rubrica');
    rubricasSesion.addEventListener('change', () => {
      const sensible = [...rubricasSesion.querySelectorAll('fieldset[data-envios]')].some((f) =>
        Number(f.dataset.envios) > 0 && f.querySelector('input:checked')?.value !== f.dataset.inicial);
      if (sensible) {
        Object.assign(btn.dataset, { confirmar: '¿Cambiar la rúbrica?', detalle: 'Ya hay envíos. Sus puntajes totales se conservan, pero el desglose por criterio puede perderse.', accion: 'Cambiar', cambio: '1' });
      } else {
        for (const k of ['confirmar', 'detalle', 'accion', 'cambio']) delete btn.dataset[k];
      }
    });
  }

  // Nuevo grupo: no deja marcar más integrantes que el máximo
  document.querySelectorAll('form[data-max-grupo]').forEach((form) => {
    const max = Number(form.dataset.maxGrupo);
    const boxes = () => [...form.querySelectorAll('input[type=checkbox]')];
    const limitar = () => {
      const n = boxes().filter((b) => b.checked).length;
      boxes().forEach((b) => { if (!b.checked) b.disabled = n >= max; });
    };
    form.addEventListener('change', limitar);
    limitar();
  });

  // Selector de quien expone: buscador, cuenta de marcados y botón activo solo con alguien elegido
  document.querySelectorAll('[data-selector-expositores]').forEach((sel) => {
    const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const multiple = sel.dataset.multiple === '1';
    const buscar = sel.querySelector('[data-selector-buscar]');
    const cuenta = sel.querySelector('[data-selector-cuenta]');
    const vacio = sel.querySelector('.selector-vacio');
    const form = sel.closest('form');
    const boton = form && form.querySelector('[data-requiere-seleccion]');
    const actualizar = () => {
      const n = sel.querySelectorAll('input:checked').length;
      // Quien se eligió y la búsqueda esconde sigue elegido: se avisa para que no sorprenda
      const ocultos = [...sel.querySelectorAll('input:checked')].filter((i) => i.closest('li').hidden).length;
      if (cuenta) {
        const base = multiple ? (n === 1 ? '1 persona elegida' : `${n} personas elegidas`) : (n ? '' : 'Elige a quien expone');
        cuenta.textContent = ocultos ? `${base} · ${ocultos === 1 ? '1 oculta' : `${ocultos} ocultas`} por la búsqueda` : base;
      }
      if (boton) boton.disabled = n === 0;
    };
    if (buscar) {
      // Con Enter no se envía el formulario: el buscador solo filtra
      buscar.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.preventDefault(); });
      buscar.addEventListener('input', () => {
        const v = norm(buscar.value.trim());
        let visibles = 0;
        sel.querySelectorAll('li[data-texto]').forEach((li) => {
          const ok = !v || norm(li.dataset.texto).includes(v);
          li.hidden = !ok;
          if (ok) visibles++;
        });
        sel.querySelectorAll('.selector-lista ul').forEach((ul) => {
          const titulo = ul.previousElementSibling;
          if (titulo) titulo.hidden = ![...ul.children].some((li) => !li.hidden);
        });
        if (vacio) vacio.hidden = visibles > 0;
        actualizar();
      });
    }
    sel.addEventListener('change', actualizar);
    actualizar();
  });

  // Panel del profesor: listas y barra de la ronda abierta, sin recargar la página
  const ronda = document.querySelector('[data-ronda-sesion]');
  if (ronda) {
    const porIntegrante = () => ronda.dataset.porIntegrante === '1';
    const listaDe = (ul, items, faltan) => {
      ul.replaceChildren();
      if (!items.length) {
        const li = document.createElement('li');
        li.className = 'muted';
        li.textContent = faltan ? 'Nadie' : 'Nadie todavía';
        ul.appendChild(li);
        return;
      }
      items.forEach((p) => {
        const li = document.createElement('li');
        const nom = document.createElement('span');
        nom.textContent = faltan ? p.nombre : `✓ ${p.nombre}`;
        li.appendChild(nom);
        if (faltan && porIntegrante() && p.total > 1) {
          const av = document.createElement('span');
          av.className = 'muted';
          av.textContent = `${p.hechos} de ${p.total}`;
          li.appendChild(av);
        }
        ul.appendChild(li);
      });
    };
    const pintar = (d) => {
      const rec = ronda.querySelector('[data-ronda-recibidas]');
      const esp = ronda.querySelector('[data-ronda-esperadas]');
      const barra = ronda.querySelector('[data-ronda-barra]');
      const todos = ronda.querySelector('[data-ronda-todos]');
      const nOk = ronda.querySelector('[data-ronda-n-ok]');
      const nFa = ronda.querySelector('[data-ronda-n-faltan]');
      if (rec) rec.textContent = d.recibidas;
      if (esp) esp.textContent = d.esperadas;
      if (barra) barra.style.width = `${d.esperadas ? Math.round(d.recibidas / d.esperadas * 100) : 100}%`;
      if (todos) todos.hidden = !d.completa;
      if (nOk) nOk.textContent = (d.evaluaron || []).length;
      if (nFa) nFa.textContent = (d.faltan || []).length;
      const ulOk = ronda.querySelector('[data-ronda-evaluaron]');
      const ulFa = ronda.querySelector('[data-ronda-faltan]');
      if (ulOk) listaDe(ulOk, d.evaluaron || [], false);
      if (ulFa) listaDe(ulFa, d.faltan || [], true);
      ronda.dataset.porIntegrante = d.porIntegrante ? '1' : '0';
    };
    setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await fetch(`/admin/sesion/${ronda.dataset.rondaSesion}/ronda.json`, { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        if ((d.expositorIds || []).join(',') !== ronda.dataset.expositor) {
          location.reload();
          return;
        }
        pintar(d);
      } catch (e) { /* se reintenta */ }
    }, 4000);
  }
})();
