/* Tutoriales guiados con driver.js: un recorrido por página, para estudiantes y para los profesores.
   Se abre solo la primera vez en las páginas principales y siempre desde el botón "Tutorial". */
(function () {
  const ruta = location.pathname;
  const paso = (element, title, description, side) => ({ element, popover: { title, description, side: side || 'bottom', align: 'start' } });

  const TOURS = {
    // ---------- Pantalla de ingreso ----------
    ingreso: {
      pasos: [
        paso('.conmutador', 'Estudiante o profesor', 'Usa este botón para cambiar entre el ingreso de estudiante y el de profesor. Es la misma pantalla para los dos; los profesores sin cuenta pueden solicitarla desde ahí.'),
        paso('#matricula', 'Tu matrícula', 'Entras con tu matrícula y la contraseña que creaste al registrarte.'),
        paso('.cambio-modo', 'Primera vez', 'Si aún no tienes cuenta, pulsa "Registrarme": escribe tu matrícula y una contraseña dos veces. Guárdala bien: no se puede recuperar por tu cuenta.'),
        paso('[data-panel="estudiante"] .btn', 'Entrar', 'Listo: al entrar verás a tus compañeros de sesión para evaluarlos.', 'top'),
      ],
    },

    // ---------- Estudiante ----------
    participantes: {
      pasos: [
        paso('.page-head h1', 'Eres jurado', 'Aquí evalúas a tus compañeros de sesión, y ellos te evalúan a ti.'),
        paso('.mi-grupo', 'Tu grupo', 'Si la sesión es grupal, aquí ves tu grupo. Cuando los estudiantes forman los grupos y la ventana está abierta, puedes crear uno, unirte o salir. Después de exponer ya no puedes cambiarte.'),
        paso('.siguiente', 'Tu siguiente evaluación', 'Aquí aparece quién expone ahora —una persona o un grupo— y el botón para evaluar. Si la sesión tiene Defensa, son dos evaluaciones; la autoevaluación aparece después de que expongas. Cuando tu profesor abra o cierre una ronda, la página se actualiza sola.'),
        paso('.progreso-eval', 'Tu avance', 'Cuántos compañeros llevas evaluados. Tu resultado se desbloquea cuando evalúas a casi todos los que expusieron mientras estabas conectado.'),
        paso('.grid-personas li:first-child', 'Evaluar a un compañero', 'Pulsa "Evaluar" para abrir la rúbrica. Si ya enviaste tu evaluación, verás el puntaje que le diste y podrás corregirlo mientras su ronda siga abierta.'),
        paso('.nav a[href="/mi-resultado"]', 'Mi resultado', 'Tu promedio, si apruebas y cómo te calificaron en cada criterio. Solo tú puedes ver tu resultado.'),
        paso('#btn-tutorial', 'Vuelve cuando quieras', 'Este botón abre el tutorial de la página en la que estés.', 'left'),
      ],
    },
    evaluar: {
      pasos: [
        paso('.rubrica li:first-child .crit-escala', 'Califica cada criterio', 'Elige la opción que mejor describe el desempeño de tu compañero en este criterio, de No aceptable (0) a Excelente (4). Cada nivel muestra los puntos que da y qué describe.'),
        paso('.rubrica li:first-child .pts', 'Puntos del criterio', 'Los puntos que obtiene con la opción elegida, sobre el máximo del criterio.', 'left'),
        paso('.barra-eval .total', 'Puntaje en vivo', 'El total se actualiza mientras marcas.', 'top'),
        paso('#regla-eval', 'El mínimo para aprobar', 'La marca vertical es el mínimo para aprobar. La nota final de tu compañero es el promedio de todas las evaluaciones que recibe.', 'top'),
        paso('.barra-eval .btn', 'Guardar', 'Envía la evaluación cuando hayas calificado todos los criterios. Puedes corregirla mientras la ronda siga abierta.', 'top'),
      ],
    },
    'mi-resultado': {
      pasos: [
        paso('#bloqueo', 'Resultado bloqueado', 'Evalúa a tus compañeros para desbloquear tu nota. Aquí ves cuántas evaluaciones te faltan.'),
        paso('.resultado-hero .sello', 'Tu nota', 'El promedio de las calificaciones que te dieron tus compañeros, sellado con tu estado.'),
        paso('.resultado-hero .regla', 'Frente al umbral', 'Apruebas si tu promedio supera la marca de aprobación.'),
        paso('.desglose', 'Desglose por criterio', 'Tus puntos promedio en cada criterio y cuántas veces te dieron cada calificación. Te muestra en qué destacas y qué puedes mejorar.', 'top'),
      ],
    },

    // ---------- Administrador ----------
    'admin-dashboard': {
      pasos: [
        paso('.lateral-nav', 'Secciones', 'Desde aquí gestionas sesiones, participantes, evaluaciones, la rúbrica general y la configuración.', 'right'),
        paso('.filtros', 'Filtra por sesión', 'Todo el dashboard (y el Excel) se ajusta a la sesión que elijas. Con "Todas las sesiones" verás el promedio de cada sesión comparado.'),
        paso('.kpis', 'Indicadores', 'Promedio general, tasa de aprobación, participantes y evaluaciones registradas.'),
        paso('[data-chart="histograma"]', 'Distribución de promedios', 'Cuántos estudiantes hay en cada tramo de nota. Pasa el cursor sobre una barra para ver quiénes son.', 'top'),
        paso('[data-chart="criterios"]', 'Rendimiento por criterio', 'Puntos promedio de cada criterio frente a su máximo. Pasa el cursor para ver cuántas veces se eligió cada nivel.', 'top'),
        paso('a[href^="/admin/exportar"]', 'Exportar a Excel', 'Descarga un .xlsx con resumen, resultados, el registro de evaluaciones y el cumplimiento por criterio.', 'left'),
        paso('.lateral-nav a[href="/admin/sesiones"]', 'Empieza por una sesión', 'Crea una sesión con nombre y fecha, carga la lista de estudiantes y comparte su enlace.', 'right'),
      ],
    },
    'admin-estadistica': {
      pasos: [
        paso('.filtros', 'Elige la sesión', 'El análisis se hace sesión por sesión. Si la sesión tiene Defensa, las pestañas cambian de instrumento.'),
        paso('[data-chart="cajas"]', 'Cómo quedaron las notas', 'Un diagrama de caja por expositor con las notas que le dieron. Pasa el cursor para ver cada nota y quién la puso.', 'top'),
        paso('.est-cifras', 'Concordancia', 'El ICC dice cuánto coinciden los evaluadores. Al lado, cuántos evaluadores hacen falta para que la nota sea confiable.', 'top'),
        paso('#tabla-notas', 'Qué tan segura es cada nota', 'Intervalo de confianza de cada nota. «No concluyente» quiere decir que con estos datos no se puede afirmar si aprueba.', 'top'),
        paso('a[href^="/admin/estadistica.csv"]', 'Datos crudos', 'Descarga todas las evaluaciones, criterio por criterio, para analizarlas en R, SPSS o Excel. La versión anónima cambia los nombres por códigos.', 'left'),
      ],
    },
    'admin-sesiones': {
      pasos: [
        paso('.tarjetas', 'Tus sesiones', 'Cada sesión es un ciclo de evaluación. Copia su enlace, ábrela para cambiar nombre, fecha, estado o rúbrica, o elimínala desde aquí.'),
        paso('form[action="/admin/sesiones"] #s-nombre', 'Nueva sesión', 'Dale un nombre y una fecha. Elige si las exposiciones son individuales o grupales.'),
        paso('form[action="/admin/sesiones"] .opcion-rubrica', 'Rúbrica', 'Usa la rúbrica general o crea una propia para esta sesión (empieza como copia de la general).', 'top'),
      ],
    },
    'admin-sesion': {
      pasos: [
        paso('#ronda', 'Panel de ronda', 'Arriba ves quién expone, quién ya evaluó y quién falta. Se actualiza solo. En una sesión individual puedes marcar a varias personas para que expongan juntas, y el buscador las encuentra por nombre o matrícula. Con "Cerrar y abrir siguiente" pasas a la próxima ronda sin recorrer la página.'),
        paso('#prep', 'Lista de preparación', 'Antes de compartir el enlace revisa estos cuatro puntos: lista cargada, rúbrica que suma 100, umbral de aprobación y sesión abierta.'),
        paso('#pestanas-sesion a[href="#grupos"]', 'Grupos', 'En una sesión grupal armas los grupos, los renombras, quitas integrantes y abres o cierras la ventana de formación. Un grupo que ya expuso queda fijo.'),
        paso('.kpis-3', 'Resumen', 'Participantes, evaluaciones y el mínimo para aprobar de la sesión. Haz clic para ir al detalle.'),
        paso('#pestanas-sesion', 'Secciones de la sesión', 'Participantes, enlace para compartir, rúbrica y mínimo para aprobar, y ajustes. Cada pestaña muestra una sección.'),
        paso('#form-importar', 'Importar desde Excel', 'Carga la lista con nombre y matrícula. Verás cuántos se agregaron y qué filas se omitieron y por qué.', 'top'),
        paso('#lista .tabla-wrap', 'Quién ya entró', 'Por cada estudiante ves si ya entró, cuántas evaluaciones recibió e hizo, y su promedio. Puedes editarlo o quitarlo.', 'top'),
      ],
    },
    'admin-rubrica': {
      pasos: [
        paso('#filas-rubrica .crit-card:first-child', 'Criterio', 'Cada criterio tiene un nombre, una descripción de lo que debe cumplir el evaluado y los puntos de cada una de sus cinco opciones.'),
        paso('#filas-rubrica .crit-card:first-child .puntos-opciones', 'Puntos y descripción por nivel', 'Decide cuántos puntos da cada nivel, de 0 a 4, y qué describe. "Repartir" llena las demás a partir del puntaje de Excelente.', 'top'),
        paso('#suma', 'Debe sumar 100', 'Con Excelente en todos los criterios activos se deben obtener exactamente 100 puntos para poder guardar.', 'top'),
        paso('#agregar-criterio', 'Agregar y guardar', 'Agrega criterios nuevos y guarda los cambios con "Guardar rúbrica".', 'top'),
      ],
    },
    'admin-participantes': {
      pasos: [
        paso('.filtros', 'Filtra', 'Muestra los participantes de una sesión.'),
        paso('#buscar', 'Busca', 'Encuentra a alguien por nombre, matrícula o sesión.'),
        paso('#tabla-part tbody tr:first-child', 'Detalle', 'Haz clic en el nombre para ver las evaluaciones que recibió y las que hizo. Para eliminar a alguien hay que escribir su matrícula.', 'top'),
      ],
    },
    'admin-configuracion': {
      pasos: [
        paso('#form-correo', 'Correo de tu cuenta', 'Es el correo con el que entras al panel. Para cambiarlo confirma tu contraseña actual.'),
        paso('#c-actual', 'Contraseña actual', 'Para cambiar la contraseña primero confirma la actual.'),
        paso('#c-nueva', 'Nueva contraseña', 'Mínimo 8 caracteres. Repítela en el campo de abajo.'),
        paso('#form-clave .btn', 'Guardar', 'Al guardar, cualquier otra sesión abierta con tu cuenta se cierra.', 'top'),
      ],
    },
    'admin-evaluaciones': {
      pasos: [
        paso('.filtros', 'Filtra', 'Elige una sesión.'),
        paso('#evals', 'Registro', 'Quién evaluó a quién, con qué puntaje y qué nivel dio en cada criterio.', 'top'),
        paso('.zona-peligro', 'Borrado masivo', 'Borra las evaluaciones del filtro actual (por ejemplo, si cambiaste la rúbrica). Hay que escribir BORRAR para confirmar.', 'top'),
      ],
    },
  };

  const pagina =
    ruta === '/' || ruta.startsWith('/s/') ? 'ingreso'
    : ruta === '/participantes' ? 'participantes'
    : ruta.startsWith('/evaluar/') ? 'evaluar'
    : ruta === '/mi-resultado' ? 'mi-resultado'
    : ruta === '/admin' || ruta === '/admin/' ? 'admin-dashboard'
    : ruta === '/admin/estadistica' ? 'admin-estadistica'
    : ruta === '/admin/sesiones' ? 'admin-sesiones'
    : ruta.startsWith('/admin/sesion/') ? 'admin-sesion'
    : ruta.startsWith('/admin/rubrica') ? 'admin-rubrica'
    : ruta === '/admin/participantes' ? 'admin-participantes'
    : ruta === '/admin/evaluaciones' ? 'admin-evaluaciones'
    : ruta === '/admin/configuracion' ? 'admin-configuracion'
    : null;

  const tour = pagina && TOURS[pagina];
  const boton = document.getElementById('btn-tutorial');
  if (!tour || !window.driver || !window.driver.js) return;

  const visibles = () => tour.pasos.filter((p) => {
    const el = document.querySelector(p.element);
    return el && el.offsetParent !== null;
  });
  if (!visibles().length) return;

  function iniciar() {
    const d = window.driver.js.driver({
      showProgress: true,
      progressText: '{{current}} de {{total}}',
      nextBtnText: 'Siguiente',
      prevBtnText: 'Anterior',
      doneBtnText: 'Entendido',
      popoverClass: 'tutorial',
      overlayOpacity: 0.55,
      stagePadding: 6,
      stageRadius: 10,
      allowClose: true,
      steps: visibles(),
    });
    d.drive();
  }
  window.iniciarTutorial = iniciar;

  if (boton) {
    boton.hidden = false;
    boton.addEventListener('click', iniciar);
  }

  // Se abre solo una vez por persona: la primera vez que entra a su página principal
  // (lista de compañeros para el estudiante, dashboard para el profesor). El servidor recuerda que ya lo vio.
  const principal = pagina === 'participantes' || pagina === 'admin-dashboard';
  if (principal && window.TUTORIAL_PENDIENTE && !window.NOVEDADES_PENDIENTES) {
    window.TUTORIAL_PENDIENTE = false;
    fetch('/tutorial/visto' + (location.pathname.startsWith('/admin') ? '?panel=1' : ''), { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    setTimeout(iniciar, 450);
  }
})();
