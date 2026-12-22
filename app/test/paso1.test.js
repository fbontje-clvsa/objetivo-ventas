const test = require('node:test');
const assert = require('node:assert/strict');
const OV = require('../web/paso1/calculo.js');
const { crearMemoria } = require('../src/almacen/memoria');
const { crearServidor } = require('../src/servidor');
const { crearPaso1 } = require('../src/servicios/paso1');
const METODOS = require('../src/metodos');

const CICLO = 2028;
const A = 'L1|S1|A', B = 'L1|S1|B', C = 'L1|S2|C', D = 'L2|S3|D', E = 'L2|S3|E';
const SOLO_ME = 'L2|S9|X';

// --- datos inventados -----------------------------------------------------------

const rubro = (clave, orden, mas) => {
  const [linea, sublinea, nombre] = clave.split('|');
  return { clave, linea, linea_larga: `LINEA ${linea[1]}`, sublinea, rubro: nombre, id_rubro: orden, nombre_sac: `RUBRO ${nombre}`, orden, tea5: null, estado: 'activo', ...mas };
};
const DATOS = [
  rubro(A, 1, { v2025: 900, real_2026_ytd: 700, pm_2026_resto: 300, est_2026: 1000, pm_2026: 1200, mn_fin: 10 }),
  rubro(B, 2, { v2025: 400, real_2026_ytd: 350, pm_2026_resto: 150, est_2026: 500, pm_2026: 600, mn_fin: null }),
  rubro(C, 3, { pm_2026: 120, est_2026: 30, pm_2026_resto: 30, estado: 'lanzamiento', mn_fin: 4 }),
  rubro(D, 4, { v2025: 190, real_2026_ytd: 150, pm_2026_resto: 50, est_2026: 200, pm_2026: 210, mn_fin: 20 }),
  rubro(E, 5, { v2021: 5, estado: 'disc' }),
];
const LISTAS = { ciclo: String(CICLO), per_cierre: '202709', mes_abierto: '', bases: OV.BASES.join('|'), modos: '%|kg' };
const PARTES = {
  datos: DATOS,
  me: [{ clave: SOLO_ME, linea: 'L2', linea_larga: 'LINEA 2', sublinea: 'S9', rubro: 'X', est_2026: 8, v2025: 7 }],
  anual: [{ clave: A, anio: 2026, kilos: 900, ucos: 90, valor: 9000 }],
  serie: [
    { clave: A, periodo: '202709', real: 80, pm: 85 }, { clave: A, periodo: '202710', real: 0, pm: 100 },
    { clave: A, periodo: '202711', real: 0, pm: 110 }, { clave: A, periodo: '202712', real: 0, pm: 90 }, { clave: A, periodo: '202801', real: 0, pm: 70 },
  ],
};

let nro = 0;
const nuevoId = () => `prueba-${String(nro += 1).padStart(6, '0')}`;
const ctx = (persona = 'ana', mas = {}) => ({ email: `${persona}@example.com`, ciclo: CICLO, permiso: 'cargar', id: nuevoId(), ...mas });

async function sembrar(almacen, filas, versiones = {}) {
  const v = await almacen.versiones(CICLO);
  await almacen.commit({
    ciclo: CICLO, id: nuevoId(), usuario: 'semilla@example.com', filas,
    versiones: Object.fromEntries(Object.keys(versiones).map((k) => [k, v[k] ?? 0])),
  });
}
async function activar(almacen, version, partes = {}, { listas = {}, estado = 'activa' } = {}) {
  const todas = { ...PARTES, ...partes, listas: Object.entries({ ...LISTAS, ...listas }).map(([nombre, valor]) => ({ nombre, valor })) };
  await sembrar(almacen, {
    bases_versiones: [{ paso: 1, version, estado }],
    bases_paso1: Object.entries(todas).map(([parte, filas]) => ({ version, vista: 'PASO1', parte, json: JSON.stringify(filas) })),
  }, { BASES: 1 });
}
// Las reglas con las que se armó esa versión de las bases: van en una parte propia.
const reglas = (...filas) => ({ equivalencias: filas.map(([tipo, desde, hasta]) => ({ tipo, desde, hasta })) });

async function preparar({ bases = true, reintento } = {}) {
  const almacen = crearMemoria();
  if (bases) await activar(almacen, 1);
  return { almacen, paso1: crearPaso1({ almacen, reintento: { espera: 1, ...reintento } }) };
}

// Lo que manda la pantalla: aplica los cambios sobre el estado que abrió.
function pedidoDe(estado, cambios) {
  let modelo = OV.armarModelo(estado);
  const logs = cambios.map(([nivel, clave, campo, valor]) => {
    const r = OV.aplicarCambio(modelo, { nivel, clave, campo, valor });
    modelo = r.modelo;
    return r.log;
  });
  return { cambios: logs, carga: OV.filasCarga(modelo), resultado: OV.filasResultado(null, modelo, new Set()) };
}
function altaDe(estado, datos) {
  const r = OV.agregarNuevo(OV.armarModelo(estado), { linea: 'L1', sublinea: 'S1', rubro: 'NUEVO', idRubro: '', mn: '', ...datos });
  return { nuevo: r.nuevo, carga: [r.carga], cambios: [r.log], log: r.log };
}
const cargado = (estado) => Object.fromEntries(estado.carga.map((c) => [`${c.nivel}:${c.clave}`, c.modo === 'kg' ? `${c.valor} kg` : c.valor]));
const kgDe = (estado, clave) => OV.calcular(OV.armarModelo(estado)).porClave.get(clave).kg2027;
const rechaza = (promesa, texto) => assert.rejects(promesa, (e) => {
  assert.equal(e.name, 'ErrorPedido', e.stack);
  assert.match(e.message, texto);
  return true;
});

async function levantar(t, almacen) {
  await sembrar(almacen, {
    accesos: [['ana', 'cargar'], ['beto', 'cargar'], ['fede', 'ver'], ['gabi', 'revisar']].map(([p, permiso]) => (
      { email: `${p}@example.com`, ambito: 'paso1', permiso, borrado: false })),
  });
  const app = crearServidor({
    config: { modo: 'local', ciclo: CICLO, adminInicial: '' }, almacen, registrar: () => {},
    identidad: async (req) => `${req.headers['x-prueba']}@example.com`, servicios: { metodos: METODOS },
  });
  const servidor = app.listen(0, '127.0.0.1');
  await new Promise((ok) => { servidor.once('listening', ok); });
  t.after(() => { servidor.close(); servidor.closeAllConnections(); });
  const llamar = async (persona, metodo, args = [], id = nuevoId()) => {
    const r = await fetch(`http://127.0.0.1:${servidor.address().port}/api/${metodo}`, {
      method: 'POST', body: JSON.stringify({ args, id }), headers: { 'content-type': 'application/json', 'x-ov': '1', 'x-prueba': persona },
    });
    return { status: r.status, ...(await r.json()) };
  };
  return { app, llamar };
}

// --- las cinco del plan ----------------------------------------------------------

test('dos gerentes en rubros distintos: quedan los dos cambios', async () => {
  const { paso1 } = await preparar();
  const abierto = await paso1.getEstado(ctx());
  const deAna = pedidoDe(abierto, [['rubro', A, 'valor', 0.1]]);
  const deBeto = pedidoDe(abierto, [['rubro', B, 'valor', 0.2]]);
  const [r1, r2] = await Promise.all([paso1.guardar(ctx('ana'), deAna), paso1.guardar(ctx('beto'), deBeto)]);
  assert.deepEqual([r1.conflictos, r2.conflictos], [[], []]);
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(estado), { [`rubro:${A}`]: 0.1, [`rubro:${B}`]: 0.2 });
  assert.deepEqual(estado.carga.map((c) => c.usuario).sort(), ['ana@example.com', 'beto@example.com']);
});

test('misma clave: queda el último y vuelve el conflicto', async () => {
  const { almacen, paso1 } = await preparar();
  const abierto = await paso1.getEstado(ctx());
  const pedidos = { ana: pedidoDe(abierto, [['rubro', A, 'valor', 0.1]]), beto: pedidoDe(abierto, [['rubro', A, 'valor', 0.2]]) };
  // A la vez: el segundo pierde la carrera, relee y fusiona de nuevo.
  const [r1, r2] = await Promise.all([paso1.guardar(ctx('ana'), pedidos.ana), paso1.guardar(ctx('beto'), pedidos.beto)]);
  assert.deepEqual(r1, { ok: true, filasCarga: 1, filasLog: 1, conflictos: [] });
  assert.deepEqual(r2.conflictos, [{ nivel: 'rubro', clave: A, campo: 'valor', enHoja: 0.1, esperado: null, usuario: 'ana@example.com' }]);
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { [`rubro:${A}`]: 0.2 });
  assert.equal((await almacen.versiones(CICLO)).PASO1, 2);
});

test('rubro nuevo repetido: "El rubro ya existe"', async () => {
  const { paso1 } = await preparar();
  const abierto = await paso1.getEstado(ctx());
  assert.deepEqual(await paso1.agregarRubro(ctx('ana'), altaDe(abierto, { kg: 100, mn: 5 })), { ok: true });
  await rechaza(paso1.agregarRubro(ctx('beto'), altaDe(abierto, { kg: 900 })), /^El rubro ya existe/);
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(estado), { 'rubro:NUEVO|L1|S1|NUEVO': '100 kg' });
  const { fecha, ...nuevo } = estado.nuevos[0];
  assert.match(fecha, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.deepEqual(nuevo, { clave: 'NUEVO|L1|S1|NUEVO', linea: 'L1', sublinea: 'S1', rubro: 'NUEVO', id_rubro: '', mn_est: 5, usuario: 'ana@example.com', activo: 'si' });
});

