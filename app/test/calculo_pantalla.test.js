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

// Calcula las fórmulas de la hoja como lo haría Excel, para compararla con la pantalla.
function calcularHoja(hoja, listas) {
  const F = {
    IF: (c, a, b = false) => (c ? a() : typeof b === 'function' ? b() : b), AND: (...x) => x.every(Boolean),
    SUM: (...x) => x.flat().reduce((t, v) => t + (typeof v === 'number' ? v : 0), 0),
    SUMPRODUCT: (a, b) => a.reduce((t, v, i) => t + (typeof v === 'number' && typeof b[i] === 'number' ? v * b[i] : 0), 0),
    MATCH: (v, x) => x.indexOf(v) + 1, CHOOSE: (i, ...x) => x[i - 1],
  };
  const columna = (l) => [...l].reduce((t, x) => t * 26 + x.charCodeAt(0) - 64, 0) - 1;
  const memo = new Map();
  const leer = (ref) => {
    if (memo.has(ref)) return memo.get(ref);
    const [, col, n] = /^([A-Z]+)(\d+)$/.exec(ref);
    const f = hoja.formulas.get(ref);
    const v = f === undefined ? hoja.filas[n - 1][columna(col)] ?? '' : evaluar(f);
    memo.set(ref, v);
    return v;
  };
  // Parte los argumentos para que IF calcule solo la rama que toca.
  function evaluar(texto) {
    const piezas = texto.replace(/\$/g, '').match(/"[^"]*"|Listas![A-Z]+\d+:[A-Z]+\d+|[A-Z]+\d+:[A-Z]+\d+|[A-Z]+\d+|[A-Z]+(?=\()|<>|[\d.]+|[()+\-*/^,=<>]/g);
    const js = piezas.map((x) => {
      if (x[0] === '"') return x;
      if (x.startsWith('Listas!')) return 'L';
      const r = /^([A-Z]+)(\d+):[A-Z]+(\d+)$/.exec(x);
      if (r) return `R("${r[1]}",${r[2]},${r[3]})`;
      if (/^[A-Z]+\d+$/.test(x)) return `C("${x}")`;
      if (/^[A-Z]+$/.test(x)) return `F.${x}`;
      return { '<>': '!==', '=': '===', '^': '**' }[x] || x;
    });
    const pila = [];
    const salida = [];
    js.forEach((x) => {
      if (x === '(') { const si = salida.at(-1) === 'F.IF'; pila.push({ si, n: 0 }); salida.push('('); return; }
      if (x === ')') { pila.pop(); salida.push(')'); return; }
      if (x === ',' && pila.at(-1).si) { salida.push(',()=>'); return; }
      salida.push(x);
    });
    const rango = (c, a, b) => Array.from({ length: b - a + 1 }, (_, i) => leer(c + (a + i)));
    return new Function('F', 'C', 'R', 'L', `return ${salida.join('')}`)(F, leer, rango, listas);
  }
  return leer;
}

test('la masa de margen del Excel es la de la pantalla, en cada rubro, sublínea, línea y total', () => {
  const m = modelo(2028, {
    carga: [fila('linea', 'L1', { valor: 0.1 }), fila('rubro', A, { mn_manual: 999 }), fila('rubro', 'NUEVO|L1|S1|N', { modo: 'kg', valor: 500 }), fila('rubro', 'NUEVO|L1|S1|SIN', { modo: 'kg', valor: 40 })],
    nuevos: [{ clave: 'NUEVO|L1|S1|N', linea: 'L1', sublinea: 'S1', rubro: 'N', mn_est: 7.5, activo: 'si' }, { clave: 'NUEVO|L1|S1|SIN', linea: 'L1', sublinea: 'S1', rubro: 'SIN', activo: 'si' }],
  });
  const calc = OV.calcular(m);
  const h = OV.hojaExcel(calc, m);
  const leer = calcularHoja(h, OV.textosBases(m));
  for (const f of calc.filas) {
    const r = h.filaPorClave.get(f.clave);
    assert.ok(Math.abs(leer(`AA${r}`) - f.kg2027) < 1e-6, `kilos de ${f.clave}`);
    assert.ok(Math.abs((leer(`AJ${r}`) || 0) - (f.masa2027 || 0)) < 1e-6, `masa de ${f.clave}: ${leer(`AJ${r}`)} y ${f.masa2027}`);
    if (f.kg2027 && f.mn !== null) assert.ok(Math.abs(leer(`AL${r}`) - f.mn) < 1e-9, `margen de ${f.clave}`);
  }
  const de = (col, clave) => leer(col + h.filaPorClave.get(clave));
  assert.equal(de('AJ', A), 66 * 999);
  assert.equal(de('AH', A), 2, 'la columna histórica sigue siendo la historia');
  assert.equal(de('AH', 'NUEVO|L1|S1|N'), '');
  assert.ok(de('AH', 'L1') < 3 && de('AH', 'TOTAL') < 3, 'también en los totales');
  assert.equal(OV.COLS_EXCEL[36], 'clave', 'la clave no se mueve: los Excel ya exportados se siguen importando');
});

