const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { crearServidor } = require('../src/servidor');
const { crearRegistro, ErrorPedido } = require('../src/api');
const { crearMemoria } = require('../src/almacen/memoria');
const { ErrorVersion, ErrorTamano, ErrorResultadoDesconocido, ErrorDatos } = require('../src/almacen/interfaz');
const { ErrorIngreso, ErrorServicio } = require('../src/identidad');

const CICLO = 2028;
const LISTA = ['Salta', 'Rosario', 'Río Cuarto', 'GBA', 'GC', 'Grandes Clientes'];
const acceso = (persona, ambito, permiso, sucursal = null, predeterminada = false) =>
  ({ email: `${persona}@example.com`, ambito, permiso, sucursal, predeterminada, borrado: false });

const ACCESOS = [
  acceso('ana', 'sucursal', 'cargar', 'Rosario'),
  acceso('beto', 'sucursal', 'cargar', 'Rosario'),
  acceso('beto', 'sucursal', 'cargar', 'Salta', true),
  acceso('beto', 'sucursal', 'ver', 'Rio Cuarto'),
  acceso('caro', 'sucursal', 'revisar', '*'),
  acceso('caro', 'gc', 'revisar'),
  acceso('caro', 'tablero', 'ver'),
  acceso('caro', 'paso1', 'cargar'),
  acceso('caro', 'admin', 'revisar'),
  acceso('dani', 'gc', 'ver'),
  acceso('fede', 'paso1', 'ver'),
  acceso('gabi', 'sucursal', 'cargar', 'Sucursal Que No Existe'),
];

// Levanta el servidor en un puerto libre; el mail sale de un encabezado solo de la prueba.
async function levantar(t, { metodos, servicios = {}, almacen, identidad, reloj, accesos = ACCESOS } = {}) {
  const base = almacen || crearMemoria();
  if (!almacen) await base.commit({ ciclo: CICLO, id: 'semilla', usuario: 'semilla@example.com', filas: { accesos } });
  const registros = [];
  const app = crearServidor({
    config: { modo: 'local', ciclo: CICLO, adminInicial: '' },
    almacen: base,
    identidad: identidad || (async (req) => {
      if (!req.headers['x-prueba']) throw new ErrorIngreso();
      return `${req.headers['x-prueba']}@example.com`;
    }),
    servicios: { sucursales: async () => LISTA, metodos: metodos ? [metodos] : [], ...servicios },
    reloj,
    registrar: (dato) => registros.push(dato),
  });
  const servidor = app.listen(0, '127.0.0.1');
  await new Promise((ok) => { servidor.once('listening', ok); });
  t.after(() => new Promise((ok) => { servidor.close(ok); servidor.closeAllConnections(); }));
  const raiz = `http://127.0.0.1:${servidor.address().port}`;
  const pedir = (ruta, quien, opciones = {}) => fetch(raiz + ruta, {
    redirect: 'manual', ...opciones, headers: { ...(quien && { 'x-prueba': quien }), ...opciones.headers },
  });
  const llamar = async (quien, metodo, args = [], extra = {}) => {
    const r = await pedir(`/api/${metodo}`, quien, {
      method: 'POST', body: extra.cuerpo ?? JSON.stringify({ args, id: 'id-de-prueba-1' }),
      headers: { 'content-type': 'application/json', 'x-ov': '1', ...extra.headers },
    });
    return { status: r.status, headers: r.headers, ...(await r.json()) };
  };
  return { app, almacen: base, pedir, llamar, registros, puerto: servidor.address().port };
}
const vistaPrimera = (args) => args[0];
const eco = async (ctx, ...args) => ({ ctx, args });
const datosDe = (html) => JSON.parse(/<script type="application\/json" id="ov-datos"[^>]*>(.*?)<\/script>/s.exec(html)[1]);

// --- registro -------------------------------------------------------------------

