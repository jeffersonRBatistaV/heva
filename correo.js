// Envío de correos (confirmar la cuenta, recuperar la contraseña, invitaciones).
// CORREO_TRANSPORTE: 'smtp' (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_SEGURO), 'consola' (los muestra en la
// consola; lo normal en local) o 'archivo' (una línea JSON por correo en CORREO_ARCHIVO; lo usan las pruebas).
// Sin CORREO_TRANSPORTE: smtp si hay SMTP_HOST, si no consola. Sirve con cualquier proveedor que dé SMTP
// (Brevo, Resend, Gmail con contraseña de aplicación…).
const fs = require('fs');

const modo = () => process.env.CORREO_TRANSPORTE || (process.env.SMTP_HOST ? 'smtp' : 'consola');
const remitente = () => process.env.CORREO_REMITENTE || process.env.SMTP_USER || 'no-responder@localhost';

let smtp = null;
function transporteSmtp() {
  if (!smtp) {
    const nodemailer = require('nodemailer');
    const puerto = Number(process.env.SMTP_PORT || 587);
    smtp = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: puerto,
      secure: process.env.SMTP_SEGURO ? process.env.SMTP_SEGURO === '1' : puerto === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return smtp;
}

// Devuelve true si se envió. Nunca lanza: un fallo del proveedor no debe tumbar la página.
async function enviar({ para, asunto, texto }) {
  try {
    const m = modo();
    if (m === 'smtp') {
      await transporteSmtp().sendMail({ from: remitente(), to: para, subject: asunto, text: texto });
    } else if (m === 'archivo') {
      fs.appendFileSync(process.env.CORREO_ARCHIVO || 'correos.jsonl', JSON.stringify({ para, asunto, texto }) + '\n');
    } else {
      console.log(`\n--- Correo para ${para} ---\nAsunto: ${asunto}\n\n${texto}\n--- fin del correo ---\n`);
    }
    return true;
  } catch (e) {
    console.error('No se pudo enviar el correo:', e.message);
    return false;
  }
}

// Textos de cada correo. `p`: nombre de la plataforma.
const plantillas = {
  confirmar: ({ p, nombre, url }) => ({
    asunto: `Confirma tu cuenta en ${p}`,
    texto: `Hola, ${nombre}:\n\nPara empezar a usar tu cuenta de ${p}, confirma tu correo abriendo este enlace (vale 48 horas):\n\n${url}\n\nSi no creaste esta cuenta, ignora este mensaje.`,
  }),
  recuperar: ({ p, nombre, url }) => ({
    asunto: `Crea una contraseña nueva en ${p}`,
    texto: `Hola, ${nombre}:\n\nPediste crear una contraseña nueva. Abre este enlace (vale 1 hora y sirve una sola vez):\n\n${url}\n\nSi no lo pediste, ignora este mensaje: tu contraseña sigue igual.`,
  }),
  invitacion: ({ p, profesor, sesion, url }) => ({
    asunto: `${profesor} te invita a ${sesion} en ${p}`,
    texto: `Hola:\n\n${profesor} te invita a la sesión de evaluación entre pares "${sesion}" en ${p}.\n\nPara unirte, abre este enlace y entra con tu cuenta o crea una con este mismo correo:\n\n${url}\n\nSi no esperabas esta invitación, ignora este mensaje.`,
  }),
};
const enviarPlantilla = (para, nombre, datos) => enviar({ para, ...plantillas[nombre](datos) });

module.exports = { enviar, enviarPlantilla };
