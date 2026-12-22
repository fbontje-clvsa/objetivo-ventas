// La pantalla del Paso 1, de punta a punta: la página que manda el servidor, corriendo en jsdom,
// guarda y lee con la API de verdad.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const XLSX = require('@e965/xlsx');
const { cambiarBases } = require('../dev/datos_paso1');
const { levantar, abrir } = require('./pantalla_paso1');

const R01 = 'ALFA|ALFA UNO|PRODUCTO AZUL 01'; // en kg fijos
const R02 = 'ALFA|ALFA UNO|PRODUCTO ROJO 02';
const R03 = 'ALFA|ALFA UNO|PRODUCTO VERDE 03';
const DISC = 'DELTA|DELTA DOS|PRODUCTO VERDE 24';
const LANZAMIENTO = 'BETA|BETA DOS|PRODUCTO BLANCO 25';
const nada = async () => {};
// fetch le agrega Cache-Control al pedido y nunca daría 304.
const estado = (url, headers) => new Promise((ok) => { http.get(url, { headers }, (r) => { r.resume(); ok(r.statusCode); }); });
const json = (status, cuerpo) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
const vencida = () => new Response('<html>', { status: 401, headers: { 'content-type': 'text/html' } });

// --- la página --------------------------------------------------------------------

test('/paso1: menú, título del ciclo, permiso y nada de afuera', async (t) => {
  const sitio = await levantar(t);
  const r = await sitio.pedir('/paso1', 'fede@example.com');
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(html, /<title>Paso 1 · OV 2028<\/title>/);
  assert.match(html, /<header class="ov-menu">.*OV 2028/s);
  assert.match(html, /<a href="\/paso1" aria-current="page">/);
  assert.doesNotMatch(html, /\bSheet|[Gg]oogle|en preparación|https?:\/\//);
  assert.equal((await sitio.pedir('/paso1', 'ana@example.com')).status, 403, 'sin el ámbito paso1');
  assert.match(await (await sitio.pedir('/paso1', 'ana@example.com')).text(), /No tenés acceso/);
  assert.equal((await sitio.pedir('/paso1', 'gabi@example.com')).status, 200);

  const archivos = [...html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css|svg))"/g)].map((m) => m[1]);
  assert.ok(archivos.includes('/paso1/app.js') && archivos.includes('/paso1/estilos.css'));
  assert.ok(!archivos.some((a) => /xlsx/.test(a)), 'la librería de Excel se pide recién al usarla');
  for (const a of [...archivos, '/paso1/xlsx.js', '/paso1/logo.png']) {
    const f = await sitio.pedir(a, 'fede@example.com');
    assert.equal(f.status, 200, a);
    assert.equal(f.headers.get('cache-control'), 'no-cache', a);
    const etag = f.headers.get('etag');
    assert.ok(etag, a);
    assert.equal(await estado(sitio.raiz + a, { 'x-quien': 'fede@example.com', 'if-none-match': etag }), 304, a);
    if (/estilos/.test(a)) assert.doesNotMatch(await f.text(), /@import|url\(|https?:/);
  }
  assert.match(await (await sitio.pedir('/paso1/xlsx.js', 'fede@example.com')).text(), /SheetJS/);
});

test('abre con los datos, y todo lo que pide es de la propia app', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  assert.equal(p.kg('TOTAL'), '208.964');
  assert.match(p.texto('#kpis'), /KG 2028 objetivo sin productos a lanzar208\.964/);
  assert.match(p.texto('#kpis'), /KG 2027 estimado199\.410vs 2028 \+4,8 %/);
  assert.match(p.texto('#cab'), /A oct 2027/);
  assert.equal(p.$('#kpis .kpi:nth-child(2)').title, 'Real ene–oct + PM nov–dic');
  assert.match(p.$('#kpis .kpi:nth-child(3)').title, /nov 2027 – oct 2028/);
  assert.equal(p.$('#estado-guardado').textContent, 'Todo guardado');
  assert.ok(p.urls.length && p.urls.every((u) => u.startsWith('/')), p.urls.join());
  assert.deepEqual(p.errores, []);
});

test('sin bases activas dice qué falta, y deja probar de nuevo', async (t) => {
  const sitio = await levantar(t, { sembrar: nada });
  const p = await abrir(sitio);
  await p.hasta(() => /Todavía no hay bases activas del Paso 1/.test(p.texto()), 'el aviso');
  p.corte = async () => { throw new TypeError('Failed to fetch'); };
  p.apretar('Volver a intentar');
  await p.hasta(() => /No pudimos comunicarnos/.test(p.texto()), 'el aviso de conexión');
});

test('los nombres con signos de HTML se ven como texto', async (t) => {
  const malo = '<img src=x onerror=alert(1)>';
  const sembrar = async (almacen, ciclo) => {
    const datos = [{ clave: `${malo}|S|R`, linea: malo, linea_larga: malo, sublinea: 'S', rubro: 'R', nombre_sac: malo, orden: 1, est_2026: 10, pm_2026: 10, estado: 'activo' }];
    const listas = [['ciclo', String(ciclo)], ['per_cierre', '202710'], ['est_texto', malo], ['bases_texto', `${malo}|PM|Venta`]].map(([nombre, valor]) => ({ nombre, valor }));
    await almacen.commit({
      ciclo, id: 'bases', usuario: 'prueba@example.com', accion: 'prueba', versiones: { BASES: 0 },
      filas: {
        bases_versiones: [{ paso: 1, version: 1, estado: 'activa', per_cierre: '202710' }],
        bases_paso1: Object.entries({ datos, listas }).map(([parte, x]) => ({ version: 1, vista: 'PASO1', parte, json: JSON.stringify(x) })),
      },
    });
  };
  const p = await abrir(await levantar(t, { sembrar }));
  await p.listo();
  assert.ok(p.texto('#tabla').includes(malo));
  p.poner('valor', 'linea', malo, '5');
  p.apretar('Gráficos');
  assert.equal(p.$('img[src="x"]'), null);
});

// --- cargar y guardar ---------------------------------------------------------------

test('cargar % y kg, heredar, guardar y volver a abrir', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  p.poner('valor', 'linea', 'ALFA', '10');
  assert.equal(p.kg(R02), '4.128', '3.753 + 10 %, heredado de la línea');
  assert.equal(p.kg(R01), '4.000', 'el que tiene kilos propios no cambia');
  p.poner('valor', 'sublinea', 'ALFA|ALFA UNO', '20');
  assert.equal(p.kg(R02), '4.504');
  p.poner('modo', 'rubro', R02, 'kg');
  p.poner('valor', 'rubro', R02, '1.500');
  assert.equal(p.kg(R02), '1.500');
  p.poner('base', 'rubro', R03, 'Venta 2026');
  assert.match(p.fila(R03).textContent, /sublinea/);
  assert.equal(p.$('#btn-guardar').textContent, 'Guardar (5)');
  assert.equal(p.w.OV_PENDIENTES(), 5);
  await p.guardar();
  assert.equal(p.$('#estado-guardado').textContent, 'Todo guardado');
  const enviado = p.llamadas.find((l) => l.metodo === 'guardar');
  assert.equal(enviado.args[0].cambios.length, 5);
  assert.equal('resultado' in enviado.args[0], false);
  assert.equal(enviado.args[0].cambios.at(-1).nuevo, 'Venta 2025', 'se guarda el nombre interno');

  const otra = await abrir(sitio, 'gabi@example.com');
  await otra.listo();
  assert.equal(otra.kg(R02), '1.500');
  assert.equal(otra.kg('ALFA'), p.kg('ALFA'));
});

