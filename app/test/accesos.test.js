const test = require('node:test');
const assert = require('node:assert/strict');
const {
  contexto, exigir, etapaPara, ErrorAcceso, CLAVES_RESERVADAS,
} = require('../src/accesos');

const YO = 'ana@example.com';
const fila = (email, ambito, sucursal, permiso, extra = {}) =>
  ({ ciclo: 2028, email, ambito, sucursal, permiso, predeterminada: false, borrado: false, ...extra });
const suc = (nombre, permiso = 'cargar', extra) => fila(YO, 'sucursal', nombre, permiso, extra);
const de = (ambito, permiso) => fila(YO, ambito, null, permiso);
const ctxDe = (...filas) => contexto(filas, YO);
const sucursal = (vista, permiso = 'ver') => ({ ambito: 'sucursal', vista, permiso });

const rechaza = (ctx, pedido) => assert.throws(() => exigir(ctx, pedido), (e) => {
  assert.ok(e instanceof ErrorAcceso, `se esperaba ErrorAcceso y fue ${e.name}: ${e.message}`);
  assert.equal(e.status, 403);
  assert.equal(e.codigo, 'acceso');
  return true;
});

const VACIO = {
  email: YO, admin: false, paso1: null, tablero: false, gc: null, sucursales: [], predeterminada: null,
};

test('sin accesos: contexto vacío', () => {
  assert.deepEqual(contexto([], YO), VACIO);
  assert.deepEqual(contexto([fila('eva@example.com', 'sucursal', 'Salta', 'cargar')], YO), VACIO);
});

test('mail con mayúsculas entra', () => {
  const ctx = contexto([fila('Ana@Example.com', 'sucursal', 'Rosario', 'cargar')], 'ANA@example.com');
  assert.equal(ctx.email, YO);
  assert.equal(ctx.sucursales.length, 1);
});

test('las filas borradas, de ámbito o permiso desconocido no dan nada', () => {
  assert.deepEqual(ctxDe(
    suc('Rosario', 'cargar', { borrado: true }),
    suc('Salta', 'editar'),
    suc('Salta', null),
    suc('Salta', 'Cargar'),
    suc(null),
    suc('   '),
    fila(YO, 'Sucursal', 'Salta', 'cargar'),
    de('todo', 'revisar'),
    de('gc', undefined),
    de('admin', null),
    de('tablero', 'constructor'),
  ), VACIO);
});

test('cada ámbito se asigna por separado', () => {
  assert.equal(ctxDe(de('paso1', 'ver')).paso1, 'ver');
  assert.equal(ctxDe(de('paso1', 'ver'), de('paso1', 'cargar')).paso1, 'cargar');
  assert.equal(ctxDe(de('paso1', 'revisar')).paso1, 'cargar');
  assert.equal(ctxDe(de('tablero', 'ver')).tablero, true);
  assert.equal(ctxDe(de('gc', 'revisar'), de('gc', 'ver')).gc, 'revisar');
});

test('admin solo habilita administración', () => {
  const ctx = ctxDe(de('admin', 'ver'));
  assert.deepEqual(ctx, { ...VACIO, admin: true });
  for (const permiso of ['ver', 'cargar', 'revisar']) exigir(ctx, { ambito: 'admin', permiso });
  for (const ambito of ['paso1', 'tablero', 'gc']) rechaza(ctx, { ambito, permiso: 'ver' });
  rechaza(ctx, sucursal('Rosario'));
  rechaza(ctxDe(de('gc', 'revisar')), { ambito: 'admin', permiso: 'ver' });
});

test('admin inicial entra aunque la tabla esté vacía', () => {
  const ctx = contexto([], YO, { adminInicial: 'Ana@Example.com' });
  assert.equal(ctx.admin, true);
  exigir(ctx, { ambito: 'admin', permiso: 'cargar' });
  assert.equal(contexto([], 'eva@example.com', { adminInicial: YO }).admin, false);
  assert.equal(contexto([], '', { adminInicial: '' }).admin, false);
});

test('tablero solo alcanza para ver', () => {
  const ctx = ctxDe(de('tablero', 'revisar'));
  exigir(ctx, { ambito: 'tablero', permiso: 'ver' });
  rechaza(ctx, { ambito: 'tablero', permiso: 'cargar' });
});

