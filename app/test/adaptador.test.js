const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { armarPagina } = require('../src/paginas');

const leer = (nombre) => fs.readFileSync(path.join(__dirname, '../web/comun', nombre), 'utf8');
const API = leer('api.js');
const MENU = leer('menu.js');

const json = (status, cuerpo) => ({
  status, ok: status < 300, type: 'basic', headers: { get: () => 'application/json; charset=utf-8' }, json: async () => cuerpo,
});
const html = (status) => ({
  status, ok: status < 300, type: 'basic', headers: { get: () => 'text/html' }, json: async () => { throw new SyntaxError('<'); },
});
const bien = (resultado) => json(200, { resultado });
const corte = new TypeError('Failed to fetch');

// Una página con el adaptador; `respuestas` se consumen en orden.
function pagina(respuestas, { lecturas = ['leer'] } = {}) {
  const errores = [];
  const consola = new VirtualConsole();
  consola.on('jsdomError', (e) => errores.push(e));
  const dom = new JSDOM(`<body><script type="application/json" id="ov-datos">${JSON.stringify({ lecturas })}</script></body>`,
    { url: 'https://ov.example.com/paso2', runScripts: 'outside-only', virtualConsole: consola });
  const w = dom.window;
  const pedidos = [];
  const esperas = [];
  w.fetch = async (url, o) => {
    pedidos.push({ url, ...o, cuerpo: JSON.parse(o.body) });
    const r = respuestas.length > 1 ? respuestas.shift() : respuestas[0];
    if (r instanceof Error) throw r;
    return r;
  };
  // El plazo de cada intento se anota y no corre: uno real dejaría la prueba esperando.
  const plazos = [];
  w.AbortSignal.timeout = (ms) => { plazos.push(ms); return `plazo ${plazos.length}`; };
  // Las esperas largas no se esperan: se anotan.
  const real = w.setTimeout.bind(w);
  w.setTimeout = (f, ms = 0) => { if (ms) esperas.push(ms); return real(f, 0); };
  w.eval(API);
  const llamar = (metodo, ...args) => new Promise((listo) => {
    w.google.script.run
      .withSuccessHandler((valor) => listo({ valor }))
      .withFailureHandler((error) => listo({ error }))[metodo](...args);
  });
  return { w, llamar, pedidos, esperas, plazos, errores };
}
const rato = () => new Promise((ok) => { setTimeout(ok, 40); });

test('llama al método con el formato acordado', async () => {
  const { llamar, pedidos } = pagina([bien({ n: 1 })]);
  assert.deepEqual((await llamar('guardar', 'Rosario', { a: 1 })).valor, { n: 1 });
  const [p] = pedidos;
  assert.equal(p.url, '/api/guardar');
  assert.equal(p.method, 'POST');
  assert.equal(p.redirect, 'manual');
  assert.equal(p.headers['X-OV'], '1');
  assert.equal(p.headers['X-Requested-With'], 'XMLHttpRequest');
  assert.equal(p.headers['Content-Type'], 'application/json');
  assert.deepEqual(p.cuerpo.args, ['Rosario', { a: 1 }]);
  assert.match(p.cuerpo.id, /^[\w-]{16,64}$/);
});

test('null viaja como null', async () => {
  const { llamar, pedidos } = pagina([bien(null)]);
  assert.equal((await llamar('guardar', null, undefined, 'x', undefined)).valor, null);
  assert.deepEqual(pedidos[0].cuerpo.args, [null, null, 'x', null]);
});

test('corte de red al guardar: reintenta con el mismo identificador', async () => {
  const { llamar, pedidos, esperas } = pagina([corte, html(502), json(503, { error: 'x', codigo: 'resultado_desconocido' }), bien('ok')]);
  assert.equal((await llamar('guardar', 1)).valor, 'ok');
  assert.equal(pedidos.length, 4);
  assert.equal(new Set(pedidos.map((p) => p.cuerpo.id)).size, 1);
  assert.deepEqual([...esperas].sort((a, b) => a - b), esperas, 'cada espera es más larga');
  await llamar('guardar', 1);
  assert.notEqual(pedidos[4].cuerpo.id, pedidos[0].cuerpo.id, 'otra llamada, otro identificador');
});

