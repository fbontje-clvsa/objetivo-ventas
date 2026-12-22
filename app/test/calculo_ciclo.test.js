// El motor con otro ciclo: los nombres internos son posiciones y los años de `anual` son reales.
const test = require('node:test');
const assert = require('node:assert/strict');
const OV = require('../web/paso1/calculo.js');

const CLAVE = 'L1|S1|A';
const SOLO_ME = 'L1|S1|X';
const datos = [{ clave: CLAVE, linea: 'L1', sublinea: 'S1', rubro: 'A', orden: 1, v2021: 10, v2025: 50, est_2026: 60, pm_2026: 70, mn_fin: 2, ucos_kg: 1, valor_kg: 3, estado: 'activo' }];
const me = [{ clave: SOLO_ME, linea: 'L1', sublinea: 'S1', rubro: 'X', v2025: 7, ucos_2025: 14, est_2026: 8 }];
// Historia del rubro, corrida según el ciclo: el último año cerrado es siempre ciclo − 2.
const anual = (ciclo) => [6, 5, 4, 3, 2, 1].map((hace, i) => ({ clave: CLAVE, anio: ciclo - hace, kilos: 10 * (i + 1), ucos: 100 * (i + 1), valor: 1000 * (i + 1) }));
const modelo = (ciclo, listas = [{ nombre: 'ciclo', valor: String(ciclo) }]) => OV.armarModelo({
  datos, me, listas, anual: anual(ciclo), nuevos: [], carga: [{ nivel: 'rubro', clave: CLAVE, base: 'Venta 2025', modo: '', valor: 0.1, mn_manual: '' }],
});

test('ciclo 2028: la serie informa los años reales y cada año con su venta', () => {
  const calc = OV.calcular(modelo(2028), { conME: true });
  const kilos = OV.serieAnual(calc, 'TOTAL', 'kilos');
  assert.deepEqual(kilos.map((s) => s.anio), [2022, 2023, 2024, 2025, 2026, 2027, 2028]);
  assert.deepEqual(kilos.map((s) => s.tipo), ['real', 'real', 'real', 'real', 'real', 'est', 'ov']);
  assert.deepEqual(kilos.slice(0, 5).map((s) => s.valor), [10, 20, 30, 40, 50 + 7]);
  assert.equal(kilos[5].valor, 60 + 8);
});

test('ciclo 2028: los valores son los mismos que en 2027 con la historia corrida un año', () => {
  const a = OV.calcular(modelo(2027), { conME: true });
  const b = OV.calcular(modelo(2028), { conME: true });
  for (const [clave, fila] of a.porClave) assert.deepEqual(b.porClave.get(clave).met, fila.met, clave);
  assert.equal(b.porClave.get(CLAVE).met.valor.v2025, 5000, 'el valor real del último año cerrado');
  assert.equal(b.porClave.get(CLAVE).kgMi, 50 * 1.1, 'la base guardada como "Venta 2025" sigue siendo el último año cerrado');
  for (const { id } of OV.METRICAS) {
    const valores = (calc) => OV.serieAnual(calc, 'TOTAL', id).map((s) => s.valor);
    assert.deepEqual(valores(b), valores(a), id);
  }
});

test('el ciclo sigue puesto después de cambiar la carga o agregar un rubro, y sin ciclo es 2027', () => {
  const cambiado = OV.aplicarCambio(modelo(2028), { nivel: 'rubro', clave: CLAVE, campo: 'valor', valor: 0.2 }).modelo;
  const conNuevo = OV.agregarNuevo(cambiado, { linea: 'L1', sublinea: 'S1', rubro: 'N', kg: 5 }).modelo;
  for (const m of [cambiado, conNuevo]) {
    assert.equal(m.ciclo, 2028);
    assert.equal(OV.serieAnual(OV.calcular(m), CLAVE, 'kilos')[4].valor, 50);
  }
  assert.equal(modelo(2027, []).ciclo, 2027);
});