test('ver no alcanza para cargar y cargar no alcanza para revisar', () => {
  const ctx = ctxDe(suc('Rosario', 'ver'), suc('Salta', 'cargar'), de('paso1', 'ver'), de('gc', 'cargar'));
  exigir(ctx, sucursal('Rosario', 'ver'));
  rechaza(ctx, sucursal('Rosario', 'cargar'));
  exigir(ctx, sucursal('Salta', 'ver'));
  exigir(ctx, sucursal('Salta', 'cargar'));
  rechaza(ctx, sucursal('Salta', 'revisar'));
  rechaza(ctx, { ambito: 'paso1', permiso: 'cargar' });
  exigir(ctx, { ambito: 'gc', permiso: 'cargar' });
  rechaza(ctx, { ambito: 'gc', permiso: 'revisar' });
});

test('otra sucursal se rechaza', () => rechaza(ctxDe(suc('Rosario')), sucursal('Salta')));

test('Rio Cuarto y Río Cuarto son la misma', () => {
  exigir(ctxDe(suc('Río Cuarto')), sucursal('Rio Cuarto', 'cargar'));
  exigir(ctxDe(suc('rio  cuarto')), sucursal('  RÍO CUARTO ', 'cargar'));
});

test('Buenos Aires, Casa Central y GBA son la misma vista, como en vistaDe', () => {
  for (const escrito of ['Buenos Aires', 'Casa Central']) {
    exigir(ctxDe(suc('GBA')), sucursal(escrito, 'cargar'));
    exigir(ctxDe(suc(escrito)), sucursal('GBA', 'cargar'));
  }
});

test('las filas repetidas de una sucursal quedan en una, con el permiso más alto', () => {
  const filas = [suc('Rio Cuarto', 'ver'), suc('Río Cuarto', 'revisar'), suc('RIO CUARTO', 'cargar')];
  for (const orden of [filas, [...filas].reverse()]) {
    assert.deepEqual(contexto(orden, YO).sucursales, [{ vista: 'Río Cuarto', permiso: 'revisar' }]);
  }
});

test('sucursal * vale para cualquiera y queda como entrada propia', () => {
  const ctx = ctxDe(suc('*', 'ver'), suc('Salta', 'cargar'));
  assert.deepEqual(ctx.sucursales, [{ vista: '*', permiso: 'ver' }, { vista: 'Salta', permiso: 'cargar' }]);
  assert.equal(ctx.predeterminada, 'Salta');
  exigir(ctx, sucursal('Rosario', 'ver'));
  rechaza(ctx, sucursal('Rosario', 'cargar'));
  exigir(ctx, sucursal('Salta', 'cargar'));
  // Manda el permiso más alto entre * y la fila propia.
  exigir(ctxDe(suc('*', 'revisar'), suc('Salta', 'ver')), sucursal('Salta', 'revisar'));
});

test('* solo vale en el ámbito sucursal', () => {
  const ctx = ctxDe(fila(YO, 'gc', '*', 'ver'));
  assert.deepEqual(ctx.sucursales, []);
  rechaza(ctx, sucursal('Rosario'));
});

test('sucursal * no incluye Grandes Clientes', () => {
  const ctx = ctxDe(suc('*', 'revisar'));
  for (const vista of ['Grandes Clientes', 'grandes clientes', ' GRANDES  CLIENTES ', 'Grándes Clientes',
    'Grandes_Clientes', 'GrandesClientes']) {
    rechaza(ctx, sucursal(vista));
  }
  rechaza(ctx, { ambito: 'gc', permiso: 'ver' });
});

test('una fila de sucursal llamada Grandes Clientes no da nada', () => {
  for (const nombre of ['Grandes Clientes', 'grandes  clientes', 'GRÁNDES CLIENTES']) {
    const ctx = ctxDe(suc(nombre, 'revisar', { predeterminada: true }));
    assert.deepEqual(ctx, VACIO);
    rechaza(ctx, sucursal('Grandes Clientes'));
    rechaza(ctx, { ambito: 'gc', permiso: 'ver' });
  }
});

test('pedir una sucursal vacía, * o que no es texto se rechaza', () => {
  const ctx = ctxDe(suc('*', 'revisar'), suc('Salta'));
  for (const vista of [undefined, null, '', '   ', '*', ' * ', '＊', 42, ['Salta'], { vista: 'Salta' }]) {
    rechaza(ctx, sucursal(vista));
  }
});

test('un ámbito o permiso desconocido en el código es un error de programación', () => {
  const ctx = contexto([suc('*', 'revisar'), de('tablero', 'ver')], YO, { adminInicial: YO });
  for (const pedido of [
    { ambito: 'sucursales', vista: 'Salta', permiso: 'ver' },
    { ambito: undefined, permiso: 'ver' },
    { ambito: 'constructor', permiso: 'ver' },
    { ambito: 'admin', permiso: 'borrar' },
    { ambito: 'admin' },
    { ambito: 'sucursal', vista: 'Salta', permiso: null },
  ]) {
    assert.throws(() => exigir(ctx, pedido), (e) => !(e instanceof ErrorAcceso) && /desconocido/.test(e.message));
  }
});