test('declarar mal un método falla al arrancar', () => {
  const mal = [
    ['sin nada', undefined],
    ['sin ámbito', { permiso: 'ver' }],
    ['ámbito desconocido', { ambito: 'otro', permiso: 'ver' }],
    ['sin permiso', { ambito: 'paso1' }],
    ['permiso desconocido', { ambito: 'paso1', permiso: 'mirar' }],
    ['sucursal sin vistaDe', { ambito: 'sucursal', permiso: 'ver' }],
    ['vista sin vistaDe', { ambito: 'vista', permiso: 'ver' }],
    ['vistaDe donde no va', { ambito: 'paso1', permiso: 'ver', vistaDe: vistaPrimera }],
    ['etapa que no existe', { ambito: 'paso1', permiso: 'ver', etapas: ['9'] }],
    ['etapas vacías', { ambito: 'paso1', permiso: 'ver', etapas: [] }],
    ['opción mal escrita', { ambito: 'paso1', permiso: 'ver', etapa: ['1'] }],
  ];
  for (const [caso, opciones] of mal) {
    assert.throws(() => crearRegistro().definir('leer', opciones, eco), Error, caso);
  }
  const ok = { ambito: 'paso1', permiso: 'ver' };
  assert.throws(() => crearRegistro().definir('leer', ok), /función/);
  for (const nombre of ['', 'a/b', undefined, 'withSuccessHandler', 'then']) {
    assert.throws(() => crearRegistro().definir(nombre, ok, eco), Error, String(nombre));
  }
  const r = crearRegistro();
  r.definir('leer', ok, eco);
  assert.throws(() => r.definir('leer', ok, eco), /dos veces/);
});

