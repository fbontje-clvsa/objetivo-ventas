'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const OV = require('../web/paso1/calculo.js');

const A = 'L1|S1|A', B = 'L1|S1|B', C = 'L1|S2|C', D = 'L2|S3|D', E = 'L2|S3|E';
function datos() {
  const base = { v2021: 0, v2022: 0, v2023: 0, v2024: 0, v2025: 0, real_2026_ytd: 0, pm_2026_resto: 0, est_2026: 0, pm_2026: 0,
    v12m: 0, pm_2027_parcial: 0, tea5: '', tea3: '', var_vs_2025: '', var_vs_pm: '', mn_ini: '', mn_fin: '', mn_var: '' };
  return [
    { ...base, clave: A, linea: 'L1', linea_larga: 'LINEA 1', sublinea: 'S1', rubro: 'A', id_rubro: 1, nombre_sac: 'RUBRO A', orden: 1,
      v2021: 800, est_2026: 1000, pm_2026: 1200, v2025: 900, mn_fin: 10, mn_ini: 8, estado: 'activo' },
    { ...base, clave: B, linea: 'L1', linea_larga: 'LINEA 1', sublinea: 'S1', rubro: 'B', id_rubro: '', nombre_sac: 'B', orden: 2,
      est_2026: 500, pm_2026: 0, v2025: 400, estado: 'activo' },
    { ...base, clave: C, linea: 'L1', linea_larga: 'LINEA 1', sublinea: 'S2', rubro: 'C', id_rubro: 3, nombre_sac: 'C', orden: 3,
      est_2026: 30, pm_2026: 120, pm_2027_parcial: 120, mn_fin: 4, estado: 'lanzamiento' },
    { ...base, clave: D, linea: 'L2', linea_larga: 'LINEA 2', sublinea: 'S3', rubro: 'D', id_rubro: 4, nombre_sac: 'D', orden: 4,
      v2021: -70, est_2026: 200, pm_2026: 210, v2025: 190, mn_fin: 20, estado: 'activo' },
    { ...base, clave: E, linea: 'L2', linea_larga: 'LINEA 2', sublinea: 'S3', rubro: 'E', id_rubro: 5, nombre_sac: 'E', orden: 5, estado: 'disc' },
  ];
}
const listas = [{ nombre: 'per_cierre', valor: '202609' }, { nombre: 'bases', valor: '2026 estimado|PM 2026|Venta 2025' },
  { nombre: 'modos', valor: '%|kg' }, { nombre: 'mes_mn_fin', valor: '202609' }];
function modelo(carga = [], nuevos = []) { return OV.armarModelo({ datos: datos(), nuevos, carga, listas }); }
function fila(calc, clave) { return calc.porClave.get(clave); }
function cambio(m, nivel, clave, campo, valor) { return OV.aplicarCambio(m, { nivel, clave, campo, valor }).modelo; }

test('sin carga: kg2027 = base (2026 estimado) y origen vacio', () => {
  const c = OV.calcular(modelo(), { comparar: '2026 estimado' });
  assert.equal(fila(c, A).kg2027, 1000);
  assert.equal(fila(c, A).baseEf, '2026 estimado');
  assert.equal(fila(c, A).origen, '');
  assert.equal(fila(c, A).valorEf, null);
});

test('herencia por niveles: general -> linea -> sublinea -> propio', () => {
  let m = cambio(modelo(), 'general', 'GENERAL', 'valor', 0.05);
  let c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(fila(c, A).origen, 'general'); assert.equal(fila(c, A).kg2027, 1050);
  assert.equal(fila(c, D).origen, 'general'); assert.equal(fila(c, D).kg2027, 210);
  m = cambio(m, 'linea', 'L1', 'valor', 0.03);
  c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(fila(c, A).origen, 'linea'); assert.equal(fila(c, A).kg2027, 1030);
  assert.equal(fila(c, D).origen, 'general');
  m = cambio(m, 'sublinea', 'L1|S1', 'valor', 0.10);
  c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(fila(c, A).origen, 'sublinea'); assert.equal(fila(c, A).kg2027, 1100);
  assert.equal(fila(c, C).origen, 'linea');
  m = cambio(m, 'rubro', A, 'valor', 0.2);
  c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(fila(c, A).origen, 'propio'); assert.equal(fila(c, A).kg2027, 1200);
});

test('base hereda por separado del valor', () => {
  let m = cambio(modelo(), 'linea', 'L1', 'base', 'Venta 2025');
  m = cambio(m, 'general', 'GENERAL', 'valor', 0.1);
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(fila(c, A).baseEf, 'Venta 2025');
  assert.equal(fila(c, A).baseKg, 900);
  assert.ok(Math.abs(fila(c, A).kg2027 - 990) < 1e-9);
  assert.equal(fila(c, A).origen, 'general');
});

test('kg en rubro pisa el % de la sublinea y la variacion de la sublinea deja de ser 10%', () => {
  let m = cambio(modelo(), 'sublinea', 'L1|S1', 'valor', 0.10);
  m = cambio(m, 'rubro', A, 'modo', 'kg');
  m = cambio(m, 'rubro', A, 'valor', 2000);
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(fila(c, A).kg2027, 2000); assert.equal(fila(c, A).modoEf, 'kg');
  assert.equal(fila(c, B).kg2027, 550);
  const s1 = fila(c, 'L1|S1');
  assert.equal(s1.kg2027, 2550); assert.equal(s1.baseKg, 1500);
  assert.ok(Math.abs(s1.varBase - 0.7) < 1e-9);
});

test('kg fuera de rubro lanza error', () => {
  assert.throws(() => OV.aplicarCambio(modelo(), { nivel: 'sublinea', clave: 'L1|S1', campo: 'modo', valor: 'kg' }), /kg solo en rubro/);
});

test('lanzamiento hereda base PM 2026 salvo base propia', () => {
  let c = OV.calcular(modelo(), { comparar: '2026 estimado' });
  assert.equal(fila(c, C).baseEf, 'PM 2026'); assert.equal(fila(c, C).baseKg, 120);
  const m = cambio(modelo(), 'rubro', C, 'base', '2026 estimado');
  c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(fila(c, C).baseKg, 30);
});

