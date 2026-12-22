// Qué clave lleva hoy cada cosa. Las cargas, las fotos, los rubros agregados a mano y las
// páginas abiertas pueden nombrar claves de bases anteriores: acá se pasan a las de las bases
// activas, siempre al leer. Lo guardado no se reescribe.
const OV = require('../../web/paso1/calculo.js');
const { ErrorPedido } = require('../errores');
const { traductor } = require('./equivalencias');

const llave = (x) => OV.claveCarga(x.nivel, x.clave);

// `nuevos`: los rubros agregados a mano, como están guardados.
function crearClaves(bases, nuevos) {
  const traducir = traductor(bases.equivalencias);
  // Si una clave sigue viva lo dicen solo las bases: un rubro agregado a mano debajo de una
  // línea que cambió de nombre la haría parecer vigente, y su carga no se mudaría.
  const deBases = OV.armarModelo({ ...bases, nuevos: [], carga: [] }).indice;
  const esta = (indice, nivel, clave) => {
    const nodo = indice.get(clave);
    return Boolean(nodo) && nodo.nivel === nivel && !nodo.soloMe;
  };

  const cuenta = (clave) => esta(deBases, 'rubro', clave) && deBases.get(clave).estado !== 'disc';

  // Línea y sublínea actuales de un rubro agregado a mano, y su clave en las bases si ya está.
  // `nombres` son las claves con las que las bases lo pueden tener.
  function ubicar({ linea, sublinea, rubro }) {
    const vieja = `${linea}|${sublinea}`;
    const actual = traducir(vieja);
    const [otraLinea, otraSublinea] = actual.split('|');
    const muda = !esta(deBases, 'sublinea', vieja)
      && (esta(deBases, 'sublinea', actual) || (!esta(deBases, 'linea', linea) && esta(deBases, 'linea', otraLinea)));
    const lugar = muda ? { linea: otraLinea, sublinea: otraSublinea } : { linea, sublinea };
    const clave = `${lugar.linea}|${lugar.sublinea}|${rubro}`;
    const nombres = [...new Set([`${vieja}|${rubro}`, traducir(`${vieja}|${rubro}`), clave])];
    const enBases = nombres.find(cuenta) ?? nombres.find((c) => esta(deBases, 'rubro', c)) ?? null;
    return { ...lugar, clave, nombres, enBases };
  }

  // Un rubro agregado a mano que después apareció en las bases deja de contar y su carga pasa
  // al de las bases. Si ahí figura discontinuado no: ese vale cero y los kilos se perderían.
  const reemplazados = new Map(); // clave del agregado -> clave en las bases
  const mismoRubro = new Map(); // clave en las bases -> {agregado, vigente}: cuál de las dos cuenta
  const lugares = new Map(); // línea|sublínea|rubro de hoy -> clave guardada
  const vigentes = [];
  for (const n of nuevos) {
    if (n.activo !== 'si') { vigentes.push(n); continue; }
    const { linea, sublinea, clave, enBases } = ubicar(n);
    if (enBases) mismoRubro.set(enBases, { agregado: n.clave, vigente: cuenta(enBases) ? enBases : n.clave });
    if (cuenta(enBases)) { reemplazados.set(n.clave, enBases); continue; }
    lugares.set(clave, n.clave);
    vigentes.push({ ...n, linea, sublinea });
  }
  const modelo = OV.armarModelo({ ...bases, nuevos: vigentes, carga: [] });

  // La clave de hoy, o la misma si sigue viva o si no se sabe cuál la reemplazó.
  function actual(nivel, clave) {
    if (nivel === 'general' || esta(deBases, nivel, clave)) return clave;
    if (nivel === 'rubro' && reemplazados.has(clave)) return reemplazados.get(clave);
    const otra = traducir(clave);
    return esta(modelo.indice, nivel, otra) ? otra : clave;
  }

  return { nuevos: vigentes, modelo, actual, ubicar, cuenta, lugares, mismoRubro };
}

// --- lo que manda una página -----------------------------------------------------

const nombrar = (claves) => claves.slice(0, 5).join(', ') + (claves.length > 5 ? ` y ${claves.length - 5} más` : '');
const MOTIVOS = {
  repetido: (c, uno) => `${uno ? 'El rubro ya existe' : 'Estos rubros ya existen'} en las bases: ${nombrar(c.map((x) => x.replace(/^NUEVO\|/, '')))}.`,
  falta: (c, uno) => `${nombrar(c)} no ${uno ? 'está' : 'están'} en las bases de hoy, que pueden haberse actualizado.`,
  juntas: (c) => `${nombrar(c)} hoy son el mismo rubro, línea o sublínea: dejá una sola.`,
  soloMe: (c, uno) => `${nombrar(c)} ${uno ? 'vende' : 'venden'} solo en el mercado externo: no ${uno ? 'lleva' : 'llevan'} carga.`,
  disc: (c, uno) => `${nombrar(c)} ${uno ? 'está discontinuado: no lleva' : 'están discontinuados: no llevan'} carga.`,
};