test('permiso ver: getEstado.puedeEditar=false y guardar → 403', async (t) => {
  const { almacen } = await preparar();
  const { llamar } = await levantar(t, almacen);
  const mirando = await llamar('fede', 'getEstado');
  assert.equal(mirando.status, 200);
  assert.equal(mirando.resultado.puedeEditar, false);
  assert.equal(mirando.resultado.usuario, 'fede@example.com');
  for (const metodo of ['guardar', 'agregarRubro', 'importar']) {
    const r = await llamar('fede', metodo, [pedidoDe(mirando.resultado, [['rubro', A, 'valor', 0.1]])]);
    assert.equal(r.status, 403, metodo);
    assert.equal(r.codigo, 'acceso');
  }
  for (const persona of ['ana', 'gabi']) assert.equal((await llamar(persona, 'getEstado')).resultado.puedeEditar, true, persona);
  assert.equal((await llamar('ana', 'guardar', [pedidoDe(mirando.resultado, [['rubro', A, 'valor', 0.1]])])).status, 200);
  assert.equal((await almacen.leer('paso1_cargas', { ciclo: CICLO })).length, 1);
});

test('resultado adulterado por el navegador no se guarda', async () => {
  const { almacen, paso1 } = await preparar();
  const pedido = { ...pedidoDe(await paso1.getEstado(ctx()), [['rubro', A, 'valor', 0.1]]), resultado: [['nivel', 'clave'], ['rubro', 'ADULTERADO']] };
  await paso1.guardar(ctx(), pedido);
  const { filas } = await paso1.fotoPaso1(ctx());
  assert.equal(filas.find((f) => f.clave === A).kg, 1100);
  for (const tabla of ['guardados', 'paso1_cargas', 'paso1_resultado']) {
    assert.doesNotMatch(JSON.stringify(await almacen.leer(tabla, { ciclo: CICLO })), /ADULTERADO/, tabla);
  }
});

// --- estado ----------------------------------------------------------------------

test('getEstado: los campos y tipos de siempre, con las bases del ciclo', async () => {
  const { paso1 } = await preparar();
  await paso1.guardar(ctx('ana'), pedidoDe(await paso1.getEstado(ctx()), [['general', 'GENERAL', 'valor', 0.05], ['rubro', A, 'base', 'PM 2026']]));
  const e = await paso1.getEstado(ctx('beto'));
  assert.deepEqual(Object.keys(e).sort(), ['anterior', 'anual', 'carga', 'datos', 'listas', 'me', 'nuevos', 'puedeEditar', 'usuario']);
  assert.equal(e.datos.length, DATOS.length);
  assert.equal(e.datos[0].tea5, '', 'una celda vacía es texto vacío, como en la planilla');
  assert.deepEqual(e.anterior, []);
  assert.equal(e.usuario, 'beto@example.com');
  const { fecha, ...fila } = e.carga.find((c) => c.nivel === 'rubro');
  assert.match(fecha, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.deepEqual(fila, { key: `rubro|${A}`, nivel: 'rubro', clave: A, base: 'PM 2026', modo: '', valor: '', mn_manual: '', usuario: 'ana@example.com' });
  assert.equal(kgDe(e, A), 1200 * 1.05);
});

test('sin bases activas: un mensaje claro, sin caerse', async (t) => {
  const { almacen, paso1 } = await preparar({ bases: false });
  await activar(almacen, 1, {}, { estado: 'lista' });
  const { llamar } = await levantar(t, almacen);
  const r = await llamar('ana', 'getEstado');
  assert.equal(r.status, 409);
  assert.equal(r.codigo, 'bases');
  assert.match(r.error, /Todavía no hay bases activas del Paso 1/);
  await assert.rejects(paso1.fotoPaso1(ctx()), /Todavía no hay bases activas/);
});

test('bases incompletas, ilegibles o de otro ciclo: se dice, no se muestran números', async () => {
  const casos = [
    [{ datos: [] }, {}, /datos/],
    [{}, { ciclo: '2027' }, /ciclo/],
  ];
  for (const [partes, listas, texto] of casos) {
    const { almacen, paso1 } = await preparar({ bases: false });
    await activar(almacen, 1, partes, { listas });
    await assert.rejects(paso1.getEstado(ctx()), (e) => { assert.equal(e.codigo, 'bases'); assert.match(e.message, texto); return true; });
  }
  const { almacen, paso1 } = await preparar({ bases: false });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: 3, estado: 'activa' }], bases_paso1: [{ version: 3, vista: 'PASO1', parte: 'datos', json: '[{' }] });
  await assert.rejects(paso1.getEstado(ctx()), (e) => { assert.equal(e.codigo, 'bases'); return true; });
});

test('las bases se leen una vez por versión, y al activar otra se usa la nueva', async () => {
  const { almacen } = await preparar();
  let lecturas = 0;
  const contado = { ...almacen, leer: (tabla, filtro) => { if (tabla === 'bases_paso1') lecturas += 1; return almacen.leer(tabla, filtro); } };
  const paso1 = crearPaso1({ almacen: contado });
  await Promise.all([paso1.getEstado(ctx()), paso1.getEstado(ctx())]);
  await paso1.getEstado(ctx());
  assert.equal(lecturas, 1);
  await activar(almacen, 2, { datos: DATOS.slice(0, 2) });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: 1, estado: 'lista' }] });
  assert.equal((await paso1.getEstado(ctx())).datos.length, 2);
  assert.equal(lecturas, 2);
});

test('una versión de bases que no se pudo leer se vuelve a pedir', async () => {
  const { almacen } = await preparar();
  let falla = true;
  const paso1 = crearPaso1({ almacen: { ...almacen, leer: async (tabla, filtro) => { if (tabla === 'bases_paso1' && falla) { falla = false; throw new Error('corte'); } return almacen.leer(tabla, filtro); } } });
  await assert.rejects(paso1.getEstado(ctx()), /corte/);
  assert.equal((await paso1.getEstado(ctx())).datos.length, DATOS.length);
});

test('las versiones se leen antes que las filas, y las bases quedan controladas en el guardado', async () => {
  const { almacen } = await preparar();
  const pasos = [];
  let pedido;
  const paso1 = crearPaso1({ almacen: {
    leer: async (tabla, filtro) => { pasos.push(tabla); return almacen.leer(tabla, filtro); },
    versiones: async (c) => { pasos.push('versiones'); const v = await almacen.versiones(c); pasos.push('versiones listas'); return v; },
    commit: async (p) => { pedido = p; return almacen.commit(p); },
  } });
  await paso1.guardar(ctx(), { cambios: [{ nivel: 'rubro', clave: A, campo: 'valor', anterior: null, nuevo: 0.1 }], carga: [{ nivel: 'rubro', clave: A, base: '', modo: '', valor: 0.1, mn_manual: '' }] });
  assert.deepEqual(pasos.slice(0, 2), ['versiones', 'versiones listas']);
  assert.deepEqual([pedido.versiones, pedido.solo_leidas], [{ PASO1: 0 }, { BASES: 1 }]);
});

// --- guardar ---------------------------------------------------------------------

// Dos personas con la página abierta desde antes, guardando a la vez: la segunda pierde la
// carrera, relee y fusiona de nuevo. `antes` es lo que las dos veían.
async function aLaVez(antes, deAna, deBeto) {
  const { almacen, paso1 } = await preparar();
  if (antes.length) await paso1.guardar(ctx('caro'), pedidoDe(await paso1.getEstado(ctx()), antes));
  const abierto = await paso1.getEstado(ctx());
  const de = (cambios) => pedidoDe(abierto, cambios.map((c) => ['rubro', A, ...c]));
  const [, r] = await Promise.all([paso1.guardar(ctx('ana'), de(deAna)), paso1.guardar(ctx('beto'), de(deBeto))]);
  const [fila] = (await paso1.getEstado(ctx())).carga;
  const [g] = await almacen.leer('guardados', { ciclo: CICLO, usuario: 'beto@example.com' });
  return {
    queda: fila ? [fila.base, fila.modo, fila.valor] : null, conflictos: r.conflictos.map((c) => [c.campo, c.enHoja, c.esperado, c.usuario]),
    registro: g.resumen.cambios.map((c) => [c.campo, c.anterior, c.nuevo]),
  };
}

test('mismo rubro, distinto campo: la base de una y el % de la otra quedan los dos', async () => {
  assert.deepEqual(await aLaVez([], [['base', 'PM 2026']], [['valor', 0.1]]),
    { queda: ['PM 2026', '', 0.1], conflictos: [], registro: [['valor', null, 0.1]] });
  assert.deepEqual(await aLaVez([], [['valor', 0.1]], [['base', 'PM 2026']]),
    { queda: ['PM 2026', '', 0.1], conflictos: [], registro: [['base', null, 'PM 2026']] });
});

test('kilos contra %: queda uno de los dos entero, nunca un % leído como kilos', async () => {
  const kilos = [['modo', 'kg'], ['valor', 1500]];
  assert.deepEqual(await aLaVez([['rubro', A, 'valor', 0.05]], kilos, [['valor', 0.06]]), {
    queda: ['', '', 0.06], conflictos: [['valor', 1500, 0.05, 'ana@example.com'], ['modo', 'kg', null, 'ana@example.com']],
    registro: [['modo', 'kg', null], ['valor', 1500, 0.06]],
  });
  assert.deepEqual(await aLaVez([['rubro', A, 'valor', 0.05]], [['valor', 0.06]], kilos), {
    queda: ['', 'kg', 1500], conflictos: [['valor', 0.06, 0.05, 'ana@example.com']], registro: [['modo', null, 'kg'], ['valor', 0.06, 1500]],
  });
});