test('base PM 2026 con pm 0: kg2027 = 0 y varBase null', () => {
  let m = cambio(modelo(), 'rubro', B, 'base', 'PM 2026');
  m = cambio(m, 'general', 'GENERAL', 'valor', 0.05);
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(fila(c, B).kg2027, 0); assert.equal(fila(c, B).varBase, null);
  assert.equal(fila(c, B).varEst, -1);
});

test('disc no recibe carga y kg2027 = 0', () => {
  assert.throws(() => OV.aplicarCambio(modelo(), { nivel: 'rubro', clave: E, campo: 'valor', valor: 0.1 }), /discontinuado/);
  const c = OV.calcular(cambio(modelo(), 'general', 'GENERAL', 'valor', 0.5), { comparar: '2026 estimado' });
  assert.equal(fila(c, E).kg2027, 0);
});

test('totales = suma de hijos, variaciones por ratio de sumas, aportes suman 1', () => {
  const m = cambio(modelo(), 'general', 'GENERAL', 'valor', 0.1);
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  const tot = fila(c, 'TOTAL');
  assert.ok(Math.abs(tot.kg2027 - 1820 * 1.1) < 1e-9);          // (1000+500+120[C: base PM]+200) * 1.1
  assert.ok(Math.abs(tot.varBase - 0.1) < 1e-9);
  assert.ok(Math.abs(fila(c, 'L1').aporte + fila(c, 'L2').aporte - 1) < 1e-9);
  assert.deepEqual(c.filas.map(f => f.nivel).slice(0, 4), ['total', 'linea', 'sublinea', 'rubro']);
});

test('grilla vs 2026 est (kg y masa), sin depender de comparar, y 26 vs 25 con el MN de cada rubro', () => {
  const m = cambio(modelo(), 'general', 'GENERAL', 'valor', 0.1);
  const c = OV.calcular(m, { comparar: 'PM 2026' });                 // comparar no debe mover nada de esto
  const tot = fila(c, 'TOTAL');
  // kg: 2027 = 2002, 2026 est = 1730 -> dif 272; L2: 220 - 200 = 20
  assert.ok(Math.abs(tot.difEst - 272) < 1e-9);
  assert.ok(Math.abs(fila(c, 'L2').aporteEst - 20 / 272) < 1e-9);
  assert.ok(Math.abs(fila(c, 'L1').aporteEst + fila(c, 'L2').aporteEst - 1) < 1e-9);
  // masa 2027 = 1100×10 + 550×0 (B sin mn) + 132×4 + 220×20 = 15928; 2026 est = 10000 + 30×4 + 4000 = 14120;
  // PM = 1200×10 + 120×4 + 210×20 = 16680
  assert.ok(Math.abs(tot.varMasaEst - (15928 / 14120 - 1)) < 1e-9);
  assert.ok(Math.abs(tot.varMasaPm - (15928 / 16680 - 1)) < 1e-9);
  assert.ok(Math.abs(tot.difMasaEst - 1808) < 1e-9);
  assert.ok(Math.abs(fila(c, 'L1').aporteMasaEst + fila(c, 'L2').aporteMasaEst - 1) < 1e-9);
  assert.ok(Math.abs(fila(c, 'L2').aporteMasaEst - 400 / 1808) < 1e-9);
  // 26 vs 25 en margen: por rubro = kilos; en el total pesa el mix (B vende kilos sin margen)
  assert.ok(Math.abs(fila(c, D).varMasa2625 - (200 / 190 - 1)) < 1e-9);
  assert.ok(Math.abs(tot.varMasa2625 - (14120 / 12800 - 1)) < 1e-9);
  assert.equal(fila(c, B).varMasa2625, null);
});

test('v2018 y TEA 8a: el rubro la trae de datos; los totales suman 2018 y la recalculan', () => {
  const d = datos().map(f => f.clave === A ? { ...f, v2018: 500, tea8: 0.0905 } : f.clave === D ? { ...f, v2018: 100 } : f);
  const c = OV.calcular(OV.armarModelo({ datos: d, nuevos: [], carga: [], listas }), { comparar: '2026 estimado' });
  assert.equal(fila(c, A).m.v2018, 500); assert.equal(fila(c, A).m.tea8, 0.0905);
  const tot = fila(c, 'TOTAL');
  assert.equal(tot.m.v2018, 600);
  assert.ok(Math.abs(tot.m.tea8 - (Math.pow(1730 / 600, 1 / 8) - 1)) < 1e-12);    // 2026 est total = 1730
  // datos sin la columna (antes de "Actualizar datos"): 0 y sin TEA, sin romper
  const c0 = OV.calcular(modelo(), { comparar: '2026 estimado' });
  assert.equal(fila(c0, 'TOTAL').m.v2018, 0); assert.equal(fila(c0, 'TOTAL').m.tea8, null);
});

test('kpi: kg2027, varEst, varPm, var2025 y masa de margen; dif contra la comparacion', () => {
  const m = cambio(modelo(), 'general', 'GENERAL', 'valor', 0.1);
  const c = OV.calcular(m, { comparar: 'PM 2026' });
  const kg = 1820 * 1.1;                                       // A 1100 + B 550 + C 132 + D 220
  assert.ok(Math.abs(c.kpi.kg2027 - kg) < 1e-9);
  assert.ok(Math.abs(c.kpi.varEst - (kg / 1730 - 1)) < 1e-9);
  assert.ok(Math.abs(c.kpi.varPm - (kg / 1530 - 1)) < 1e-9);
  assert.ok(Math.abs(c.kpi.var2025 - (kg / 1490 - 1)) < 1e-9);
  // masa 2026: A 1000*10 + C 30*4 + D 200*20 = 14120 (B sin margen); masa 2027: 1100*10 + 132*4 + 220*20
  assert.ok(Math.abs(c.kpi.masa2026 - 14120) < 1e-9);
  assert.ok(Math.abs(c.kpi.masa2027 - 15928) < 1e-9);
  assert.deepEqual(c.kpi.sinMargen, [B]);
  assert.equal(fila(c, A).varCmp, fila(c, A).varPm);
  assert.ok(Math.abs(fila(c, A).difKg - (1100 - 1200)) < 1e-9);
});