test('escribir y tocar directo Guardar: el botón no desaparece antes del clic', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  const boton = p.$('#btn-guardar');
  const soltar = (tipo) => boton.dispatchEvent(new p.w.Event(tipo, { bubbles: true }));
  soltar('pointerdown');
  p.poner('valor', 'rubro', R02, '9'); // el navegador confirma la celda al apretar en otro lado
  assert.equal(p.$('#btn-guardar'), boton);
  assert.equal(boton.disabled, false);
  soltar('pointerup');
  boton.click();
  await p.quieto();
  assert.equal(p.w.OV_PENDIENTES(), 0);
  assert.equal(p.kg(R02), '4.091');
});

test('elegir en una lista redibuja aunque el navegador no avise que se soltó el botón', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  const lista = p.celda('modo', 'rubro', R02);
  lista.dispatchEvent(new p.w.Event('pointerdown', { bubbles: true }));
  p.poner('modo', 'rubro', R02, 'kg');
  assert.notEqual(p.celda('modo', 'rubro', R02), lista);
});

test('un número que no se entiende no borra lo que había', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.poner('valor', 'linea', 'BETA', 'cinco');
  assert.equal(p.celda('valor', 'linea', 'BETA').value, '5');
  assert.equal(p.w.OV_PENDIENTES(), 0);
  assert.match(p.texto('body'), /No entendí el número/);
});

test('avisa antes de salir solo si hay cambios sin guardar', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  assert.equal(p.salida(), false);
  p.poner('valor', 'linea', 'ALFA', '10');
  assert.equal(p.salida(), true);
  await p.guardar();
  assert.equal(p.salida(), false);
});

test('dos personas cambian lo mismo: dice qué, quién guardó antes y qué quedó', async (t) => {
  const sitio = await levantar(t);
  const [fede, caro] = [await abrir(sitio), await abrir(sitio, 'caro@example.com')];
  await Promise.all([fede.listo(), caro.listo()]);
  caro.poner('valor', 'rubro', R02, '12');
  caro.poner('valor', 'linea', 'BETA', '7');
  await caro.guardar();
  fede.poner('valor', 'rubro', R02, '8');
  await fede.guardar();
  const aviso = fede.texto('#avisos');
  assert.match(aviso, /PRODUCTO ROJO 02/);
  assert.match(aviso, /caro@example\.com/);
  assert.match(aviso, /12 %/);
  assert.match(aviso, /8 %/);
  assert.doesNotMatch(aviso, /BETA/, 'lo que no tocó no es un conflicto');
  assert.equal(fede.celda('valor', 'linea', 'BETA').value, '7', 'trae lo que guardó la otra persona');
  assert.equal(fede.w.OV_PENDIENTES(), 0);
  fede.apretar('Cerrar aviso');
  assert.equal(fede.texto('#avisos'), '');
});

test('la sesión vence con cambios: no se pierde nada y se puede volver a guardar', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  p.poner('valor', 'rubro', R02, '9');
  p.corte = async () => vencida();
  await p.guardar();
  assert.match(p.texto('#avisos'), /Tu sesión venció/);
  assert.equal(p.w.OV_PENDIENTES(), 1);
  assert.equal(p.celda('valor', 'rubro', R02).value, '9');
  p.corte = null;
  await p.guardar();
  assert.equal(p.w.OV_PENDIENTES(), 0);
  assert.equal(p.texto('#avisos'), '');
});

test('guardado dudoso: conserva todo, y al repetirlo no informa un conflicto con uno mismo', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.poner('valor', 'rubro', R02, '9');
  // El primer intento entra pero la respuesta no llega; los siguientes no llegan al servidor.
  let intentos = 0;
  p.corte = async (metodo, seguir) => { intentos += 1; if (intentos === 1) await seguir(); return new TypeError('Failed to fetch'); };
  await p.guardar();
  assert.match(p.texto('#avisos'), /No sabemos si se guardó/);
  assert.equal(p.w.OV_PENDIENTES(), 1);
  assert.equal(new Set(p.llamadas.filter((l) => l.metodo === 'guardar').map((l) => l.id)).size, 1);
  p.corte = null;
  await p.guardar();
  assert.equal(p.texto('#avisos'), '');
  assert.equal(p.w.OV_PENDIENTES(), 0);
});

// --- seguir cargando mientras se guarda -------------------------------------------------

// Deja el guardado esperando: `soltar(respuesta)` lo termina; sin respuesta contesta el servidor.
function demorar(p, metodos = ['guardar']) {
  let soltar;
  const listo = new Promise((ok) => { soltar = ok; });
  p.corte = async (metodo) => (metodos.includes(metodo) ? listo : null);
  return (respuesta = null) => { p.corte = null; soltar(respuesta); };
}
const guardados = (p) => p.llamadas.filter((l) => l.metodo === 'guardar');
// Lo que hace la persona al teclear: cambia el texto y queda el cursor, sin confirmar la celda.
function teclear(p, clave, texto, desde = texto.length, hasta = desde) {
  const c = p.celda('valor', 'rubro', clave);
  c.focus();
  c.value = texto;
  c.setSelectionRange(desde, hasta);
  c.dispatchEvent(new p.w.Event('input', { bubbles: true }));
}
const fallaServidor = () => json(500, { error: 'Falla de prueba', codigo: 'interno' });

for (const [caso, respuesta] of [['entra', () => null], ['falla', fallaServidor],
  ['es rechazado', () => json(400, { error: 'No va.', codigo: 'pedido', claves: [{ nivel: 'rubro', clave: R02 }] })]]) {
  test(`lo que se está escribiendo cuando el guardado ${caso} sigue en la celda, con el cursor donde estaba`, async (t) => {
    const p = await abrir(await levantar(t));
    await p.listo();
    p.poner('valor', 'rubro', R02, '9');
    const soltar = demorar(p);
    p.$('#btn-guardar').click();
    teclear(p, R03, '153', 1, 2);
    soltar(respuesta());
    await p.quieto();
    const c = p.celda('valor', 'rubro', R03);
    assert.equal(c.value, '153');
    assert.equal(p.d.activeElement, c);
    assert.deepEqual([c.selectionStart, c.selectionEnd], [1, 2]);
    c.blur(); // el navegador no avisa con change si el texto lo puso la página
    assert.equal(p.celda('valor', 'rubro', R03).value, '153');
    await p.guardar();
    assert.equal(p.celda('valor', 'rubro', R03).value, '153');
    assert.equal(guardados(p).at(-1).args[0].cambios.at(-1).nuevo, 1.53);
  });
}

test('redibujar por otro motivo tampoco borra lo que se está escribiendo', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  teclear(p, R03, '15');
  p.w.APP.renderParcial();
  assert.equal(p.celda('valor', 'rubro', R03).value, '15');
  assert.equal(p.celda('valor', 'rubro', R03).selectionStart, 2);
  assert.equal(p.salida(), true, 'y avisa si se cierra la página');
});

