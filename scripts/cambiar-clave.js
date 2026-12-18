// Uso en el servidor: node scripts/cambiar-clave.js "correo@ejemplo.com" "nueva-contraseña"
// Fija o recupera la contraseña de una cuenta del panel (profesor o administrador general) sin entrar a la web.
// Cierra sus sesiones abiertas.
const path = require('path');
const fs = require('fs');
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const { cuentaPorCorreo, cambiarClave } = require('../auth');

const [correo, nueva] = process.argv.slice(2);
const c = correo && cuentaPorCorreo(correo);
if (!c) {
  console.error('Indica el correo de una cuenta que exista y la nueva contraseña.');
  process.exit(1);
}
if (!nueva || nueva.length < 8) {
  console.error('Indica una contraseña de al menos 8 caracteres.');
  process.exit(1);
}
cambiarClave(c.id, nueva);
console.log(`Contraseña de ${c.correo} actualizada. Sus sesiones abiertas se cerraron.`);