test('agregarNuevo crea linea nueva al final y entra en totales y margen', () => {
  const r = OV.agregarNuevo(modelo(), { linea: 'NUEVA', sublinea: 'NS', rubro: 'R', idRubro: '', kg: 50000, mn: 5 });
  assert.equal(r.nuevo.clave, 'NUEVO|NUEVA|NS|R');
  assert.equal(r.carga.modo, 'kg'); assert.equal(r.carga.valor, 50000);
  const c = OV.calcular(r.modelo, { comparar: '2026 estimado' });
  const lineas = c.filas.filter(f => f.nivel === 'linea').map(f => f.nombre);
  assert.deepEqual(lineas, ['LINEA 1', 'LINEA 2', 'NUEVA']);
  assert.equal(fila(c, 'NUEVO|NUEVA|NS|R').kg2027, 50000);
  assert.equal(fila(c, 'NUEVO|NUEVA|NS|R').estado, 'nuevo');
  assert.equal(fila(c, 'TOTAL').kg2027, 1820 + 50000);
  assert.equal(fila(c, 'NUEVA').masa2027, 250000);
  assert.throws(() => OV.agregarNuevo(r.modelo, { linea: 'NUEVA', sublinea: 'NS', rubro: 'R', kg: 1 }), /ya existe/);
});

test('filasCarga devuelve solo lo cargado', () => {
  let m = cambio(modelo(), 'general', 'GENERAL', 'valor', 0.05);
  m = cambio(m, 'rubro', A, 'base', 'PM 2026');
  assert.deepEqual(OV.filasCarga(m), [
    { nivel: 'general', clave: 'GENERAL', base: '', modo: '', valor: 0.05, mn_manual: '' },
    { nivel: 'rubro', clave: A, base: 'PM 2026', modo: '', valor: '', mn_manual: '' },
  ]);
});

test('diffImportacion: vacio donde habia carga -> null; clave desconocida ignorada; nuevos', () => {
  const m = cambio(modelo(), 'rubro', A, 'valor', 0.2);
  const d = OV.diffImportacion(m, [
    { nivel: 'rubro', clave: A, base: '', modo: '%', valor: '' },
    { nivel: 'rubro', clave: B, base: 'Venta 2025', modo: '', valor: 0.1 },
    { nivel: 'rubro', clave: 'NO|EXISTE|X', base: '', modo: '', valor: 0.3 },
    { nivel: 'general', clave: 'GENERAL', base: '', modo: '', valor: '' },
  ], [{ linea: 'NUEVA', sublinea: 'NS', rubro: 'R', id_rubro: '', kg_2027: 100, mn: '' }]);
  assert.deepEqual(d.cambios, [
    { nivel: 'rubro', clave: A, campo: 'valor', anterior: 0.2, nuevo: null },
    { nivel: 'rubro', clave: B, campo: 'base', anterior: null, nuevo: 'Venta 2025' },
    { nivel: 'rubro', clave: B, campo: 'valor', anterior: null, nuevo: 0.1 },
  ]);
  assert.deepEqual(d.ignoradas, ['NO|EXISTE|X']);
  assert.equal(d.nuevos.length, 1); assert.equal(d.nuevos[0].kg, 100);
});

test('hojaExcel: layout, formula AA de un rubro, SUM de su sublinea y clave oculta', () => {
  const m = cambio(modelo(), 'rubro', A, 'valor', 0.2);
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  const h = OV.hojaExcel(c, m);
  assert.equal(h.colClave, 'AK');
  assert.equal(h.filas[4][0], 'Nivel'); assert.equal(h.filas[4][18], 'Base'); assert.equal(h.filas[4][26], 'KG 2027');
  assert.equal(h.filas[5][0], 'TOTALES');
  const r = h.filaPorClave.get(A), rs = h.filaPorClave.get('L1|S1'), rl = h.filaPorClave.get('L1');
  assert.equal(h.formulas.get('AA' + r), 'IF(X' + r + '="",Z' + r + ',IF(W' + r + '="kg",X' + r + ',Z' + r + '*(1+X' + r + ')))');
  assert.equal(h.formulas.get('V' + r), 'IF(S' + r + '<>"",S' + r + ',IF(F' + r + '="lanzamiento","PM 2026",IF(S' + rs + '<>"",S' + rs + ',IF(S' + rl + '<>"",S' + rl + ',$S$2))))');
  assert.equal(h.formulas.get('Z' + r), 'CHOOSE(MATCH(V' + r + ',Listas!$A$2:$A$4,0),L' + r + ',M' + r + ',K' + r + ')');
  const rB = h.filaPorClave.get(B);
  assert.equal(h.formulas.get('AA' + rs), 'SUM(AA' + r + ':AA' + rB + ')');
  assert.equal(h.filas[r - 1][20], 0.2);                 // U = valor propio
  assert.equal(h.filas[r - 1][36], A);                   // AK = clave
  assert.equal(h.filas[1][18], '2026 estimado');         // S2 base general
  assert.equal(h.filas[rl - 1][36], 'L1'); assert.equal(h.filas[1][36], 'GENERAL');
  assert.ok(h.validaciones.some(v => v.col === 'S' && v.lista === 'Listas!$A$2:$A$4'));
});

