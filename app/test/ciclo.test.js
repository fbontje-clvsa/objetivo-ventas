const test = require('node:test');
const assert = require('node:assert/strict');
const { textosCiclo } = require('../src/ciclo');

test('textos del ciclo 2028', () => {
  assert.deepEqual(textosCiclo(2028), {
    ciclo: '2028', a1: '2027', est: '2027 est',
    a2: '2026', a3: '2025', a4: '2024', a5: '2023', a6: '2022', a9: '2019',
  });
});

test('las posiciones son las que hoy muestran las plantillas (ciclo 2027)', () => {
  const t = textosCiclo('2027');
  // v2025 … v2021 y v2018, la base de la tasa anual del Paso 1
  assert.deepEqual([t.a2, t.a3, t.a4, t.a5, t.a6, t.a9], ['2025', '2024', '2023', '2022', '2021', '2018']);
  assert.equal(t.est, '2026 est');
});

test('un ciclo que no es un año es un error', () => {
  for (const malo of [undefined, null, '', 'abcd', 28, 2028.5]) assert.throws(() => textosCiclo(malo), /año/);
});
