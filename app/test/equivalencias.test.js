// Los mismos casos los corre bases/tests/paso1/test_equivalencias.py: si las dos traducciones
// no coinciden, las cargas quedan en una clave y las bases en otra.
const test = require('node:test');
const assert = require('node:assert/strict');
const casos = require('../../bases/tests/paso1/equivalencias_casos.json');
const { traductor } = require('../src/servicios/equivalencias');

for (const { que, reglas, claves } of casos) {
  test(`equivalencias, caso compartido: ${que}`, () => {
    const traducir = traductor(reglas.map(([tipo, desde, hasta]) => ({ tipo, desde, hasta })));
    assert.deepEqual(Object.fromEntries(Object.keys(claves).map((c) => [c, traducir(c)])), claves);
  });
}