test('un reintento manda lo mismo aunque la página haya cambiado', async () => {
  const { w, pedidos } = pagina([corte, bien('ok')]);
  const celdas = { a: 1 };
  const listo = new Promise((ok) => { w.google.script.run.withSuccessHandler(ok).guardar(celdas); });
  celdas.a = 2;
  await listo;
  assert.deepEqual(pedidos.map((p) => p.cuerpo.args[0].a), [1, 1]);
});

test('si se agotan los reintentos de un guardado, no se sabe si entró', async () => {
  const { llamar, pedidos } = pagina([corte]);
  const { error } = await llamar('guardar', 1);
  assert.equal(pedidos.length, 4);
  assert.match(error.message, /No sabemos si se guardó/);
  assert.match(error.message, /[Vv]olvé a guardar/);
  assert.equal(error.codigo, 'red');
  assert.equal(error.incierto, true);
  const lectura = await llamar('leer', 1);
  assert.doesNotMatch(lectura.error.message, /guard/);
});

test('un intento cortado y después un error: avisa que el anterior pudo guardarse', async () => {
  const otros = [
    [json(409, { error: 'Texto claro', codigo: 'etapa' }), 'etapa'],
    [json(500, { error: 'Texto claro', codigo: 'interno' }), 'interno'],
    [json(403, { error: 'Texto claro', codigo: 'acceso' }), 'acceso'],
  ];
  for (const primero of [corte, html(504), json(503, { error: 'x', codigo: 'resultado_desconocido' })]) {
    for (const [segundo, codigo] of otros) {
      const { llamar, pedidos } = pagina([primero, segundo]);
      const { error } = await llamar('guardar', 1);
      assert.equal(pedidos.length, 2);
      assert.match(error.message, /no sabemos si el intento anterior se guardó/i);
      assert.match(error.message, /recargá la página/i);
      assert.match(error.message, /Texto claro/);
      assert.equal(error.codigo, codigo);
      assert.equal(error.incierto, true);
    }
    const { error } = await pagina([primero, html(401)]).llamar('guardar', 1);
    assert.match(error.message, /^Tu sesión venció/);
    assert.match(error.message, /no sabemos si el intento anterior se guardó/i);
    assert.match(error.message, /volvé a entrar.*recargá/i, 'primero entrar, después recargar');
    assert.equal(error.codigo, 'ingreso');
    assert.equal(error.incierto, true);
  }
});

test('sin un intento dudoso, o si solo se leía, no dice que pudo guardarse', async () => {
  const falla = json(500, { error: 'Texto claro', codigo: 'interno' });
  for (const [respuestas, metodo] of [[[falla], 'guardar'], [[html(401)], 'guardar'], [[corte, falla], 'leer'], [[corte, html(401)], 'leer'], [[corte], 'leer']]) {
    const { error } = await pagina(respuestas).llamar(metodo, 1);
    assert.doesNotMatch(error.message, /no sabemos/i);
    assert.equal(error.incierto, false);
  }
});

test('cada intento tiene un plazo mayor que el guardado más lento, y al vencer reintenta igual', async () => {
  const vencido = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
  const { llamar, pedidos, plazos } = pagina([vencido, bien('ok')]);
  assert.equal((await llamar('guardar', 1)).valor, 'ok');
  assert.equal(pedidos[0].cuerpo.id, pedidos[1].cuerpo.id);
  assert.deepEqual(pedidos.map((p) => p.signal), ['plazo 1', 'plazo 2'], 'un plazo nuevo por intento');
  assert.ok(plazos.every((ms) => ms > 165_000), '135 s del guardado más 30 s de reintentos del servidor');
});

test('401 o respuesta HTML del ingreso: withFailureHandler con "Tu sesión venció" y no se recarga la página', async () => {
  for (const r of [json(401, { error: 'x', codigo: 'ingreso' }), html(401), html(200), html(403),
    { type: 'opaqueredirect', status: 0, ok: false, headers: { get: () => null } }]) {
    const { w, llamar, pedidos } = pagina([r]);
    w.sinGuardar = 'sigue acá';
    const { error } = await llamar('guardar', 1);
    assert.match(error.message, /^Tu sesión venció/);
    assert.equal(error.codigo, 'ingreso');
    assert.equal(pedidos.length, 1, 'no insiste');
    assert.equal(w.sinGuardar, 'sigue acá');
    assert.equal(w.location.href, 'https://ov.example.com/paso2');
    const enlace = w.document.querySelector('.ov-sesion a');
    assert.equal(enlace.getAttribute('href'), '/ingreso');
    assert.equal(enlace.target, '_blank');
  }
});

