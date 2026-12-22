// Paso 1: la Gerencia define el objetivo por rubro. El cálculo es el de web/paso1/calculo.js,
// el mismo archivo que usa la pantalla; acá se lee, se controla, se fusiona y se guarda.
const { createHash } = require('node:crypto');
const OV = require('../../web/paso1/calculo.js');
const { conCache } = require('../cache');
const { conReintento } = require('../almacen/interfaz');
const { ErrorPedido, ErrorBases } = require('../errores');
const { crearClaves, ponerAlDia, llave } = require('./paso1_claves');
const { leerPedido, lista, MAXIMO, CAMPOS } = require('./paso1_pedido');

const VISTA = 'PASO1';
const PARTES = ['datos', 'listas', 'anual', 'me', 'equivalencias'];
const ZONA = 'America/Argentina/Buenos_Aires';
const REPETIDO = 'Ese guardado ya se usó con otros datos, y lo de ahora no se guardó. Recargá la página y probá de nuevo.';

const FECHA_HORA = new Intl.DateTimeFormat('sv-SE', { timeZone: ZONA, dateStyle: 'short', timeStyle: 'medium' });
const DIA = new Intl.DateTimeFormat('es-AR', { timeZone: ZONA, day: 'numeric', month: 'numeric', year: 'numeric' });

const limpia = (clave) => String(clave).trim().normalize('NFC');
const oVacio = (v) => v ?? ''; // la pantalla espera '' en una celda vacía, como daba la planilla
const oNulo = (v) => (v === '' || v === undefined ? null : v);
const deFila = (fila, campo) => oNulo(fila?.[campo === 'mnManual' ? 'mn_manual' : campo]);
const porTexto = (a, b) => (a < b ? -1 : Number(a > b));
const masNueva = (a, b) => porTexto(b.fecha, a.fecha) || porTexto(b.id_guardado, a.id_guardado);

// --- bases ----------------------------------------------------------------------

function leerParte(filas, parte, version) {
  // Si una parte se escribió dos veces, vale la última.
  const [fila] = filas.filter((f) => f.parte === parte).sort((a, b) => porTexto(b.fecha, a.fecha));
  if (!fila) return [];
  try {
    const datos = JSON.parse(fila.json);
    if (Array.isArray(datos)) return datos.map((d) => Object.fromEntries(Object.entries(d).map(([c, v]) => [c, oVacio(v)])));
  } catch { /* se informa abajo */ }
  throw new ErrorBases(`No se pueden leer las bases del Paso 1 (versión ${version}, parte ${parte}). Avisale a quien administra la aplicación.`);
}

const listasDe = (bases) => Object.fromEntries(bases.listas.map((l) => [l.nombre, String(l.valor)]));
// Hasta qué mes las bases ya tienen venta en vez de PM.
const corteDe = (listas) => listas.mes_abierto || listas.per_cierre || '';

// --- carga ----------------------------------------------------------------------

// Lo cargado, con las claves de hoy: lo de una clave que ya no está pasa a la que la reemplaza,
// si esa no tiene carga propia. Nada se reescribe.
// `viejas` dice, por clave, qué filas guardadas quedan reemplazadas cuando se la vuelve a
// guardar: sin eso, al borrar la nueva volvería a aparecer la vieja. `mudada` es la que hoy se
// lee con la clave nueva; lo que dicen las demás se pierde.
function cargasDeHoy(filas, actual) {
  const cargas = new Map();
  const viejas = new Map();
  const reemplaza = (k, guardada, mudada) => viejas.set(k, [...(viejas.get(k) || []), { guardada, mudada }]);
  const poner = (x, guardada) => {
    const k = llave(x);
    const primera = !cargas.has(k);
    if (primera) cargas.set(k, x);
    if (guardada.clave !== x.clave) reemplaza(k, guardada, primera);
  };

  const mudadas = [];
  for (const guardada of [...filas].sort(masNueva)) {
    const x = {
      nivel: guardada.nivel, clave: limpia(guardada.clave), base: oVacio(guardada.base), modo: oVacio(guardada.modo),
      valor: oVacio(guardada.valor), mn_manual: oVacio(guardada.mn_manual), usuario: guardada.usuario, fecha: guardada.fecha,
    };
    const clave = actual(x.nivel, x.clave);
    if (clave !== x.clave) mudadas.push({ guardada, x, clave });
    else poner(x, guardada);
  }
  for (const { guardada, x, clave } of mudadas) {
    const nueva = { ...x, clave };
    if (cargas.has(llave(nueva))) { // ya tiene la suya: la vieja queda a la vista, como sin datos
      cargas.set(llave(x), x);
      reemplaza(llave(nueva), guardada, false);
    } else poner(nueva, guardada);
  }
  return { cargas: [...cargas.values()].sort((a, b) => porTexto(llave(a), llave(b))), viejas };
}