test('una borra y la otra carga: borrar un campo no se lleva el de la otra', async () => {
  const antes = [['rubro', A, 'valor', 0.05]];
  assert.deepEqual(await aLaVez(antes, [['base', 'PM 2026']], [['valor', null]]),
    { queda: ['PM 2026', '', ''], conflictos: [], registro: [['valor', 0.05, null]] });
  assert.deepEqual(await aLaVez(antes, [['valor', null]], [['base', 'PM 2026']]),
    { queda: ['PM 2026', '', ''], conflictos: [], registro: [['base', null, 'PM 2026']] });
  assert.deepEqual(await aLaVez(antes, [['valor', 0.2]], [['valor', null]]),
    { queda: null, conflictos: [['valor', 0.2, 0.05, 'ana@example.com']], registro: [['valor', 0.2, null]] });
});

test('importar un rubro que ya agregó otro no le borra la base que le puso', async () => {
  const { paso1 } = await preparar();
  const alta = altaDe(await paso1.getEstado(ctx()), { kg: 100 });
  await paso1.agregarRubro(ctx('beto'), alta);
  await paso1.guardar(ctx('beto'), pedidoDe(await paso1.getEstado(ctx()), [['rubro', alta.nuevo.clave, 'mnManual', 8]]));
  const r = await paso1.importar(ctx('ana'), { cambios: alta.cambios, nuevos: [alta.nuevo], carga: alta.carga });
  assert.deepEqual(r, { ok: true, conflictos: [], nuevosOmitidos: 1 });
  assert.equal((await paso1.getEstado(ctx())).carga[0].mn_manual, 8);
});

test('borrar una carga deja una fila borrada y no toca las demás', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.guardar(ctx(), pedidoDe(await paso1.getEstado(ctx()), [['rubro', A, 'valor', 0.1], ['linea', 'L2', 'valor', 0.3]]));
  await paso1.guardar(ctx('beto'), pedidoDe(await paso1.getEstado(ctx()), [['rubro', A, 'valor', null]]));
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(estado), { 'linea:L2': 0.3 });
  assert.equal(estado.carga[0].usuario, 'ana@example.com');
  const [guardado] = (await almacen.leer('guardados', { ciclo: CICLO, usuario: 'beto@example.com' }));
  assert.deepEqual(guardado.resumen.cambios, [{ nivel: 'rubro', clave: A, campo: 'valor', anterior: 0.1, nuevo: null }]);
});

test('el registro de cambios dice lo que de verdad cambió, aunque el navegador diga otra cosa', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.guardar(ctx('ana'), {
    cambios: [{ nivel: 'rubro', clave: A, campo: 'valor', anterior: null, nuevo: 99 }],
    carga: [{ nivel: 'rubro', clave: A, base: 'PM 2026', modo: 'kg', valor: 1500, mn_manual: 7 }],
  });
  const [g] = await almacen.leer('guardados', { ciclo: CICLO, usuario: 'ana@example.com' });
  assert.equal(g.accion, 'paso1_guardar');
  assert.equal(g.clave, 'PASO1');
  assert.deepEqual(g.resumen.cambios.map((c) => [c.campo, c.anterior, c.nuevo]), [['modo', null, 'kg'], ['valor', null, 1500]],
    'la base y el margen de la fila no figuran como tocados: no se guardan');
  assert.equal((await paso1.getEstado(ctx())).carga[0].base, '');
});

test('guardar sin cambios no escribe nada', async () => {
  const { almacen, paso1 } = await preparar();
  assert.deepEqual(await paso1.guardar(ctx(), { cambios: [], carga: [] }), { ok: true, filasCarga: 0, filasLog: 0, conflictos: [] });
  assert.equal((await almacen.versiones(CICLO)).PASO1, undefined);
});

test('el mismo guardado repetido contesta lo mismo que la primera vez; con otro contenido, no lo confirma', async () => {
  const { almacen, paso1 } = await preparar();
  const abierto = await paso1.getEstado(ctx());
  await paso1.guardar(ctx('beto'), pedidoDe(abierto, [['rubro', A, 'valor', 0.5]]));
  const yo = ctx('ana');
  const pedido = pedidoDe(abierto, [['rubro', A, 'valor', 0.1]]);
  const primera = await paso1.guardar(yo, pedido);
  assert.equal(primera.conflictos.length, 1);
  assert.deepEqual(await paso1.guardar(yo, pedido), primera, 'sin conflictos con uno mismo');
  await rechaza(paso1.guardar(yo, pedidoDe(abierto, [['rubro', A, 'valor', 0.9]])), /ya se usó/);
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { [`rubro:${A}`]: 0.1 });
  assert.equal((await almacen.versiones(CICLO)).PASO1, 2);
});

test('un alta o una importación repetidas por un corte no dicen "ya existe"', async () => {
  const { paso1 } = await preparar();
  const yo = ctx();
  const alta = altaDe(await paso1.getEstado(ctx()), { kg: 10 });
  assert.deepEqual(await paso1.agregarRubro(yo, alta), { ok: true });
  assert.deepEqual(await paso1.agregarRubro(yo, alta), { ok: true });
  await rechaza(paso1.agregarRubro(ctx(), alta), /ya existe/);
  await rechaza(paso1.agregarRubro(ctx('beto', { id: yo.id }), alta), /ya existe/);
  const imp = ctx();
  const otro = altaDe(await paso1.getEstado(ctx()), { rubro: 'OTRO', kg: 20 });
  const pedido = { cambios: otro.cambios, nuevos: [otro.nuevo], carga: otro.carga };
  const primera = await paso1.importar(imp, pedido);
  assert.deepEqual(primera, { ok: true, conflictos: [], nuevosOmitidos: 0 });
  assert.deepEqual(await paso1.importar(imp, pedido), primera);
});

test('dos altas del mismo rubro a la vez: entra una sola', async () => {
  const { almacen, paso1 } = await preparar();
  const abierto = await paso1.getEstado(ctx());
  const salidas = await Promise.allSettled(['ana', 'beto'].map((p, i) => paso1.agregarRubro(ctx(p), altaDe(abierto, { kg: 10 * (i + 1) }))));
  assert.deepEqual(salidas.map((s) => s.status), ['fulfilled', 'rejected']);
  assert.match(salidas[1].reason.message, /ya existe/);
  assert.equal((await almacen.leer('paso1_nuevos', { ciclo: CICLO })).length, 1);
});

// --- importar --------------------------------------------------------------------

test('importar: cambios y rubros nuevos juntos; el que ya agregó otro se omite y se avisa', async () => {
  const { almacen, paso1 } = await preparar();
  const abierto = await paso1.getEstado(ctx());
  await paso1.agregarRubro(ctx('beto'), altaDe(abierto, { kg: 100 }));
  const n1 = altaDe(abierto, { kg: 300 }), n2 = altaDe(abierto, { rubro: 'OTRO', kg: 50 });
  const base = pedidoDe(abierto, [['rubro', D, 'valor', 0.1]]);
  const r = await paso1.importar(ctx('ana'), {
    cambios: [...base.cambios, n1.log, n2.log], nuevos: [n1.nuevo, n2.nuevo], carga: [...base.carga, ...n1.carga, ...n2.carga], resultado: [],
  });
  assert.equal(r.nuevosOmitidos, 1);
  assert.deepEqual(r.conflictos.map((c) => [c.clave, c.campo, c.enHoja, c.usuario]), [[n1.nuevo.clave, 'valor', 100, 'beto@example.com']]);
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(estado), { [`rubro:${D}`]: 0.1, [`rubro:${n1.nuevo.clave}`]: '300 kg', [`rubro:${n2.nuevo.clave}`]: '50 kg' });
  assert.equal(estado.nuevos.length, 2);
  assert.equal(estado.nuevos.find((n) => n.clave === n1.nuevo.clave).usuario, 'beto@example.com');
  const [g] = await almacen.leer('guardados', { ciclo: CICLO, usuario: 'ana@example.com' });
  assert.equal(g.accion, 'paso1_importar');
  assert.ok(g.resumen.cambios.some((c) => c.clave === n2.nuevo.clave && c.campo === 'nuevo' && c.nuevo === 50));
});

test('exportarAdmCom devuelve cuántas filas salieron y no guarda nada', async () => {
  const { almacen, paso1 } = await preparar();
  const antes = (await almacen.leer('guardados', { ciclo: CICLO })).length;
  assert.deepEqual(await paso1.exportarAdmCom(ctx(), [['Linea'], ['L1'], ['L2']]), { ok: true, filas: 2 });
  assert.deepEqual(await paso1.exportarAdmCom(ctx(), []), { ok: true, filas: 0 });
  await rechaza(paso1.exportarAdmCom(ctx(), 'no'), /lista/);
  assert.equal((await almacen.leer('guardados', { ciclo: CICLO })).length, antes);
});

// --- validación ------------------------------------------------------------------