test('filasAdmCom: encabezado exacto y VAR 2027 = varBase', () => {
  const m = cambio(modelo(), 'general', 'GENERAL', 'valor', 0.1);
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  const f = OV.filasAdmCom(c);
  assert.deepEqual(f[0], ['Linea', 'Sublinea', 'Rubro', 'ID', 'DISC', 2021, 2022, 2023, 2024, 2025, '2026 estimado', 'PM 2026', '12M',
    'TEA -5', 'TEA -3', '2026 vs 2025', '2026 vs PM', 'VAR 2027', 'KG 2027', 'Vs PM', 'Dif kgs est', 'Aporte a kgs']);
  const filaA = f.find(x => x[2] === 'RUBRO A');
  assert.ok(Math.abs(filaA[17] - 0.1) < 1e-9); assert.equal(filaA[18], 1100);
  const filaE = f.find(x => x[2] === 'E'); assert.equal(filaE[4], 'disc');
});

test('parseNum', () => {
  assert.equal(OV.parseNum(''), null); assert.equal(OV.parseNum(null), null); assert.equal(OV.parseNum('0.05'), 0.05);
  assert.equal(OV.parseNum(3), 3); assert.equal(OV.parseNum('abc'), null); assert.equal(OV.parseNum('1,5'), 1.5);
});

test('diffImportacion: la base general por defecto en el Excel no es un cambio', () => {
  const d = OV.diffImportacion(modelo(), [{ nivel: 'general', clave: 'GENERAL', base: '2026 estimado', modo: '', valor: '' }], []);
  assert.deepEqual(d.cambios, []);
  const d2 = OV.diffImportacion(modelo(), [{ nivel: 'general', clave: 'GENERAL', base: 'PM 2026', modo: '', valor: '' }], []);
  assert.deepEqual(d2.cambios, [{ nivel: 'general', clave: 'GENERAL', campo: 'base', anterior: null, nuevo: 'PM 2026' }]);
});

// ---------- pasada de correcciones tras la revisión final ----------

test('parseEntrada (lo que tipea el gerente) acepta formatos es-AR y %', () => {
  assert.equal(OV.parseEntrada('1.000.000'), 1000000);
  assert.equal(OV.parseEntrada('1.000'), 1000);
  assert.equal(OV.parseEntrada('1.500,5'), 1500.5);
  assert.equal(OV.parseEntrada('5%'), 5); assert.equal(OV.parseEntrada('5 %'), 5); assert.equal(OV.parseEntrada(' 7,5 % '), 7.5);
  assert.equal(OV.parseEntrada('0.05'), 0.05); assert.equal(OV.parseEntrada('12.5'), 12.5);
  assert.equal(OV.parseEntrada('abc'), null); assert.equal(OV.parseEntrada('1.2.3,4'), null);
});

test('parseNum (datos de CSV y hojas) es estricto: punto decimal, nunca miles', () => {
  assert.equal(OV.parseNum('2.345'), 2.345);          // 2,3 kg, no 2.345 kg
  assert.equal(OV.parseNum('1.000'), 1);
  assert.equal(OV.parseNum('12345678.25'), 12345678.25);
  assert.equal(OV.parseNum('1,5'), 1.5);              // coma decimal suelta se tolera
  assert.equal(OV.parseNum('5 %'), null);
});

test('fusionarCarga: solo toca las claves de los cambios y conserva lo de otros usuarios', () => {
  const previas = [
    { nivel: 'general', clave: 'GENERAL', base: '', modo: '', valor: 0.05, mn_manual: '', usuario: 'ana@example.com', fecha: 'f1' },
    { nivel: 'rubro', clave: A, base: 'PM 2026', modo: '', valor: '', mn_manual: '', usuario: 'ana@example.com', fecha: 'f1' },
  ];
  const cambios = [{ nivel: 'rubro', clave: B, campo: 'valor', anterior: null, nuevo: 0.1 },
                   { nivel: 'rubro', clave: A, campo: 'base', anterior: 'PM 2026', nuevo: null }];
  const cliente = [{ nivel: 'rubro', clave: B, base: '', modo: '', valor: 0.1, mn_manual: '' }];   // el cliente no conoce GENERAL de ana
  const r = OV.fusionarCarga(previas, cambios, cliente);
  assert.deepEqual(r.filas.map(f => f.nivel + ':' + f.clave + '=' + f.valor + '/' + f.base),
    ['general:GENERAL=0.05/', 'rubro:L1|S1|B=0.1/']);
  assert.equal(r.filas[0].usuario, 'ana@example.com');
  assert.deepEqual(r.tocadas, ['rubro\u0001' + B, 'rubro\u0001' + A]);
  assert.deepEqual(r.conflictos, []);
});

test('fusionarCarga detecta conflicto cuando la hoja ya no coincide con el "anterior" del cambio', () => {
  const previas = [{ nivel: 'rubro', clave: A, base: '', modo: '', valor: 0.2, mn_manual: '', usuario: 'beto@example.com', fecha: 'f2' }];
  const cambios = [{ nivel: 'rubro', clave: A, campo: 'valor', anterior: 0.1, nuevo: 0.3 }];
  const r = OV.fusionarCarga(previas, cambios, [{ nivel: 'rubro', clave: A, base: '', modo: '', valor: 0.3, mn_manual: '' }]);
  assert.deepEqual(r.conflictos, [{ nivel: 'rubro', clave: A, campo: 'valor', enHoja: 0.2, esperado: 0.1, usuario: 'beto@example.com' }]);
  assert.equal(r.filas[0].valor, 0.3);     // gana el último, pero avisa
});

test('filasAdmCom y filasResultado no dependen de "comparar"', () => {
  const m = cambio(modelo(), 'general', 'GENERAL', 'valor', 0.1);
  const a1 = OV.filasAdmCom(OV.calcular(m, { comparar: '2026 estimado' }), m);
  const a2 = OV.filasAdmCom(OV.calcular(m, { comparar: 'Venta 2025' }), m);
  assert.deepEqual(a1, a2);
  const fila = a1.find(x => x[2] === 'RUBRO A');
  assert.ok(Math.abs(fila[20] - 100) < 1e-9);               // Dif kgs est = 1100 - 1000
  const r1 = OV.filasResultado(OV.calcular(m, { comparar: 'PM 2026' }), m);
  const r2 = OV.filasResultado(OV.calcular(m, { comparar: '2026 estimado' }), m);
  assert.deepEqual(r1, r2);
  assert.equal(r1[0][0], 'nivel');
});