test('método sin definir → 404; sin X-OV → 403', async (t) => {
  const { pedir, llamar } = await levantar(t, {
    metodos: (definir) => definir('leer', { ambito: 'paso1', permiso: 'ver' }, eco),
  });
  for (const nombre of ['otro', '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const r = await llamar('caro', nombre);
    assert.equal(r.status, 404, nombre);
    assert.equal(r.codigo, 'metodo');
  }
  for (const headers of [{ 'x-ov': '' }, { 'x-ov': '2' }]) {
    const r = await llamar('caro', 'leer', [], { headers });
    assert.equal(r.status, 403);
    assert.equal(r.codigo, 'origen');
  }
  const get = await pedir('/api/leer', 'caro', { headers: { 'x-ov': '1' } });
  assert.equal(get.status, 404);
  assert.match(get.headers.get('content-type'), /json/);
});

test('cada método definido rechaza a quien no tiene acceso', async (t) => {
  const { app, llamar } = await levantar(t, {
    metodos: (definir) => {
      definir('p1', { ambito: 'paso1', permiso: 'ver' }, eco);
      definir('tab', { ambito: 'tablero', permiso: 'ver' }, eco);
      definir('adm', { ambito: 'admin', permiso: 'ver' }, eco);
      definir('gc', { ambito: 'gc', permiso: 'ver' }, eco);
      definir('suc', { ambito: 'sucursal', permiso: 'ver', vistaDe: vistaPrimera }, eco);
      definir('vista', { ambito: 'vista', permiso: 'ver', vistaDe: vistaPrimera }, eco);
    },
  });
  const metodos = app.locals.registro.lista();
  assert.equal(metodos.length, 6);
  for (const { nombre } of metodos) {
    for (const vista of ['Rosario', 'GC']) {
      const r = await llamar('nadie', nombre, [vista]);
      assert.equal(r.status, 403, `${nombre} dejó entrar a quien no tiene acceso`);
      assert.equal(r.codigo, 'acceso');
    }
  }
});

test('sucursal: propia, ajena, inexistente, GC y nombres raros', async (t) => {
  const { llamar } = await levantar(t, {
    metodos: (definir) => {
      definir('leer', { ambito: 'sucursal', permiso: 'ver', vistaDe: vistaPrimera }, eco);
      definir('guardar', { ambito: 'sucursal', permiso: 'cargar', vistaDe: vistaPrimera }, eco);
      definir('raro', { ambito: 'sucursal', permiso: 'ver', vistaDe: (a) => a[0].b.c }, eco);
    },
  });
  const r = await llamar('beto', 'leer', ['rio cuarto', null, 2]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.resultado.args, ['rio cuarto', null, 2]);
  assert.equal(r.resultado.ctx.vista, 'Río Cuarto', 'llega el nombre de la lista');
  assert.equal(r.resultado.ctx.permiso, 'ver');
  assert.equal(r.resultado.ctx.id, 'id-de-prueba-1');
  assert.equal(r.resultado.ctx.email, 'beto@example.com');
  assert.equal(r.resultado.ctx.ciclo, CICLO);

  assert.equal((await llamar('beto', 'guardar', ['Río Cuarto'])).status, 403, 'solo puede ver');
  assert.equal((await llamar('beto', 'guardar', ['Salta'])).status, 200);
  const ajena = await llamar('ana', 'leer', ['Salta']);
  for (const vista of ['No Existe', 'GC', 'Grandes Clientes', '*', '', null, 3, ['Rosario'], { a: 1 }]) {
    for (const quien of ['ana', 'caro']) {
      const otra = await llamar(quien, 'leer', [vista]);
      assert.equal(otra.status, 403, `${quien} ${JSON.stringify(vista)}`);
      assert.equal(otra.error, ajena.error, 'misma respuesta que sin acceso');
    }
  }
  assert.equal((await llamar('caro', 'raro', [1])).status, 403);
});

test("ámbito 'vista': GC va por gc y lo demás por sucursal", async (t) => {
  const { llamar } = await levantar(t, {
    metodos: (definir) => definir('leer', { ambito: 'vista', permiso: 'ver', vistaDe: vistaPrimera }, eco),
  });
  for (const nombre of ['GC', 'gc', 'Grandes Clientes']) {
    const r = await llamar('dani', 'leer', [nombre]);
    assert.equal(r.status, 200, nombre);
    assert.equal(r.resultado.ctx.vista, 'GC');
    assert.equal(r.resultado.ctx.permiso, 'ver');
  }
  assert.equal((await llamar('dani', 'leer', ['Rosario'])).status, 403);
  assert.equal((await llamar('ana', 'leer', ['GC'])).status, 403);
  const r = await llamar('caro', 'leer', ['Casa Central']);
  assert.equal(r.resultado.ctx.vista, 'GBA');
  assert.deepEqual(r.resultado.ctx.sucursales.map((s) => s.vista), ['GBA', 'Río Cuarto', 'Rosario', 'Salta']);
});

test('etapas: se controla la que le toca a cada permiso', async (t) => {
  let etapa = 'RV';
  let ahora = 0;
  const { llamar, app } = await levantar(t, {
    reloj: () => ahora,
    servicios: { etapa: async () => etapa },
    metodos: (definir) => definir('guardar', { ambito: 'sucursal', permiso: 'cargar', etapas: ['1'], vistaDe: vistaPrimera }, eco),
  });
  const r = await llamar('ana', 'guardar', ['Rosario']);
  assert.equal(r.status, 409);
  assert.equal(r.codigo, 'etapa');
  const caro = await llamar('caro', 'guardar', ['Rosario']);
  assert.equal(caro.status, 200, 'quien revisa trabaja como en la etapa 1');
  assert.equal(caro.resultado.ctx.etapa, '1');
  assert.equal(caro.resultado.ctx.etapaReal, 'RV');

  etapa = '1';
  assert.equal((await llamar('ana', 'guardar', ['Rosario'])).status, 409, 'guardada 5 segundos');
  ahora += 5001;
  assert.equal((await llamar('ana', 'guardar', ['Rosario'])).status, 200);
  etapa = 'C';
  app.locals.olvidarEtapa();
  assert.equal((await llamar('ana', 'guardar', ['Rosario'])).status, 409);
  assert.equal((await llamar('ana', 'guardar', ['Salta'])).status, 403, 'el acceso se mira antes que la etapa');
});

test('sin filas la etapa es 1; con filas, la última', async (t) => {
  let ahora = 0;
  const { llamar, almacen } = await levantar(t, {
    reloj: () => ahora,
    metodos: (definir) => definir('leer', { ambito: 'paso1', permiso: 'ver' }, eco),
  });
  assert.equal((await llamar('fede', 'leer')).resultado.ctx.etapa, '1');
  await almacen.commit({ ciclo: CICLO, id: 'e1', usuario: 'caro@example.com', filas: { proceso_estado: [{ etapa: 'C' }] } });
  ahora += 5001;
  assert.equal((await llamar('fede', 'leer')).resultado.ctx.etapa, 'C');
});

// --- cachés y fallas del almacén ------------------------------------------------

test('los accesos se guardan 60 segundos y se pueden olvidar', async (t) => {
  let ahora = 0;
  let olvidar;
  const { llamar, almacen } = await levantar(t, {
    reloj: () => ahora,
    metodos: (definir, deps) => {
      olvidar = deps.olvidarAccesos;
      definir('leer', { ambito: 'paso1', permiso: 'ver' }, eco);
    },
  });
  const cambiar = (id, borrado) => almacen.commit({
    ciclo: CICLO, id, usuario: 'caro@example.com', filas: { accesos: [{ ...acceso('fede', 'paso1', 'ver'), borrado }] },
  });
  assert.equal((await llamar('fede', 'leer')).status, 200);
  await cambiar('a1', true);
  ahora = 59_999;
  assert.equal((await llamar('fede', 'leer')).status, 200);
  ahora = 60_000;
  assert.equal((await llamar('fede', 'leer')).status, 403);
  await cambiar('a2', false);
  assert.equal((await llamar('fede', 'leer')).status, 403);
  olvidar();
  assert.equal((await llamar('fede', 'leer')).status, 200);
});

test('una lectura empezada antes de olvidar no vuelve a dejar los accesos viejos', async (t) => {
  const { conCache } = require('../src/cache');
  const pendientes = [];
  const cache = conCache(() => new Promise((ok) => { pendientes.push(ok); }), { dura: 1000, ahora: () => 0 });
  const vieja = cache.leer();
  cache.olvidar();
  const nueva = cache.leer();
  pendientes[1]('nuevo');
  assert.equal(await nueva, 'nuevo');
  pendientes[0]('viejo');
  await vieja;
  assert.equal(await cache.leer(), 'nuevo');
  assert.equal(pendientes.length, 2);
});

test('si falla el almacén: 503, nunca "sin acceso", y no queda guardado', async (t) => {
  const real = crearMemoria();
  await real.commit({ ciclo: CICLO, id: 's', usuario: 'semilla@example.com', filas: { accesos: ACCESOS } });
  let falla = 'accesos';
  const almacen = { ...real, leer: async (tabla, f) => { if (tabla === falla) throw new Error('secreto interno'); return real.leer(tabla, f); } };
  const { llamar, pedir, app } = await levantar(t, {
    almacen,
    metodos: (definir, deps) => {
      definir('leer', { ambito: 'paso1', permiso: 'ver' }, eco);
      definir('bases', { ambito: 'paso1', permiso: 'ver' }, () => deps.almacen.leer('bases_paso1', {}));
    },
  });
  for (const quien of ['fede', 'nadie']) {
    const r = await llamar(quien, 'leer');
    assert.equal(r.status, 503);
    assert.equal(r.codigo, 'servicio');
    assert.doesNotMatch(r.error, /secreto|acceso a esta/);
    const pagina = await pedir('/', quien);
    assert.equal(pagina.status, 503);
    assert.doesNotMatch(await pagina.text(), /secreto|No tenés acceso/);
  }
  falla = 'proceso_estado';
  assert.equal((await llamar('fede', 'leer')).status, 503);
  falla = 'bases_paso1';
  assert.equal((await llamar('fede', 'leer')).status, 200, 'la falla anterior no quedó guardada');
  assert.equal((await llamar('fede', 'bases')).status, 503, 'también desde un método');
  assert.equal(typeof app.locals.olvidarAccesos, 'function');
});

test('si falla la lista de sucursales: 503', async (t) => {
  const { pedir } = await levantar(t, { servicios: { sucursales: async () => { throw new Error('x'); } } });
  assert.equal((await pedir('/paso2', 'ana')).status, 503);
});

// --- errores y cuerpo -----------------------------------------------------------

test('cada error con su estado y su código', async (t) => {
  const errores = {
    version: [new ErrorVersion(['Rosario']), 409, 'version'],
    concurrencia: [new ErrorVersion(['Rosario'], 'concurrencia'), 409, 'concurrencia'],
    tamano: [new ErrorTamano(1e7), 413, 'tamano'],
    desconocido: [new ErrorResultadoDesconocido('x'), 503, 'resultado_desconocido'],
    claves: [new ErrorServicio(), 503, 'claves'],
    pedido: [new ErrorPedido('Falta el rubro'), 400, 'pedido'],
    datos: [new ErrorDatos('columna secreta 123'), 500, 'interno'],
    bug: [new TypeError('valor secreto 123'), 500, 'interno'],
    nulo: [null, 500, 'interno'],
  };
  const { llamar, registros } = await levantar(t, {
    metodos: (definir) => {
      for (const [nombre, [error]] of Object.entries(errores)) {
        definir(nombre, { ambito: 'paso1', permiso: 'ver' }, async () => { throw error; });
      }
      definir('circular', { ambito: 'paso1', permiso: 'ver' }, async () => { const a = {}; a.a = a; return a; });
      definir('nada', { ambito: 'paso1', permiso: 'ver' }, async () => {});
    },
  });
  for (const [nombre, [, status, codigo]] of Object.entries(errores)) {
    registros.length = 0;
    const r = await llamar('fede', nombre, ['cargado-777']);
    assert.equal(r.status, status, nombre);
    assert.equal(r.codigo, codigo, nombre);
    assert.doesNotMatch(JSON.stringify([r.error, registros]), /secret[ao]|777/, nombre);
    if (status === 500) {
      assert.match(r.incidente, /^[0-9a-f]{8}$/);
      assert.match(r.error, new RegExp(r.incidente));
      assert.equal(registros[0].incidente, r.incidente);
      assert.equal(registros[0].metodo, nombre);
    }
  }
  assert.equal((await llamar('fede', 'circular')).status, 500);
  const nada = await llamar('fede', 'nada');
  assert.equal(nada.status, 200);
  assert.equal(nada.resultado, null);
});

test('cuerpo mal formado 400, demasiado grande 413', async (t) => {
  const { llamar, registros } = await levantar(t, {
    metodos: (definir) => definir('leer', { ambito: 'paso1', permiso: 'ver' }, async (ctx, ...args) => args.length),
  });
  for (const cuerpo of ['{"args":[secreto', '', '3', '[]', '{"args":3}', '{"args":[],"id":7}', '{"args":[],"id":""}', '{"args":[],"id":"con espacio"}']) {
    const r = await llamar('fede', 'leer', [], { cuerpo });
    assert.equal(r.status, 400, cuerpo);
    assert.doesNotMatch(JSON.stringify([r.error, registros]), /secreto/);
  }
  assert.equal((await llamar('fede', 'leer', [], { headers: { 'content-type': 'text/plain' } })).status, 400);
  assert.equal((await llamar('fede', 'leer', ['x'.repeat(9 * 1024 * 1024)])).status, 200);
  const grande = await llamar('fede', 'leer', ['x'.repeat(10 * 1024 * 1024)]);
  assert.equal(grande.status, 413);
  assert.equal(grande.codigo, 'tamano');
  assert.equal((await llamar('fede', 'leer', [], { cuerpo: '{"args":[1]}' })).resultado, 1, 'el id es opcional para leer');
});

// --- páginas --------------------------------------------------------------------

test('/salud contesta sin ingreso; todo lo demás lo pide', async (t) => {
  const { pedir } = await levantar(t);
  const salud = await pedir('/salud');
  assert.equal(salud.status, 200);
  assert.equal(await salud.text(), 'ok');
  for (const ruta of ['/', '/paso1', '/paso2', '/admin', '/ingreso', '/comun/menu.js', '/comun/menu.css', '/nada', '/api/leer']) {
    assert.equal((await pedir(ruta)).status, 401, ruta);
  }
});

test('encabezados de seguridad en todas las respuestas', async (t) => {
  const { pedir } = await levantar(t);
  const vistos = new Set();
  for (const [ruta, quien] of [['/', 'caro'], ['/', 'caro'], ['/salud'], ['/paso1'], ['/nada', 'caro'], ['/api/x', 'caro'], ['/comun/menu.js', 'caro'], ['/%zz', 'caro']]) {
    const r = await pedir(ruta, quien);
    const csp = r.headers.get('content-security-policy');
    const nonce = /'nonce-([^']+)'/.exec(csp)[1];
    assert.ok(!vistos.has(nonce), 'el nonce no se repite');
    vistos.add(nonce);
    assert.equal(csp.replace(nonce, 'N'), "default-src 'none'; script-src 'self' 'nonce-N'; style-src 'self' 'unsafe-inline'; "
      + "img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(r.headers.get('referrer-policy'));
    assert.equal(r.headers.get('x-powered-by'), null);
    assert.equal(r.headers.get('cache-control'), ruta.startsWith('/comun') ? 'no-cache' : 'no-store', ruta);
  }
});

