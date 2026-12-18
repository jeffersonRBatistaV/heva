// Rúbrica general de Defensa: la exposición oral del trabajo, en cualquier materia.
// Es una plantilla; cada profesor puede editar la suya desde el panel.
// Cada criterio: peso (puntos de Excelente; los pesos suman 100) y un descriptor por nivel,
// en orden d[0] = No aceptable (0) … d[4] = Excelente (4). Los puntos de cada nivel son peso × nivel / 4.
const RUBRICA_DEFENSA = [
  {
    nombre: 'Apertura de la exposición',
    descripcion: 'Presentación del tema y de lo que se va a contar.',
    peso: 10,
    d: [
      'Empieza sin decir de qué trata la exposición.',
      'Nombra el tema, pero el público no sabe qué esperar.',
      'Presenta el tema y deja sin explicar por qué lo eligió.',
      'Presenta el tema y su interés; el recorrido de la exposición queda poco definido.',
      'Capta la atención, presenta el tema y anticipa en pocas frases lo que se va a ver.',
    ],
  },
  {
    nombre: 'Explicación del proceso',
    descripcion: 'Cómo se hizo el trabajo, contado a quien no lo conoce.',
    peso: 20,
    d: [
      'No cuenta cómo hizo el trabajo.',
      'Menciona tareas sueltas y no se puede seguir el proceso.',
      'Cuenta los pasos, pero no las razones de sus elecciones.',
      'Cuenta los pasos y las elecciones más importantes; alguna queda sin aclarar.',
      'Cuenta los pasos, las alternativas que descartó y los motivos, de modo que cualquiera puede seguirlo.',
    ],
  },
  {
    nombre: 'Demostración de lo logrado',
    descripcion: 'Pruebas, ejemplos o productos que se muestran.',
    peso: 20,
    d: [
      'No muestra nada de lo que hizo.',
      'Afirma que obtuvo logros sin enseñar ejemplos.',
      'Enseña ejemplos, pero el público no ve qué demuestran.',
      'Enseña ejemplos que apoyan casi todo lo que afirma.',
      'Apoya cada afirmación con un ejemplo o un dato y explica qué demuestra.',
    ],
  },
  {
    nombre: 'Respuestas a las preguntas',
    descripcion: 'Intercambio con el público al terminar.',
    peso: 20,
    d: [
      'Deja las preguntas sin contestar.',
      'Contesta algo distinto de lo que le preguntan.',
      'Contesta lo básico y se queda sin argumentos si le piden más detalle.',
      'Contesta lo que le preguntan y da razones en casi todos los casos.',
      'Escucha, contesta con razones y ejemplos, y admite lo que no sabe.',
    ],
  },
  {
    nombre: 'Apoyo visual',
    descripcion: 'Diapositivas, carteles, objetos o demostraciones.',
    peso: 10,
    d: [
      'El apoyo visual falta o no tiene que ver con el tema.',
      'El apoyo visual distrae o no se alcanza a ver.',
      'El apoyo visual se ve, pero repite lo que ya dice en voz alta.',
      'El apoyo visual ayuda a entender, salvo en algún momento puntual.',
      'El apoyo visual se entiende de un vistazo y añade algo a cada explicación.',
    ],
  },
  {
    nombre: 'Voz y contacto con el público',
    descripcion: 'Volumen, ritmo, vocabulario y mirada.',
    peso: 10,
    d: [
      'No se le oye o no se le entiende.',
      'El volumen o el ritmo obligan a esforzarse para seguirle.',
      'Se le sigue, aunque pasa buena parte del tiempo leyendo o mirando a otro lado.',
      'Habla con buen ritmo y mira al público la mayor parte del tiempo.',
      'Habla con naturalidad, adapta las palabras al público y mantiene su atención.',
    ],
  },
  {
    nombre: 'Orden y uso del tiempo',
    descripcion: 'Reparto del tiempo disponible entre las partes.',
    peso: 10,
    d: [
      'La exposición se corta sin haber llegado a lo importante.',
      'Dedica casi todo el tiempo a una parte y deja otras fuera.',
      'Toca todas las partes, pero termina con prisa o le sobra mucho tiempo.',
      'Reparte bien el tiempo, con algún tramo más largo de lo necesario.',
      'Da a cada parte el tiempo que necesita y cierra dentro del plazo.',
    ],
  },
];

module.exports = { RUBRICA_DEFENSA };