const cargaParaPantalla = ({ nivel, clave, base, modo, valor, mn_manual, usuario, fecha }) => ({
  key: `${nivel}|${clave}`, nivel, clave, base, modo, valor, mn_manual, usuario, fecha: FECHA_HORA.format(new Date(fecha)),
});
const nuevoParaPantalla = (n) => ({
  clave: n.clave, linea: oVacio(n.linea), sublinea: oVacio(n.sublinea), rubro: oVacio(n.rubro), id_rubro: oVacio(n.id_rubro),
  mn_est: oVacio(n.mn_est), usuario: n.usuario, fecha: FECHA_HORA.format(new Date(n.fecha)), activo: n.activo === false ? 'no' : 'si',
});

// --- fotos ----------------------------------------------------------------------

function ultimaFoto(filas) {
  const [ultima] = [...filas].sort(masNueva);
  if (!ultima) return null;
  return filas.filter((f) => f.foto === ultima.foto).sort((a, b) => porTexto(a.clave, b.clave)).map((f) => ({
    clave: f.clave, kg: f.kg, fecha: f.fecha, ...JSON.parse(f.detalle || '{}'),
  }));
}

// La última foto con las columnas de OV.COLS_ANTERIOR, para el Comparativo.
// `pm_cerrado` es el PM que la foto tenía para los meses que cerraron desde entonces: la foto
// guarda su PM mes por mes (`pm_meses`, solo los que estaban sin cerrar) y acá se suman los
// que en las bases de hoy ya son venta. Lo que queda sigue siendo `pm_resto`.
// Un rubro de las bases y el mismo agregado a mano (un relanzamiento) son uno solo: queda la fila
// que tenía datos, con la clave del que hoy cuenta. Así, que el rubro vuelva a las bases no
// cambia si es o no un producto a lanzar.
function anteriorDeFoto(completa, { modelo, actual, mismoRubro }, corte) {
  if (!completa) return [];
  const relanzado = (f) => {
    const par = mismoRubro.get(actual('rubro', f.clave));
    return par && f.clave !== par.agregado ? par : null;
  };
  const conDatos = (f) => Boolean(f.kg || f.est_2026 || f.pm_2026);
  const foto = completa.filter((f) => conDatos(f) || !relanzado(f) || relanzado(f).vigente === relanzado(f).agregado);
  const hoy = (f) => {
    const par = conDatos(f) ? relanzado(f) : null;
    if (par) return par.vigente;
    return nodo(f.clave) ? f.clave : actual('rubro', f.clave);
  };
  const propias = new Set(foto.map((f) => f.clave));
  const nodo = (clave) => {
    const n = modelo.indice.get(clave);
    return n?.nivel === 'rubro' ? n : null;
  };
  return foto.map((f) => {
    const otra = hoy(f);
    const renombrada = otra !== f.clave && !propias.has(otra);
    if (renombrada) propias.add(otra);
    const clave = renombrada ? otra : f.clave;
    const { linea, sublinea, rubro } = nodo(clave) || f; // con el nombre y el lugar de hoy
    const cerrado = Object.entries(f.pm_meses || {}).reduce((t, [mes, kg]) => (mes <= corte ? t + kg : t), 0);
    return {
      clave, linea: oVacio(linea), sublinea: oVacio(sublinea), rubro: oVacio(rubro),
      est_2026: f.est_2026 || 0, real_ytd: f.real_ytd || 0, pm_cerrado: cerrado, pm_resto: (f.pm_resto || 0) - cerrado, pm_2026: f.pm_2026 || 0,
      base_ef: oVacio(f.base_ef), modo_ef: oVacio(f.modo_ef), valor_ef: oVacio(f.valor_ef), kg_2027: f.kg || 0, mn: oVacio(f.mn),
    };
  });
}

