// Almacén en memoria, para el modo local y las pruebas. Se pierde al cerrar.
const {
  TABLAS, ErrorVersion,
  claveNatural, controlarCiclo, crearCola, definicion, errorIdAjeno, prepararCommit, prepararFiltro, versionesNuevas,
} = require('./interfaz');

function fechaDeMicros(micros) {
  const ms = Math.floor(micros / 1000);
  return `${new Date(ms).toISOString().slice(0, -1)}${String(micros % 1000).padStart(3, '0')}Z`;
}

// Positivo si `a` le gana a `b` en un ORDER BY ... DESC. No hay NULL en estas columnas.
function comparar(a, b, orden) {
  for (const columna of orden) {
    if (a[columna] !== b[columna]) return a[columna] > b[columna] ? 1 : -1;
  }
  return 0;
}

// Lo mismo que hacen las vistas *_vigente de sql/002_vistas.sql.
function filasVigentes(filas, { columnas, vigente }) {
  if (!vigente) return filas;
  const { clave, conjunto, orden, marca } = vigente;
  const ganadoras = new Map();
  for (const fila of filas) {
    const grupo = claveNatural(fila, clave || conjunto);
    const actual = ganadoras.get(grupo);
    if (!actual || comparar(fila, actual, orden) > 0) ganadoras.set(grupo, fila);
  }
  if (clave) return [...ganadoras.values()].filter((f) => !columnas.borrado || f.borrado !== true);
  return filas.filter((f) => f[marca] !== null
    && f.id_guardado === ganadoras.get(claveNatural(f, conjunto)).id_guardado);
}

// `reloj` devuelve la hora en milisegundos.
function crearMemoria({ reloj = Date.now } = {}) {
  const tablas = Object.fromEntries(Object.keys(TABLAS).map((nombre) => [nombre, []]));
  const enCola = crearCola();
  let ultima = 0; // microsegundos

  const fila = (ciclo, clave) => tablas.vistas_version.find((v) => v.ciclo === ciclo && v.clave === clave);
  const version = (ciclo, clave) => fila(ciclo, clave)?.version ?? 0;

  function escribir(preparado) {
    const { ciclo, id, usuario, claves, filas } = preparado;
    const previo = tablas.guardados.find((g) => g.id_guardado === id);
    if (previo) {
      if (previo.usuario !== usuario || previo.ciclo !== ciclo) throw errorIdAjeno(id);
      return { versiones: Object.fromEntries(claves.map(({ clave }) => [clave, version(ciclo, clave)])), repetido: true };
    }
    const cambiadas = claves.filter((c) => version(ciclo, c.clave) !== c.esperada);
    if (cambiadas.length) throw new ErrorVersion(cambiadas.map((c) => c.clave));

    // De acá para abajo ya no hay nada que pueda fallar.
    ultima = Math.max(Number(reloj()) * 1000, ultima + 1);
    const fecha = fechaDeMicros(ultima);
    for (const { clave, esperada, sube } of claves) {
      if (!sube) continue;
      const actual = fila(ciclo, clave);
      if (actual) Object.assign(actual, { version: esperada + 1, fecha });
      else tablas.vistas_version.push({ ciclo, clave, version: esperada + 1, fecha });
    }
    for (const [nombre, nuevas] of Object.entries(filas)) {
      const conFecha = nuevas.map((f) => ({ ...f, fecha }));
      // Las bases no llevan quién ni en qué guardado: solo van las columnas de la tabla.
      const columnas = Object.keys(TABLAS[nombre].columnas);
      tablas[nombre] = tablas[nombre].concat(conFecha.map((f) => Object.fromEntries(columnas.map((c) => [c, f[c]]))));
    }
    return { versiones: versionesNuevas(preparado), repetido: false };
  }

  return {
    async leer(nombre, filtro) {
      const condiciones = prepararFiltro(nombre, filtro);
      return structuredClone(filasVigentes(tablas[nombre], definicion(nombre)).filter((f) => condiciones.every(
        ({ columna, valores, nulo }) => (f[columna] === null ? nulo : valores.includes(f[columna])))));
    },

    async versiones(ciclo) {
      controlarCiclo(ciclo);
      return Object.fromEntries(tablas.vistas_version.filter((v) => v.ciclo === ciclo).map((v) => [v.clave, v.version]));
    },

    async commit(pedido) {
      const preparado = prepararCommit(pedido);
      return enCola(() => escribir(preparado));
    },
  };
}

module.exports = { crearMemoria };
