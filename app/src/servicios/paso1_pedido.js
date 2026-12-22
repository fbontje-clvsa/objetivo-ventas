// Controla lo que manda la pantalla del Paso 1. Acá no se convierte nada: un número tiene que
// llegar como número. Devuelve copias limpias, con las claves escritas como las usa el motor.
const OV = require('../../web/paso1/calculo.js');
const { ErrorPedido } = require('../errores');

const MAXIMO = { cambios: 5000, carga: 5000, nuevos: 500, exportar: 10_000 };
const LARGO = { clave: 300, nombre: 100, id: 30 };
const TOPE_NUMERO = 1e12;
const CAMPOS = ['base', 'modo', 'valor', 'mnManual'];
const NUMERICOS = ['valor', 'mnManual'];

const mal = (mensaje) => { throw new ErrorPedido(mensaje); };
const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const vacio = (v) => v === null || v === undefined || v === '';

function lista(valor, que, maximo, sobran) {
  if (!Array.isArray(valor)) mal(`El pedido no sirve: ${que} tiene que ser una lista.`);
  if (valor.length > maximo) mal(`Hay ${sobran} para guardar de una vez (el máximo es ${maximo}).`);
  return valor;
}

function texto(valor, que, largo) {
  if (typeof valor !== 'string' || !valor.isWellFormed()) mal(`El pedido no sirve: ${que} tiene que ser un texto.`);
  if (valor.length > largo) mal(`El texto de ${que} es demasiado largo (el máximo es ${largo} caracteres).`);
  if (/\p{Cc}/u.test(valor)) mal(`El texto de ${que} tiene caracteres que no se pueden usar.`);
  return valor.trim().normalize('NFC');
}

function numero(valor, que) {
  if (vacio(valor)) return null;
  if (!Number.isFinite(valor)) mal(`En ${que} va un número.`);
  if (Math.abs(valor) > TOPE_NUMERO) mal(`El número de ${que} es demasiado grande.`);
  return valor;
}

function unoDe(valor, opciones, que) {
  if (vacio(valor)) return '';
  if (typeof valor !== 'string' || !opciones.includes(valor)) mal(`El pedido no sirve: ${que} no es una de las opciones (${opciones.join(', ')}).`);
  return valor;
}

function nivelYClave(x) {
  if (typeof x.nivel !== 'string' || !OV.NIVELES.includes(x.nivel)) mal('El pedido no sirve: hay un nivel que no existe.');
  const clave = texto(x.clave, 'la clave', LARGO.clave);
  if (!clave) mal('El pedido no sirve: falta una clave.');
  if (x.nivel === 'general' && clave !== OV.CLAVE_GENERAL) mal('El pedido no sirve: la carga general lleva otra clave.');
  return { nivel: x.nivel, clave };
}

function cambio(c, conNuevos) {
  if (!esObjeto(c)) mal('El pedido no sirve: hay un cambio mal armado.');
  const donde = nivelYClave(c);
  if (!CAMPOS.includes(c.campo) && !(conNuevos && c.campo === 'nuevo')) mal('El pedido no sirve: hay un cambio en un campo que no existe.');
  const { campo, anterior } = c;
  const sirve = vacio(anterior) || (NUMERICOS.includes(campo) ? Number.isFinite(anterior) : typeof anterior === 'string');
  if (campo !== 'nuevo' && !sirve) mal('El pedido no sirve: el valor anterior de un cambio está mal armado.');
  const limpio = { ...donde, campo, anterior: vacio(anterior) || campo === 'nuevo' ? null : anterior };
  if (!['modo', 'valor'].includes(campo) || (c.visto === undefined && c.queda === undefined)) return limpio;
  return { ...limpio, visto: par(c.visto), queda: par(c.queda) };
}

// Modo y valor juntos: lo que veía quien cargó y lo que dejó.
function par(p) {
  if (!esObjeto(p)) mal('El pedido no sirve: a un cambio le falta el modo o el valor.');
  return { modo: unoDe(p.modo, OV.MODOS, 'el modo'), valor: numero(p.valor, 'el valor de un cambio') };
}