// --- servicio -------------------------------------------------------------------

// `reintento` cambia las esperas de conReintento (pruebas).
function crearPaso1({ almacen, reintento }) {
  let enMemoria = { version: null, ciclo: null, cache: null };

  // Las partes de una versión no cambian: se leen una sola vez mientras siga activa.
  function basesDe(ciclo, version) {
    if (enMemoria.version !== version || enMemoria.ciclo !== ciclo) {
      const obtener = async () => {
        const filas = await almacen.leer('bases_paso1', { ciclo, version, vista: VISTA, parte: PARTES });
        const bases = Object.fromEntries(PARTES.map((p) => [p, leerParte(filas, p, version)]));
        const listas = listasDe(bases);
        if (!bases.datos.length) throw new ErrorBases(`Las bases activas del Paso 1 (versión ${version}) no traen datos. Avisale a quien administra la aplicación.`);
        if (listas.ciclo !== String(ciclo)) throw new ErrorBases(`Las bases activas del Paso 1 (versión ${version}) no son del ciclo ${ciclo}. Avisale a quien administra la aplicación.`);
        return bases;
      };
      enMemoria = { version, ciclo, cache: conCache(obtener, { dura: Infinity, ahora: () => 0 }) };
    }
    return enMemoria.cache.leer();
  }

  async function leerTodo({ ciclo }, { conFotos = false } = {}) {
    const versiones = await almacen.versiones(ciclo); // siempre antes que las filas
    const [activas, cargas, filasNuevos, fotos] = await Promise.all([
      almacen.leer('bases_versiones', { ciclo, paso: 1, estado: 'activa' }),
      almacen.leer('paso1_cargas', { ciclo }),
      almacen.leer('paso1_nuevos', { ciclo }),
      conFotos ? almacen.leer('paso1_resultado', { ciclo }) : [],
    ]);
    const [activa] = activas.sort(masNueva);
    if (!activa) throw new ErrorBases('Todavía no hay bases activas del Paso 1. Las prepara y las activa quien administra la aplicación.');
    const bases = await basesDe(ciclo, activa.version);
    const claves = crearClaves(bases, filasNuevos.sort((a, b) => porTexto(a.fecha, b.fecha) || porTexto(a.clave, b.clave)).map(nuevoParaPantalla));
    const listas = listasDe(bases);
    const foto = ultimaFoto(fotos);
    return {
      versiones, version: activa.version, bases, claves, nuevos: claves.nuevos, listas, foto,
      ...cargasDeHoy(cargas, claves.actual),
      anterior: anteriorDeFoto(foto, claves, corteDe(listas)),
    };
  }

  async function getEstado(ctx) {
    const { bases, nuevos, cargas, anterior, foto } = await leerTodo(ctx, { conFotos: true });
    // Los nombra el Comparativo. Salen de la foto, no de las bases.
    const deLaFoto = foto ? [
      { nombre: 'anterior_nombre', valor: `versión del ${DIA.format(new Date(foto[0].fecha))}` },
      { nombre: 'anterior_per_cierre', valor: oVacio(foto[0].per_cierre) },
    ] : [];
    return {
      datos: bases.datos, nuevos, carga: cargas.map(cargaParaPantalla), listas: [...bases.listas, ...deLaFoto],
      anual: bases.anual, me: bases.me, anterior, usuario: ctx.email, puedeEditar: ['cargar', 'revisar'].includes(ctx.permiso),
    };
  }

  // Lee, arma y guarda; si otra persona guardó en el medio, empieza de nuevo. `armar(estado)`
  // devuelve {filas, detalle, respuesta}: `detalle` va al registro de cambios y `respuesta` es
  // siempre la del intento que entró. Queda guardada, porque si se cortó la conexión el mismo
  // pedido vuelve con el mismo id, y ahí todo parecería ya cargado por otro.
  async function escribir(ctx, accion, contenido, armar, opciones) {
    const { ciclo, id, email: usuario } = ctx;
    if (!id) throw new ErrorPedido('Falta el identificador del guardado. Recargá la página y probá de nuevo.');
    const huella = createHash('sha256').update(JSON.stringify([accion, contenido])).digest('hex');
    const yaGuardado = async () => {
      const [previo] = await almacen.leer('guardados', { ciclo, id_guardado: id, usuario });
      if (!previo) return null;
      if (previo.resumen?.huella !== huella) throw new ErrorPedido(REPETIDO);
      return previo.resumen.respuesta;
    };
    let salida;
    try {
      salida = await conReintento(async () => {
        const estado = await leerTodo(ctx, opciones);
        const { filas, detalle, respuesta } = await armar(estado);
        const { repetido } = await almacen.commit({
          ciclo, id, usuario, accion, filas, resumen: { ...detalle, respuesta, huella },
          versiones: { PASO1: estado.versiones.PASO1 ?? 0 }, solo_leidas: { BASES: estado.versiones.BASES ?? 0 },
        });
        return repetido ? null : respuesta;
      }, reintento);
    } catch (error) {
      const previa = error instanceof ErrorPedido ? await yaGuardado() : null;
      if (!previa) throw error;
      return previa;
    }
    return salida ?? yaGuardado();
  }

  // Suma lo que mandó la pantalla a lo que hay guardado ahora. Solo cambian los campos tocados.
  function fusionar(estado, pedido) {
    const { cambios, carga, altas, omitidos, dormidas, origen } = ponerAlDia(pedido, estado);
    const deNuevo = (n, mas) => ({ nivel: 'rubro', clave: n.clave, anterior: null, ...mas });
    const guardado = (clave) => estado.cargas.find((c) => c.nivel === 'rubro' && c.clave === clave)?.valor;
    const kilos = (clave) => carga.find((c) => c.nivel === 'rubro' && c.clave === clave).valor;
    const claveOmitida = new Set(omitidos.map((n) => n.clave));
    const todos = [
      ...cambios.filter((c) => c.campo !== 'nuevo' || !claveOmitida.has(c.clave)),
      ...altas.map((n) => deNuevo(n, { campo: 'nuevo' })),
      // Lo agregó otra persona con sus kilos: si son distintos, es un conflicto.
      ...omitidos.map((n) => deNuevo(n, { campo: 'valor', anterior: guardado(n.clave) === kilos(n.clave) ? kilos(n.clave) : null })),
      ...dormidas.flatMap((c) => CAMPOS.map((campo) => ({ nivel: c.nivel, clave: c.clave, campo, anterior: deFila(c, campo) }))),
    ];

    const r = OV.fusionarCarga(estado.cargas, todos, carga);
    const antes = new Map(estado.cargas.map((c) => [llave(c), c]));
    const despues = new Map(r.filas.map((c) => [llave(c), c]));
    const claveAlta = new Set(altas.map((n) => llave(deNuevo(n))));
    const filas = new Map();
    const registro = [];
    const guardar = (x) => filas.set(llave(x), x);
    const anotar = ({ nivel, clave }, previa, valores) => {
      for (const campo of CAMPOS) {
        const [anterior, nuevo] = [deFila(previa, campo), valores[campo] ?? null];
        if (anterior !== nuevo) registro.push({ nivel, clave, campo, anterior, nuevo });
      }
    };
    for (const k of r.tocadas) {
      const previa = antes.get(k);
      const actual = despues.get(k);
      const { nivel, clave } = previa || actual || {};
      if (!nivel) continue; // se cargó y se borró sin guardar
      const valores = Object.fromEntries(CAMPOS.map((c) => [c, deFila(actual, c)]));
      const viejas = estado.viejas.get(k) || [];
      // Quedó igual: no se escribe, así sigue a nombre de quien la cargó.
      if (previa && !viejas.length && CAMPOS.every((c) => deFila(previa, c) === valores[c])) continue;
      const borrado = Object.values(valores).every((v) => v === null);
      const { mnManual, ...resto } = valores;
      guardar({ nivel, clave, ...resto, mn_manual: mnManual, borrado });
      for (const { guardada, mudada } of viejas) {
        guardar({ nivel: guardada.nivel, clave: guardada.clave, borrado: true });
        registro.push({ nivel, clave, campo: 'clave', anterior: guardada.clave, nuevo: clave });
        // Lo que decía se pierde, salvo que ya fuera lo que se leía con la clave nueva.
        if (!mudada && !r.tocadas.includes(llave(guardada))) anotar(guardada, guardada, {});
      }
      if (claveAlta.has(k)) {
        registro.push({ nivel, clave, campo: 'nuevo', anterior: null, nuevo: valores.valor });
        continue;
      }
      anotar({ nivel, clave }, previa, valores);
    }
    return {
      filas: { paso1_cargas: [...filas.values()], paso1_nuevos: altas.map((n) => ({ ...n, id_rubro: oNulo(n.id_rubro), activo: true })) },
      registro, omitidos: omitidos.length,
      // Con la clave de hoy y, si la página mandó otra, también esa: así reconoce lo que había cargado.
      conflictos: r.conflictos.map((c) => {
        const enviada = origen.get(llave(c)) ?? c.clave;
        return enviada === c.clave ? c : { ...c, enviada };
      }),
    };
  }

  // `resultado`, que también manda la pantalla, no se mira: lo calcula el servidor en la foto.
  async function guardar(ctx, pedido) {
    const p = leerPedido(pedido);
    const cuenta = { ok: true, filasCarga: p.filas, filasLog: p.cambios.length };
    if (!p.cambios.length) return { ...cuenta, conflictos: [] };
    return escribir(ctx, 'paso1_guardar', p, (estado) => {
      const { filas, registro, conflictos } = fusionar(estado, p);
      return { filas, detalle: { cambios: registro }, respuesta: { ...cuenta, conflictos } };
    });
  }

  async function agregarRubro(ctx, pedido) {
    const p = leerPedido({
      cambios: pedido?.cambios ?? (pedido?.log ? [pedido.log] : []), carga: pedido?.carga ?? [], nuevos: [pedido?.nuevo],
    }, { nuevos: true });
    const [n] = p.nuevos;
    if (p.cambios.some((c) => c.nivel !== 'rubro' || c.clave !== n.clave)) throw new ErrorPedido('El pedido no sirve: trae cambios de otro rubro.');
    return escribir(ctx, 'paso1_agregar_rubro', p, (estado) => {
      const { filas, registro, omitidos } = fusionar(estado, p);
      if (omitidos) throw new ErrorPedido(`El rubro ya existe (lo agregó otro usuario): ${n.rubro}`);
      return { filas, detalle: { cambios: registro }, respuesta: { ok: true } };
    });
  }

  async function importar(ctx, pedido) {
    const p = leerPedido({ ...pedido, nuevos: pedido?.nuevos ?? [] }, { nuevos: true });
    if (!p.cambios.length && !p.nuevos.length) return { ok: true, conflictos: [], nuevosOmitidos: 0 };
    return escribir(ctx, 'paso1_importar', p, (estado) => {
      const { filas, registro, conflictos, omitidos } = fusionar(estado, p);
      return { filas, detalle: { cambios: registro }, respuesta: { ok: true, conflictos, nuevosOmitidos: omitidos } };
    });
  }

  // La pantalla ya descargó el Excel. Antes, además, se copiaba en una hoja: acá no hay dónde.
  async function exportarAdmCom(ctx, filas) {
    return { ok: true, filas: Math.max(0, lista(filas, 'filas', MAXIMO.exportar, 'demasiadas filas').length - 1) };
  }

  // El OV oficial de este momento, rubro por rubro: sin mercado externo y, salvo que se pida,
  // sin los productos a lanzar (los que no estaban en la foto anterior; en la primera, ninguno).
  async function filasDeFoto({ ciclo }, estado, incluirLanzar) {
    const { version, bases, listas, nuevos, cargas, anterior } = estado;
    const modelo = OV.armarModelo({ ...bases, nuevos, carga: cargas });
    const lanzar = OV.clavesLanzar(modelo, anterior);
    const excluir = incluirLanzar ? new Set() : lanzar;
    const corte = corteDe(listas);
    const partes = await almacen.leer('bases_paso1', { ciclo, version, vista: VISTA, parte: 'serie' });
    const pmMeses = new Map();
    for (const { clave, periodo, pm } of leerParte(partes, 'serie', version)) {
      const mes = String(periodo);
      if (!pm || mes <= corte || mes > `${ciclo - 1}12`) continue;
      const k = limpia(clave);
      pmMeses.set(k, { ...pmMeses.get(k), [mes]: pm });
    }
    const filas = OV.calcular(modelo, { excluir }).filas.filter((f) => f.nivel === 'rubro').map((f) => ({
      clave: f.clave,
      kg: f.kg2027,
      detalle: JSON.stringify({
        linea: f.linea, sublinea: f.sublinea, rubro: f.rubro,
        est_2026: f.m.est2026, real_ytd: f.m.realYtd, pm_resto: f.m.pmResto, pm_2026: f.m.pm2026,
        base_ef: f.baseEf, modo_ef: f.modoEf, valor_ef: f.valorEf, mn: f.mn,
        pm_meses: pmMeses.get(f.clave) || {}, per_cierre: listas.per_cierre || '', bases: version,
      }),
    }));
    return { filas, excluidos: [...excluir], incluidos: incluirLanzar ? [...lanzar] : [] };
  }

  // Guarda la foto que después se publica al Paso 2 y se compara con la carga. No es un método
  // de la página: quién y cuándo puede sacarla lo decide quien la llame. Usa ctx.id, ctx.email
  // y ctx.ciclo; con el mismo id devuelve la misma foto. Con `incluirLanzar` entran los productos a
  // lanzar, y desde esa foto dejan de serlo.
  async function fotoPaso1(ctx, { incluirLanzar = false } = {}) {
    const { foto } = await escribir(ctx, 'paso1_foto', { incluirLanzar }, async (estado) => {
      const { filas, excluidos, incluidos } = await filasDeFoto(ctx, estado, incluirLanzar);
      return {
        filas: { paso1_resultado: filas.map((f) => ({ foto: ctx.id, ...f })) },
        detalle: { excluidos, incluidos }, respuesta: { foto: ctx.id },
      };
    }, { conFotos: true });
    const filas = await almacen.leer('paso1_resultado', { ciclo: ctx.ciclo, foto });
    return { foto, filas: filas.map(({ clave, kg }) => ({ clave, kg })).sort((a, b) => porTexto(a.clave, b.clave)) };
  }

  return { getEstado, guardar, agregarRubro, importar, exportarAdmCom, fotoPaso1 };
}

function metodosPaso1(definir, deps) {
  const s = crearPaso1(deps);
  const leer = { ambito: 'paso1', permiso: 'ver' };
  const cargar = { ambito: 'paso1', permiso: 'cargar' };
  definir('getEstado', leer, s.getEstado);
  definir('guardar', cargar, s.guardar);
  definir('agregarRubro', cargar, s.agregarRubro);
  definir('importar', cargar, s.importar);
  definir('exportarAdmCom', leer, s.exportarAdmCom); // no guarda nada
}

module.exports = { crearPaso1, metodosPaso1 };