test('al volver a entrar, el aviso de sesión se va', async () => {
  const { w, llamar } = pagina([html(401), html(401), bien(1)]);
  await llamar('leer');
  await llamar('leer');
  assert.equal(w.document.querySelectorAll('.ov-sesion').length, 1);
  await llamar('leer');
  assert.equal(w.document.querySelectorAll('.ov-sesion').length, 0);
});

test('los errores del servidor llegan con mensaje y código, sin reintentar', async () => {
  for (const [status, codigo] of [[403, 'acceso'], [409, 'version'], [413, 'tamano'], [500, 'interno']]) {
    const { w, llamar, pedidos } = pagina([json(status, { error: 'Texto claro', codigo })]);
    const { error } = await llamar('guardar', 1);
    assert.ok(error instanceof w.Error);
    assert.equal(error.message, 'Texto claro');
    assert.equal(error.codigo, codigo);
    assert.equal(pedidos.length, 1);
  }
  const { error } = await pagina([html(500)]).llamar('guardar', 1);
  assert.doesNotMatch(error.message, /sesión/);
});

test('si el error dice qué claves no sirven, la página las recibe, también después de un corte', async () => {
  const claves = [{ nivel: 'rubro', clave: 'L1|S1|A' }];
  const rechazo = json(400, { error: 'Texto claro', codigo: 'pedido', claves });
  assert.deepEqual((await pagina([rechazo]).llamar('guardar', 1)).error.claves, claves);
  assert.deepEqual((await pagina([corte, rechazo]).llamar('guardar', 1)).error.claves, claves);
  assert.equal((await pagina([json(400, { error: 'x', codigo: 'pedido' })]).llamar('guardar', 1)).error.claves, undefined);
});

test('las cadenas de llamadas son independientes y aceptan cualquier orden', async () => {
  const { w } = pagina([bien('a'), json(500, { error: 'mal', codigo: 'x' }), bien('c')]);
  const anotado = [];
  const base = w.google.script.run.withSuccessHandler((v, u) => anotado.push(['base', v, u]));
  base.withUserObject('dato').withFailureHandler(() => anotado.push(['no'])).uno();
  w.google.script.run.withFailureHandler((e, u) => anotado.push(['falla', e.message, u])).withSuccessHandler(() => anotado.push(['no'])).dos();
  await rato();
  assert.deepEqual(anotado, [['base', 'a', 'dato'], ['falla', 'mal', undefined]]);
  assert.equal(base.tres(), undefined);
  await rato();
  assert.deepEqual(anotado[2], ['base', 'c', undefined]);
  assert.equal(w.google.script.run.then, undefined, 'no parece una promesa');
});

test('un error en el manejador de éxito no llama al de falla', async () => {
  const { w, errores } = pagina([bien(1)]);
  let fallas = 0;
  w.google.script.run.withSuccessHandler(() => { throw new Error('de la página'); }).withFailureHandler(() => { fallas += 1; }).leer();
  await rato();
  assert.equal(fallas, 0);
  assert.equal(errores.length, 1, 'queda a la vista en la consola');
});

test('algo que no se puede mandar va al manejador de falla', async () => {
  const { llamar, pedidos } = pagina([bien(1)]);
  const a = {}; a.a = a;
  assert.ok((await llamar('guardar', a)).error);
  assert.equal(pedidos.length, 0);
});

// --- menú -----------------------------------------------------------------------