test('predeterminada: la marcada', () => {
  const ctx = ctxDe(suc('Rosario'), suc('Salta', 'ver', { predeterminada: true }));
  assert.equal(ctx.predeterminada, 'Salta');
});

test('sin predeterminada: la primera por nombre, en español', () => {
  const ctx = ctxDe(suc('Salta'), suc('Ñandú'), suc('Nogales'), suc('Óbidos'));
  assert.deepEqual(ctx.sucursales.map((s) => s.vista), ['Nogales', 'Ñandú', 'Óbidos', 'Salta']);
  assert.equal(ctx.predeterminada, 'Nogales');
});

test('con solo * no hay predeterminada; una marca en * no cuenta', () => {
  assert.equal(ctxDe(suc('*', 'ver', { predeterminada: true })).predeterminada, null);
});

test('etapaPara: en RV quien revisa sigue en la etapa 1', () => {
  assert.equal(etapaPara('RV', 'revisar'), '1');
  for (const permiso of ['ver', 'cargar', null, undefined]) assert.equal(etapaPara('RV', permiso), 'RV');
  for (const permiso of ['ver', 'revisar']) assert.equal(etapaPara('C', permiso), 'C');
  assert.equal(etapaPara('1', 'revisar'), '1');
});

// Cada nombre se prueba con solo *, con su propia fila y con las dos juntas.
const nuncaEsSucursal = (nombres) => {
  for (const nombre of nombres) {
    const propia = suc(nombre, 'revisar', { predeterminada: true });
    assert.deepEqual(ctxDe(propia), VACIO, `la fila ${nombre} no tiene que dar nada`);
    for (const ctx of [ctxDe(suc('*', 'revisar')), ctxDe(propia), ctxDe(suc('*', 'revisar'), propia)]) {
      assert.equal(ctx.gc, null);
      assert.ok(ctx.sucursales.every((s) => s.vista === '*'), `${nombre} quedó como sucursal`);
      rechaza(ctx, sucursal(nombre));
      rechaza(ctx, { ambito: 'gc', permiso: 'ver' });
    }
  }
};

test('GC, el nombre con que se guarda Grandes Clientes, no es una sucursal', () =>
  nuncaEsSucursal(['GC', 'gc', ' Gc ', 'G C', 'G.C.', 'ＧＣ']));

test('las claves reservadas de vistas_version no son sucursales', () => {
  assert.deepEqual(CLAVES_RESERVADAS, ['PROCESO', 'ACCESOS', 'BASES', 'PASO1']);
  assert.ok(Object.isFrozen(CLAVES_RESERVADAS));
  nuncaEsSucursal([...CLAVES_RESERVADAS, 'proceso', 'Accesos', ' bases ', 'Prócéso', 'Paso 1', 'paso_1']);
});

test('una sucursal cuyo nombre solo contiene una reservada sigue valiendo', () => {
  for (const nombre of ['Paso de los Libres', 'Bases Sur', 'Paso 10']) {
    exigir(ctxDe(suc(nombre)), sucursal(nombre, 'cargar'));
  }
});

test('el mail y la sucursal de una fila tienen que ser texto', () => {
  for (const email of [[YO], { toString: () => YO }, null, undefined, 42]) {
    assert.deepEqual(contexto([fila(email, 'sucursal', 'Salta', 'cargar'), fila(email, 'admin', null, 'ver')], YO), VACIO);
  }
  for (const nombre of [['*'], ['Salta'], {}, { toString: () => '*' }, 42, true, null, undefined]) {
    const ctx = ctxDe(suc(nombre, 'revisar'));
    assert.deepEqual(ctx, VACIO);
    rechaza(ctx, sucursal('Salta'));
    rechaza(ctx, sucursal('[object Object]'));
  }
});

test('en los otros ámbitos la sucursal vacía no molesta', () =>
  assert.equal(ctxDe(fila(YO, 'gc', undefined, 'ver')).gc, 'ver'));

test('una fila que no es un objeto se saltea', () => {
  const ctx = contexto([null, undefined, 'fila', 42, suc('Salta')], YO);
  assert.deepEqual(ctx.sucursales, [{ vista: 'Salta', permiso: 'cargar' }]);
});