test('hojaExcel: formato kg (no %) en Valor efectivo de un rubro en modo kg', () => {
  let m = cambio(modelo(), 'rubro', A, 'modo', 'kg');
  m = cambio(m, 'rubro', A, 'valor', 50000);
  const h = OV.hojaExcel(OV.calcular(m, { comparar: '2026 estimado' }), m);
  const r = h.filaPorClave.get(A), rB = h.filaPorClave.get(B);
  assert.equal(h.formatos.get('U' + r), 'kg'); assert.equal(h.formatos.get('X' + r), 'kg');
  assert.equal(h.formatos.get('U' + rB), 'pct');
  assert.equal(h.formatos.get('U2'), 'pct');
});

test('calcular lista las cargas huérfanas (clave sin datos)', () => {
  const m = OV.armarModelo({ datos: datos(), nuevos: [], listas, carga: [
    { nivel: 'rubro', clave: 'L9|S9|YA NO ESTA', base: '', modo: '', valor: 0.1, mn_manual: '' },
    { nivel: 'general', clave: 'GENERAL', base: '', modo: '', valor: 0.05, mn_manual: '' }] });
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.deepEqual(c.kpi.sinDatos, [{ nivel: 'rubro', clave: 'L9|S9|YA NO ESTA' }]);
});

test('diffImportacion: la línea de un rubro nuevo escrita con el nombre largo se mapea a la clave existente', () => {
  const d = OV.diffImportacion(modelo(), [], [{ linea: 'LINEA 1', sublinea: 'S1', rubro: 'NUEVO R', id_rubro: '', kg_2027: 10, mn: '' }]);
  assert.equal(d.nuevos[0].linea, 'L1');
  const d2 = OV.diffImportacion(modelo(), [], [{ linea: 'OTRA', sublinea: 'S', rubro: 'R', id_rubro: '', kg_2027: 10, mn: '' }]);
  assert.equal(d2.nuevos[0].linea, 'OTRA');
});

test('claves con tilde en forma NFD (tipeadas a mano en la hoja) matchean las claves NFC de los datos', () => {
  const d = datos().map(x => Object.assign({}, x, { clave: x.clave.replace('L1|S1|A', 'CAFÉ|S|A'), linea: x.linea === 'L1' ? 'CAFÉ' : x.linea }));
  const m = OV.armarModelo({ datos: d, nuevos: [], listas, carga: [{ nivel: 'rubro', clave: 'CAFÉ|S|A', base: '', modo: '', valor: 0.5, mn_manual: '' }] });
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(c.porClave.get('CAFÉ|S|A').origen, 'propio');
  assert.deepEqual(c.kpi.sinDatos, []);
});


// ---------- v3: métricas, serie anual, hoja espejo ----------
function datosV3() {
  return datos().map(d => Object.assign({}, d, { ucos_kg: d.rubro === 'C' ? '' : 0.5, valor_kg: d.rubro === 'C' ? '' : 10 }));
}
const anual = [
  { clave: A, anio: 2021, kilos: 800, ucos: 400, valor: 8000 }, { clave: A, anio: 2025, kilos: 900, ucos: 450, valor: 9000 },
  { clave: A, anio: 2026, kilos: 700, ucos: 350, valor: 7000 },
  { clave: D, anio: 2021, kilos: -70, ucos: -35, valor: -700 }, { clave: D, anio: 2025, kilos: 190, ucos: 95, valor: 1900 },
];
function modeloV3(carga = []) { return OV.armarModelo({ datos: datosV3(), nuevos: [], carga, listas, anual }); }

test('valorMetrica: ucos y venta por ratio, margen por mn; totales suman', () => {
  const m = cambio(modeloV3(), 'general', 'GENERAL', 'valor', 0.1);
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  const a = fila(c, A);
  assert.equal(OV.valorMetrica(a, 'kilos', 'kg2027'), 1100);
  assert.equal(OV.valorMetrica(a, 'ucos', 'kg2027'), 550);
  assert.equal(OV.valorMetrica(a, 'valor', 'est2026'), 10000);
  assert.equal(OV.valorMetrica(a, 'margen', 'kg2027'), 11000);
  assert.equal(OV.valorMetrica(fila(c, C), 'ucos', 'kg2027'), 0);           // sin ratio -> 0
  const tot = fila(c, 'TOTAL');
  // ucos 2027: A 550 + B 275 + C 0 + D 110 = 935
  assert.ok(Math.abs(OV.valorMetrica(tot, 'ucos', 'kg2027') - 935) < 1e-9);
  assert.ok(Math.abs(OV.valorMetrica(tot, 'margen', 'kg2027') - 15928) < 1e-9);
  assert.deepEqual(c.kpi.sinRatio, [C]);
  assert.deepEqual(OV.METRICAS.map(x => x.id), ['kilos', 'ucos', 'valor', 'margen']);
});

test('serieAnual total en kilos: real, 2026 est con pm, 2027 ov', () => {
  const m = cambio(modeloV3(), 'general', 'GENERAL', 'valor', 0.1);
  const c = OV.calcular(m, { comparar: '2026 estimado' });
  const s = OV.serieAnual(c, 'TOTAL', 'kilos');
  assert.deepEqual(s.map(x => x.anio), [2021, 2022, 2023, 2024, 2025, 2026, 2027]);
  assert.deepEqual(s.map(x => x.tipo), ['real', 'real', 'real', 'real', 'real', 'est', 'ov']);
  assert.equal(s[0].valor, 730);                 // 800 - 70 (anual real)
  assert.equal(s[4].valor, 1090);                // 900 + 190
  assert.equal(s[5].valor, 1730);                // Σ est2026
  assert.equal(s[5].pm, 1530);                   // Σ pm2026
  assert.ok(Math.abs(s[6].valor - c.kpi.kg2027) < 1e-9);
  assert.equal(s[6].pm, undefined);
});