const CTX = {
  email: 'ana@example.com', admin: false, paso1: null, tablero: false, gc: null, conSucursales: true,
  sucursales: [{ vista: 'Rosario', permiso: 'cargar' }, { vista: 'Salta', permiso: 'cargar' }],
};
function menu({ porDefecto = false, guardada, pendientes, acepta = true, antes } = {}) {
  const dom = new JSDOM(armarPagina({ seccion: 'paso2', ctx: CTX, ciclo: 2028, vista: 'Rosario', porDefecto, nonce: 'n', cuerpo: '<p>x</p>' }),
    { url: 'https://ov.example.com/paso2', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const idas = [];
  const preguntas = [];
  w.confirm = (texto) => { preguntas.push(texto); return acepta; };
  if (guardada) w.localStorage.setItem('ov-suc:ana@example.com', guardada);
  if (pendientes !== undefined) w.OV_PENDIENTES = () => pendientes;
  if (antes) antes(w);
  w.OV_IR = (url, reemplazar) => idas.push([url, !!reemplazar]); // jsdom no navega
  w.eval(MENU);
  const select = w.document.querySelector('.ov-suc select');
  const elegir = (valor) => { select.value = valor; select.dispatchEvent(new w.Event('change', { bubbles: true })); };
  const salida = () => { const e = new w.Event('beforeunload', { cancelable: true }); w.dispatchEvent(e); return e.defaultPrevented; };
  return { w, idas, preguntas, select, elegir, salida, guardada: () => w.localStorage.getItem('ov-suc:ana@example.com') };
}

test('sin suc en el link va a la última elegida, si todavía es válida', () => {
  assert.deepEqual(menu({ porDefecto: true, guardada: 'Salta' }).idas, [['/paso2?suc=Salta', true]]);
  assert.deepEqual(menu({ porDefecto: true, guardada: 'Rosario' }).idas, []);
  const vieja = menu({ porDefecto: true, guardada: 'Ya No Está' });
  assert.deepEqual(vieja.idas, []);
  assert.equal(vieja.guardada(), null);
  assert.deepEqual(menu({ porDefecto: false, guardada: 'Salta' }).idas, [], 'el link manda');
});

test('recuerda la elegida, no la que abrió por defecto', () => {
  assert.equal(menu({ porDefecto: false }).guardada(), 'Rosario');
  assert.equal(menu({ porDefecto: true }).guardada(), null);
});

test('si el navegador no deja guardar, el menú anda igual', () => {
  const m = menu({ antes: (w) => Object.defineProperty(w, 'localStorage', { get() { throw new Error('bloqueado'); } }) });
  m.elegir('Salta');
  assert.deepEqual(m.idas, [['/paso2?suc=Salta', false]]);
});

test('cambiar de sucursal con cambios sin guardar avisa antes', () => {
  const no = menu({ pendientes: 2, acepta: false });
  no.elegir('Salta');
  assert.match(no.preguntas[0], /2 cambios sin guardar/);
  assert.deepEqual(no.idas, []);
  assert.equal(no.select.value, 'Rosario', 'vuelve a mostrar la que está abierta');
  const si = menu({ pendientes: 1 });
  si.elegir('Salta');
  assert.deepEqual(si.idas, [['/paso2?suc=Salta', false]]);
  assert.equal(si.salida(), false, 'no pregunta dos veces');
  assert.equal(si.salida(), true, 'pero la próxima salida sí');
  const nada = menu({ pendientes: 0 });
  nada.elegir('Salta');
  assert.equal(nada.preguntas.length, 0);
  assert.equal(nada.salida(), false);
});

test('cambiar de pestaña avisa; abrir en otra ventana no', () => {
  const clic = (m, opciones = {}) => {
    const e = new m.w.MouseEvent('click', { bubbles: true, cancelable: true, ...opciones });
    m.w.document.addEventListener('click', (x) => { m.frenado = x.defaultPrevented; x.preventDefault(); });
    m.w.document.querySelector('.ov-menu nav a').dispatchEvent(e);
    return m.frenado;
  };
  assert.equal(clic(menu({ pendientes: 1, acepta: false })), true);
  assert.equal(clic(menu({ pendientes: 1, acepta: true })), false);
  const otra = menu({ pendientes: 1, acepta: false });
  assert.equal(clic(otra, { ctrlKey: true }), false);
  assert.equal(otra.preguntas.length, 0);
});

test('con las flechas del teclado no salta de sucursal hasta confirmar', () => {
  const m = menu();
  const tecla = (key) => m.select.dispatchEvent(new m.w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  tecla('ArrowDown');
  m.elegir('Salta');
  assert.deepEqual(m.idas, []);
  assert.equal(m.w.document.querySelector('.ov-suc button').hidden, false);
  tecla('Enter');
  assert.deepEqual(m.idas, [['/paso2?suc=Salta', false]]);
});