test('lo confirmado durante un guardado queda para el siguiente, también en la misma celda', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  p.poner('valor', 'rubro', R02, '9');
  const soltar = demorar(p);
  p.$('#btn-guardar').click();
  p.poner('valor', 'rubro', R02, '15');
  p.poner('valor', 'linea', 'BETA', '7');
  assert.equal(p.w.OV_PENDIENTES(), 3, 'hasta que termine cuenta todo');
  soltar();
  await p.quieto();
  assert.equal(p.$('#btn-guardar').textContent, 'Guardar (2)');
  assert.equal(p.celda('valor', 'rubro', R02).value, '15');
  assert.equal(p.celda('valor', 'linea', 'BETA').value, '7');
  assert.equal(guardados(p)[0].args[0].cambios.length, 1, 'el primer guardado llevó solo lo que había');
  assert.equal(guardados(p)[0].args[0].carga.find((c) => c.clave === R02).valor, 0.09);
  await p.guardar();
  assert.equal(guardados(p)[1].args[0].cambios.find((c) => c.clave === R02).anterior, 0.09, 'parte de lo que quedó guardado');
  assert.equal(p.texto('#avisos'), '', 'no es un conflicto con uno mismo');
  assert.equal(p.w.OV_PENDIENTES(), 0);
  const otra = await abrir(sitio, 'gabi@example.com');
  await otra.listo();
  assert.equal(otra.kg(R02), '4.316', '3.753 + 15 %');
});

test('si el guardado falla, lo de antes y lo de durante se guardan juntos', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.poner('valor', 'rubro', R02, '9');
  const soltar = demorar(p);
  p.$('#btn-guardar').click();
  p.poner('valor', 'rubro', R03, '15');
  soltar(fallaServidor());
  await p.quieto();
  assert.match(p.texto('#avisos'), /Falla de prueba/);
  assert.equal(p.$('#btn-guardar').textContent, 'Guardar (2)');
  await p.guardar();
  assert.deepEqual([R02, R03].map((r) => p.celda('valor', 'rubro', r).value), ['9', '15']);
  assert.equal(p.w.OV_PENDIENTES(), 0);
});

test('si se rechaza un rubro, lo cargado durante el guardado queda para guardar', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.poner('valor', 'rubro', R02, '9');
  const soltar = demorar(p);
  p.$('#btn-guardar').click();
  p.poner('valor', 'rubro', R03, '15');
  soltar(json(400, { error: 'No va.', codigo: 'pedido', claves: [{ nivel: 'rubro', clave: R02 }] }));
  await p.quieto();
  assert.equal(p.$('#btn-guardar').textContent, 'Guardar (1)');
  assert.match(p.texto('#avisos'), /PRODUCTO ROJO 02.*9 %/);
  await p.guardar();
  assert.deepEqual([R02, R03].map((r) => p.celda('valor', 'rubro', r).value), ['9', '15']);
  assert.equal(p.w.OV_PENDIENTES(), 1);
});

test('guardado dudoso con más cambios: el siguiente va con otro identificador y no choca con uno mismo', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.poner('valor', 'rubro', R02, '9');
  let n = 0;
  p.corte = async (metodo, seguir) => {
    if (metodo !== 'guardar') return null;
    n += 1;
    if (n === 1) { await seguir(); p.poner('valor', 'rubro', R02, '15'); } // entró, pero la respuesta no llega
    return new TypeError('Failed to fetch');
  };
  await p.guardar();
  assert.match(p.texto('#avisos'), /No sabemos si se guardó/);
  p.corte = null;
  await p.guardar();
  const porId = new Map();
  for (const l of guardados(p)) porId.set(l.id, [...(porId.get(l.id) || []), JSON.stringify(l.args)]);
  assert.equal(porId.size, 2);
  for (const cuerpos of porId.values()) assert.equal(new Set(cuerpos).size, 1, 'un identificador, un solo contenido');
  assert.equal(p.texto('#avisos'), '');
  assert.equal(p.celda('valor', 'rubro', R02).value, '15');
  assert.equal(p.w.OV_PENDIENTES(), 0);
});

test('otra persona cambió lo que se corrigió durante el guardado: se avisa', async (t) => {
  const sitio = await levantar(t);
  const [p, caro] = [await abrir(sitio), await abrir(sitio, 'caro@example.com')];
  await Promise.all([p.listo(), caro.listo()]);
  caro.poner('valor', 'rubro', R03, '12');
  p.poner('valor', 'rubro', R02, '9');
  const soltar = demorar(p);
  p.$('#btn-guardar').click();
  p.poner('valor', 'rubro', R03, '15');
  await caro.guardar();
  soltar();
  await p.quieto();
  await p.guardar();
  assert.match(p.texto('#avisos'), /PRODUCTO VERDE 03.*12 %.*caro@example\.com.*15 %/);
});

// Dos personas en la misma fila. Lo que se carga vale en la unidad que se estaba viendo: nunca pasa un % a kilos ni al
// revés, y si había otra cosa guardada se dice cuál era.
const AZUL07 = 'BETA|BETA UNO|PRODUCTO AZUL 07'; // 12 % propio; su línea, 5 %
const CRUCES = [
  { caso: 'de kilos a %', clave: R01, caro: [['modo', '%'], ['valor', '5']], yo: '4.100', queda: { base: '', modo: 'kg', valor: 4100 }, kg: '4.100', aviso: /AZUL 01Valor: pasó de % a kilos5 %caro@example\.com4\.100 kg/ },
  { caso: 'de % a kilos', clave: R02, caro: [['modo', 'kg'], ['valor', '1.500']], yo: '15', queda: { base: '', modo: '', valor: 0.15 }, kg: '4.316', aviso: /ROJO 02Valor: pasó de kilos a %1\.500 kgcaro@example\.com15 %/ },
  { caso: 'el mismo número en la otra unidad', clave: R02, caro: [['modo', 'kg'], ['valor', '15']], yo: '15', queda: { base: '', modo: '', valor: 0.15 }, kg: '4.316', aviso: /pasó de kilos a %15 kgcaro@example\.com15 %/ },
  { caso: 'otro %', clave: R02, caro: [['valor', '12']], yo: '15', queda: { base: '', modo: '', valor: 0.15 }, kg: '4.316', aviso: /ROJO 02Valor12 %caro@example\.com15 %/ },
  { caso: 'otra base', clave: R02, caro: [['base', 'PM 2027']], yo: '15', queda: { base: 'PM 2026', modo: '', valor: 0.15 }, kg: '4.616', aviso: null },
  { caso: 'lo borró la otra', clave: AZUL07, caro: [['valor', '']], yo: '15', queda: { base: '', modo: '', valor: 0.15 }, kg: '7.531', aviso: /AZUL 07Valorsin valorotra persona15 %/ },
  { caso: 'lo borro yo', clave: AZUL07, caro: [['valor', '20']], yo: '', queda: { base: '', modo: '', valor: null }, kg: '6.876', aviso: /AZUL 07Valor20 %caro@example\.comsin valor/ },
];
const rechazo = (clave) => json(400, { error: 'No va.', codigo: 'pedido', claves: [{ nivel: 'rubro', clave }] });
const CAMINOS = {
  'confirmado durante un guardado': async ({ p, caro, clave, yo }) => {
    p.poner('valor', 'rubro', R03, '7');
    const soltar = demorar(p);
    p.$('#btn-guardar').click();
    p.poner('valor', 'rubro', clave, yo);
    await caro();
    soltar();
    await p.quieto();
  },
  'a medio escribir': async ({ p, caro, clave, yo }) => {
    p.poner('valor', 'rubro', R03, '7');
    const soltar = demorar(p);
    p.$('#btn-guardar').click();
    teclear(p, clave, yo);
    await caro();
    soltar();
    await p.quieto();
    assert.equal(p.celda('valor', 'rubro', clave).value, yo);
    p.d.activeElement.blur();
  },
  'apartado y vuelto a intentar': async ({ p, caro, clave, yo }) => {
    p.poner('valor', 'rubro', clave, yo);
    p.corte = async (metodo) => (metodo === 'guardar' ? rechazo(clave) : null);
    await p.guardar();
    await caro();
    p.corte = null;
    p.poner('valor', 'rubro', R03, '7');
    await p.guardar(); // vuelve a leer con la fila apartada
    p.apretar('Volver a intentar', '#avisos');
  },
  'pendiente de un guardado que falló': async ({ p, caro, clave, yo }) => {
    p.poner('valor', 'rubro', clave, yo);
    p.corte = async (metodo) => (metodo === 'guardar' ? fallaServidor() : null);
    await p.guardar();
    await caro();
    p.corte = null;
  },
};
for (const [camino, recorrerlo] of Object.entries(CAMINOS)) {
  for (const { caso, clave, caro: deCaro, yo, queda, kg, aviso } of CRUCES) {
    test(`cruce de dos personas, ${camino}: ${caso}`, async (t) => {
      const sitio = await levantar(t);
      const [p, otra] = [await abrir(sitio), await abrir(sitio, 'caro@example.com')];
      await Promise.all([p.listo(), otra.listo()]);
      const caro = async () => { for (const [campo, v] of deCaro) otra.poner(campo, 'rubro', clave, v); await otra.guardar(); };
      await recorrerlo({ p, caro, clave, yo });
      // si el guardado falló no se volvió a leer: la base de la otra persona se ve recién al guardar
      if (!(caso === 'otra base' && /falló/.test(camino))) assert.equal(p.kg(clave), kg, 'en pantalla antes de guardar');
      await p.guardar();
      const guardada = (pagina) => { const { base = '', modo = '', valor = null } = pagina.w.APP.estado.modelo.carga.get(`rubro\u0001${clave}`) || {}; return { base, modo, valor }; };
      const lee = await abrir(sitio, 'gabi@example.com');
      await lee.listo();
      assert.deepEqual(guardada(lee), queda, 'lo guardado');
      assert.deepEqual([lee.kg(clave), p.kg(clave)], [kg, kg]);
      assert.equal(p.w.OV_PENDIENTES(), 0);
      if (aviso) assert.match(p.texto('#avisos'), aviso); else assert.equal(p.texto('#avisos'), '');
    });
  }
}

