// En producción el servidor no arranca sin SESSION_SECRET
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('en producción, sin SESSION_SECRET el servidor termina con error y no crea la base', () => {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hev-arranque-')), 'app.db');
  for (const secreto of ['', '   ']) {
    const r = spawnSync(process.execPath, ['server.js'], {
      cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 10000,
      env: { ...process.env, NODE_ENV: 'production', SESSION_SECRET: secreto, DB_PATH: dbPath, PORT: '0' },
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Falta SESSION_SECRET/);
    assert.equal(fs.existsSync(dbPath), false);
  }
});
