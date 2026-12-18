// Rúbrica general por defecto: sirve para evaluar proyectos, informes o trabajos finales de cualquier materia.
// Es una plantilla; cada profesor puede editar la suya desde el panel.
// Cada criterio: peso (puntos de Excelente; los pesos suman 100) y un descriptor por nivel,
// en orden d[0] = No aceptable (0) … d[4] = Excelente (4). Los puntos de cada nivel son peso × nivel / 4.
const RUBRICA_TRABAJO = [
  {
    nombre: 'Propósito y objetivos',
    descripcion: 'Qué se propone el trabajo y qué quiere lograr.',
    peso: 10,
    d: [
      'No se entiende qué se propone el trabajo.',
      'El propósito es confuso y los objetivos no se relacionan con él.',
      'El propósito se entiende, pero los objetivos son muy amplios o difíciles de comprobar.',
      'Se entiende qué busca el trabajo y hacia dónde va; algún objetivo podría ser más concreto.',
      'El propósito es claro y cada objetivo es concreto, alcanzable y fácil de comprobar.',
    ],
  },
  {
    nombre: 'Contexto y relevancia',
    descripcion: 'Situación de partida y razones para hacer el trabajo.',
    peso: 10,
    d: [
      'No explica la situación de partida ni por qué importa el tema.',
      'Menciona el contexto sin relacionarlo con el propósito.',
      'Describe el contexto, pero explica poco a quién le sirve el trabajo.',
      'Explica el contexto y la utilidad del trabajo, con algún punto sin desarrollar.',
      'Sitúa el tema con datos o ejemplos y muestra a quién le sirve y por qué.',
    ],
  },
  {
    nombre: 'Uso de fuentes',
    descripcion: 'Calidad de la información y forma de citarla.',
    peso: 10,
    d: [
      'No usa fuentes o no dice de dónde sale la información.',
      'Usa pocas fuentes, poco confiables o sin citar.',
      'Usa fuentes aceptables, pero las resume sin conectarlas con el trabajo o las cita de forma irregular.',
      'Usa fuentes confiables y bien citadas; falta compararlas entre sí en algún punto.',
      'Selecciona fuentes confiables y variadas, las compara, las aplica al trabajo y las cita de manera uniforme.',
    ],
  },
  {
    nombre: 'Método y desarrollo',
    descripcion: 'Pasos, herramientas y decisiones.',
    peso: 20,
    d: [
      'No explica cómo se hizo el trabajo.',
      'Los pasos son confusos o no permiten alcanzar los objetivos.',
      'Los pasos se entienden, pero no se justifican las decisiones principales.',
      'El método es adecuado y está explicado; falta detalle en algún paso.',
      'El método es adecuado, cada decisión está justificada y otra persona podría repetir el proceso.',
    ],
  },
  {
    nombre: 'Resultados e interpretación',
    descripcion: 'Qué se obtuvo y qué significa.',
    peso: 20,
    d: [
      'No muestra qué obtuvo.',
      'Muestra datos sueltos que no dicen si logró lo que buscaba.',
      'Se ve lo que obtuvo, pero apenas dice qué significa.',
      'Muestra lo que obtuvo en orden y dice qué significa; algún dato queda sin explicar.',
      'Cualquiera entiende lo que obtuvo, qué significa y a qué objetivo corresponde, con datos que lo apoyan.',
    ],
  },
  {
    nombre: 'Cierre y mejoras',
    descripcion: 'Balance, límites y próximos pasos.',
    peso: 15,
    d: [
      'Termina sin un cierre.',
      'El cierre afirma cosas que el trabajo no muestra.',
      'El cierre repite lo dicho y deja objetivos sin valorar.',
      'El cierre valora lo logrado en cada objetivo; los límites o las mejoras se tratan por encima.',
      'El cierre valora lo logrado, admite los límites y propone mejoras que se pueden llevar a cabo.',
    ],
  },
  {
    nombre: 'Organización y coherencia',
    descripcion: 'Orden de las partes y relación entre ellas.',
    peso: 10,
    d: [
      'Las partes no tienen un orden reconocible.',
      'Faltan partes importantes o aparecen desordenadas.',
      'El orden general se entiende, con saltos o repeticiones.',
      'Las partes siguen un orden lógico, con alguna transición débil.',
      'Cada parte lleva a la siguiente y todas contribuyen al propósito.',
    ],
  },
  {
    nombre: 'Redacción y presentación',
    descripcion: 'Claridad del texto y cuidado del formato.',
    peso: 5,
    d: [
      'El texto no se entiende.',
      'Los errores de redacción o formato dificultan la lectura.',
      'Se entiende, con errores frecuentes o formato irregular.',
      'Se lee con facilidad y tiene pocos errores.',
      'Se lee con facilidad, sin errores y con un formato uniforme.',
    ],
  },
];

module.exports = { RUBRICA_TRABAJO };