test('si otra persona cambia la celda donde se está escribiendo, se dice en qué unidad se toma', async (t) => {
  const sitio = await levantar(t);
  const [p, caro] = [await abrir(sitio), await abrir(sitio, 'caro@example.com')];
  await Promise.all([p.listo(), caro.listo()]);
  p.poner('valor', 'rubro', R03, '7');
  const soltar = demorar(p);
  p.$('#btn-guardar').click();
  teclear(p, R02, '15');
  caro.poner('modo', 'rubro', R02, 'kg');
  caro.poner('valor', 'rubro', R02, '1.500');
  await caro.guardar();
  soltar();
  await p.quieto();
  assert.match(p.texto('body'), /Otra persona cambió esta celda: ahora tiene 1\.500 kg\. Lo que estás escribiendo se toma como %/);
  // Si se arrepiente y deja el texto como estaba, queda lo de la otra persona a la vista.
  teclear(p, R02, '');
  p.d.activeElement.blur();
  assert.equal(p.celda('valor', 'rubro', R02).value, '1500');
  assert.equal(p.w.OV_PENDIENTES(), 0);
});

test('guardado dudoso que entró, y después cargó otra persona: ese cambio sí se avisa', async (t) => {
  const sitio = await levantar(t);
  const [p, caro] = [await abrir(sitio), await abrir(sitio, 'caro@example.com')];
  await p.listo();
  p.poner('valor', 'rubro', R02, '9');
  let n = 0;
  p.corte = async (metodo, seguir) => { n += 1; if (n === 1) await seguir(); return new TypeError('Failed to fetch'); };
  await p.guardar();
  p.corte = null;
  await caro.w.APP.init();
  await caro.listo();
  caro.poner('modo', 'rubro', R02, 'kg');
  caro.poner('valor', 'rubro', R02, '1.500');
  await caro.guardar();
  await p.guardar();
  assert.match(p.texto('#avisos'), /pasó de kilos a %1\.500 kgcaro@example\.com9 %/);
  assert.equal(p.kg(R02), '4.091');
});

test('borrado dudoso que entró: al volver a cargar no choca con uno mismo', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.poner('valor', 'rubro', AZUL07, '');
  let n = 0;
  p.corte = async (metodo, seguir) => { n += 1; if (n === 1) await seguir(); return new TypeError('Failed to fetch'); };
  await p.guardar();
  p.corte = null;
  p.poner('valor', 'rubro', AZUL07, '15');
  await p.guardar();
  assert.equal(p.texto('#avisos'), '');
  assert.equal(p.kg(AZUL07), '7.531');
});

test('importar sobre una fila que otra persona pasó a kilos: queda el % del Excel y se avisa', async (t) => {
  const sitio = await levantar(t);
  const [p, caro] = [await abrir(sitio), await abrir(sitio, 'caro@example.com')];
  await Promise.all([p.listo(), caro.listo()]);
  const cambiado = editar(await bajarExcel(p), (wb, fila) => fila(R02)('valor', 0.25));
  caro.poner('modo', 'rubro', R02, 'kg');
  caro.poner('valor', 'rubro', R02, '1.500');
  await caro.guardar();
  await previaDe(p, cambiado);
  p.apretar('Aplicar e importar', '.modal');
  await p.quieto();
  assert.equal(p.kg(R02), '4.691');
  assert.match(p.texto('#avisos'), /pasó de kilos a %1\.500 kgcaro@example\.com25 %/);
});

// Se escribe en una celda y se aprieta una lista de la misma fila: la celda se confirma con el botón apretado, la fila
// todavía no se redibuja y la lista cambia sin que llegue el aviso de que se soltó.
for (const { caso, clave, escribe, elige, queda } of [
  { caso: 'valor vacío y Modo kg', clave: R02, escribe: ['valor', '15'], elige: ['modo', 'kg'], queda: { modo: 'kg', valor: 0.15 } },
  { caso: 'valor en kilos y Modo %', clave: R01, escribe: ['valor', '4.100'], elige: ['modo', '%'], queda: { modo: '%', valor: 4100 } },
  { caso: 'valor y Base', clave: R02, escribe: ['valor', '15'], elige: ['base', 'PM 2027'], queda: { base: 'PM 2026', valor: 0.15 } },
  { caso: 'margen y Modo', clave: R01, escribe: ['mnManual', '999'], elige: ['modo', '%'], queda: { modo: '%', valor: 4000, mnManual: 999 } },
  { caso: 'margen y Base', clave: R01, escribe: ['mnManual', '999'], elige: ['base', 'PM 2027'], queda: { base: 'PM 2026', modo: 'kg', valor: 4000, mnManual: 999 } },
]) {
  test(`escribir y elegir enseguida en la misma fila no pierde lo escrito: ${caso}`, async (t) => {
    const sitio = await levantar(t);
    const p = await abrir(sitio);
    await p.listo();
    const lista = p.celda(elige[0], 'rubro', clave);
    lista.dispatchEvent(new p.w.Event('pointerdown', { bubbles: true }));
    p.poner(escribe[0], 'rubro', clave, escribe[1]);
    assert.equal(p.celda(elige[0], 'rubro', clave), lista, 'todavía no se redibujó');
    lista.value = elige[1];
    lista.dispatchEvent(new p.w.Event('change', { bubbles: true }));
    await p.guardar();
    const lee = await abrir(sitio, 'gabi@example.com');
    await lee.listo();
    const { base = '', modo = '', valor = null, mnManual = null } = lee.w.APP.estado.modelo.carga.get(`rubro\u0001${clave}`) || {};
    assert.deepEqual({ base, modo, valor, mnManual }, { base: '', modo: '', valor: null, mnManual: null, ...queda });
    assert.equal(p.texto('#avisos'), '');
  });
}