function filaDeCarga(f, { nivel, clave }) {
  const base = unoDe(f.base, OV.BASES, 'la base');
  const modo = unoDe(f.modo, OV.MODOS, 'el modo');
  const valor = numero(f.valor, `el valor de ${clave}`);
  const mnManual = numero(f.mn_manual, `el margen de ${clave}`);
  if (nivel !== 'rubro' && (modo === 'kg' || mnManual !== null)) mal('Los kilos y el margen se cargan solo por rubro.');
  if (nivel !== 'rubro' && modo) mal('El modo se elige solo por rubro.');
  return { nivel, clave, base, modo, valor, mn_manual: mnManual };
}

function nuevo(n) {
  if (!esObjeto(n)) mal('El pedido no sirve: faltan los datos del rubro nuevo.');
  const [linea, sublinea, rubro] = [['linea', 'la línea'], ['sublinea', 'la sublínea'], ['rubro', 'el rubro']].map(([campo, que]) => {
    const t = texto(n[campo], que, LARGO.nombre);
    if (!t) mal('La línea, la sublínea y el rubro son obligatorios.');
    if (t.includes('|')) mal('El nombre no puede llevar el signo |.'); // separa las partes de la clave
    return t;
  });
  const clave = OV.claveNuevo(linea, sublinea, rubro);
  if (typeof n.clave !== 'string' || n.clave.normalize('NFC') !== clave) mal('El pedido no sirve: la clave del rubro nuevo no es la que corresponde.');
  return {
    clave, linea, sublinea, rubro,
    id_rubro: vacio(n.id_rubro) ? '' : texto(n.id_rubro, 'el ID', LARGO.id),
    mn_est: numero(n.mn_est, 'el margen del rubro nuevo'),
  };
}

const llave = (x) => OV.claveCarga(x.nivel, x.clave);

// {cambios, carga, nuevos, filas}: `carga` trae solo las filas que tocan los cambios (la
// pantalla manda todas, y las otras no se miran); `filas` es cuántas mandó.
function leerPedido(pedido, { nuevos: conNuevos = false } = {}) {
  if (!esObjeto(pedido)) mal('Al pedido le faltan los datos. Recargá la página y probá de nuevo.');
  const cambios = lista(pedido.cambios, 'cambios', MAXIMO.cambios, 'demasiados cambios').map((c) => cambio(c, conNuevos));
  const cruda = lista(pedido.carga, 'carga', MAXIMO.carga, 'demasiadas filas');
  const nuevos = conNuevos ? lista(pedido.nuevos, 'nuevos', MAXIMO.nuevos, 'demasiados rubros nuevos').map(nuevo) : [];
  const claves = new Set(nuevos.map((n) => n.clave));
  if (claves.size < nuevos.length) mal('Hay un rubro nuevo que viene dos veces.');
  const sinAlta = cambios.find((c) => c.campo === 'nuevo' && !claves.has(c.clave));
  if (sinAlta) mal('El pedido no sirve: un cambio nombra un rubro nuevo que no viene.');

  const tocadas = new Set([...cambios.map(llave), ...nuevos.map((n) => llave({ nivel: 'rubro', clave: n.clave }))]);
  const carga = new Map();
  for (const f of cruda) {
    if (!esObjeto(f)) mal('El pedido no sirve: hay una fila de carga mal armada.');
    if (typeof f.nivel !== 'string' || typeof f.clave !== 'string') mal('El pedido no sirve: a una fila de carga le falta el nivel o la clave.');
    const k = llave({ nivel: f.nivel.trim(), clave: f.clave.trim().normalize('NFC') });
    if (!tocadas.has(k)) continue;
    if (carga.has(k)) mal('El pedido no sirve: una fila de carga viene dos veces.');
    carga.set(k, filaDeCarga(f, nivelYClave(f)));
  }
  for (const n of nuevos) {
    const fila = carga.get(llave({ nivel: 'rubro', clave: n.clave }));
    if (!fila || fila.modo !== 'kg' || fila.valor === null) mal(`Faltan los kilos del rubro nuevo ${n.rubro}.`);
  }
  // La fila que se guarda tiene que ser la del último cambio: si no, un % podría quedar como kilos.
  const ultimo = new Map(cambios.filter((c) => c.queda).map((c) => [llave(c), c.queda]));
  for (const [k, { modo, valor }] of ultimo) {
    const fila = carga.get(k) || { modo: '', valor: null };
    if (fila.modo !== modo || fila.valor !== valor) mal('El pedido no sirve: el modo o el valor de una fila no es el de su último cambio.');
  }
  return { cambios, carga: [...carga.values()], nuevos, filas: cruda.length };
}

module.exports = { leerPedido, lista, MAXIMO, CAMPOS };
