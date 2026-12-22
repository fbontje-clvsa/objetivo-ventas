// Lo que el motor le da a la pantalla del Paso 1: textos con los años del ciclo, el Excel de ida
// y vuelta, y qué parte de un Excel no se puede aplicar.
const test = require('node:test');
const assert = require('node:assert/strict');
const OV = require('../web/paso1/calculo.js');

const A = 'L1|S1|A';
const DISC = 'L1|S1|D';
const rubro = (clave, mas) => {
  const [linea, sublinea, nombre] = clave.split('|');
  return { clave, linea, linea_larga: 'LINEA 1', sublinea, rubro: nombre, orden: 1, v2021: 10, v2025: 50, est_2026: 60, pm_2026: 70, mn_fin: 2, estado: 'activo', ...mas };
};
const EXTERNOS = ['L9|S1|X', 'L9|S2|Y'];
const externo = (clave) => { const [linea, sublinea, nombre] = clave.split('|'); return { clave, linea, sublinea, rubro: nombre, est_2026: 8 }; };
function modelo(ciclo = 2028, { carga = [], me = [], nuevos = [] } = {}) {
  return OV.armarModelo({
    datos: [rubro(A), rubro('L1|S1|B', { orden: 2, estado: 'lanzamiento' }), rubro(DISC, { orden: 3, estado: 'disc' })],
    listas: [{ nombre: 'ciclo', valor: String(ciclo) }], anual: [], me, nuevos, carga,
  });
}
const fila = (nivel, clave, mas) => ({ nivel, clave, base: '', modo: '', valor: '', mn_manual: '', ...mas });

test('una línea o sublínea con todos sus rubros solo en el mercado externo queda marcada', () => {
  const m = modelo(2028, { me: EXTERNOS.map(externo) });
  for (const clave of ['L9', 'L9|S1', 'L9|S2']) assert.equal(m.indice.get(clave).soloMe, true, clave);
  assert.equal(m.indice.get('L1').soloMe, false);
  const interno = OV.calcular(m);
  assert.equal(interno.porClave.has('L9'), false, 'sin el mercado externo no queda una línea vacía');
  assert.equal(interno.porClave.get('TOTAL').kg2027, OV.calcular(modelo()).porClave.get('TOTAL').kg2027);
  assert.equal(OV.calcular(m, { conME: true }).porClave.get('L9').kg2027, 16);
});

test('las bases se muestran con los años del ciclo y se guardan con su nombre interno', () => {
  const m = modelo(2028);
  assert.deepEqual(OV.BASES.map((b) => OV.textoBase(m, b)), ['2027 estimado', 'PM 2027', 'Venta 2026']);
  assert.deepEqual(['2027 estimado', 'PM 2027', 'Venta 2026', ''].map((t) => OV.baseDeTexto(m, t)), [...OV.BASES, '']);
  assert.equal(OV.baseDeTexto(m, 'Venta 2025'), null, 'en 2028 ese texto no es ninguna base');
  assert.deepEqual(OV.BASES.map((b) => OV.textoBase(modelo(2027), b)), OV.BASES);
  const conTexto = OV.armarModelo({ listas: [{ nombre: 'ciclo', valor: '2028' }, { nombre: 'bases_texto', valor: 'uno|dos|tres' }] });
  assert.equal(OV.textoBase(conTexto, 'PM 2026'), 'dos', 'manda lo que traen las bases');
});

test('el Excel y la hoja para OP COM llevan los años del ciclo', () => {
  const m = modelo(2028, { carga: [fila('general', 'GENERAL', { base: 'Venta 2025' }), fila('rubro', A, { base: 'PM 2026', valor: 0.1 })] });
  const calc = OV.calcular(m);
  const h = OV.hojaExcel(calc, m);
  assert.equal(h.filas[0][0], 'OV 2028 - Paso 1');
  assert.deepEqual(h.filas[4].slice(6, 13), ['2022', '2023', '2024', '2025', '2026', '2027 estimado', 'PM 2027']);
  assert.equal(h.filas[4][26], 'KG 2028');
  assert.equal(h.filas[4][35], 'Masa margen 2028');
  assert.equal(h.filas[1][18], 'Venta 2026');
  assert.equal(h.filas[h.filaPorClave.get(A) - 1][18], 'PM 2027');
  assert.match(h.formulas.get('V' + h.filaPorClave.get('L1|S1|B')), /"lanzamiento","PM 2027"/);
  const cab = OV.filasAdmCom(calc, m)[0];
  assert.deepEqual(cab.slice(5, 12), [2022, 2023, 2024, 2025, 2026, '2027 estimado', 'PM 2027']);
  assert.deepEqual(cab.slice(15, 19), ['2027 vs 2026', '2027 vs PM', 'VAR 2028', 'KG 2028']);
  // Con un ciclo lejano, cualquier año de hoy es un texto que quedó escrito a mano.
  const lejos = modelo(2041, { carga: [fila('rubro', A, { base: 'PM 2026' })] });
  const hoja = OV.hojaExcel(OV.calcular(lejos), lejos);
  assert.doesNotMatch(JSON.stringify([hoja.filas, [...hoja.formulas], OV.filasAdmCom(OV.calcular(lejos), lejos)]), /20[12]\d/);
});