test('conflicto en un rubro que cambió de nombre: "Tenía" dice los kilos que había', async (t) => {
  const [viejo, nuevo] = [R02, 'ALFA|ALFA UNO|PRODUCTO NARANJA 02'];
  const sitio = await levantar(t);
  const [p, caro] = [await abrir(sitio), await abrir(sitio, 'caro@example.com')];
  await p.listo();
  p.poner('modo', 'rubro', viejo, 'kg');
  p.poner('valor', 'rubro', viejo, '4.000');
  await p.guardar();
  p.poner('modo', 'rubro', viejo, '%');
  p.poner('valor', 'rubro', viejo, '5');
  const { almacen, ciclo } = sitio;
  const partes = (await almacen.leer('bases_paso1', { ciclo, version: 2 })).map(({ vista, parte, json: texto }) => {
    const filas = JSON.parse(texto.replaceAll('PRODUCTO ROJO 02', 'PRODUCTO NARANJA 02'));
    if (parte === 'equivalencias') filas.push({ tipo: 'rubro', desde: viejo, hasta: nuevo });
    return { version: 3, vista, parte, json: JSON.stringify(filas) };
  });
  await almacen.commit({
    ciclo, id: 'prueba-otro-nombre', usuario: 'prueba@example.com', accion: 'prueba', versiones: { BASES: (await almacen.versiones(ciclo)).BASES },
    filas: { bases_versiones: [{ paso: 1, version: 2, estado: 'lista' }, { paso: 1, version: 3, estado: 'activa' }], bases_paso1: partes },
  });
  await caro.w.APP.init();
  await caro.listo();
  caro.poner('valor', 'rubro', nuevo, '4.500');
  await caro.guardar();
  await p.guardar();
  assert.match(p.texto('#avisos'), /PRODUCTO NARANJA 02Valor: pasó de kilos a %4\.500 kgcaro@example\.com5 %/);
});

test('un % en una celda de kilos, o kilos en una de %, no se toma y se dice por qué', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  for (const [nivel, clave, texto, aviso, sigue] of [
    ['rubro', R01, '5%', /Esta celda está en kilos\. Para cargar un porcentaje, cambiá el Modo\./, '4000'],
    ['rubro', AZUL07, '1500 kg', /Esta celda está en %\. Para cargar kilos, cambiá el Modo\./, '12'],
    ['linea', 'BETA', '1500 kg', /Esta celda está en %\. Los kilos se cargan por rubro\./, '5'],
  ]) {
    p.poner('valor', nivel, clave, texto);
    assert.match(p.texto('body'), aviso);
    assert.equal(p.celda('valor', nivel, clave).value, sigue);
  }
  assert.doesNotMatch(p.texto('body'), /No entendí/);
  assert.equal(p.w.OV_PENDIENTES(), 0);
});

test('cambiar de ventana no confirma lo que está a medio escribir', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  teclear(p, R02, '1.5');
  const c = p.celda('valor', 'rubro', R02);
  // la ventana pierde el foco: la celda sigue siendo la activa, y Chromium igual manda los dos eventos
  c.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  c.dispatchEvent(new p.w.FocusEvent('blur'));
  assert.equal(p.celda('valor', 'rubro', R02), c);
  assert.equal(p.w.APP.estado.cambios.length, 0);
  c.value = '1.500';
  c.blur();
  assert.equal(p.w.APP.estado.cambios.length, 1);
});

test('cambiaron las bases durante el guardado: lo que ya no tiene fila queda a la vista', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  p.poner('valor', 'rubro', R01, '4.100');
  const soltar = demorar(p);
  p.$('#btn-guardar').click();
  p.poner('valor', 'rubro', R03, '15');
  await cambiarBases(sitio.almacen, sitio.ciclo);
  soltar();
  await p.quieto();
  assert.match(p.texto('#avisos'), /PRODUCTO VERDE 03.*15 %/);
  assert.equal(p.w.OV_PENDIENTES(), 1);
});

test('Guardar se prende con lo que se está escribiendo, antes de salir de la celda', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  assert.equal(p.$('#btn-guardar').disabled, true);
  teclear(p, R02, '9');
  assert.equal(p.$('#btn-guardar').disabled, false);
});

test('descartar después de guardar sin poder releer: no queda el valor descartado', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.poner('valor', 'rubro', R02, '11');
  p.poner('valor', 'rubro', R03, '13');
  p.corte = async (metodo) => (metodo === 'guardar' ? json(400, { error: 'No va.', codigo: 'pedido', claves: [{ nivel: 'rubro', clave: R02 }] }) : null);
  await p.guardar();
  p.corte = async (metodo) => (metodo === 'getEstado' ? fallaServidor() : null);
  await p.guardar();
  p.apretar('Descartar', '#avisos');
  assert.equal(p.celda('valor', 'rubro', R02).value, '');
  assert.equal(p.kg(R02), '3.866');
  assert.equal(p.celda('valor', 'rubro', R03).value, '13', 'lo guardado sigue');
});

test('los avisos sobre los datos no muestran prefijos internos', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  p.poner('valor', 'rubro', R03, '13');
  await p.guardar();
  await agregar(p, ['LINEA ALFA', 'ALFA UNO', 'PRODUCTO GRIS 30', '15']);
  await cambiarBases(sitio.almacen, sitio.ciclo);
  const otra = await abrir(sitio);
  await otra.listo();
  otra.apretar('Sí', '#cab');
  const avisos = otra.texto('.pop-alertas');
  assert.match(avisos, /PRODUCTO GRIS 30/);
  assert.match(avisos, /Rubro: ALFA › ALFA UNO › PRODUCTO VERDE 03/);
  assert.doesNotMatch(avisos, /NUEVO|rubro: /);
});

test('se guardó pero no se pudo volver a leer: no dice que falló', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.poner('valor', 'rubro', R02, '9');
  p.corte = async (metodo) => (metodo === 'getEstado' ? json(500, { error: 'Algo falló', codigo: 'interno' }) : null);
  await p.guardar();
  assert.match(p.texto('#avisos'), /Se guardó.*Recargá la página/);
  assert.equal(p.w.OV_PENDIENTES(), 0);
  assert.equal(p.celda('valor', 'rubro', R02).value, '9');
});

test('bases nuevas con la página abierta: dice qué no se pudo guardar, lo deja marcado y guarda el resto', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  p.poner('valor', 'rubro', R01, '4.200');
  p.poner('valor', 'rubro', R02, '11');
  p.poner('valor', 'rubro', R03, '13');
  await cambiarBases(sitio.almacen, sitio.ciclo); // R02 queda discontinuado y R03 ya no está
  await p.guardar();

  assert.match(p.texto('#avisos'), /No se pudieron guardar 2 rubros/);
  assert.match(p.texto('#avisos'), /PRODUCTO ROJO 02.*11 %/);
  assert.match(p.texto('#avisos'), /PRODUCTO VERDE 03.*13 %/);
  assert.ok(p.fila(R02).classList.contains('no-guardado') && p.fila(R03).classList.contains('no-guardado'));
  assert.equal(p.fila(R01).classList.contains('no-guardado'), false);
  assert.equal(p.w.OV_PENDIENTES(), 3, 'nada se perdió');
  assert.equal(p.$('#btn-guardar').textContent, 'Guardar (1)', 'se puede guardar el resto');

  await p.guardar();
  assert.equal(p.w.OV_PENDIENTES(), 2);
  assert.equal(p.celda('valor', 'rubro', R01).value, '4200');
  assert.equal(p.fila(R03), undefined, 'ya no está en las bases');
  assert.match(p.texto('#avisos'), /PRODUCTO VERDE 03.*13 %/, 'pero lo que se escribió sigue a la vista');
  assert.equal(p.salida(), true);

  p.apretar('Volver a intentar', '#avisos'); // el primero
  await p.guardar();
  assert.match(p.texto('#avisos'), /No se pudo guardar 1 rubro|No se pudieron guardar 2 rubros/);
  while (p.$$('#avisos button').some((b) => b.textContent === 'Descartar')) p.apretar('Descartar', '#avisos');
  assert.equal(p.w.OV_PENDIENTES(), 0);
  assert.equal(p.texto('#avisos'), '');
});