test('serieAnual en ucos y margen, y por línea', () => {
  const c = OV.calcular(modeloV3(), { comparar: '2026 estimado' });
  const u = OV.serieAnual(c, 'TOTAL', 'ucos');
  assert.equal(u[0].valor, 365);                 // anual ucos: 400 - 35
  assert.equal(u[5].valor, 1730 * 0.5 - 30 * 0.5); // est: A 500 + B 250 + C 0 (sin ratio) + D 100 = 850
  const mg = OV.serieAnual(c, 'TOTAL', 'margen');
  assert.equal(mg[0].valor, 800 * 10 + (-70) * 20);   // kilos reales × mn de cada rubro
  const l1 = OV.serieAnual(c, 'L1', 'kilos');
  assert.equal(l1[0].valor, 800); assert.equal(l1[5].valor, 1530);
});

test('hojaEspejo: VLOOKUP a Datos y Carga, listas en Listas!E, disc = 0, sin valores de carga', () => {
  const m = cambio(modeloV3(), 'rubro', A, 'valor', 0.2);
  const h = OV.hojaEspejo(m);
  const r = h.filaPorClave.get(A), rs = h.filaPorClave.get('L1|S1'), rE = h.filaPorClave.get(E);
  assert.equal(h.formulas.get('G' + r), 'IFERROR(VLOOKUP($AK' + r + ',Datos!$A:$AC,9,0),0)');          // v2021 = col 9
  assert.equal(h.formulas.get('L' + r), 'IFERROR(VLOOKUP($AK' + r + ',Datos!$A:$AC,16,0),0)');         // est_2026 = col 16
  assert.ok(h.formulas.get('AH' + r).endsWith('IFERROR(VLOOKUP($AK' + r + ',Datos!$A:$AC,25,0),""))'));   // mn_fin = col 25 como respaldo
  assert.equal(h.formulas.get('U' + r), 'IFERROR(VLOOKUP("rubro|"&$AK' + r + ',Carga!$A:$G,6,0),"")');
  assert.equal(h.formulas.get('S' + r), 'IFERROR(VLOOKUP("rubro|"&$AK' + r + ',Carga!$A:$G,4,0),"")');
  assert.equal(h.formulas.get('T' + r), 'IFERROR(VLOOKUP("rubro|"&$AK' + r + ',Carga!$A:$G,5,0),"")');
  assert.equal(h.formulas.get('U' + rs), 'IFERROR(VLOOKUP("sublinea|"&$AK' + rs + ',Carga!$A:$G,6,0),"")');
  assert.equal(h.formulas.get('U2'), 'IFERROR(VLOOKUP("general|GENERAL",Carga!$A:$G,6,0),"")');
  assert.equal(h.formulas.get('S2'), 'IFERROR(IF(VLOOKUP("general|GENERAL",Carga!$A:$G,4,0)="",Listas!$E$2,VLOOKUP("general|GENERAL",Carga!$A:$G,4,0)),Listas!$E$2)');
  assert.equal(h.formulas.get('Z' + r), 'CHOOSE(MATCH(V' + r + ',Listas!$E$2:$E$4,0),L' + r + ',M' + r + ',K' + r + ')');
  assert.equal(h.formulas.get('AA' + rE), '0');
  assert.equal(h.filas[r - 1][20], '');                       // sin valor pegado: lo trae la fórmula
  assert.equal(h.filas[r - 1][36], A);
  assert.equal(h.formatos.get('U' + r), 'pct');
});

// ---------- correcciones de la revisión de la iteración 2 ----------
test('2025 en UCOs y Venta $ es el real del año (Anual), no kg × ratio de 12M', () => {
  const anualDistinto = anual.map(a => (a.clave === A && a.anio === 2025 ? Object.assign({}, a, { ucos: 300, valor: 5000 }) : a));
  const m = OV.armarModelo({ datos: datosV3(), nuevos: [], carga: [], listas, anual: anualDistinto });
  const c = OV.calcular(m, { comparar: 'Venta 2025' });
  assert.equal(OV.valorMetrica(fila(c, A), 'valor', 'v2025'), 5000);
  assert.equal(OV.valorMetrica(fila(c, A), 'ucos', 'v2025'), 300);
  assert.equal(OV.valorMetrica(fila(c, A), 'valor', 'cmpKg'), 5000);          // comparar contra Venta 2025 usa el mismo real
  assert.equal(OV.valorMetrica(fila(c, A), 'kilos', 'v2025'), 900);
  const s = OV.serieAnual(c, 'TOTAL', 'valor');
  assert.equal(s[4].valor, OV.valorMetrica(fila(c, 'TOTAL'), 'valor', 'v2025'));   // gráfico 1 y 2 dicen lo mismo
});

test('hojaEspejo: MN $/kg fin toma el margen manual de Carga y, en nuevos, el estimado', () => {
  const r0 = OV.agregarNuevo(modeloV3(), { linea: 'L1', sublinea: 'S1', rubro: 'NV', kg: 100, mn: 7 });
  const h = OV.hojaEspejo(r0.modelo);
  const r = h.filaPorClave.get(A), rn = h.filaPorClave.get('NUEVO|L1|S1|NV');
  assert.equal(h.formulas.get('AH' + r), 'IFERROR(IF(VLOOKUP("rubro|"&$AK' + r + ',Carga!$A:$G,7,0)<>"",VLOOKUP("rubro|"&$AK' + r + ',Carga!$A:$G,7,0),VLOOKUP($AK' + r + ',Datos!$A:$AC,25,0)),IFERROR(VLOOKUP($AK' + r + ',Datos!$A:$AC,25,0),""))');
  assert.equal(h.formulas.get('AH' + rn), 'IFERROR(IF(VLOOKUP("rubro|"&$AK' + rn + ',Carga!$A:$G,7,0)<>"",VLOOKUP("rubro|"&$AK' + rn + ',Carga!$A:$G,7,0),7),7)');
});

