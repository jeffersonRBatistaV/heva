// Aviso de novedades por versión. `novedades_visto` (profesores y participantes) guarda la última versión que vio cada
// persona: el aviso muestra solo las versiones posteriores. Para anunciar algo, agrega una versión nueva al final de la
// lista del público que corresponda; nunca cambies el número de una versión ya publicada.
const NOVEDADES = {
  estudiante: [
    {
      version: 1, fecha: 'Noviembre de 2026',
      items: [
        'Al entrar, eliges la sesión en la que vas a trabajar. Puedes cambiar después desde el menú de la cuenta o abriendo el enlace de otra sesión tuya.',
        'El registro pide matrícula y contraseña dos veces. Esa contraseña sirve para todas tus sesiones.',
        'En las sesiones grupales aparece tu grupo. La nota va al grupo o a cada integrante, según lo que configure tu profesor.',
        'Una ronda puede tener varias personas. Evalúas a cada una por separado y puedes moverte entre ellas sin perder lo ya guardado.',
        'Tu sesión puede pedir, además del Trabajo, la evaluación de la Defensa y tu autoevaluación. Lo enviado solo se corrige mientras la ronda siga abierta.',
        'La página avisa cuando quedan rondas por evaluar, muestra el estado de la ronda y dice cuándo se desbloquea tu resultado.',
      ],
    },
    {
      version: 2, fecha: 'Diciembre de 2026',
      items: [
        'Bienvenido a Heva. Ahora entras con tu correo y una sola cuenta para todas tus sesiones.',
        'Te unes a una sesión con el enlace o el código que te da tu profesor, desde "Mis sesiones".',
        'Si olvidas tu contraseña, pide un enlace por correo para crear otra.',
        'Con la misma cuenta puedes crear tus propias sesiones como profesor.',
      ],
    },
  ],
  admin: [
    {
      version: 1, fecha: 'Noviembre de 2026',
      items: [
        'Gestionas las cuentas de profesor: solicitudes pendientes, desactivación, reactivación y contraseñas temporales.',
        'Cada profesor queda con sus propias sesiones, estudiantes, rúbricas y evaluaciones. Tú no ves esos datos.',
        'Cuando aceptas a un profesor, recibe una copia de la rúbrica general.',
      ],
    },
    {
      version: 2, fecha: 'Diciembre de 2026',
      items: [
        'Heva es abierta: cualquiera crea su cuenta con su correo y la usa al confirmar el enlace, sin que tengas que aceptarla.',
        'Sigues pudiendo desactivar, reactivar y dar contraseñas temporales; cada persona también recupera la suya por correo.',
      ],
    },
  ],
  profesor: [
    {
      version: 1, fecha: 'Noviembre de 2026',
      items: [
        'Entras con tu cuenta de profesor. Solo ves tus sesiones, tus estudiantes, tus rúbricas y tus evaluaciones.',
        'Crea sesiones individuales o grupales. En las grupales decides quién forma los grupos, cuántos integrantes tiene cada uno y si la nota va al grupo o a cada persona.',
        'En una ronda individual puedes marcar a varias personas, buscarlas por nombre o matrícula y evaluarlas una por una. Si vuelves a elegir a alguien, su evaluación se corrige; no se duplica.',
        'Cada sesión puede calificar Trabajo, Defensa y Autoevaluación, cada una sobre 100. Las sesiones que estaban abiertas ya las tienen; puedes desactivarlas en la pestaña Rúbrica.',
        'El panel en vivo dice quién ya evaluó y quién falta. También muestra el estado de la ronda en las pantallas de sesión.',
        'El registro de estudiantes ya no pide nombre. Revisa las matrículas de tus listas: una contraseña sirve para todas las sesiones de esa matrícula.',
        'Si cambias la modalidad o la forma de calificar con evaluaciones guardadas, el panel dice qué se conserva antes de guardar.',
      ],
    },
    {
      version: 2, fecha: 'Diciembre de 2026',
      items: [
        'Nueva pestaña Estadística: cómo quedaron las notas (media, mediana, desviación y diagrama de caja), qué tan confiable es cada nota y cuántos evaluadores hacen falta.',
        'También señala evaluadores muy severos o generosos, notas atípicas y parejas que se favorecen, revisa la calidad de la rúbrica y compara la autoevaluación con la nota de los compañeros.',
        'Puedes descargar los datos crudos en CSV para R, SPSS o Excel, con una versión anónima.',
      ],
    },
    {
      version: 3, fecha: 'Diciembre de 2026',
      items: [
        'Bienvenido a Heva: tu cuenta sirve para crear sesiones y para unirte a las de otros como estudiante.',
        'Tus estudiantes se unen con el enlace o el código de la sesión, sin que tengas que cargar la lista antes. Si la cargas, ocupan su lugar escribiendo su matrícula.',
        'Desde la pestaña Compartir enlace puedes invitarlos por correo y ver quién ya se unió.',
        'Cada profesor puede tener hasta 3 sesiones abiertas a la vez y 30 estudiantes por sesión.',
      ],
    },
  ],
};

const ultimaVersion = (publico) => Math.max(0, ...(NOVEDADES[publico] || []).map((n) => n.version));

// Versiones que esta persona aún no vio, de la más reciente a la más antigua.
// Quien nunca vio ninguna (visto = 0) recibe solo la última: lo anterior ya es parte de cómo funciona la plataforma.
function pendientes(publico, visto) {
  const lista = (NOVEDADES[publico] || []).filter((n) => n.version > (Number(visto) || 0)).sort((a, b) => b.version - a.version);
  return Number(visto) > 0 ? lista : lista.slice(0, 1);
}

module.exports = { NOVEDADES, ultimaVersion, pendientes };