test('descartar lo que no se pudo guardar vuelve a mostrar lo que había', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.poner('modo', 'rubro', R02, 'kg');
  p.poner('valor', 'rubro', R02, '500');
  p.corte = async (metodo) => (metodo === 'guardar' ? json(400, { error: 'No va.', codigo: 'pedido', claves: [{ nivel: 'rubro', clave: R02 }] }) : null);
  await p.guardar();
  assert.equal(p.$('#btn-guardar').disabled, true);
  p.apretar('Descartar', '#avisos');
  assert.equal(p.kg(R02), '3.866');
  assert.equal(p.w.OV_PENDIENTES(), 0);
  // Corregir la celda marcada la vuelve a poner entre los cambios por guardar.
  p.poner('valor', 'rubro', R02, '6');
  await p.guardar();
  p.poner('valor', 'rubro', R02, '7');
  assert.equal(p.texto('#avisos'), '');
  assert.equal(p.$('#btn-guardar').disabled, false);
  p.corte = null;
  await p.guardar();
  assert.equal(p.w.OV_PENDIENTES(), 0);
});

test('solo mirar: sin controles de carga y con un texto que lo dice', async (t) => {
  const p = await abrir(await levantar(t), 'gabi@example.com');
  await p.listo();
  assert.match(p.texto('#cab'), /Solo lectura/);
  assert.match(p.texto('#cab'), /podés ver y exportar/);
  assert.equal(p.$('#btn-guardar'), null);
  assert.deepEqual(p.$$('#cab select, #tabla input, #tabla select').length, 0);
  for (const b of ['Importar Excel', '+ Rubro']) assert.throws(() => p.boton(b));
  p.apretar('Exportar Excel');
  await p.hasta(() => p.bajadas.length, 'la descarga');
});

// --- rubros nuevos ------------------------------------------------------------------

async function agregar(p, [linea, sublinea, rubro, kg]) {
  p.apretar('+ Rubro');
  for (const [id, v] of Object.entries({ linea, subl: sublinea, rubro, kg })) p.escribir(`#n-${id}`, v);
  p.apretar('Agregar', '.modal');
  await p.quieto();
}

test('agregar un rubro: se ve enseguida, y uno que ya está en las bases se avisa sin mandar nada', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  p.apretar('Línea', '#filtros'); // con todo plegado
  await agregar(p, ['LINEA ALFA', 'ALFA UNO', 'producto azul 01', '10']);
  assert.match(p.texto('#n-error'), /ya está en las bases/i);
  assert.equal(p.llamadas.some((l) => l.metodo === 'agregarRubro'), false);
  p.apretar('Cancelar', '.modal');

  await agregar(p, ['LINEA ALFA', 'ALFA UNO', 'PRODUCTO GRIS 30', '1.500']);
  assert.equal(p.$('.modal'), null);
  const nueva = p.fila('NUEVO|ALFA|ALFA UNO|PRODUCTO GRIS 30');
  assert.ok(nueva, 'la fila se ve, aunque sea un producto a lanzar');
  assert.equal(p.kg(nueva.dataset.clave), '1.500');
  await agregar(p, ['LINEA DELTA', 'DELTA DOS', 'PRODUCTO VERDE 24', '70']);
  assert.ok(p.fila('NUEVO|DELTA|DELTA DOS|PRODUCTO VERDE 24'), 'uno discontinuado se puede relanzar');
  await agregar(p, ['LINEA ALFA', 'ALFA UNO', '', '10']);
  assert.match(p.texto('#n-error'), /obligatorios/);
});

test('alta dudosa: al repetirla no dice que la agregó otra persona', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  let n = 0;
  p.corte = async (metodo, seguir) => {
    if (metodo !== 'agregarRubro') return null;
    n += 1;
    if (n === 1) await seguir();
    return new TypeError('Failed to fetch');
  };
  await agregar(p, ['LINEA ALFA', 'ALFA UNO', 'PRODUCTO GRIS 30', '15']);
  assert.match(p.texto('#n-error'), /No sabemos si se guardó/);
  p.corte = null;
  p.apretar('Agregar', '.modal');
  await p.quieto();
  assert.equal(p.$('.modal'), null);
  assert.equal(p.kg('NUEVO|ALFA|ALFA UNO|PRODUCTO GRIS 30'), '15');
});

// --- Excel ----------------------------------------------------------------------------

const CARGA = { base: 18, modo: 19, valor: 20, clave: 36 };
const editar = (bytes, tocar) => {
  const wb = XLSX.read(bytes);
  tocar(wb, (clave) => { // la fila de esa clave en la hoja principal
    const ws = wb.Sheets[wb.SheetNames[0]];
    const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    const i = filas.findIndex((f) => f[CARGA.clave] === clave);
    return (campo, v) => XLSX.utils.sheet_add_aoa(ws, [[v]], { origin: { r: i, c: CARGA[campo] } });
  });
  return XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
};

test('exportar, cambiar el Excel e importarlo', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  assert.equal(p.w.XLSX, undefined);
  p.apretar('Exportar Excel');
  await p.hasta(() => p.bajadas.length, 'la descarga');
  assert.equal(p.bajadas[0].nombre, 'OV 2028 Paso 1.xlsx');
  assert.ok(p.urls.includes('/paso1/xlsx.js'));
  const original = await p.excel();
  assert.deepEqual(XLSX.read(original).SheetNames, ['OV 2028', 'Listas', 'Nuevos']);

  await p.subir(original);
  await p.hasta(() => /no trae cambios/.test(p.texto('body')), 'el aviso de que no hay cambios');
  assert.equal(p.$('.modal'), null);

  const cambiado = editar(original, (wb, fila) => {
    fila(R02)('valor', 0.25);
    fila(R03)('base', 'PM 2027');
    fila(DISC)('valor', 0.4);
    XLSX.utils.sheet_add_aoa(wb.Sheets.Nuevos, [['LINEA BETA', 'BETA UNO', 'PRODUCTO GRIS 31', '', 90, ''], ['LINEA ALFA', 'ALFA UNO', 'PRODUCTO AZUL 01', '', 5, '']], { origin: 1 });
  });
  await p.subir(cambiado);
  await p.hasta(() => p.$('.modal'), 'la vista previa');
  const previa = p.texto('.modal');
  assert.match(previa, /2 cambio\(s\) y 1 rubro\(s\) nuevo\(s\)/);
  assert.match(previa, /PRODUCTO ROJO 02Valor—25 %/);
  assert.match(previa, /PRODUCTO VERDE 03Base—PM 2027/);
  assert.match(previa, /No se aplica/);
  assert.match(previa, /PRODUCTO VERDE 24.*40 %.*discontinuado/);
  assert.match(previa, /PRODUCTO AZUL 01.*Ya está en las bases/);
  p.apretar('Aplicar e importar', '.modal');
  await p.quieto();
  assert.equal(p.$('.modal'), null);
  assert.equal(p.kg(R02), '4.691', '3.753 + 25 %');
  assert.equal(p.kg('NUEVO|BETA|BETA UNO|PRODUCTO GRIS 31'), '90');
  assert.equal(p.celda('base', 'rubro', R03).value, 'PM 2027');
  assert.equal(p.w.OV_PENDIENTES(), 0);
});