test('lo que no sirve se rechaza con un mensaje propio y no guarda nada', async () => {
  const { almacen, paso1 } = await preparar();
  const cambio = { nivel: 'rubro', clave: A, campo: 'valor', anterior: null, nuevo: 0.1 };
  const fila = { nivel: 'rubro', clave: A, base: '', modo: '', valor: 0.1, mn_manual: '' };
  const con = (c, f) => ({ cambios: [{ ...cambio, ...c }], carga: [{ ...fila, ...c, ...f }].map(({ campo, anterior, nuevo, ...x }) => x) });
  const casos = [
    [undefined, /datos/], [null, /datos/], ['texto', /datos/], [[], /datos/],
    [{ cambios: 'x', carga: [] }, /cambios.*lista/], [{ cambios: [cambio] }, /carga.*lista/],
    [{ cambios: [null], carga: [] }, /cambio/], [{ cambios: [cambio], carga: [7] }, /carga/],
    [{ cambios: Array(5001).fill(cambio), carga: [] }, /demasiados cambios/],
    [{ cambios: [cambio], carga: Array(5001).fill(fila) }, /demasiadas filas/],
    [con({ nivel: 'total' }), /nivel/], [con({ nivel: 7 }), /nivel/], [con({ nivel: '__proto__' }), /nivel/],
    [con({ clave: 'NO|EXISTE|X' }), /no está en las bases/], [con({ clave: 'L1' }), /no está en las bases/], [con({ clave: ['L1'] }), /clave/],
    [con({ clave: SOLO_ME }), /mercado externo/], [con({ clave: E }), /discontinuado/],
    [con({ clave: 'x'.repeat(301) }), /largo/], [con({ clave: 'L1\u0001S1' }), /caracteres/],
    [con({ nivel: 'general', clave: 'OTRA' }), /general/i],
    [con({ campo: 'usuario' }), /campo/], [con({ campo: 'nuevo' }), /campo/], [con({ anterior: {} }), /anterior/],
    [con({}, { base: 'PM 2027' }), /base/], [con({}, { base: 3 }), /base/], [con({}, { modo: 'cajas' }), /modo/],
    [con({}, { valor: '0.1' }), /número/], [con({}, { valor: NaN }), /número/], [con({}, { valor: Infinity }), /número/],
    [con({}, { valor: true }), /número/], [con({}, { valor: [1] }), /número/], [con({}, { valor: 1e13 }), /grande/], [con({}, { mn_manual: '7' }), /número/],
    [con({ nivel: 'linea', clave: 'L1' }, { modo: 'kg' }), /solo.*rubro/], [con({ nivel: 'linea', clave: 'L1' }, { mn_manual: 4 }), /solo.*rubro/],
    [{ cambios: [cambio], carga: [fila, { ...fila, valor: 3 }] }, /dos veces/],
  ];
  for (const [i, [pedido, texto]] of casos.entries()) {
    await assert.rejects(paso1.guardar(ctx(), pedido), (e) => {
      assert.equal(e.name, 'ErrorPedido', `caso ${i}: ${e.stack}`);
      assert.match(e.message, texto, `caso ${i}`);
      return true;
    }, `caso ${i}`);
  }
  await rechaza(paso1.guardar(ctx('ana', { id: null }), { cambios: [cambio], carga: [fila] }), /identificador/);
  assert.equal((await almacen.leer('paso1_cargas', { ciclo: CICLO })).length, 0);
});

test('altas mal armadas: cada una con su mensaje', async () => {
  const { almacen, paso1 } = await preparar();
  const abierto = await paso1.getEstado(ctx());
  const bien = altaDe(abierto, { kg: 10 });
  const con = (mas) => ({ ...bien, nuevo: { ...bien.nuevo, ...mas } });
  const casos = [
    [{}, /rubro nuevo/], [con({ rubro: '  ' }), /obligatori/], [con({ rubro: 'A|B' }), /\|/], [con({ rubro: 'x'.repeat(101) }), /largo/],
    [con({ clave: 'L1|S1|OTRA' }), /clave/], [con({ mn_est: '5' }), /número/], [con({ id_rubro: 7 }), /ID/],
    [{ ...bien, carga: [] }, /kilos/], [{ ...bien, carga: [{ ...bien.carga[0], modo: '', valor: 0.1 }] }, /kilos/],
    [{ ...bien, cambios: [...bien.cambios, { nivel: 'rubro', clave: A, campo: 'valor', anterior: null }] }, /otro/],
  ];
  for (const [i, [pedido, texto]] of casos.entries()) {
    await assert.rejects(paso1.agregarRubro(ctx(), pedido), (e) => { assert.equal(e.name, 'ErrorPedido', `caso ${i}: ${e.stack}`); assert.match(e.message, texto, `caso ${i}`); return true; }, `caso ${i}`);
  }
  await rechaza(paso1.importar(ctx(), { cambios: bien.cambios, carga: bien.carga, nuevos: [bien.nuevo, bien.nuevo] }), /dos veces/);
  await rechaza(paso1.importar(ctx(), { cambios: [], carga: [], nuevos: Array(501).fill(bien.nuevo) }), /demasiados rubros/);
  assert.equal((await almacen.leer('paso1_nuevos', { ciclo: CICLO })).length, 0);
});

test('una fila que nadie tocó no frena el guardado, aunque su clave ya no exista', async () => {
  const { almacen, paso1 } = await preparar();
  await sembrar(almacen, { paso1_cargas: [{ nivel: 'rubro', clave: 'L9|S9|YA NO ESTA', base: 'PM 2026', valor: 0.4 }] }, { PASO1: 1 });
  const estado = await paso1.getEstado(ctx());
  await paso1.guardar(ctx(), pedidoDe(estado, [['rubro', A, 'valor', 0.1]]));
  const despues = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(despues), { [`rubro:${A}`]: 0.1, 'rubro:L9|S9|YA NO ESTA': 0.4 });
  assert.equal(despues.carga.find((c) => c.valor === 0.4).usuario, 'semilla@example.com');
});

// --- equivalencias ---------------------------------------------------------------

const RENOMBRADAS = [
  rubro('L3|T1|A', 1, { est_2026: 1000 }), rubro('L3|T1|B', 2, { est_2026: 500 }), rubro('L1|S2|C', 3, { est_2026: 30 }), rubro('L2|S3|DD', 4, { est_2026: 200 }),
];

// La misma versión 1, armada con esas reglas.
async function conReglas(almacen, ...filas) {
  await sembrar(almacen, { bases_paso1: [{ version: 1, vista: 'PASO1', parte: 'equivalencias', json: JSON.stringify(reglas(...filas).equivalencias) }] });
}

test('equivalencias: la referencia sola no muda nada hasta que haya bases armadas con ella', async () => {
  const { almacen, paso1 } = await preparar();
  await sembrar(almacen, {
    paso1_cargas: [{ nivel: 'rubro', clave: 'L0|S0|VIEJO', valor: 0.7 }],
    referencias: [{ nombre: 'equivalencias', version: 1, fila: 1, datos: { tipo: 'rubro', desde: 'L0|S0|VIEJO', hasta: A } }],
  }, { PASO1: 1 });
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { 'rubro:L0|S0|VIEJO': 0.7 });
});

test('equivalencias: la carga vieja se lee con la clave nueva en rubro, sublínea y línea', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.guardar(ctx('ana'), pedidoDe(await paso1.getEstado(ctx()), [
    ['rubro', A, 'valor', 0.1], ['sublinea', 'L1|S1', 'valor', 0.2], ['rubro', D, 'valor', 0.3], ['linea', 'L2', 'valor', 0.4]]));
  // rubro (cadena D → D2 → DD), sublínea y línea
  await activar(almacen, 2, {
    datos: [...RENOMBRADAS.slice(0, 3), rubro('L4|S3|Z', 5, { est_2026: 1 }), RENOMBRADAS[3]],
    ...reglas(['prefijo', 'L1|S1', 'L3|T1'], ['rubro', D, 'L2|S3|D2'], ['rubro', 'L2|S3|D2', 'L2|S3|DD'], ['prefijo', 'L2', 'L4']),
  });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: 1, estado: 'lista' }] });
  const estado = await paso1.getEstado(ctx());
  // L2 todavía existe por DD: su carga no se muda. DD → prefijo L2 → L4|S3|DD, que no existe.
  assert.deepEqual(cargado(estado), { 'rubro:L3|T1|A': 0.1, 'sublinea:L3|T1': 0.2, 'linea:L2': 0.4, [`rubro:${D}`]: 0.3 });
  assert.equal(estado.carga.find((c) => c.clave === 'L3|T1|A').usuario, 'ana@example.com');
});

test('equivalencias: lo más específico manda, y se siguen las cadenas', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.guardar(ctx('ana'), pedidoDe(await paso1.getEstado(ctx()), [['rubro', A, 'valor', 0.1], ['rubro', B, 'valor', 0.2], ['linea', 'L1', 'valor', 0.3]]));
  await activar(almacen, 2, {
    datos: [rubro('L6|S1|B', 1, {}), rubro('L7|S7|A7', 2, {})], ...reglas(['prefijo', 'L1', 'L5'], ['prefijo', 'L5', 'L6'], ['rubro', A, 'L7|S7|A7']),
  });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: 1, estado: 'lista' }] });
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { 'rubro:L7|S7|A7': 0.1, 'rubro:L6|S1|B': 0.2, 'linea:L6': 0.3 });
});

test('equivalencias: si la clave nueva ya tiene carga propia, no se pisa', async () => {
  const { almacen, paso1 } = await preparar();
  await sembrar(almacen, { paso1_cargas: [{ nivel: 'rubro', clave: 'L0|S0|VIEJO', valor: 0.7 }, { nivel: 'rubro', clave: A, valor: 0.1 }] }, { PASO1: 1 });
  await conReglas(almacen, ['rubro', 'L0|S0|VIEJO', A]);
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { [`rubro:${A}`]: 0.1, 'rubro:L0|S0|VIEJO': 0.7 });
});

test('equivalencias: al cambiar o borrar una carga traducida, la vieja no vuelve', async () => {
  const { almacen, paso1 } = await preparar();
  await sembrar(almacen, { paso1_cargas: [{ nivel: 'rubro', clave: 'L0|S0|VIEJO', valor: 0.7 }] }, { PASO1: 1 });
  await conReglas(almacen, ['rubro', 'L0|S0|VIEJO', A]);
  let estado = await paso1.getEstado(ctx());
  const r = await paso1.guardar(ctx('ana'), pedidoDe(estado, [['rubro', A, 'valor', 0.2]]));
  assert.deepEqual(r.conflictos, []);
  estado = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(estado), { [`rubro:${A}`]: 0.2 });
  await paso1.guardar(ctx('ana'), pedidoDe(estado, [['rubro', A, 'valor', null]]));
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), {});
  const [primero] = (await almacen.leer('guardados', { ciclo: CICLO, usuario: 'ana@example.com' }));
  assert.deepEqual(primero.resumen.cambios, [
    { nivel: 'rubro', clave: A, campo: 'clave', anterior: 'L0|S0|VIEJO', nuevo: A }, { nivel: 'rubro', clave: A, campo: 'valor', anterior: 0.7, nuevo: 0.2 }]);
});

