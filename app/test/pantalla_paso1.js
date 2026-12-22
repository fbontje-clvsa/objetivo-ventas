// Abre la pantalla del Paso 1 en jsdom contra el servidor de verdad, con el almacén en memoria.
// No es una prueba: la usa paginas_paso1.test.js.
const { JSDOM, VirtualConsole } = require('jsdom');
const { crearMemoria } = require('../src/almacen/memoria');
const { crearServidor } = require('../src/servidor');
const { sembrarPaso1 } = require('../dev/datos_paso1');
const METODOS = require('../src/metodos');

const ACCESOS = [
  ['ana@example.com', 'sucursal', 'cargar', 'Rosario'], ['caro@example.com', 'paso1', 'cargar'],
  ['fede@example.com', 'paso1', 'cargar'], ['gabi@example.com', 'paso1', 'ver'],
];
const REINTENTOS = [1000, 3000, 8000]; // las esperas de web/comun/api.js

// Un servidor por prueba. Quién entra va en un encabezado: así dos personas comparten los datos.
async function levantar(t, { ciclo = 2028, sembrar = sembrarPaso1 } = {}) {
  let hora = Date.UTC(ciclo - 1, 10, 16, 15);
  const almacen = crearMemoria({ reloj: () => { hora += 60_000; return hora; } });
  const accesos = ACCESOS.map(([email, ambito, permiso, sucursal = null]) => ({ email, ambito, permiso, sucursal, predeterminada: false, borrado: false }));
  await almacen.commit({ ciclo, id: 'accesos', usuario: 'prueba@example.com', accion: 'prueba', filas: { accesos } });
  if (sembrar) await sembrar(almacen, ciclo);
  const app = crearServidor({
    config: { ciclo, modo: 'local' }, almacen, identidad: async (req) => req.get('x-quien'),
    servicios: { metodos: METODOS, sucursales: async () => ['Rosario'] }, registrar: () => {},
  });
  const servidor = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const paginas = [];
  t.after(() => {
    for (const w of paginas) w.close();
    servidor.close();
    servidor.closeAllConnections();
  });
  const raiz = `http://127.0.0.1:${servidor.address().port}`;
  const pedir = (ruta, quien, o = {}) => fetch(raiz + ruta, { redirect: 'manual', ...o, headers: { ...o.headers, 'x-quien': quien } });
  return { almacen, ciclo, raiz, pedir, paginas };
}

const espera = (ms = 5) => new Promise((ok) => { setTimeout(ok, ms); });

