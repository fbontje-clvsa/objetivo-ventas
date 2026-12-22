// El servidor web: ingreso, páginas, archivos de la web y API.
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const express = require('express');
const { contexto, permisoPara, vistaDe, ErrorAcceso } = require('./accesos');
const { crearRegistro, ejecutar, resolverVista, GC } = require('./api');
const { conCache } = require('./cache');
const { ErrorNoDisponible, respuestaDeError, paraRegistro } = require('./errores');
const { armarPagina, PAGINA_PASO1, paginaSinAcceso, paginaDeAviso, seccionesDe, aviso } = require('./paginas');

const WEB = path.join(__dirname, '../web');
// SheetJS, para importar y exportar Excel: la versión "mini" alcanza, porque solo se usan .xlsx.
const XLSX = require.resolve('@e965/xlsx/dist/xlsx.mini.min.js');
const ACCESOS_MS = 60_000;
const ETAPA_MS = 5_000;
const LIMITE_CUERPO = 10 * 1024 * 1024;
const porNombre = new Intl.Collator('es').compare;

const EN_PREPARACION = {
  tablero: ['Tablero', 'El Tablero está en preparación. Acá vas a ver el avance de la carga.'],
  paso2: ['Paso 2', 'El Paso 2 está en preparación. Acá se va a cargar el objetivo de una sucursal por vez.'],
  admin: ['Administración', 'Administración está en preparación. Acá se van a manejar los accesos, las etapas y las bases.'],
};

async function sinCaidas(leer) {
  try {
    return await leer();
  } catch (error) {
    throw new ErrorNoDisponible(error);
  }
}

// El almacén que reciben los métodos: si falla BigQuery se contesta 503. Los errores
// propios del almacén, que llevan `codigo`, pasan como están.
function almacenSeguro(almacen) {
  const seguro = (nombre) => async (...args) => {
    try {
      return await almacen[nombre](...args);
    } catch (error) {
      throw error?.codigo ? error : new ErrorNoDisponible(error);
    }
  };
  return { leer: seguro('leer'), versiones: seguro('versiones'), commit: seguro('commit') };
}