test('equivalencias mal cargadas o en círculo: la carga queda como está', async () => {
  const { almacen, paso1 } = await preparar();
  await sembrar(almacen, { paso1_cargas: [{ nivel: 'rubro', clave: 'L0|S0|VIEJO', valor: 0.7 }] }, { PASO1: 1 });
  await conReglas(almacen, ['rubro', 'L0|S0|VIEJO', 'L0|S0|OTRO'], ['rubro', 'L0|S0|OTRO', 'L0|S0|VIEJO'], ['rubro', 'L0', A], ['otro', 'x', 'y'], [null, 3, {}]);
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { 'rubro:L0|S0|VIEJO': 0.7 });
});

// --- rubros agregados a mano cuando cambian las bases ------------------------------

const totalDe = (estado) => OV.calcular(OV.armarModelo(estado)).filas.find((f) => f.nivel === 'total').kg2027;
const kilosDe = (filas) => Object.fromEntries(filas.map((f) => [f.clave, Math.round(f.kg * 100) / 100]));
const NUEVO = 'NUEVO|L1|S1|NUEVO';

// Bases nuevas con las claves cambiadas por `mudar`, y con otros rubros si hace falta.
async function rebautizar(almacen, version, mudar, filasDeReglas, sumar = []) {
  const datos = DATOS.map((d) => ({ ...d, ...Object.fromEntries(['clave', 'linea', 'sublinea', 'rubro'].map((c, i) => [c, i ? mudar(d.clave).split('|')[i - 1] : mudar(d.clave)])) }));
  await activar(almacen, version, { datos: [...datos, ...sumar], ...reglas(...filasDeReglas) });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: version - 1, estado: 'lista' }] });
}

test('un rubro agregado a mano no frena la mudanza de la carga de su línea o sublínea', async () => {
  const casos = {
    'línea': [['linea', 'L1'], (c) => c.replace(/^L1\|/, 'L9|'), [['prefijo', 'L1', 'L9']], ['L9', 'S1'], 'L9'],
    'línea en cadena': [['linea', 'L1'], (c) => c.replace(/^L1\|/, 'L9|'), [['prefijo', 'L1', 'L5'], ['prefijo', 'L5', 'L9']], ['L9', 'S1'], 'L9'],
    'sublínea': [['sublinea', 'L1|S1'], (c) => c.replace(/^L1\|S1\|/, 'L1|T1|'), [['prefijo', 'L1|S1', 'L1|T1']], ['L1', 'T1'], 'L1|T1'],
    'sublínea a otra línea, en cadena': [['sublinea', 'L1|S1'], (c) => c.replace(/^L1\|S1\|/, 'L9|T1|'),
      [['prefijo', 'L1|S1', 'L1|S5'], ['prefijo', 'L1|S5', 'L9|T1']], ['L9', 'T1'], 'L9|T1'],
    'sublínea con la regla de su línea': [['sublinea', 'L1|S1'], (c) => c.replace(/^L1\|/, 'L9|'), [['prefijo', 'L1', 'L9']], ['L9', 'S1'], 'L9|S1'],
  };
  for (const [que, [[nivel, clave], mudar, filasDeReglas, lugar, claveNueva]] of Object.entries(casos)) {
    const { almacen, paso1 } = await preparar();
    await paso1.agregarRubro(ctx(), altaDe(await paso1.getEstado(ctx()), { kg: 10 }));
    await paso1.guardar(ctx(), pedidoDe(await paso1.getEstado(ctx()), [[nivel, clave, 'valor', 0.2]]));
    const antes = await paso1.getEstado(ctx());
    const foto = await paso1.fotoPaso1(ctx());
    await rebautizar(almacen, 2, mudar, filasDeReglas);

    const despues = await paso1.getEstado(ctx());
    assert.equal(totalDe(despues), totalDe(antes), que);
    assert.deepEqual(cargado(despues), { [`${nivel}:${claveNueva}`]: 0.2, [`rubro:${NUEVO}`]: '10 kg' }, que);
    const [n] = despues.nuevos;
    assert.deepEqual([n.clave, n.linea, n.sublinea], [NUEVO, ...lugar], `${que}: se muda de lugar, no de clave`);
    const esperado = Object.fromEntries(Object.entries(kilosDe(foto.filas)).map(([c, kg]) => [c === NUEVO ? c : mudar(c), kg]));
    assert.equal(esperado[mudar(A)], 1200);
    assert.deepEqual(kilosDe((await paso1.fotoPaso1(ctx())).filas), esperado, que);
    assert.deepEqual(despues.anterior.filter((a) => a.clave === NUEVO).map((a) => [a.linea, a.sublinea]), [lugar], que);
    assert.equal((await almacen.leer('paso1_nuevos', { ciclo: CICLO }))[0].linea, 'L1', 'lo guardado no se reescribe');
  }
});

test('la carga de una sublínea que solo tiene rubros agregados a mano acompaña a su línea', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.agregarRubro(ctx(), altaDe(await paso1.getEstado(ctx()), { sublinea: 'S77', kg: 10 }));
  await paso1.guardar(ctx(), pedidoDe(await paso1.getEstado(ctx()), [['sublinea', 'L1|S77', 'valor', 0.2]]));
  // Con la línea en las bases, una regla vieja que la nombra no la mueve.
  await rebautizar(almacen, 2, (c) => c, [['prefijo', 'L1', 'L9']], [rubro('L9|S1|Z', 6, {})]);
  assert.equal((await paso1.getEstado(ctx())).nuevos[0].linea, 'L1');
  assert.ok('sublinea:L1|S77' in cargado(await paso1.getEstado(ctx())));
  await rebautizar(almacen, 3, (c) => c.replace(/^L1\|/, 'L9|'), [['prefijo', 'L1', 'L9']]);
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(estado), { 'sublinea:L9|S77': 0.2, 'rubro:NUEVO|L1|S77|NUEVO': '10 kg' });
  assert.equal(OV.armarModelo(estado).indice.has('L1'), false);
});

test('un rubro que ya está en las bases no se agrega a mano, tampoco por su nombre viejo', async () => {
  const { almacen, paso1 } = await preparar();
  const abierto = await paso1.getEstado(ctx());
  const deBases = altaDe(abierto, { rubro: 'A', kg: 100 });
  await rechaza(paso1.agregarRubro(ctx(), deBases), /^El rubro ya existe/);
  await assert.rejects(paso1.importar(ctx(), { cambios: deBases.cambios, nuevos: [deBases.nuevo], carga: deBases.carga }), (e) => {
    assert.match(e.message, /El rubro ya existe/);
    assert.deepEqual(e.claves, [{ nivel: 'rubro', clave: 'NUEVO|L1|S1|A' }]);
    return true;
  });
  await rebautizar(almacen, 2, (c) => (c === A ? 'L1|S1|AA' : c), [['rubro', A, 'L1|S1|AA']]);
  await rechaza(paso1.agregarRubro(ctx(), deBases), /^El rubro ya existe/);
  assert.equal((await almacen.leer('paso1_nuevos', { ciclo: CICLO })).length, 0);
  // Lo que se vende solo afuera no lleva objetivo: el del mercado interno se agrega a mano.
  await paso1.agregarRubro(ctx(), altaDe(abierto, { linea: 'L2', sublinea: 'S9', rubro: 'X', kg: 5 }));
});

test('un rubro ya agregado a mano se reconoce aunque su línea haya cambiado de nombre', async () => {
  const { almacen, paso1 } = await preparar();
  const alta = altaDe(await paso1.getEstado(ctx()), { kg: 100 });
  await paso1.agregarRubro(ctx('beto'), alta);
  await rebautizar(almacen, 2, (c) => c.replace(/^L1\|/, 'L9|'), [['prefijo', 'L1', 'L9']]);
  const deNuevo = altaDe(await paso1.getEstado(ctx()), { linea: 'L9', kg: 300 });
  await rechaza(paso1.agregarRubro(ctx(), deNuevo), /^El rubro ya existe/);
  const r = await paso1.importar(ctx('ana'), { cambios: deNuevo.cambios, nuevos: [deNuevo.nuevo], carga: deNuevo.carga });
  assert.equal(r.nuevosOmitidos, 1);
  assert.deepEqual(r.conflictos.map((c) => [c.clave, c.enHoja]), [[NUEVO, 100]]);
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { [`rubro:${NUEVO}`]: '300 kg' });
});

