// Uso en el servidor, una sola vez: node scripts/crear-admin.js "tu-correo@ejemplo.com"
// Crea la cuenta del administrador general (acepta y gestiona a los profesores) con una contraseña temporal que se
// muestra una sola vez y que hay que cambiar al entrar.
const path = require('path');
const fs = require('fs');
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const { crearAdmin } = require('../auth');

try {
  const temporal = crearAdmin(process.argv[2]);
  console.log(`Administrador general creado. Entra con ${process.argv[2].trim().toLowerCase()} y esta contraseña temporal (solo se muestra ahora): ${temporal}`);
} catch (e) {
  console.error(e.message || e);
  process.exit(1);
}
