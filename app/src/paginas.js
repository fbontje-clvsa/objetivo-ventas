// Arma el HTML de cada página: encabezado con el menú, datos para el navegador y contenido.
const { textosCiclo } = require('./ciclo');

const SECCIONES = [
  // Quien no tiene el acceso general ve en el Tablero solo el avance de lo suyo.
  { id: 'tablero', ruta: '/', nombre: 'Tablero', puede: (c) => c.tablero || c.conSucursales || Boolean(c.gc) },
  { id: 'paso1', ruta: '/paso1', nombre: 'Paso 1', puede: (c) => Boolean(c.paso1) },
  { id: 'paso2', ruta: '/paso2', nombre: 'Paso 2', puede: (c) => c.conSucursales || Boolean(c.gc) },
  { id: 'admin', ruta: '/admin', nombre: 'Administración', puede: (c) => c.admin },
];
const seccionesDe = (ctx) => SECCIONES.filter((s) => s.puede(ctx));

const ENTIDADES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapar = (texto) => String(texto).replace(/[&<>"']/g, (c) => ENTIDADES[c]).replace(/[\u2028\u2029]/g, ' ');

// JSON que se puede poner dentro de un <script> sin que lo cierre ni lo comente.
const jsonSeguro = (valor) => JSON.stringify(valor ?? null)
  .replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const nombreVista = (vista) => (vista === 'GC' ? 'Grandes Clientes' : vista);
const opcionesDe = (ctx) => [...ctx.sucursales.map((s) => s.vista), ...(ctx.gc ? ['GC'] : [])];

// Con una sola opción no hay qué elegir, pero igual se dice cuál es.
function selector(opciones, vista) {
  if (!opciones.length) return '';
  if (opciones.length === 1) {
    return `<span class="ov-una">${vista === 'GC' ? '' : 'Sucursal '}<strong>${escapar(nombreVista(vista))}</strong></span>`;
  }
  const lista = opciones.map((o) => `<option value="${escapar(o)}"${o === vista ? ' selected' : ''}>${escapar(nombreVista(o))}</option>`);
  return `<form class="ov-suc" action="/paso2" method="get"><label for="ov-suc">Sucursal</label>
<select id="ov-suc" name="suc" autocomplete="off">${lista.join('')}</select><button type="submit" hidden>Abrir</button></form>`;
}

function menu(ctx, { ciclo, seccion, opciones, vista }) {
  const pestanas = seccionesDe(ctx).map((s) => `<a href="${s.ruta}"${s.id === seccion ? ' aria-current="page"' : ''}>${s.nombre}</a>`);
  return `<a class="ov-saltar" href="#ov-contenido">Ir al contenido</a>
<header class="ov-menu"><strong class="ov-marca">OV ${escapar(ciclo)}</strong>
${pestanas.length ? `<nav aria-label="Secciones">${pestanas.join('')}</nav>` : ''}
${seccion === 'paso2' ? selector(opciones, vista) : ''}
<span class="ov-quien" title="${escapar(ctx.email)}">${escapar(ctx.email)}</span></header>`;
}

function documento({ titulo, cabeza = '', cuerpo }) {
  return `<!doctype html>
<html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapar(titulo)}</title>
<link rel="icon" href="/comun/icono.svg" type="image/svg+xml"><link rel="stylesheet" href="/comun/menu.css">
${cabeza}</head>
<body>${cuerpo}</body></html>`;
}

// Una página del menú. `cuerpo` y `cabeza` son HTML ya armado; `datos` se suma a lo que
// el navegador lee en #ov-datos. Los <script> escritos en la página llevan `nonce`.
function armarPagina({ seccion, ctx, ciclo, vista = null, porDefecto = false, lecturas = [], datos = {}, nonce, cabeza = '', cuerpo }) {
  const { nombre } = SECCIONES.find((s) => s.id === seccion);
  const opciones = seccion === 'paso2' ? opcionesDe(ctx) : [];
  const paraElNavegador = {
    ...datos, seccion, textos: textosCiclo(ciclo), email: ctx.email, vista, porDefecto, opciones, lecturas,
  };
  return documento({
    titulo: `${nombre}${vista ? ` · ${nombreVista(vista)}` : ''} · OV ${ciclo}`,
    // Van en el encabezado para que el menú pueda cambiar de sucursal antes de cargar el resto.
    cabeza: `<script type="application/json" id="ov-datos" nonce="${nonce}">${jsonSeguro(paraElNavegador)}</script>
<script src="/comun/api.js"></script><script src="/comun/menu.js"></script>
${cabeza}`,
    cuerpo: `${menu(ctx, { ciclo, seccion, opciones, vista })}
<main id="ov-contenido" tabindex="-1">${cuerpo}</main>`,
  });
}

// La pantalla se dibuja en el navegador; `defer` mantiene el orden y espera al documento.
const PAGINA_PASO1 = Object.freeze({
  cabeza: `<link rel="stylesheet" href="/paso1/estilos.css">
${['logo', 'calculo', 'app'].map((a) => `<script defer src="/paso1/${a}.js"></script>`).join('\n')}
`,
  cuerpo: '<div id="app"><div class="cargando" role="status">Cargando datos…</div></div>',
});

const aviso = (titulo, ...parrafos) => `<section class="ov-aviso"><h1>${escapar(titulo)}</h1>${
  parrafos.map((p) => `<p>${escapar(p)}</p>`).join('')}</section>`;

// Sin pestañas si la persona no tiene ninguna: así no queda una pantalla vacía.
function paginaSinAcceso({ ctx, ciclo }) {
  const algo = seccionesDe(ctx).length > 0;
  return documento({
    titulo: `Sin acceso · OV ${ciclo}`,
    cuerpo: `${menu(ctx, { ciclo })}<main id="ov-contenido" tabindex="-1">${aviso(
      algo ? 'No tenés acceso a esta página' : 'No tenés acceso a esta aplicación',
      `Entraste como ${ctx.email}.`,
      algo ? 'Podés seguir con las secciones de arriba. Si necesitás esta, pedísela a quien administra la aplicación.'
        : 'Si lo necesitás, pedíselo a quien administra la aplicación y pasale este mail.')}</main>`,
  });
}

function paginaDeAviso({ titulo, textos, enlace }) {
  return documento({
    titulo,
    cuerpo: `<main id="ov-contenido">${aviso(titulo, ...textos)}${
      enlace ? `<p class="ov-enlace"><a href="${escapar(enlace[0])}">${escapar(enlace[1])}</a></p>` : ''}</main>`,
  });
}

module.exports = {
  armarPagina, PAGINA_PASO1, paginaSinAcceso, paginaDeAviso, seccionesDe, opcionesDe, nombreVista, aviso, escapar, jsonSeguro,
};
