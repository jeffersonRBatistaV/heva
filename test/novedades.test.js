// Aviso de novedades por versión: cada persona ve solo lo publicado después de lo último que vio
const test = require('node:test');
const assert = require('node:assert/strict');
const { NOVEDADES, ultimaVersion, pendientes } = require('../novedades');

test('las versiones de cada público son únicas y crecientes', () => {
  for (const [publico, lista] of Object.entries(NOVEDADES)) {
    const vs = lista.map((n) => n.version);
    assert.deepEqual(vs, [...vs].sort((a, b) => a - b), publico);
    assert.equal(new Set(vs).size, vs.length, publico);
    lista.forEach((n) => assert.ok(n.items.length && n.fecha, `${publico} v${n.version}`));
  }
});

test('solo se muestra lo que falta ver, sin acumular lo anterior', () => {
  const ult = ultimaVersion('profesor');
  assert.equal(pendientes('profesor', ult).length, 0, 'al día: nada');
  assert.deepEqual(pendientes('profesor', ult - 1).map((n) => n.version), [ult], 'una versión atrás: solo la última');
  assert.deepEqual(pendientes('profesor', 0).map((n) => n.version), [ult], 'cuenta nueva: solo la última');
  assert.equal(pendientes('desconocido', 0).length, 0);
});
