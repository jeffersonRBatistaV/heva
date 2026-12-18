# Heva

Heva es una aplicación web de evaluación entre compañeros (heteroevaluación) con rúbrica. El profesor abre una ronda para quien expone, el resto del grupo lo califica desde su teléfono y el panel muestra en vivo quién ya evaluó y quién falta.

![Ana evalúa a Darío desde el teléfono y el panel de la profesora pasa de 3 a 4 evaluaciones](docs/capturas/demo.gif)

Es un proyecto de portafolio y no tiene una demo en línea. Las imágenes usan datos ficticios que puedes generar en tu equipo con [un script](#datos-de-demostración).

## Cómo funciona

Cada persona tiene una sola cuenta, con su correo. Con ella crea sesiones como profesor y participa como estudiante en las de otros. La cuenta se activa al abrir el enlace de confirmación que llega por correo; nadie tiene que aprobarla.

1. El profesor crea una sesión, individual o grupal, y elige la rúbrica y la nota mínima (80 por defecto).
2. Los estudiantes se unen con un enlace, un código o una invitación por correo. El profesor también puede cargar la lista desde Excel o CSV.
3. El profesor abre la ronda de quien expone. Los demás califican cada criterio con uno de cinco niveles, de No aceptable (0) a Excelente (4).
4. Cada estudiante ve su resultado, sin los nombres de quienes lo evaluaron, cuando cumple las reglas de participación.
5. El profesor revisa las estadísticas y exporta los resultados a Excel o CSV.

Una sesión puede calificar tres partes por separado, cada una sobre 100: Trabajo, Defensa y Autoevaluación. La rúbrica incluida es una plantilla para proyectos y trabajos finales, y cada profesor puede editar la suya.

Por defecto, un profesor puede tener 3 sesiones abiertas a la vez y 30 estudiantes en cada una. Ambos límites se cambian en `.env`.

## Capturas

| Panel del profesor | Ronda en vivo |
| --- | --- |
| ![Resumen de una sesión](docs/capturas/dashboard.png) | ![Ronda abierta con la lista de quienes faltan](docs/capturas/ronda-en-vivo.png) |
| **Invitaciones** | **Estadística** |
| ![Enlace de la sesión e invitaciones por correo](docs/capturas/invitaciones.png) | ![Distribución de las notas](docs/capturas/estadistica.png) |
| **Editor de rúbrica** | **Ingreso** |
| ![Criterios con sus cinco niveles](docs/capturas/rubrica.png) | ![Pantalla de ingreso](docs/capturas/inicio.png) |

<img src="docs/capturas/mis-sesiones-movil.png" alt="Lista de sesiones en el teléfono, en modo oscuro" width="280">

## Instalación

Necesitas Node.js 22.13 o superior, porque la base de datos usa el módulo `node:sqlite`.

```bash
npm install
cp .env.example .env
npm start
```

La aplicación queda en `http://localhost:3000`. Solo escucha en `127.0.0.1`; para publicarla hace falta un proxy inverso, y en `deploy/` hay ejemplos para nginx y systemd.

En local los correos se muestran en la consola. Al crear una cuenta, copia de ahí el enlace de confirmación.

### Configuración

`.env.example` explica todas las variables. Las principales son:

| Variable | Para qué sirve |
| --- | --- |
| `SESSION_SECRET` | Firma las cookies. Con `NODE_ENV=production`, el servidor no arranca si falta. |
| `URL_PUBLICA` | Dirección que se usa en los enlaces para compartir. |
| `CORREO_TRANSPORTE` | `consola`, `archivo` o `smtp`. Para `smtp` se completan las variables `SMTP_*`. |
| `EXIGIR_CONFIRMACION` | Con `0`, las cuentas se usan sin confirmar el correo. |
| `TOPE_SESIONES_ABIERTAS`, `TOPE_ESTUDIANTES` | Límites por profesor y por sesión. `0` los quita. |
| `DB_PATH` | Archivo SQLite. Por defecto, `data/app.db`. |

Para crear la cuenta del administrador general, que gestiona las demás cuentas:

```bash
node scripts/crear-admin.js "correo@example.com"
```

### Datos de demostración

```bash
node scripts/datos-demo.js
```

El script crea `data/demo.db` con dos sesiones y no modifica ninguna base existente. Agrega `DB_PATH=data/demo.db` a tu `.env`, ejecuta `npm start` y entra con `laura@example.com` (profesora) o `ana@example.com` (estudiante). La contraseña de ambas es `demo-heva-1`.

## Pruebas

```bash
npm test
```

Las pruebas usan bases temporales y recorren la aplicación por HTTP. Los correos se escriben en un archivo, así que no se envía ninguno.

## Tecnología

Express 4, plantillas EJS y SQLite, con JavaScript sin framework en el navegador. La arquitectura está descrita en [CLAUDE.md](CLAUDE.md).

## Créditos

Heva es de Jefferson Batista y parte de una plataforma anterior hecha en equipo. Gerald Luciano desarrolló las sesiones grupales y el panel de ronda en vivo. Cristofer De La Mota desarrolló la evaluación de la Defensa y la Autoevaluación.

## Licencia

[MIT](LICENSE)