test('importar lee los textos con la misma regla que la pantalla', () => {
  const leer = (modo, valor) => OV.diffImportacion(modelo(), [{ nivel: 'rubro', clave: A, base: '', modo, valor }], []);
  const valor = (modo, v) => leer(modo, v).cambios.find((c) => c.campo === 'valor')?.nuevo;
  assert.equal(valor('kg', '1.234'), 1234);
  assert.equal(valor('kg', '1.500,5'), 1500.5);
  assert.equal(valor('', '5%'), 0.05);
  assert.equal(valor('%', '7,5 %'), 0.075);
  assert.equal(valor('%', '5'), 0.05);
  assert.equal(valor('%', 0.05), 0.05, 'un número de Excel ya viene como fracción');
  assert.match(leer('kg', '5%').noAplicadas.at(-1).motivo, /porcentaje/);
  assert.deepEqual(leer('kg', '5%').cambios, []);
  const d = OV.diffImportacion(modelo(), [], [{ linea: 'L1', sublinea: 'S1', rubro: 'N', kg_2027: '1.234', mn: '1.050,5' }, { linea: 'L1', sublinea: 'S1', rubro: 'M', kg_2027: 3, mn: 'mucho' }]);
  assert.deepEqual(d.nuevos.map((n) => [n.kg, n.mn]), [[1234, 1050.5], [3, null]]);
  assert.deepEqual(d.noAplicadas.map((x) => [x.campo, x.valor]), [['mnManual', 'mucho']]);
});

test('kilos en una celda con formato de porcentaje: no se aplican, salvo que no hayan cambiado', () => {
  const m = modelo(2028, { carga: [fila('rubro', A, { modo: 'kg', valor: 15 })] });
  const leer = (mo, v) => OV.diffImportacion(mo, [{ nivel: 'rubro', clave: A, base: '', modo: 'kg', valor: v, enPorcentaje: true }], []);
  assert.deepEqual([leer(m, 15).cambios, leer(m, 15).noAplicadas], [[], []]);
  const d = leer(modelo(), 15);
  assert.deepEqual(d.cambios, [], 'tampoco el modo solo');
  assert.deepEqual(d.noAplicadas.map((x) => [x.campo, x.valor]), [['modo', 'kg'], ['valor', '1500%']]);
});

test('un rubro nuevo que ya estaba agregado se informa como tal', () => {
  const m = modelo(2028, { nuevos: [{ clave: 'NUEVO|L1|S1|N', linea: 'L1', sublinea: 'S1', rubro: 'N', activo: 'si' }], carga: [fila('rubro', 'NUEVO|L1|S1|N', { modo: 'kg', valor: 5 })] });
  const d = OV.diffImportacion(m, [], [{ linea: 'LINEA 1', sublinea: 'S1', rubro: 'n', kg_2027: 80, mn: '' }]);
  assert.deepEqual([d.nuevos, d.ignoradas], [[], []]);
  assert.match(d.noAplicadas[0].motivo, /Ya está agregado.*su fila/);
  assert.equal(d.noAplicadas[0].valor, 80);
});

test('un cambio de modo o valor lleva el par que se vio y el que queda; al reponerlo van juntos', () => {
  const m = modelo(2028, { carga: [fila('rubro', A, { modo: 'kg', valor: 4000 })] });
  const { modelo: mio, log } = OV.aplicarCambio(m, { nivel: 'rubro', clave: A, campo: 'valor', valor: 4100 });
  assert.deepEqual([log.visto, log.queda], [{ modo: 'kg', valor: 4000 }, { modo: 'kg', valor: 4100 }]);
  assert.equal('visto' in OV.aplicarCambio(m, { nivel: 'rubro', clave: A, campo: 'base', valor: 'PM 2026' }).log, false);
  const deOtro = modelo(2028, { carga: [fila('rubro', A, { base: 'PM 2026', valor: 0.05 })] });
  const r = OV.getCarga(OV.reponerCambios(deOtro, [log]), 'rubro', A);
  assert.deepEqual([r.base, r.modo, r.valor], ['PM 2026', 'kg', 4100]);
  const f = OV.fusionarCarga([fila('rubro', A, { valor: 0.05, usuario: 'caro@example.com' })], [log], OV.filasCarga(mio));
  assert.deepEqual(f.conflictos.map((c) => [c.campo, c.enHoja, c.esperado]), [['valor', 0.05, 4000], ['modo', null, 'kg']]);
  // Sin modo y con modo % son lo mismo.
  const pct = OV.aplicarCambio(modelo(2028, { carga: [fila('rubro', A, { valor: 0.05 })] }), { nivel: 'rubro', clave: A, campo: 'valor', valor: 0.06 });
  assert.deepEqual(OV.fusionarCarga([fila('rubro', A, { modo: '%', valor: 0.05 })], [pct.log], OV.filasCarga(pct.modelo)).conflictos, []);
});

test('importar: un texto en la otra unidad no se aplica, con el mismo motivo que en la pantalla', () => {
  const m = modelo(2028, { carga: [fila('rubro', A, { modo: 'kg', valor: 5 })] });
  const leer = (mo, modo, valor) => OV.diffImportacion(mo, [{ nivel: 'rubro', clave: A, base: '', modo, valor }], []);
  const igual = leer(m, 'kg', '5%');
  assert.deepEqual([igual.cambios, igual.noAplicadas.map((x) => [x.campo, x.valor, x.motivo])],
    [[], [['valor', '5%', 'Esta celda está en kilos. Para cargar un porcentaje, cambiá el Modo.']]], 'aunque el número sea el que había');
  const kilos = leer(modelo(), '', '1500 kg');
  assert.deepEqual([kilos.cambios, kilos.noAplicadas.map((x) => x.motivo)], [[], ['Esta celda está en %. Para cargar kilos, cambiá el Modo.']]);
  assert.equal(leer(modelo(), '', 'abc').noAplicadas[0].motivo, 'No es un número.');
  const n = OV.diffImportacion(modelo(), [], [{ linea: 'L1', sublinea: 'S1', rubro: 'N', kg_2027: '5%' }]);
  assert.deepEqual([n.nuevos, n.noAplicadas.map((x) => [x.valor, x.motivo])], [[], [['5%', 'Los kilos están escritos como porcentaje.']]]);
});