const bajarExcel = async (p) => {
  const n = p.bajadas.length;
  p.apretar('Exportar Excel');
  await p.hasta(() => p.bajadas.length > n, 'la descarga');
  return p.excel();
};
const previaDe = async (p, bytes) => { await p.subir(bytes); await p.hasta(() => p.$('.modal'), 'la vista previa'); return p.texto('.modal'); };

test('importar se frena si mientras tanto se cargó algo', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  const cambiado = editar(await bajarExcel(p), (wb, fila) => fila(R02)('valor', 0.25));
  await p.subir(cambiado);
  p.poner('valor', 'rubro', R03, '15'); // el archivo todavía se está leyendo
  await p.hasta(() => /Guardá primero/.test(p.texto('body')), 'el aviso');
  assert.equal(p.$('.modal'), null);
  assert.equal(p.w.OV_PENDIENTES(), 1);
  await p.guardar();
  await previaDe(p, cambiado);
  p.poner('valor', 'rubro', R03, '16');
  p.apretar('Aplicar e importar', '.modal');
  await p.quieto();
  assert.equal(p.llamadas.some((l) => l.metodo === 'importar'), false);
  assert.equal(p.celda('valor', 'rubro', R03).value, '16');
});

test('importar: kilos escritos en una celda con formato de porcentaje no se aplican, y se dice cómo arreglarlo', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  const trampa = editar(await bajarExcel(p), (wb, fila) => {
    fila(R02)('modo', 'kg'); // la celda de Valor sigue en 0.0%: al escribir 1500, Excel guarda 15
    const ws = wb.Sheets[wb.SheetNames[0]];
    const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    ws[`U${filas.findIndex((f) => f[36] === R02) + 1}`] = { t: 'n', v: 15, z: '0.0%' };
    fila(R03)('valor', 0.07);
  });
  const previa = await previaDe(p, trampa);
  assert.match(previa, /1 cambio\(s\)/);
  assert.match(previa, /No se aplica.*PRODUCTO ROJO 02.*1500%.*formato de porcentaje.*formato de la celda a Número/);
});

test('el Excel explica cómo cargar kilos, y un archivo sin la columna nueva se importa igual', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  const bytes = await bajarExcel(p);
  const ws = XLSX.read(bytes).Sheets['OV 2028'];
  assert.match(ws.S3.v, /kg.*formato Número/);
  assert.equal(ws.AK5.v, 'clave');
  assert.equal(ws.AL5.v, 'MN $/kg efectivo');
  const viejo = editar(bytes, (wb, fila) => {
    fila(R02)('valor', 0.25);
    const h = wb.Sheets['OV 2028'];
    for (const ref of Object.keys(h)) if (/^AL\d/.test(ref) || ref === 'S3') delete h[ref];
    h['!ref'] = h['!ref'].replace('AL', 'AK');
  });
  assert.match(await previaDe(p, viejo), /1 cambio\(s\) y 0 rubro.*25 %/);
});

test('mientras una ventana trabaja, el foco no se escapa', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  const cambiado = editar(await bajarExcel(p), (wb, fila) => fila(R02)('valor', 0.25));
  await previaDe(p, cambiado);
  const soltar = demorar(p, ['importar']);
  p.apretar('Aplicar e importar', '.modal');
  await p.hasta(() => p.$('.modal[aria-busy]'), 'que trabaje');
  assert.ok(p.$('.modal').contains(p.d.activeElement));
  assert.equal(p.tecla(p.d.activeElement, 'Tab'), false, 'Tab no sale de la ventana');
  soltar(fallaServidor());
  await p.quieto();
  assert.equal(p.d.activeElement.textContent, 'Aplicar e importar');
});

test('un Excel de otro ciclo, o con las columnas corridas, no se importa', async (t) => {
  const [otro, sitio] = [await levantar(t, { ciclo: 2030 }), await levantar(t)];
  const viejo = await abrir(otro);
  await viejo.listo();
  viejo.apretar('Exportar Excel');
  await viejo.hasta(() => viejo.bajadas.length, 'la descarga');
  const p = await abrir(sitio);
  await p.listo();
  const de2030 = await viejo.excel();
  await p.subir(de2030);
  await p.hasta(() => /es del OV 2030.*2028/.test(p.texto('#avisos')), 'el aviso de otro ciclo');
  await p.subir(editar(de2030, (wb) => { wb.Sheets['OV 2028'] = wb.Sheets['OV 2030']; wb.SheetNames[0] = 'OV 2028'; }));
  await p.hasta(() => /es del OV 2030/.test(p.texto('#avisos')), 'el aviso aunque le cambien el nombre a la hoja');
  p.apretar('Exportar Excel');
  await p.hasta(() => p.bajadas.length, 'la descarga');
  await p.subir(editar(await p.excel(), (wb) => { XLSX.utils.sheet_add_aoa(wb.Sheets['OV 2028'], [['Otra']], { origin: 'S5' }); }));
  await p.hasta(() => /columnas/.test(p.texto('#avisos')), 'el aviso de columnas');
  await p.subir(Buffer.from('esto no es un Excel'));
  await p.hasta(() => /No se pudo leer el Excel|no tiene la hoja/.test(p.texto('#avisos')), 'el aviso de archivo');
  assert.equal(p.$('.modal'), null);
});

test('importar: si el servidor aparta rubros, se dice cuáles y se importa el resto', async (t) => {
  const sitio = await levantar(t);
  const p = await abrir(sitio);
  await p.listo();
  p.apretar('Exportar Excel');
  await p.hasta(() => p.bajadas.length, 'la descarga');
  const cambiado = editar(await p.excel(), (wb, fila) => { fila(R01)('valor', 4300); fila(R02)('valor', 0.5); });
  await p.subir(cambiado);
  await p.hasta(() => p.$('.modal'), 'la vista previa');
  await cambiarBases(sitio.almacen, sitio.ciclo);
  p.apretar('Aplicar e importar', '.modal');
  await p.quieto();
  assert.match(p.texto('.modal'), /No se aplica.*PRODUCTO ROJO 02/);
  assert.match(p.texto('.modal'), /1 cambio\(s\)/);
  p.apretar('Aplicar e importar', '.modal');
  await p.quieto();
  assert.equal(p.$('.modal'), null);
  assert.equal(p.kg(R01), '4.300');
});

test('Para OP COM baja un Excel y no llama al servidor', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  p.apretar('Para OP COM');
  await p.hasta(() => p.bajadas.length, 'la descarga');
  assert.equal(p.bajadas[0].nombre, 'OV 2028 Para OpCom.xlsx');
  const [cab, total] = XLSX.utils.sheet_to_json(XLSX.read(await p.excel()).Sheets['Para OpCom'], { header: 1 });
  assert.equal(cab[18], 'KG 2028');
  assert.equal(Math.round(total[18]), 208964);
  assert.deepEqual(p.llamadas.map((l) => l.metodo), ['getEstado']);
});