// ---------- mercado externo (pedido del gerente 2026-10-28) ----------
const ME_SOLO = 'L2|S9|X';
function me() {
  return [
    { clave: A, linea: 'L1', linea_larga: 'LINEA 1', sublinea: 'S1', rubro: 'A', v2021: 10, v2025: 50, est_2026: 60, pm_2026: 70, ucos_kg: 2, ucos_2025: 100 },
    { clave: E, linea: 'L2', linea_larga: 'LINEA 2', sublinea: 'S3', rubro: 'E', est_2026: 5, pm_2026: 0 },
    { clave: ME_SOLO, linea: 'L2', linea_larga: 'LINEA 2', sublinea: 'S9', rubro: 'X', v2025: 7, est_2026: 8, pm_2026: 9 },
  ];
}
function modeloMe(carga = []) { return OV.armarModelo({ datos: datos(), nuevos: [], carga, listas, me: me() }); }

test('ME apagado: mismos números que sin hoja ME y sin filas solo ME', () => {
  const m = cambio(modeloMe(), 'general', 'GENERAL', 'valor', 0.1);
  const c = OV.calcular(m, { comparar: '2026 estimado' }), c0 = OV.calcular(cambio(modelo(), 'general', 'GENERAL', 'valor', 0.1), { comparar: '2026 estimado' });
  assert.equal(c.kpi.kg2027, c0.kpi.kg2027);
  assert.equal(c.filas.length, c0.filas.length);
  assert.equal(fila(c, ME_SOLO), undefined);
  assert.equal(fila(c, 'L2|S9'), undefined);
});

test('ME prendido: el % se aplica a MI y el ME 2027 = ME 2026 estimado', () => {
  const m = cambio(modeloMe(), 'rubro', A, 'valor', 0.1);
  const c = OV.calcular(m, { comparar: '2026 estimado', conME: true });
  const a = fila(c, A);
  assert.equal(a.kgMi, 1100);
  assert.equal(a.kg2027, 1100 + 60);
  assert.equal(a.m.est2026, 1060);
  assert.equal(a.m.v2025, 950);
  assert.equal(a.cmpKg, 1060);
  assert.ok(Math.abs(a.varEst - (1160 / 1060 - 1)) < 1e-12);
  // el margen es solo MI
  assert.equal(a.masa2027, 1100 * 10);
  assert.equal(a.mn, 10);
  // disc en MI que sigue vendiendo en ME: MI 0 + ME 5
  assert.equal(fila(c, E).kg2027, 5);
  // rubro solo ME: fila propia, sin carga
  const x = fila(c, ME_SOLO);
  assert.equal(x.kg2027, 8); assert.equal(x.origen, ''); assert.equal(x.valorEf, null);
  assert.equal(c.kpi.me2027, 60 + 5 + 8);
  assert.equal(c.kpi.meEst2026, 73);
  const sin = OV.calcular(m, { comparar: '2026 estimado' });
  assert.equal(c.kpi.kg2027, sin.kpi.kg2027 + 73);
  assert.equal(c.kpi.masa2027, sin.kpi.masa2027);
});

test('ME prendido: kilos y UCOs suman ME; venta $ y margen no; la serie anual también', () => {
  const c = OV.calcular(modeloMe(), { comparar: '2026 estimado', conME: true });
  const a = fila(c, A), sin = fila(OV.calcular(modeloMe(), { comparar: '2026 estimado' }), A);
  assert.equal(OV.valorMetrica(a, 'kilos', 'kg2027'), 1060);
  assert.equal(OV.valorMetrica(a, 'ucos', 'est2026'), OV.valorMetrica(sin, 'ucos', 'est2026') + 60 * 2);
  assert.equal(OV.valorMetrica(a, 'ucos', 'v2025'), OV.valorMetrica(sin, 'ucos', 'v2025') + 100);
  assert.equal(OV.valorMetrica(a, 'valor', 'kg2027'), OV.valorMetrica(sin, 'valor', 'kg2027'));
  assert.equal(OV.valorMetrica(a, 'margen', 'kg2027'), OV.valorMetrica(sin, 'margen', 'kg2027'));
  const s = OV.serieAnual(c, 'TOTAL', 'kilos'), s0 = OV.serieAnual(OV.calcular(modeloMe(), { comparar: '2026 estimado' }), 'TOTAL', 'kilos');
  assert.equal(s.find(x => x.anio === 2021).valor, s0.find(x => x.anio === 2021).valor + 10);
});

test('ME: el Excel y Para OP COM salen siempre de MI', () => {
  const m = modeloMe();
  const c = OV.calcular(m, { comparar: '2026 estimado', conME: true });
  const h = OV.hojaExcel(c, m), h0 = OV.hojaExcel(OV.calcular(m, { comparar: '2026 estimado' }), m);
  assert.deepEqual(h.filas, h0.filas);
  assert.equal(h.filaPorClave.has(ME_SOLO), false);
  assert.deepEqual(OV.filasAdmCom(c, m), OV.filasAdmCom(OV.calcular(m, { comparar: '2026 estimado' }), m));
});

// ---------- comparativo con la versión anterior ----------
function anteriorDe(clave, x) {
  return Object.assign({ clave, linea: clave.split('|')[0], sublinea: clave.split('|')[1], rubro: clave.split('|')[2], est_2026: 0, real_ytd: 0, pm_cerrado: 0,
    pm_resto: 0, pm_2026: 0, base_ef: '2026 estimado', modo_ef: '%', valor_ef: 0, kg_2027: 0, mn: '' }, x);
}
function modeloComp(carga) {
  const d = datos();
  Object.assign(d[0], { real_2026_ytd: 900, pm_2026_resto: 100 });             // A: est 1000
  return OV.armarModelo({ datos: d, nuevos: [], carga, listas });
}
const ANT = [
  anteriorDe(A, { est_2026: 1100, real_ytd: 800, pm_cerrado: 180, pm_resto: 120, pm_2026: 1100, valor_ef: 0.1, kg_2027: 1210, mn: 8 }),
  anteriorDe(B, { est_2026: 500, pm_2026: 0, modo_ef: 'kg', valor_ef: 450, kg_2027: 450 }),
  anteriorDe(D, { est_2026: 200, pm_2026: 200, base_ef: 'PM 2026', valor_ef: 0, kg_2027: 200, mn: 20 }),
  anteriorDe(E, { est_2026: 10, pm_cerrado: 4, pm_resto: 6, kg_2027: 10, mn: 5 }),
];
const CARGA_COMP = [
  { nivel: 'rubro', clave: A, base: '', modo: '', valor: 0.2, mn_manual: '' },
  { nivel: 'rubro', clave: B, base: '', modo: 'kg', valor: 450, mn_manual: '' },
  { nivel: 'rubro', clave: D, base: 'PM 2026', modo: '', valor: 0, mn_manual: '' },
];
const cerca = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b);