test('un rubro agregado a mano que después aparece en las bases: cuenta uno solo y con su carga', async () => {
  const enBases = (nombre, mas) => rubro(`L1|S1|${nombre}`, 6, { est_2026: 40, pm_2026: 40, ...mas });
  for (const [que, fila, filasDeReglas] of [
    ['mismo nombre', enBases('NUEVO'), []],
    ['con otro nombre', enBases('NUEVO2'), [['rubro', 'L1|S1|NUEVO', 'L1|S1|NUEVO2']]],
  ]) {
    const { almacen, paso1 } = await preparar();
    await paso1.agregarRubro(ctx('beto'), altaDe(await paso1.getEstado(ctx()), { kg: 100 }));
    const antes = await paso1.getEstado(ctx());
    await paso1.fotoPaso1(ctx());
    await rebautizar(almacen, 2, (c) => c, filasDeReglas, [fila]);
    let estado = await paso1.getEstado(ctx());
    assert.equal(totalDe(estado), totalDe(antes), que);
    assert.deepEqual(cargado(estado), { [`rubro:${fila.clave}`]: '100 kg' }, que);
    assert.equal(estado.carga[0].usuario, 'beto@example.com');
    assert.deepEqual(estado.nuevos, []);
    assert.equal((await almacen.leer('paso1_nuevos', { ciclo: CICLO })).length, 1);
    // Estaba en la foto anterior con la clave de los agregados: no es un producto a lanzar.
    const kg = kilosDe((await paso1.fotoPaso1(ctx())).filas);
    assert.equal(kg[fila.clave], 100, que);
    assert.equal(NUEVO in kg, false);
    // Una página abierta de antes sigue nombrando la clave vieja.
    const r = await paso1.guardar(ctx('ana'), pedidoDe(antes, [['rubro', NUEVO, 'valor', 120]]));
    assert.deepEqual(r.conflictos, []);
    estado = await paso1.getEstado(ctx());
    assert.deepEqual(cargado(estado), { [`rubro:${fila.clave}`]: '120 kg' });
    await paso1.guardar(ctx('ana'), pedidoDe(estado, [['rubro', fila.clave, 'valor', null], ['rubro', fila.clave, 'modo', null]]));
    assert.deepEqual(cargado(await paso1.getEstado(ctx())), {}, 'al borrarla no vuelve la vieja');
  }
});

test('si el de las bases ya tiene carga propia, vale esa y la del agregado queda a la vista', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.agregarRubro(ctx('beto'), altaDe(await paso1.getEstado(ctx()), { kg: 100 }));
  const clave = 'L1|S1|NUEVO';
  await sembrar(almacen, { paso1_cargas: [{ nivel: 'rubro', clave, valor: 0.5 }] }, { PASO1: 1 });
  await rebautizar(almacen, 2, (c) => c, [], [rubro(clave, 6, { est_2026: 40 })]);
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(estado), { [`rubro:${clave}`]: 0.5, [`rubro:${NUEVO}`]: '100 kg' });
  assert.equal(totalDe(estado), 1000 + 500 + 120 + 200 + 60);
});

test('un agregado a mano que en las bases figura discontinuado sigue contando', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.agregarRubro(ctx(), altaDe(await paso1.getEstado(ctx()), { kg: 100 }));
  const antes = totalDe(await paso1.getEstado(ctx()));
  await rebautizar(almacen, 2, (c) => c, [], [rubro('L1|S1|NUEVO', 6, { estado: 'disc' })]);
  assert.equal(totalDe(await paso1.getEstado(ctx())), antes);
});

const RELANZADO = `NUEVO|${E}`;
const lanzarDe = (estado) => [...OV.clavesLanzar(OV.armarModelo(estado), estado.anterior)];
const relanzar = (estado, mas) => altaDe(estado, { linea: 'L2', sublinea: 'S3', rubro: 'E', kg: 100, ...mas });
// Bases en las que `clave` cambia de estado y de datos.
async function cambiarRubro(almacen, version, clave, mas) {
  await activar(almacen, version, { datos: DATOS.map((d) => (d.clave === clave ? { ...d, ...mas } : d)) });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: version - 1, estado: 'lista' }] });
}

test('un rubro discontinuado se relanza agregándolo a mano, solo o importado; los kilos cuentan una vez', async () => {
  for (const metodo of ['agregarRubro', 'importar']) {
    const { almacen, paso1 } = await preparar();
    // Una carga de cuando se vendía: si quedara, al volver a las bases le ganaría a la del relanzamiento.
    await sembrar(almacen, { paso1_cargas: [{ nivel: 'rubro', clave: E, base: 'PM 2026', valor: 0.1 }] }, { PASO1: 1 });
    const antes = await paso1.getEstado(ctx());
    const alta = relanzar(antes);
    await paso1[metodo](ctx('ana'), metodo === 'importar' ? { cambios: alta.cambios, nuevos: [alta.nuevo], carga: alta.carga } : alta);
    const con = await paso1.getEstado(ctx());
    assert.equal(totalDe(con), totalDe(antes) + 100, metodo);
    assert.deepEqual(cargado(con), { [`rubro:${RELANZADO}`]: '100 kg' }, metodo);
    const [g] = await almacen.leer('guardados', { ciclo: CICLO, usuario: 'ana@example.com' });
    assert.deepEqual(g.resumen.cambios.filter((c) => c.clave === E).map((c) => [c.campo, c.anterior, c.nuevo]), [['base', 'PM 2026', null], ['valor', 0.1, null]]);
    await rechaza(paso1.agregarRubro(ctx('beto'), alta), /^El rubro ya existe/);

    await cambiarRubro(almacen, 2, E, { estado: 'activo', est_2026: 40, pm_2026: 40 });
    const activo = await paso1.getEstado(ctx());
    assert.equal(totalDe(activo), totalDe(con), `${metodo}: al volver a las bases no se pierde ni se duplica`);
    assert.deepEqual(cargado(activo), { [`rubro:${E}`]: '100 kg' });
    assert.deepEqual(activo.nuevos, []);
    await rechaza(paso1.agregarRubro(ctx('beto'), alta), /^El rubro ya existe/);
  }
});

test('si el discontinuado hoy se vende con otro nombre, no se relanza: ya existe', async () => {
  const { almacen, paso1 } = await preparar();
  await conReglas(almacen, ['rubro', E, D]);
  const alta = relanzar(await paso1.getEstado(ctx()));
  await rechaza(paso1.agregarRubro(ctx(), alta), /^El rubro ya existe/);
});

test('un relanzamiento es un producto a lanzar hasta que entra en una foto, también si antes vuelve a las bases', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.fotoPaso1(ctx()); // acá figura discontinuado, en cero
  await paso1.agregarRubro(ctx(), relanzar(await paso1.getEstado(ctx())));
  assert.deepEqual(lanzarDe(await paso1.getEstado(ctx())), [RELANZADO]);
  assert.equal(RELANZADO in kilosDe((await paso1.fotoPaso1(ctx())).filas), false);
  await cambiarRubro(almacen, 2, E, { estado: 'activo', est_2026: 40, pm_2026: 40 });
  assert.deepEqual(lanzarDe(await paso1.getEstado(ctx())), [E], 'volver a las bases no lo mete solo en el OV oficial');
  assert.equal(E in kilosDe((await paso1.fotoPaso1(ctx())).filas), false);
  assert.equal(kilosDe((await paso1.fotoPaso1(ctx(), { incluirLanzar: true })).filas)[E], 100);
  assert.deepEqual(lanzarDe(await paso1.getEstado(ctx())), []);
});

test('un relanzamiento que ya entró en la foto sigue adentro cuando vuelve a las bases', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.agregarRubro(ctx(), relanzar(await paso1.getEstado(ctx())));
  const foto = kilosDe((await paso1.fotoPaso1(ctx())).filas);
  assert.deepEqual([foto[RELANZADO], foto[E]], [100, 0]);
  await cambiarRubro(almacen, 2, E, { estado: 'activo', est_2026: 40, pm_2026: 40 });
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(lanzarDe(estado), []);
  assert.deepEqual(estado.anterior.filter((a) => a.rubro === 'E').map((a) => [a.clave, a.kg_2027]), [[E, 100]], 'una sola fila en el Comparativo');
  const { kg } = OV.comparativo(OV.armarModelo(estado), estado.anterior).get(E);
  assert.deepEqual([kg.ant, kg.act], [100, 100]);
  assert.equal(kilosDe((await paso1.fotoPaso1(ctx())).filas)[E], 100);
});

test('si el rubro tenía OV en la foto, relanzarlo no lo vuelve un producto a lanzar', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.fotoPaso1(ctx());
  await cambiarRubro(almacen, 2, D, { estado: 'disc', est_2026: 0, pm_2026: 0, pm_2026_resto: 0, real_2026_ytd: 0 });
  await paso1.agregarRubro(ctx(), relanzar(await paso1.getEstado(ctx()), { rubro: 'D', kg: 80 }));
  let estado = await paso1.getEstado(ctx());
  assert.equal(lanzarDe(estado).includes(`NUEVO|${D}`), false);
  assert.deepEqual(estado.anterior.filter((a) => a.rubro === 'D').map((a) => [a.clave, a.kg_2027]), [[`NUEVO|${D}`, 200]]);
  await cambiarRubro(almacen, 3, D, {});
  estado = await paso1.getEstado(ctx());
  assert.deepEqual(lanzarDe(estado), []);
  assert.deepEqual(estado.anterior.filter((a) => a.rubro === 'D').map((a) => [a.clave, a.kg_2027]), [[D, 200]]);
  assert.equal(kilosDe((await paso1.fotoPaso1(ctx())).filas)[D], 80);
});

// --- páginas abiertas con bases viejas ---------------------------------------------

test('una página abierta antes de activar bases: sus claves se traducen y entra todo', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.guardar(ctx('beto'), pedidoDe(await paso1.getEstado(ctx()), [['rubro', B, 'valor', 0.05]]));
  const vieja = await paso1.getEstado(ctx());
  await rebautizar(almacen, 2, (c) => c.replace(/^L1\|/, 'L9|'), [['prefijo', 'L1', 'L9']]);
  const base = pedidoDe(vieja, [['rubro', A, 'valor', 0.1], ['rubro', B, 'valor', null], ['linea', 'L1', 'valor', 0.3], ['rubro', D, 'valor', 0.4]]);
  const n = altaDe(vieja, { kg: 50 });
  const r = await paso1.importar(ctx('ana'), { cambios: [...base.cambios, n.log], nuevos: [n.nuevo], carga: [...base.carga, ...n.carga] });
  assert.deepEqual(r, { ok: true, conflictos: [], nuevosOmitidos: 0 });
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(estado), { 'rubro:L9|S1|A': 0.1, 'linea:L9': 0.3, [`rubro:${D}`]: 0.4, 'rubro:NUEVO|L9|S1|NUEVO': '50 kg' });
  assert.deepEqual([estado.nuevos[0].clave, estado.nuevos[0].linea], ['NUEVO|L9|S1|NUEVO', 'L9']);
});