// Un solo error con todo lo que no sirve. `claves` va como las mandó la página, para que pueda
// apartarlas y volver a guardar el resto.
function rechazar(problemas) {
  if (!problemas.length) return;
  const textos = Object.entries(MOTIVOS).flatMap(([motivo, texto]) => {
    const claves = problemas.filter((p) => p.motivo === motivo).map((p) => p.clave);
    return claves.length ? [texto(claves, claves.length === 1)] : [];
  });
  throw new ErrorPedido(`${textos.join(' ')} No se guardó nada: sacá eso y volvé a guardar el resto.`, {
    claves: problemas.map(({ nivel, clave }) => ({ nivel, clave })),
  });
}

// Pasa un pedido (el de leerPedido) a las claves de hoy y controla que todas puedan recibir
// carga. Devuelve {cambios, carga, altas, omitidos, dormidas, origen}; `origen` dice con qué clave mandó
// la página cada llave de hoy, `omitidos` son los rubros nuevos
// que ya había agregado alguien, y `dormidas` las cargas de cuando un rubro que se relanza
// estaba en las bases: hoy no cuentan, pero si volviera le ganarían a la del relanzamiento.
function ponerAlDia({ cambios, carga, nuevos }, { claves, bases, cargas }) {
  const problemas = [];
  const traducidas = new Map(); // llave como vino -> clave de hoy
  const [altas, omitidos, dormidas] = [[], [], []];
  for (const n of nuevos) {
    const { linea, sublinea, clave: lugar, nombres, enBases } = claves.ubicar(n);
    const previa = claves.lugares.get(lugar);
    const clave = previa ?? OV.claveNuevo(linea, sublinea, n.rubro);
    traducidas.set(llave({ nivel: 'rubro', clave: n.clave }), clave);
    if (previa) omitidos.push({ ...n, linea, sublinea, clave });
    else if (claves.cuenta(enBases)) problemas.push({ motivo: 'repetido', nivel: 'rubro', clave: n.clave });
    else {
      altas.push({ ...n, linea, sublinea, clave });
      dormidas.push(...cargas.filter((c) => c.nivel === 'rubro' && nombres.includes(c.clave)));
    }
  }
  const conProblema = new Set(problemas.map(llave));
  const modelo = altas.length ? OV.armarModelo({ ...bases, nuevos: [...claves.nuevos, ...altas], carga: [] }) : claves.modelo;

  const conFila = new Set(carga.map(llave));
  const guardadas = new Set(cargas.map(llave));
  const origen = new Map(); // llave de hoy -> la clave que mandó la página
  const revisar = (x) => {
    const k = llave(x);
    const borra = !conFila.has(k);
    // Borrar siempre se puede: también lo que quedó guardado de algo que ya no está.
    const deja = borra && guardadas.has(k);
    const clave = traducidas.get(k) ?? (deja ? x.clave : claves.actual(x.nivel, x.clave));
    traducidas.set(k, clave);
    const nueva = llave({ nivel: x.nivel, clave });
    if (origen.has(nueva)) {
      for (const c of [origen.get(nueva), x.clave]) problemas.push({ motivo: 'juntas', nivel: x.nivel, clave: c });
      return;
    }
    origen.set(nueva, x.clave);
    if (x.nivel === 'general' || deja) return;
    const nodo = modelo.indice.get(clave);
    const motivo = !nodo || nodo.nivel !== x.nivel ? 'falta' : nodo.soloMe ? 'soloMe' : nodo.estado === 'disc' && !borra ? 'disc' : null;
    if (motivo && !(borra && guardadas.has(nueva))) problemas.push({ motivo, nivel: x.nivel, clave: x.clave });
  };
  const vistas = new Set();
  for (const x of [...cambios, ...nuevos.map((n) => ({ nivel: 'rubro', clave: n.clave }))]) {
    if (vistas.has(llave(x)) || conProblema.has(llave(x))) continue;
    vistas.add(llave(x));
    revisar(x);
  }
  rechazar([...new Map(problemas.map((p) => [llave(p), p])).values()]);

  const alDia = (x) => ({ ...x, clave: traducidas.get(llave(x)) });
  return { cambios: cambios.map(alDia), carga: carga.map(alDia), altas, omitidos, dormidas, origen };
}

module.exports = { crearClaves, ponerAlDia, llave };