test('comparativo: separa venta, PM, productos nuevos y definición de Mkt', () => {
  const c = OV.comparativo(modeloComp(CARGA_COMP), ANT);
  const a = c.get(A).kg;
  cerca(a.venta, (100 - 180) * 1.1); cerca(a.pm, (100 - 120) * 1.1); cerca(a.mkt, 1000 * 0.1); cerca(a.act, 1200);
  const b = c.get(B).kg; cerca(b.dif, 0); cerca(b.mkt, 0); cerca(b.pm, 0);       // kg fijos: los datos no lo mueven
  cerca(c.get(D).kg.pm, 10); cerca(c.get(D).kg.venta, 0);                        // base PM: todo es PM
  cerca(c.get(C).kg.nuevos, 120); assert.equal(c.get(C).det.esNuevo, true);      // no estaba: su PM
  const e = c.get(E).kg; cerca(e.act, 0); cerca(e.venta + e.pm, -10);            // sale
});
test('comparativo: los efectos suman la diferencia en todos los niveles, en kg y en margen', () => {
  const m = modeloComp(CARGA_COMP), c = OV.comparativo(m, ANT), calc = OV.calcular(m, {});
  c.forEach(n => [n.kg, n.masa].forEach(x => cerca(OV.EFECTOS.reduce((s, k) => s + x[k], 0), x.act - x.ant)));
  cerca(c.get(OV.CLAVE_TOTAL).kg.act, calc.porClave.get(OV.CLAVE_TOTAL).kg2027);
  cerca(c.get(OV.CLAVE_TOTAL).masa.act, calc.porClave.get(OV.CLAVE_TOTAL).masa2027);
  cerca(c.get(A).masa.precio, 1200 * (10 - 8));
  cerca(c.get(OV.CLAVE_TOTAL).kg.estAct, calc.porClave.get(OV.CLAVE_TOTAL).m.est2026);
  cerca(c.get(OV.CLAVE_TOTAL).kg.estAnt, 1100 + 500 + 200 + 10);
  cerca(c.get(A).kg.varEstAnt, 0.1); cerca(c.get(A).kg.varEstAct, 0.2);          // 1210 / 1100 y 1200 / 1000
  assert.equal(c.get(C).kg.varEstAnt, null);
});
test('comparativo: sin productos nuevos no cuentan en ningún nivel y el resto queda igual', () => {
  const m = modeloComp(CARGA_COMP), con = OV.comparativo(m, ANT), sin = OV.comparativo(m, ANT, { sinNuevos: true });
  assert.equal(sin.has(C), false);
  const t = con.get(OV.CLAVE_TOTAL), s = sin.get(OV.CLAVE_TOTAL), n = con.get(C);
  ['ant', 'venta', 'pm'].forEach(k => cerca(s.kg[k], t.kg[k]));
  cerca(s.kg.nuevos, 0); cerca(s.kg.act, t.kg.act - n.kg.act); cerca(s.masa.act, t.masa.act - n.masa.act);
  cerca(s.kg.varEstAct, s.kg.act / (t.kg.estAct - n.kg.estAct) - 1);
  sin.forEach(x => [x.kg, x.masa].forEach(y => cerca(OV.EFECTOS.reduce((a, k) => a + y[k], 0), y.dif)));
  assert.deepEqual(sin.get(A).kg, con.get(A).kg);
});
test('productos a lanzar: afuera del cálculo, de los totales, de OP COM y de las hojas del Sheet', () => {
  const m = modeloComp(CARGA_COMP), excluir = OV.clavesLanzar(m, ANT);
  assert.deepEqual([...excluir], [C]); assert.equal(OV.clavesLanzar(m, []).size, 0);
  const con = OV.calcular(m, {}), sin = OV.calcular(m, { excluir }), comp = OV.comparativo(m, ANT, { sinNuevos: true });
  assert.equal(sin.porClave.has(C), false);
  cerca(sin.kpi.kg2027, con.kpi.kg2027 - con.porClave.get(C).kg2027);
  sin.porClave.forEach((f, k) => { cerca(comp.get(k).kg.act, f.kg2027); cerca(comp.get(k).kg.estAct, f.m.est2026); });    // Tabla = Comparativo
  assert.equal(OV.filasAdmCom(sin, m).length, sin.filas.length + 1);
  assert.equal(OV.filasResultado(con, m, excluir).length, sin.filas.length + 1);
  assert.equal(OV.hojaEspejo(m, excluir).filas.some(f => f[36] === C), false);
  assert.equal(OV.hojaExcel(sin, m).filas.some(f => f[36] === C), false);
});
test('comparativo: un rubro anterior que ya no es fila sale de los totales; sin versión anterior devuelve null', () => {
  const c = OV.comparativo(modeloComp(CARGA_COMP), ANT.concat([anteriorDe('L1|S1|Z', { kg_2027: 70 })]));
  cerca(c.get('L1|S1').kg.ant, 1210 + 450 + 70); cerca(OV.EFECTOS.reduce((s, k) => s + c.get('L1').kg[k], 0), c.get('L1').kg.dif);
  assert.equal(OV.comparativo(modeloComp([]), []), null);
});