test('si una clave no existe más, el error trae cuáles y no se guarda nada; sin ellas entra el resto', async (t) => {
  const { almacen, paso1 } = await preparar();
  const { llamar } = await levantar(t, almacen);
  const vieja = await paso1.getEstado(ctx());
  await activar(almacen, 2, { datos: DATOS.filter((d) => ![B, D].includes(d.clave)).map((d) => (d.clave === C ? { ...d, estado: 'disc' } : d)) });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: 1, estado: 'lista' }] });
  const cambios = [['rubro', A, 'valor', 0.1], ['rubro', B, 'valor', 0.2], ['rubro', C, 'valor', 0.3], ['rubro', D, 'valor', 0.4], ['rubro', D, 'base', 'PM 2026']];
  const r = await llamar('ana', 'guardar', [pedidoDe(vieja, cambios)]);
  assert.equal(r.status, 400);
  assert.equal(r.codigo, 'pedido');
  assert.deepEqual(r.claves, [B, C, D].map((clave) => ({ nivel: 'rubro', clave })));
  assert.match(r.error, /no están en las bases de hoy/);
  assert.match(r.error, /No se guardó nada/);
  assert.doesNotMatch(r.error, /Recargá/);
  assert.equal((await almacen.leer('paso1_cargas', { ciclo: CICLO })).length, 0);
  assert.equal((await llamar('ana', 'guardar', [pedidoDe(vieja, cambios.slice(0, 1))])).status, 200);
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { [`rubro:${A}`]: 0.1 });
});

test('dos claves de una página vieja que hoy son el mismo rubro: se avisa, no se elige una', async () => {
  const { almacen, paso1 } = await preparar();
  const vieja = await paso1.getEstado(ctx());
  await activar(almacen, 2, { datos: DATOS.filter((d) => d.clave !== B), ...reglas(['rubro', B, A]) });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: 1, estado: 'lista' }] });
  await assert.rejects(paso1.guardar(ctx(), pedidoDe(vieja, [['rubro', A, 'valor', 0.1], ['rubro', B, 'valor', 0.2]])), (e) => {
    assert.match(e.message, /mismo rubro/);
    assert.deepEqual(e.claves, [{ nivel: 'rubro', clave: A }, { nivel: 'rubro', clave: B }]);
    return true;
  });
  assert.equal((await almacen.leer('paso1_cargas', { ciclo: CICLO })).length, 0);
});

test('borrar una carga que quedó sin lugar borra esa, no la del rubro que la reemplazó', async () => {
  const { almacen, paso1 } = await preparar();
  await sembrar(almacen, { paso1_cargas: [{ nivel: 'rubro', clave: 'L0|S0|VIEJO', valor: 0.7 }, { nivel: 'rubro', clave: A, valor: 0.1 }] }, { PASO1: 1 });
  await conReglas(almacen, ['rubro', 'L0|S0|VIEJO', A]);
  await paso1.guardar(ctx(), { cambios: [{ nivel: 'rubro', clave: 'L0|S0|VIEJO', campo: 'valor', anterior: 0.7 }], carga: [] });
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { [`rubro:${A}`]: 0.1 });
});

// --- registro y autoría --------------------------------------------------------------

test('cada carga vieja que se da de baja queda en el registro, con lo que decía', async () => {
  const { almacen, paso1 } = await preparar();
  await sembrar(almacen, {
    paso1_cargas: [{ nivel: 'rubro', clave: 'L0|S0|VIEJO', base: 'PM 2026', valor: 0.7 }, { nivel: 'rubro', clave: 'L0|S0|OTRO', modo: 'kg', valor: 90 }, { nivel: 'rubro', clave: A, valor: 0.1 }],
  }, { PASO1: 1 });
  await conReglas(almacen, ['rubro', 'L0|S0|VIEJO', A], ['rubro', 'L0|S0|OTRO', A]);
  await paso1.guardar(ctx('ana'), pedidoDe(await paso1.getEstado(ctx()), [['rubro', A, 'valor', 0.2]]));
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), { [`rubro:${A}`]: 0.2 });
  const [g] = await almacen.leer('guardados', { ciclo: CICLO, usuario: 'ana@example.com' });
  const orden = (x) => x.map((c) => JSON.stringify([c.clave, c.campo, c.anterior, c.nuevo])).sort();
  assert.deepEqual(orden(g.resumen.cambios), orden([
    { clave: A, campo: 'valor', anterior: 0.1, nuevo: 0.2 },
    { clave: A, campo: 'clave', anterior: 'L0|S0|VIEJO', nuevo: A }, { clave: A, campo: 'clave', anterior: 'L0|S0|OTRO', nuevo: A },
    { clave: 'L0|S0|VIEJO', campo: 'base', anterior: 'PM 2026', nuevo: null }, { clave: 'L0|S0|VIEJO', campo: 'valor', anterior: 0.7, nuevo: null },
    { clave: 'L0|S0|OTRO', campo: 'modo', anterior: 'kg', nuevo: null }, { clave: 'L0|S0|OTRO', campo: 'valor', anterior: 90, nuevo: null },
  ]));
});

test('guardar lo mismo no escribe la carga, salvo que haya que pasarla a su clave nueva', async () => {
  const { almacen, paso1 } = await preparar();
  await sembrar(almacen, { paso1_cargas: [{ nivel: 'rubro', clave: 'L0|S0|VIEJO', valor: 0.7 }, { nivel: 'rubro', clave: D, valor: 0.1 }] }, { PASO1: 1 });
  await conReglas(almacen, ['rubro', 'L0|S0|VIEJO', A]);
  const igual = (clave, valor) => ({ cambios: [{ nivel: 'rubro', clave, campo: 'valor', anterior: valor }], carga: [{ nivel: 'rubro', clave, base: '', modo: '', valor, mn_manual: '' }] });
  await paso1.guardar(ctx('ana'), igual(D, 0.1));
  await paso1.guardar(ctx('ana'), igual(A, 0.7));
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(estado.carga.map((c) => [c.clave, c.valor, c.usuario]), [[A, 0.7, 'ana@example.com'], [D, 0.1, 'semilla@example.com']]);
});

test('importar un rubro que ya agregó otro, con los mismos kilos, no cambia de quién es', async () => {
  const { almacen, paso1 } = await preparar();
  const alta = altaDe(await paso1.getEstado(ctx()), { kg: 100 });
  await paso1.agregarRubro(ctx('beto'), alta);
  const filas = (await almacen.leer('paso1_cargas', { ciclo: CICLO })).length;
  await paso1.importar(ctx('ana'), { cambios: alta.cambios, nuevos: [alta.nuevo], carga: alta.carga });
  assert.equal((await paso1.getEstado(ctx())).carga[0].usuario, 'beto@example.com');
  assert.equal((await almacen.leer('paso1_cargas', { ciclo: CICLO })).length, filas);
  const [g] = await almacen.leer('guardados', { ciclo: CICLO, usuario: 'ana@example.com' });
  assert.deepEqual(g.resumen.cambios, []);
});

// --- fotos y versión anterior ----------------------------------------------------

test('fotoPaso1: el OV oficial sale de las bases, la carga y los rubros nuevos, sin los productos a lanzar', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.guardar(ctx(), pedidoDe(await paso1.getEstado(ctx()), [['general', 'GENERAL', 'valor', 0.1], ['rubro', B, 'modo', 'kg'], ['rubro', B, 'valor', 450]]));
  const uno = ctx();
  const primera = await paso1.fotoPaso1(uno);
  const deFoto = (f) => Object.fromEntries(f.filas.map((x) => [x.clave, Math.round(x.kg)]));
  assert.deepEqual(deFoto(primera), { [A]: 1100, [B]: 450, [C]: 132, [D]: 220, [E]: 0 }, 'sin versión anterior no hay productos a lanzar');
  assert.deepEqual(await paso1.fotoPaso1(uno), primera, 'repetida con el mismo id, es la misma foto');
  await paso1.agregarRubro(ctx(), altaDe(await paso1.getEstado(ctx()), { kg: 77 }));
  const segunda = await paso1.fotoPaso1(ctx());
  assert.notEqual(segunda.foto, primera.foto);
  assert.deepEqual(deFoto(segunda), deFoto(primera), 'el rubro nuevo no estaba: es un producto a lanzar');
  // Coincide con filasResultado, que es de donde sale la hoja Resultado.
  const estado = await paso1.getEstado(ctx());
  const modelo = OV.armarModelo(estado);
  const [cab, ...filas] = OV.filasResultado(null, modelo, OV.clavesLanzar(modelo, estado.anterior));
  const oficial = filas.filter((f) => f[0] === 'rubro').map((f) => [f[cab.indexOf('clave')], f[cab.indexOf('kg_2027')]]);
  assert.deepEqual(Object.fromEntries(oficial), Object.fromEntries(segunda.filas.map((f) => [f.clave, f.kg])));
  assert.equal((await almacen.leer('paso1_resultado', { ciclo: CICLO })).length, 10);
});