async function abrir(sitio, quien = 'fede@example.com', { antes } = {}) {
  const html = await (await sitio.pedir('/paso1', quien)).text();
  const errores = [];
  const consola = new VirtualConsole();
  consola.on('jsdomError', (e) => errores.push(e));
  const { window: w } = new JSDOM(html, { url: `${sitio.raiz}/paso1`, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: consola });
  sitio.paginas.push(w);
  const d = w.document;
  // `corte(metodo, seguir)` permite que una prueba conteste en lugar del servidor.
  const p = { w, d, html, errores, urls: [], llamadas: [], bajadas: [], confirmaciones: [], corte: null };

  w.fetch = async (url, o) => {
    p.urls.push(url);
    const metodo = url.split('/').pop();
    p.llamadas.push({ metodo, ...JSON.parse(o.body) });
    const seguir = () => sitio.pedir(url, quien, { method: 'POST', headers: o.headers, body: o.body });
    const respuesta = p.corte ? await p.corte(metodo, seguir) : null;
    if (respuesta instanceof Error) throw respuesta;
    return respuesta || seguir();
  };
  w.AbortSignal.timeout = () => undefined;
  w.confirm = (texto) => { p.confirmaciones.push(texto); return true; };
  w.scrollTo = () => {};
  // Las esperas entre reintentos no se esperan, y los avisos pasajeros no se van.
  const real = w.setTimeout.bind(w);
  w.setTimeout = (f, ms = 0) => (ms > 900 && !REINTENTOS.includes(ms) ? 0 : real(f, 0));
  w.URL.createObjectURL = (blob) => { p.blob = blob; return 'blob:prueba'; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function click() { p.bajadas.push({ nombre: this.download, blob: p.blob }); };

  // Los <script src> se piden al servidor, como haría el navegador; también los que agrega la página.
  const correr = async (src) => {
    p.urls.push(src);
    const r = await sitio.pedir(src, quien);
    if (!r.ok) throw new Error(`${src}: ${r.status}`);
    w.eval(await r.text());
  };
  new w.MutationObserver((cambios) => {
    for (const n of cambios.flatMap((c) => [...c.addedNodes])) {
      if (n.tagName === 'SCRIPT' && n.src) {
        correr(n.getAttribute('src')).then(() => n.dispatchEvent(new w.Event('load')), () => n.dispatchEvent(new w.Event('error')));
      }
    }
  }).observe(d.head, { childList: true });
  if (antes) antes(w);
  for (const s of d.querySelectorAll('script[src]')) await correr(s.getAttribute('src'));
  // jsdom ya terminó de leer el documento: se repite el aviso con el que arranca la página.
  d.dispatchEvent(new w.Event('DOMContentLoaded'));

  p.$ = (sel) => d.querySelector(sel);
  p.$$ = (sel) => [...d.querySelectorAll(sel)];
  p.texto = (sel = '#app') => (p.$(sel)?.textContent || '').replace(/\s+/g, ' ');
  p.hasta = async (condicion, que = 'lo esperado') => {
    for (const fin = Date.now() + 4000; Date.now() < fin;) {
      const v = condicion();
      if (v) return v;
      await espera();
    }
    throw new Error(`No pasó: ${que}. La página dice: ${p.texto('body').slice(0, 1200)}`);
  };
  p.listo = () => p.hasta(() => p.$('#tabla'), 'que cargue');
  p.quieto = async () => { await espera(20); return p.hasta(() => !w.APP.estado.guardando && !p.$('[aria-busy="true"]'), 'que termine de guardar'); };
  p.boton = (texto, dentro = 'body') => {
    const b = p.$$(`${dentro} button`).find((x) => x.getAttribute('aria-label') === texto || x.textContent.trim() === texto);
    if (!b) throw new Error(`No está el botón "${texto}"`);
    return b;
  };
  p.apretar = (texto, dentro) => {
    const b = p.boton(texto, dentro);
    if (b.disabled) throw new Error(`"${texto}" está apagado`);
    b.focus();
    b.click();
  };
  p.guardar = async () => { p.$('#btn-guardar').click(); await p.quieto(); };
  p.celda = (campo, nivel, clave) => p.$$('#tabla [data-foco]').find((x) => x.dataset.foco === `${campo}|${nivel}|${clave}`);
  p.poner = (campo, nivel, clave, valor) => {
    const c = p.celda(campo, nivel, clave);
    if (!c) throw new Error(`No está la celda ${campo} de ${clave}`);
    c.focus();
    c.value = valor;
    const cambio = () => c.dispatchEvent(new w.Event('change', { bubbles: true }));
    if (c.tagName !== 'INPUT') { cambio(); return; }
    // Como en el navegador: al salir de la celda, primero change y después blur, con el foco ya en otro lado.
    c.addEventListener('blur', cambio, { capture: true, once: true });
    c.blur();
  };
  p.escribir = (sel, valor) => { p.$(sel).value = valor; p.$(sel).dispatchEvent(new w.Event('input', { bubbles: true })); };
  p.tecla = (e, key, o) => e.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o }));
  p.fila = (clave) => p.$$('#tabla tr[data-clave]').find((x) => x.dataset.clave === clave);
  p.columna = (titulo) => p.$$('#tabla th').findIndex((x) => x.textContent === titulo);
  p.kg = (clave) => p.fila(clave).children[p.columna(`KG ${sitio.ciclo}`)].textContent;
  p.salida = () => { const e = new w.Event('beforeunload', { cancelable: true }); w.dispatchEvent(e); return e.defaultPrevented; };
  p.excel = async (i = p.bajadas.length - 1) => {
    const lector = new w.FileReader();
    const datos = await new Promise((ok) => { lector.onload = () => ok(lector.result); lector.readAsArrayBuffer(p.bajadas[i].blob); });
    return Buffer.from(datos);
  };
  p.subir = async (bytes) => {
    const previa = p.$('#archivo-excel');
    p.apretar('Importar Excel');
    const entrada = await p.hasta(() => p.$('#archivo-excel') !== previa && p.$('#archivo-excel'), 'el selector de archivo');
    Object.defineProperty(entrada, 'files', { value: [new w.File([new w.Uint8Array(bytes)], 'prueba.xlsx')] });
    entrada.dispatchEvent(new w.Event('change'));
  };
  return p;
}

module.exports = { levantar, abrir, espera };