function encabezados(req, res, next) {
  const nonce = randomBytes(16).toString('base64');
  res.locals.nonce = nonce;
  res.set({
    'Content-Security-Policy': [
      "default-src 'none'", `script-src 'self' 'nonce-${nonce}'`, "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:", "connect-src 'self'", "font-src 'self'", "base-uri 'none'",
      "form-action 'self'", "frame-ancestors 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Cache-Control': 'no-store',
  });
  next();
}

// servicios:
//   sucursales()  las sucursales que existen; quien la implementa decide si la guarda
//   etapa()       la etapa del proceso
//   metodos       [(definir, {config, almacen, reloj, sucursales, olvidarAccesos, olvidarEtapa}) => …]
function crearServidor({ config, almacen: original, identidad, servicios = {}, reloj = Date.now, registrar }) {
  const anotar = registrar || ((dato) => console.error(JSON.stringify(dato)));
  const almacen = almacenSeguro(original);
  const { ciclo } = config;
  const leerSucursales = () => sinCaidas(servicios.sucursales || (async () => []));
  const leerEtapa = servicios.etapa || (async () => (await almacen.leer('proceso_estado', { ciclo }))[0]?.etapa);

  const accesos = conCache(() => sinCaidas(() => almacen.leer('accesos', { ciclo })), { dura: ACCESOS_MS, ahora: reloj });
  // Sin nada guardado todavía, el proceso está en la etapa 1.
  const etapa = conCache(async () => (await sinCaidas(leerEtapa)) || '1', { dura: ETAPA_MS, ahora: reloj });

  const registro = crearRegistro();
  const deps = {
    config, almacen, reloj, sucursales: leerSucursales, olvidarAccesos: accesos.olvidar, olvidarEtapa: etapa.olvidar,
  };
  for (const agregar of servicios.metodos || []) agregar(registro.definir, deps);
  const lecturas = registro.lista().filter((m) => m.permiso === 'ver').map((m) => m.nombre);

  // Lo que puede hacer la persona, con `sucursales` ya abierto en las que existen: '*' se
  // reemplaza por la lista, que nunca incluye Grandes Clientes. `conSucursales` dice si
  // tiene alguna habilitada aunque todavía no esté en las bases.
  async function persona(email) {
    const filas = await accesos.leer();
    const ctx = contexto(filas, email, { adminInicial: config.adminInicial });
    const conSucursales = ctx.sucursales.length > 0;
    const vistas = new Map();
    if (conSucursales) {
      for (const vista of await leerSucursales()) {
        const permiso = permisoPara(ctx, 'sucursal', vista);
        if (permiso && !vistas.has(vistaDe(vista))) vistas.set(vistaDe(vista), { vista, permiso });
      }
    }
    const sucursales = [...vistas.values()].sort((a, b) => porNombre(a.vista, b.vista));
    const predeterminada = (vistas.get(vistaDe(ctx.predeterminada)) || sucursales[0])?.vista ?? null;
    return { ...ctx, sucursales, predeterminada, conSucursales };
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('case sensitive routing', true);
  Object.assign(app.locals, { registro, olvidarAccesos: accesos.olvidar, olvidarEtapa: etapa.olvidar });

  app.use(encabezados);
  app.get('/salud', (req, res) => { res.type('text').send('ok'); });

  // De acá para abajo, todo pide ingreso.
  app.use(async (req, res, next) => {
    res.locals.email = await identidad(req);
    next();
  });

  // --- API ---
  // Otro sitio no puede agregar este encabezado sin permiso, y nunca se lo damos.
  const mismoOrigen = (req, res, next) => {
    if (req.get('x-ov') === '1') return next();
    return res.status(403).json({ error: 'Este pedido no salió de la aplicación.', codigo: 'origen' });
  };
  const buscarMetodo = (req, res, next) => {
    res.locals.metodo = registro.buscar(req.params.nombre);
    if (res.locals.metodo) return next();
    return res.status(404).json({ error: 'La aplicación no tiene esa función. Recargá la página.', codigo: 'metodo' });
  };
  app.post('/api/:nombre', mismoOrigen, buscarMetodo, express.json({ limit: LIMITE_CUERPO }), async (req, res) => {
    const quien = await persona(res.locals.email);
    const resultado = await ejecutar(res.locals.metodo, req.body, { persona: quien, ciclo, leerEtapa: etapa.leer });
    res.json({ resultado: resultado ?? null });
  });
  app.use('/api', (req, res) => { res.status(404).json({ error: 'Esa dirección no existe.', codigo: 'metodo' }); });

  // --- páginas ---
  // `elegir(ctx, req)` devuelve lo propio de esa página: vista, porDefecto y datos.
  const pagina = (seccion, elegir = () => ({})) => async (req, res) => {
    const ctx = await persona(res.locals.email);
    res.locals.ctx = ctx;
    const propias = seccionesDe(ctx);
    if (!propias.some((s) => s.id === seccion)) {
      if (seccion === 'tablero' && propias.length) return res.redirect(302, propias[0].ruta);
      throw new ErrorAcceso();
    }
    const { cuerpo = aviso(...EN_PREPARACION[seccion]), ...propio } = elegir(ctx, req);
    return res.send(armarPagina({ seccion, ctx, ciclo, lecturas, nonce: res.locals.nonce, cuerpo, ...propio }));
  };

  app.get('/', pagina('tablero', (ctx) => ({ datos: { tableroGeneral: ctx.tablero } })));
  app.get('/paso1', pagina('paso1', () => PAGINA_PASO1));
  app.get('/paso2', pagina('paso2', (ctx, req) => {
    const pedida = req.query.suc || null;
    const vista = pedida === null ? ctx.predeterminada ?? (ctx.gc ? GC : null) : resolverVista(ctx, pedida).vista;
    if (vista === GC && !ctx.gc) throw new ErrorAcceso();
    if (vista === null) {
      return { cuerpo: aviso('Paso 2', 'Todavía no hay sucursales para mostrar. Van a aparecer cuando estén cargadas las bases.') };
    }
    return { vista, porDefecto: pedida === null };
  }));
  app.get('/admin', pagina('admin'));
  // Adonde lleva el aviso de sesión vencida: entra de nuevo sin tocar la otra pestaña.
  app.get('/ingreso', (req, res) => {
    res.send(paginaDeAviso({
      titulo: 'Listo, ya entraste', textos: ['Podés cerrar esta pestaña y seguir en la que estabas: lo que no guardaste sigue ahí.'], enlace: ['/', 'Ir al inicio'],
    }));
  });

  app.get('/paso1/xlsx.js', (req, res) => { res.sendFile(XLSX, { cacheControl: false, headers: { 'Cache-Control': 'no-cache' } }); });
  app.use(express.static(WEB, {
    index: false, redirect: false, dotfiles: 'ignore', setHeaders: (res) => { res.set('Cache-Control', 'no-cache'); },
  }));
  app.use((req, res) => {
    res.status(404).send(paginaDeAviso({ titulo: 'Esta página no existe', textos: ['Revisá la dirección.'], enlace: ['/', 'Ir al inicio'] }));
  });

  // --- errores ---
  app.use((error, req, res, next) => {
    const respuesta = respuestaDeError(error);
    const { status, ...cuerpo } = respuesta;
    if (status >= 500) {
      anotar({
        severity: 'ERROR', incidente: cuerpo.incidente, status, metodo: res.locals.metodo?.nombre,
        ruta: res.locals.metodo ? undefined : req.path.slice(0, 100), ...paraRegistro(error),
      });
    }
    if (res.headersSent) return next(error);
    res.status(status);
    if (req.originalUrl.startsWith('/api/')) return res.json(cuerpo);
    if (status === 403 && res.locals.ctx) return res.send(paginaSinAcceso({ ctx: res.locals.ctx, ciclo }));
    const titulo = { 400: 'El pedido no es válido', 401: 'No pudimos verificar tu ingreso', 503: 'La aplicación no está disponible' }[status] || 'Algo falló';
    return res.send(paginaDeAviso({ titulo, textos: [cuerpo.error], enlace: ['/', 'Volver a intentar'] }));
  });

  return app;
}

module.exports = { crearServidor };