// --- vistas -----------------------------------------------------------------------------

test('Comparativo y Productos a lanzar', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  assert.equal(p.fila(LANZAMIENTO), undefined);
  p.apretar('Sí', '#cab');
  assert.equal(p.kg('TOTAL'), '215.806');
  assert.ok(p.fila(LANZAMIENTO));
  p.apretar('Comparativo');
  assert.ok(p.$('table.comparativo'));
  assert.match(p.texto('#kpis'), /KG 2028 anterior.*versión del 16\/11\/2027.*Productos a lanzar.*KG 2028 actual215\.806/);
  p.apretar('No', '#cab');
  assert.match(p.texto('#kpis'), /KG 2028 actual sin productos a lanzar208\.964/);
  assert.doesNotMatch(p.texto('#kpis'), /Productos a lanzar\+/);
});

test('con teclado: se despliega, se carga con Enter y Tab, y el foco no se pierde', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  const plegar = () => p.$$('#tabla button.plegar').find((b) => b.closest('tr').dataset.clave === 'ALFA');
  assert.equal(plegar().getAttribute('aria-expanded'), 'true');
  plegar().focus();
  plegar().click();
  assert.equal(p.d.activeElement, plegar(), 'el foco sigue en el mismo botón');
  assert.equal(plegar().getAttribute('aria-expanded'), 'false');
  plegar().click();

  const con = (campo, clave) => p.celda(campo, 'rubro', clave);
  con('valor', R02).focus();
  con('valor', R02).value = '9';
  p.tecla(con('valor', R02), 'Tab');
  assert.equal(p.w.OV_PENDIENTES(), 1, 'Tab confirma');
  assert.equal(p.d.activeElement, con('mnManual', R02));
  con('valor', R02).focus();
  p.tecla(con('valor', R02), 'Enter');
  assert.equal(p.d.activeElement, con('valor', R03));

  await p.guardar();
  p.apretar('+ Rubro');
  assert.equal(p.d.activeElement.id, 'n-linea');
  p.tecla(p.d.activeElement, 'Escape');
  assert.equal(p.$('.modal'), null);
  assert.equal(p.d.activeElement.textContent, '+ Rubro');
  p.apretar('Gráficos');
  const barra = p.$('#graficos rect[role="button"]');
  assert.ok(barra.getAttribute('aria-label'));
  p.tecla(barra, 'Enter');
  assert.match(p.texto('#graficos'), /tocá una para ver sus rubros/);
});

test('todos los campos y botones tienen nombre', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  const sinNombre = () => p.$$('#app input, #app select, #app button, .modal input').filter((x) => {
    const label = x.id && p.$(`label[for="${x.id}"]`);
    return !(x.getAttribute('aria-label') || x.closest('label') || label || (x.tagName === 'BUTTON' && x.textContent.trim()));
  }).map((x) => x.outerHTML.slice(0, 120));
  assert.deepEqual(sinNombre(), []);
  p.apretar('+ Rubro');
  assert.deepEqual(sinNombre(), []);
  assert.equal(p.$('.modal').getAttribute('role'), 'dialog');
  p.apretar('Cancelar', '.modal');
  for (const vista of ['Gráficos', 'Comparativo']) { p.apretar(vista); assert.deepEqual(sinNombre(), []); }
});

// --- los años -----------------------------------------------------------------------------

// Pasa por todas las vistas y junta todo lo que se ve o queda en un atributo, y lo que se baja.
async function recorrer(p) {
  const visto = [p.d.title];
  const mirar = () => visto.push(p.$('#app').outerHTML, ...p.$$('.modal, .toast').map((x) => x.outerHTML));
  const click = (texto, dentro) => { p.apretar(texto, dentro); mirar(); };
  mirar();
  click('Sí', '#cab');
  click('Int + Ext');
  click('Interno');
  p.poner('modo', 'rubro', R02, 'kg'); mirar();
  p.poner('valor', 'rubro', R02, 'x'); mirar();
  p.apretar('Guardar (1)'); await p.quieto(); mirar();
  click('+ Rubro'); click('Cancelar', '.modal');
  click('Gráficos');
  for (const i of [0, 1, 2]) {
    p.$$('#graficos .graf-controles .seg')[1].querySelectorAll('button')[i].click();
    for (let g = 0; g < 5; g += 1) { p.apretar('Gráfico siguiente'); mirar(); }
  }
  click('Comparativo');
  click('Margen $');
  click('Kilos');
  click('Mostrar todas');
  click('Tabla');
  p.apretar('Exportar Excel'); await p.hasta(() => p.bajadas.length === 1, 'el Excel'); mirar();
  p.apretar('Para OP COM'); await p.hasta(() => p.bajadas.length === 2, 'el de OP COM'); mirar();
  for (const [i, b] of p.bajadas.entries()) {
    visto.push(b.nombre);
    const wb = XLSX.read(await p.excel(i), { cellFormula: true, bookProps: false });
    visto.push(wb.SheetNames.join());
    for (const ws of Object.values(wb.Sheets)) for (const [ref, c] of Object.entries(ws)) if (ref[0] !== '!') visto.push(`${typeof c.v === 'string' || c.v < 3000 && c.v > 2000 && Number.isInteger(c.v) && c.t === 'n' && /[A-Z]+1$/.test(ref) ? c.v : ''} ${c.f || ''}`);
  }
  return visto.join('\n');
}

test('ciclo 2041: ningún año de hoy quedó escrito a mano, ni en pantalla ni en lo que se baja', async (t) => {
  // Con este ciclo los años verdaderos van de 2032 a 2042: si aparece 2018…2030, es un texto fijo.
  const p = await abrir(await levantar(t, { ciclo: 2041 }));
  await p.listo();
  const todo = await recorrer(p);
  assert.deepEqual([...todo.matchAll(/.{0,40}(?<!\d)20[12]\d(?!\d).{0,40}/g)].map((m) => m[0]).slice(0, 5), []);
  assert.doesNotMatch(todo, /2[56] vs|Sheet|AdmCom/);
  assert.match(todo, /2041/);
  assert.match(todo, /2040 est/);
});

test('ciclo 2028: "2027" es solo el año del estimado, nunca el objetivo', async (t) => {
  const p = await abrir(await levantar(t));
  await p.listo();
  assert.deepEqual(p.$$('#tabla th').map((x) => x.textContent), [
    'Línea', 'Sublínea', 'Rubro', '2019', '2022', '2023', '2024', '2025', '2026', '2027 est', 'PM 12M', 'TEA 8a', 'TEA 5a', 'TEA 3a',
    '27 vs 26', '27 vs PM', 'Mg 27 vs 26', 'Base', 'Modo', 'Valor', 'Origen', 'KG 2028', 'Dif kg vs 2027', 'Var vs 2027', 'Var vs PM', 'Aporte',
    'MN $/kg', 'Masa 2027', 'Masa 2028', 'Dif masa vs 2027', 'Masa vs 2027', 'Masa vs PM', 'Aporte masa',
  ]);
  const todo = await recorrer(p);
  assert.doesNotMatch(todo, /2026 est|PM 2026|Venta 2025/, 'los nombres internos no se ven');
  assert.doesNotMatch(todo, /(OV|KG|Kilos|objetivo|Objetivo de ventas|Margen neto|Masa margen|vs) 2027 (OV|objetivo|·)/);
  assert.doesNotMatch(todo, /(OV|KG|Kilos|VAR|Objetivo de ventas|Comparar|diferencia|Variación) 2027(?! est)/);
});