test('solo se sirven los archivos de la web', async (t) => {
  const { pedir, puerto } = await levantar(t);
  assert.equal((await pedir('/comun/api.js', 'ana')).status, 200);
  assert.match((await pedir('/comun/icono.svg', 'ana')).headers.get('content-type'), /svg/);
  for (const ruta of ['/comun', '/comun/', '/.env', '/comun/.oculto', '/src/config.js', '/package.json']) {
    assert.equal((await pedir(ruta, 'ana')).status, 404, ruta);
  }
  for (const path of ['/../package.json', '/comun/../../package.json', '/comun/..%2f..%2fpackage.json', '/comun/..%5c..%5cpackage.json']) {
    const status = await new Promise((ok, mal) => {
      http.get({ host: '127.0.0.1', port: puerto, path, headers: { 'x-prueba': 'ana' } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', mal);
    });
    assert.ok([400, 403, 404].includes(status), `${path}: ${status}`);
  }
});

test('/paso2 sin suc abre la predeterminada; con una ajena → 403', async (t) => {
  const { pedir } = await levantar(t);
  const abre = async (quien, consulta = '') => {
    const r = await pedir(`/paso2${consulta}`, quien);
    const html = await r.text();
    return { status: r.status, html, ...(r.status === 200 && datosDe(html)) };
  };
  const beto = await abre('beto');
  assert.equal(beto.vista, 'Salta');
  assert.equal(beto.porDefecto, true);
  assert.deepEqual(beto.opciones, ['Río Cuarto', 'Rosario', 'Salta']);
  const otra = await abre('beto', '?suc=rio+cuarto');
  assert.equal(otra.vista, 'Río Cuarto');
  assert.equal(otra.porDefecto, false);
  assert.equal((await abre('caro')).vista, 'GBA', 'con todas y sin predeterminada, la primera por nombre');
  assert.deepEqual((await abre('caro')).opciones, ['GBA', 'Río Cuarto', 'Rosario', 'Salta', 'GC']);
  assert.equal((await abre('caro', '?suc=GC')).vista, 'GC');
  assert.equal((await abre('dani')).vista, 'GC');

  const ajena = await abre('ana', '?suc=Salta');
  const inexistente = await abre('ana', '?suc=Zzz');
  assert.equal(ajena.status, 403);
  assert.equal(inexistente.status, 403);
  const sinNonce = (h) => h.replace(/nonce="[^"]+"/g, '');
  assert.equal(sinNonce(ajena.html), sinNonce(inexistente.html), 'no se distingue ajena de inexistente');
  for (const c of ['?suc=GC', '?suc=*', '?suc=Rosario&suc=Salta']) assert.equal((await abre('ana', c)).status, 403, c);
  assert.equal((await abre('ana', '?suc=')).vista, 'Rosario');
});

test('el selector aparece solo si hay más de una; Grandes Clientes solo con gc', async (t) => {
  const { pedir } = await levantar(t);
  const html = async (quien) => (await pedir('/paso2', quien)).text();
  assert.doesNotMatch(await html('ana'), /<select/);
  const beto = await html('beto');
  assert.match(beto, /<select/);
  assert.match(beto, /<option value="Salta" selected>/);
  assert.doesNotMatch(beto, /Grandes Clientes/);
  assert.match(await html('caro'), /<option value="GC">Grandes Clientes</);
});

test('pestañas según el contexto', async (t) => {
  const { pedir } = await levantar(t);
  const pestanas = async (ruta, quien) => {
    const html = await (await pedir(ruta, quien)).text();
    const nav = /<nav[\s\S]*?<\/nav>/.exec(html)[0];
    return [...nav.matchAll(/<a href="([^"]+)"( aria-current="page")?>/g)].map((m) => m[1] + (m[2] ? '*' : ''));
  };
  assert.deepEqual(await pestanas('/', 'caro'), ['/*', '/paso1', '/paso2', '/admin']);
  assert.deepEqual(await pestanas('/paso2', 'ana'), ['/', '/paso2*']);
  assert.deepEqual(await pestanas('/paso1', 'fede'), ['/paso1*']);
  // Todas las prohibidas, probadas de verdad.
  for (const [quien, rutas] of [['ana', ['/paso1', '/admin']], ['fede', ['/paso2', '/admin']], ['dani', ['/paso1', '/admin']]]) {
    for (const ruta of rutas) assert.equal((await pedir(ruta, quien)).status, 403, `${quien} ${ruta}`);
  }
  const inicio = await pedir('/', 'fede');
  assert.equal(inicio.status, 302, 'sin nada para ver en el Tablero, va a su primera pestaña');
  assert.equal(inicio.headers.get('location'), '/paso1');
});

test('el Tablero dice si la persona ve el total o solo lo suyo', async (t) => {
  const { pedir } = await levantar(t);
  assert.equal(datosDe(await (await pedir('/', 'caro')).text()).tableroGeneral, true);
  assert.equal(datosDe(await (await pedir('/', 'ana')).text()).tableroGeneral, false);
});

test('persona sin accesos: página "sin acceso" con su mail, 403', async (t) => {
  const { pedir } = await levantar(t);
  for (const ruta of ['/', '/paso1', '/paso2', '/admin']) {
    const r = await pedir(ruta, 'nadie');
    assert.equal(r.status, 403, ruta);
    const html = await r.text();
    assert.match(html, /No tenés acceso/);
    assert.match(html, /nadie@example\.com/);
    assert.doesNotMatch(html, /<nav/);
  }
});

test('con acceso a una sucursal que todavía no está en las bases: lo explica', async (t) => {
  const { pedir } = await levantar(t);
  const r = await pedir('/paso2', 'gabi');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Todavía no hay sucursales/);
});

test('lo que se inyecta en la página va escapado', async (t) => {
  const malo = 'Sur</script><script>alert(1)</script><!--\u2028"\'&';
  const { pedir } = await levantar(t, {
    servicios: { sucursales: async () => ['Salta', malo] },
    accesos: [acceso('ana', 'sucursal', 'ver', '*')],
  });
  const r = await pedir(`/paso2?suc=${encodeURIComponent(malo)}`, 'ana');
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.doesNotMatch(html, /<script>alert|<!--|\u2028/);
  assert.equal(datosDe(html).vista, malo);
  const nadie = await pedir('/', '<b>x');
  assert.doesNotMatch(await nadie.text(), /<b>x/);
});

test('los errores propios del almacén pasan como están, no como caída', async (t) => {
  const { llamar } = await levantar(t, {
    metodos: (definir, { almacen }) => {
      const guardar = (versiones) => (ctx) => almacen.commit({ ciclo: ctx.ciclo, id: ctx.id, usuario: ctx.email, versiones });
      definir('guardar', { ambito: 'paso1', permiso: 'cargar' }, guardar({ PASO1: 0 }));
      definir('viejo', { ambito: 'paso1', permiso: 'cargar' }, guardar({ PASO1: 7 }));
    },
  });
  assert.deepEqual((await llamar('caro', 'guardar')).resultado, { versiones: { PASO1: 1 }, repetido: false });
  assert.equal((await llamar('caro', 'guardar')).resultado.repetido, true, 'el id del navegador llega al almacén');
  const r = await llamar('caro', 'viejo', [], { cuerpo: '{"args":[],"id":"otro-id-nuevo"}' });
  assert.equal(r.status, 409);
  assert.equal(r.codigo, 'version');
});

test('una sucursal escrita de dos formas aparece una sola vez', async (t) => {
  const { pedir } = await levantar(t, { servicios: { sucursales: async () => ['Río Cuarto', 'Rio Cuarto', 'Salta'] } });
  assert.deepEqual(datosDe(await (await pedir('/paso2', 'caro')).text()).opciones, ['Río Cuarto', 'Salta', 'GC']);
});

test('si el servicio de etapa contesta vacío, la etapa es 1', async (t) => {
  for (const vacia of [null, undefined, '']) {
    const { llamar } = await levantar(t, {
      servicios: { etapa: async () => vacia },
      metodos: (definir) => definir('guardar', { ambito: 'sucursal', permiso: 'cargar', etapas: ['1'], vistaDe: vistaPrimera }, eco),
    });
    const r = await llamar('ana', 'guardar', ['Rosario']);
    assert.equal(r.status, 200, String(vacia));
    assert.equal(r.resultado.ctx.etapaReal, '1');
  }
});

test('si falla la lista de sucursales pedida por un método: 503', async (t) => {
  const { llamar } = await levantar(t, {
    servicios: { sucursales: async () => { throw new Error('secreto interno'); } },
    // fede no tiene sucursales: la lista la pide solo el método
    metodos: (definir, deps) => definir('lista', { ambito: 'paso1', permiso: 'ver' }, () => deps.sucursales()),
  });
  const r = await llamar('fede', 'lista');
  assert.equal(r.status, 503);
  assert.equal(r.codigo, 'servicio');
  assert.doesNotMatch(r.error, /secreto/);
});

test('el límite de tamaño se dice igual lo corte quien lo corte', async (t) => {
  const { llamar } = await levantar(t, {
    metodos: (definir) => definir('leer', { ambito: 'paso1', permiso: 'ver' }, async () => { throw new ErrorTamano(9.5e6); }),
  });
  const almacen = await llamar('fede', 'leer');
  const cuerpo = await llamar('fede', 'leer', ['x'.repeat(10 * 1024 * 1024)]);
  assert.deepEqual([almacen.status, cuerpo.status], [413, 413]);
  assert.equal(almacen.error, cuerpo.error);
});

test('con una sola opción, el menú dice cuál es', async (t) => {
  const { pedir } = await levantar(t);
  const encabezado = async (ruta, quien, p = pedir) => /<header[\s\S]*?<\/header>/.exec(await (await p(ruta, quien)).text())[0];
  const ana = await encabezado('/paso2', 'ana');
  assert.match(ana, /Sucursal <strong>Rosario<\/strong>/);
  assert.doesNotMatch(ana, /<select/);
  const dani = await encabezado('/paso2', 'dani');
  assert.match(dani, /<strong>Grandes Clientes<\/strong>/);
  assert.doesNotMatch(dani, /Sucursal/);
  assert.doesNotMatch(await encabezado('/', 'ana'), /Rosario/, 'solo en Paso 2');
  assert.doesNotMatch(await encabezado('/paso2', 'gabi'), /Sucursal/, 'todavía no hay ninguna');
  assert.doesNotMatch(await encabezado('/paso2', 'beto'), /<strong>Salta/, 'con varias está el selector');

  const otro = await levantar(t, { servicios: { sucursales: async () => ['<b>Sur'] }, accesos: [acceso('ana', 'sucursal', 'ver', '*')] });
  assert.match(await encabezado('/paso2', 'ana', otro.pedir), /<strong>&lt;b&gt;Sur<\/strong>/);
});