test('importar entiende las bases con los años del ciclo', () => {
  const m = modelo(2028, { carga: [fila('rubro', A, { base: 'PM 2026' })] });
  const igual = OV.diffImportacion(m, [{ nivel: 'general', clave: 'GENERAL', base: '2027 estimado' }, { nivel: 'rubro', clave: A, base: 'PM 2027' }], []);
  assert.deepEqual([igual.cambios, igual.noAplicadas], [[], []]);
  const otra = OV.diffImportacion(m, [{ nivel: 'rubro', clave: A, base: 'Venta 2026' }], []);
  assert.deepEqual(otra.cambios, [{ nivel: 'rubro', clave: A, campo: 'base', anterior: 'PM 2026', nuevo: 'Venta 2025' }]);
});

test('importar informa, con el motivo, lo que no se puede aplicar', () => {
  const m = modelo(2028, { me: EXTERNOS.map(externo), carga: [fila('rubro', DISC, { modo: 'kg', valor: 7 }), fila('rubro', A, { valor: 0.2 })] });
  const d = OV.diffImportacion(m, [
    { nivel: 'rubro', clave: DISC, base: '', modo: 'kg', valor: 900 },
    { nivel: 'rubro', clave: A, base: 'Venta 2025', modo: 'kilos', valor: 'mil' },
    { nivel: 'rubro', clave: EXTERNOS[0], base: '', modo: '', valor: 0.1 },
  ], []);
  assert.deepEqual(d.cambios, [], 'un texto que no es un número no borra lo que había');
  assert.deepEqual(d.noAplicadas.map(({ clave, campo, valor }) => [clave, campo, valor]), [
    [DISC, 'valor', 900], [A, 'base', 'Venta 2025'], [A, 'modo', 'kilos'], [A, 'valor', 'mil'], [EXTERNOS[0], 'valor', 0.1],
  ]);
  const motivo = (i) => d.noAplicadas[i].motivo;
  assert.match(motivo(0), /discontinuado.*Nuevos/);
  assert.match(motivo(1), /2027 estimado/);
  assert.match(motivo(3), /número/);
  assert.match(motivo(4), /mercado externo/);
  // Lo que ya estaba guardado de un discontinuado vuelve igual en el Excel: no es algo que se cargó.
  assert.deepEqual(OV.diffImportacion(m, [{ nivel: 'rubro', clave: DISC, base: '', modo: 'kg', valor: 7 }], []).noAplicadas, []);
});

test('hoja Nuevos: lo que está en las bases, repetido o incompleto no se aplica y se dice', () => {
  const n = (r, mas) => ({ linea: 'LINEA 1', sublinea: 'S1', rubro: r, id_rubro: '', kg_2027: 5, mn: '', ...mas });
  const d = OV.diffImportacion(modelo(), [], [n('A'), n('D'), n('N'), n('N'), n('M', { kg_2027: '' }), n('', {}), { linea: '', sublinea: '', rubro: '', kg_2027: '', mn: '' }]);
  assert.deepEqual(d.nuevos.map((x) => x.rubro), ['D', 'N'], 'un discontinuado se puede relanzar');
  assert.deepEqual(d.noAplicadas.map((x) => x.motivo.replace(/[:.].*/, '')), ['Ya está en las bases', 'Está dos veces en la hoja Nuevos', 'Faltan los kilos', 'Faltan la línea, la sublínea o el rubro']);
});

test('un rubro que ya está en las bases se reconoce por su clave o su nombre largo, también con otras mayúsculas', () => {
  const m = modelo(2028, { me: EXTERNOS.map(externo) });
  const esta = (...x) => Boolean(OV.rubroEnBases(m, ...x));
  assert.equal(esta('L1', 'S1', 'A'), true);
  assert.equal(esta('linea 1', 's1', ' a '), true);
  assert.equal(esta('L1', 'S1', 'D'), false, 'discontinuado: se puede relanzar');
  assert.equal(esta('L9', 'S1', 'X'), false, 'solo mercado externo: se puede agregar');
  assert.equal(esta('L1', 'S2', 'A'), false);
});