test('fotoPaso1 con incluirLanzar: los productos a lanzar entran y dejan de serlo', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.fotoPaso1(ctx());
  await paso1.agregarRubro(ctx(), altaDe(await paso1.getEstado(ctx()), { kg: 77 }));
  const clave = 'NUEVO|L1|S1|NUEVO';
  const kg = (f) => f.filas.find((x) => x.clave === clave)?.kg;
  assert.equal(kg(await paso1.fotoPaso1(ctx())), undefined);
  assert.equal(kg(await paso1.fotoPaso1(ctx(), { incluirLanzar: false })), undefined);
  const yo = ctx('caro');
  const foto = await paso1.fotoPaso1(yo, { incluirLanzar: true });
  assert.equal(kg(foto), 77);
  const [g] = await almacen.leer('guardados', { ciclo: CICLO, usuario: 'caro@example.com' });
  assert.deepEqual([g.resumen.excluidos, g.resumen.incluidos], [[], [clave]]);
  await rechaza(paso1.fotoPaso1(yo), /ya se usó/); // no es la misma foto
  const e = await paso1.getEstado(ctx());
  assert.deepEqual([...OV.clavesLanzar(OV.armarModelo(e), e.anterior)], []);
  assert.equal(kg(await paso1.fotoPaso1(ctx())), 77, 'desde ahí entra siempre');
});

test('anterior: la última foto, con el PM de los meses que cerraron desde entonces', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.guardar(ctx(), pedidoDe(await paso1.getEstado(ctx()), [['rubro', A, 'valor', 0.1]]));
  await paso1.fotoPaso1(ctx());
  const igual = await paso1.getEstado(ctx());
  assert.deepEqual(Object.keys(igual.anterior[0]), OV.COLS_ANTERIOR);
  assert.deepEqual(igual.anterior.find((a) => a.clave === A), {
    clave: A, linea: 'L1', sublinea: 'S1', rubro: 'A', est_2026: 1000, real_ytd: 700, pm_cerrado: 0, pm_resto: 300, pm_2026: 1200,
    base_ef: '2026 estimado', modo_ef: '%', valor_ef: 0.1, kg_2027: 1100, mn: 10,
  });
  assert.equal(igual.anterior.find((a) => a.clave === B).mn, '');
  const [guardada] = await almacen.leer('paso1_resultado', { ciclo: CICLO, clave: A });
  assert.deepEqual(JSON.parse(guardada.detalle).pm_meses, { 202710: 100, 202711: 110, 202712: 90 }, 'solo los meses del año en curso sin cerrar');
  // Cierran octubre y noviembre: se vendieron 260 donde el PM decía 210, y el PM de diciembre pasa de 90 a 95.
  await activar(almacen, 2, { datos: DATOS.map((d) => (d.clave === A ? { ...d, real_2026_ytd: 960, pm_2026_resto: 95, est_2026: 1055 } : d)) }, { listas: { per_cierre: '202711' } });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: 1, estado: 'lista' }] });
  const e = await paso1.getEstado(ctx());
  const a = e.anterior.find((x) => x.clave === A);
  assert.deepEqual([a.real_ytd, a.pm_cerrado, a.pm_resto, a.est_2026], [700, 210, 90, 1000]);
  const listas = Object.fromEntries(e.listas.map((l) => [l.nombre, l.valor]));
  assert.equal(listas.anterior_per_cierre, '202709');
  assert.match(listas.anterior_nombre, /^versión del \d{1,2}\/\d{1,2}\/\d{4}$/);
  const { kg } = OV.comparativo(OV.armarModelo(e), e.anterior).get(A);
  assert.deepEqual([kg.venta, kg.pm, kg.mkt].map((x) => Math.round(x * 100) / 100), [55, 5.5, 0]);
});

test('anterior con el mes abierto adentro: ese mes no se cuenta dos veces', async () => {
  const { almacen, paso1 } = await preparar({ bases: false });
  // La foto ya tenía octubre como real proyectado: su PM queda en noviembre y diciembre.
  await activar(almacen, 1, { datos: DATOS.map((d) => (d.clave === A ? { ...d, real_2026_ytd: 800, pm_2026_resto: 200 } : d)) }, { listas: { mes_abierto: '202710' } });
  await paso1.fotoPaso1(ctx());
  await activar(almacen, 2, {}, { listas: { per_cierre: '202711' } });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: 1, estado: 'lista' }] });
  const a = (await paso1.getEstado(ctx())).anterior.find((x) => x.clave === A);
  assert.deepEqual([a.real_ytd, a.pm_cerrado, a.pm_resto], [800, 110, 90]);
});

test('anterior: un rubro que cambió de nombre no pasa a ser un producto a lanzar', async () => {
  const { almacen, paso1 } = await preparar();
  await paso1.fotoPaso1(ctx());
  await activar(almacen, 2, { datos: DATOS.map((d) => (d.clave === D ? rubro('L2|S4|DD', 4, { est_2026: 200 }) : d)), ...reglas(['rubro', D, 'L2|S4|DD']) });
  await sembrar(almacen, { bases_versiones: [{ paso: 1, version: 1, estado: 'lista' }] });
  const e = await paso1.getEstado(ctx());
  assert.deepEqual([...OV.clavesLanzar(OV.armarModelo(e), e.anterior)], []);
  const { linea, sublinea, rubro: nombre } = e.anterior.find((a) => a.clave === 'L2|S4|DD');
  assert.deepEqual([linea, sublinea, nombre], ['L2', 'S4', 'DD']);
  assert.equal((await paso1.fotoPaso1(ctx())).filas.find((f) => f.clave === 'L2|S4|DD').kg, 200);
});

test('una foto y un guardado a la vez: la foto es de antes o de después, nunca una mezcla', async () => {
  const { paso1 } = await preparar();
  const pedido = pedidoDe(await paso1.getEstado(ctx()), [['rubro', A, 'valor', 0.1], ['rubro', D, 'valor', 0.1]]);
  const [, foto] = await Promise.all([paso1.guardar(ctx(), pedido), paso1.fotoPaso1(ctx('beto'))]);
  const kg = [A, D].map((c) => Math.round(foto.filas.find((f) => f.clave === c).kg));
  assert.deepEqual(kg, [1100, 220]);
});

// --- registro de métodos ---------------------------------------------------------

test('el registro publica los cinco métodos y ninguno deja entrar sin acceso', async (t) => {
  const { almacen } = await preparar();
  const { app, llamar } = await levantar(t, almacen);
  const lista = app.locals.registro.lista();
  assert.deepEqual(lista.map((m) => `${m.nombre}:${m.ambito}:${m.permiso}`), [
    'getEstado:paso1:ver', 'guardar:paso1:cargar', 'agregarRubro:paso1:cargar', 'importar:paso1:cargar', 'exportarAdmCom:paso1:ver']);
  for (const { nombre } of lista) {
    const r = await llamar('nadie', nombre, [{}]);
    assert.equal(r.status, 403, `${nombre} dejó entrar a quien no tiene acceso`);
    assert.equal(r.codigo, 'acceso');
  }
  assert.equal((await llamar('ana', 'fotoPaso1')).status, 404, 'publicar no es un método de la página');
});

test('una clave guardada con la tilde suelta es la misma, y al borrarla no vuelve', async () => {
  const { almacen, paso1 } = await preparar({ bases: false });
  const clave = 'L1|S1|ÑANDÚ';
  await activar(almacen, 1, { datos: [rubro(clave, 1, { est_2026: 10 })] });
  await sembrar(almacen, { paso1_cargas: [{ nivel: 'rubro', clave: clave.normalize('NFD'), valor: 0.5 }] }, { PASO1: 1 });
  const estado = await paso1.getEstado(ctx());
  assert.deepEqual(cargado(estado), { [`rubro:${clave}`]: 0.5 });
  await paso1.guardar(ctx(), pedidoDe(estado, [['rubro', clave, 'valor', null]]));
  assert.deepEqual(cargado(await paso1.getEstado(ctx())), {});
});

test('modo y valor viajan en par: se compara con lo que se veía, y el registro dice las dos cosas', async () => {
  const { paso1, almacen } = await preparar();
  const cruce = async (quien, de, a) => paso1.guardar(ctx(quien), {
    cambios: [{ nivel: 'rubro', clave: A, campo: 'valor', anterior: de.valor, nuevo: a.valor, visto: de, queda: a }],
    carga: [{ nivel: 'rubro', clave: A, base: '', modo: a.modo, valor: a.valor, mn_manual: '' }],
  });
  const nada = { modo: '', valor: null };
  await cruce('ana', nada, { modo: 'kg', valor: 1500 });
  const r = await cruce('beto', nada, { modo: '', valor: 0.15 });
  assert.deepEqual(r.conflictos.map((c) => [c.campo, c.enHoja, c.esperado, c.usuario]), [['valor', 1500, null, 'ana@example.com'], ['modo', 'kg', null, 'ana@example.com']]);
  const [guardada] = (await paso1.getEstado(ctx())).carga.filter((c) => c.clave === A);
  assert.deepEqual([guardada.modo, guardada.valor], ['', 0.15]);
  const registro = JSON.stringify(await almacen.leer('guardados', { ciclo: ctx().ciclo, usuario: 'beto@example.com' }));
  assert.match(registro, /"campo":"modo","anterior":"kg","nuevo":null/);
  assert.match(registro, /"campo":"valor","anterior":1500,"nuevo":0\.15/);

  const mala = (cambio, fila) => paso1.guardar(ctx(), {
    cambios: [{ nivel: 'rubro', clave: A, campo: 'valor', anterior: null, visto: nada, queda: { modo: '', valor: 0.2 }, ...cambio }],
    carga: [{ nivel: 'rubro', clave: A, base: '', modo: '', valor: 0.2, mn_manual: '', ...fila }],
  });
  await rechaza(mala({}, { modo: 'kg' }), /último cambio/);
  await rechaza(mala({ queda: undefined }), /falta el modo o el valor/);
  await rechaza(mala({ visto: { modo: 'kilos', valor: 1 } }), /modo/);
});
