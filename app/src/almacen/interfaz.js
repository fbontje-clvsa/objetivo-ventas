// Lo común a los dos almacenes: memoria.js (local y pruebas) y bigquery.js.
//
//   leer(tabla, filtro)  filas de la vista vigente, o de la tabla si no tiene vista
//   versiones(ciclo)     {clave: versión}; una clave que falta está en la versión 0
//   commit(pedido)       guarda todo o nada; devuelve {versiones, repetido}
//
// Reglas para quien llama:
// - Leer primero versiones() y DESPUÉS las filas, nunca en paralelo. Al revés se
//   podrían tener filas viejas con la versión nueva, y pisar lo de otra persona.
// - `versiones` trae solo las claves que subió ese guardado, con la versión que dejó.
//   Las de `solo_leidas` no vienen.
// - `repetido: true` quiere decir que ese id ya había entrado. Confirma solo el PRIMER
//   contenido mandado con ese id: si después cambió algo, ese cambio NO se guardó. Hay
//   que releer y guardarlo con un id nuevo. `versiones` es la que dejó aquel guardado,
//   no la de ahora: si en el medio guardó otra persona, el próximo da ErrorVersion.
//
// Todo lo que se puede controlar sin leer la base se controla acá, una sola vez,
// así los dos almacenes aceptan y rechazan exactamente lo mismo.

const LIMITE_BYTES = 9 * 1024 * 1024; // BigQuery acepta pedidos de hasta 10 MB
// Fila de vistas_version que toca cada commit para que dos instancias no guarden
// a la vez. La crea sql/aplicar.py.
const CANDADO = Object.freeze({ ciclo: 0, clave: 'CANDADO' });
// Las completa el almacén.
const AUTOMATICAS = Object.freeze(['ciclo', 'id_guardado', 'usuario', 'fecha']);
// Solo las escribe el almacén.
const PROPIAS = ['vistas_version', 'guardados'];

// --- errores --------------------------------------------------------------------

class ErrorAlmacen extends Error {
  constructor(mensaje, status, codigo, opciones) {
    super(mensaje, opciones);
    this.name = new.target.name;
    this.status = status;
    this.codigo = codigo;
  }
}

// Pedido mal armado: es un error del programa, no de la persona.
class ErrorDatos extends ErrorAlmacen {
  constructor(mensaje) { super(mensaje, 400, 'datos'); }
}

// `motivo`: 'version' (se sabe qué claves cambiaron) o 'concurrencia' (BigQuery
// canceló el guardado porque había otro en curso; `claves` son las pedidas).
class ErrorVersion extends ErrorAlmacen {
  constructor(claves, motivo = 'version', opciones) {
    super('Otra persona guardó cambios al mismo tiempo. Lo tuyo no se guardó: volvé a intentar.', 409, 'version', opciones);
    this.claves = [...claves];
    this.motivo = motivo;
  }
}

// El servidor corta antes los pedidos de más de 10 MB y dice lo mismo.
const TEXTO_TAMANO = `Lo que querés guardar es demasiado grande (el máximo es ${LIMITE_BYTES / 1024 / 1024} MB).`;

class ErrorTamano extends ErrorAlmacen {
  constructor(bytes) {
    super(TEXTO_TAMANO, 413, 'tamano');
    this.bytes = bytes;
  }
}

class ErrorConfiguracion extends ErrorAlmacen {
  constructor(mensaje) { super(mensaje, 500, 'configuracion'); }
}

class ErrorResultadoDesconocido extends ErrorAlmacen {
  constructor(id, causa) {
    super('Se cortó la conexión y no sabemos si el guardado entró. Volvé a intentar: si ya había entrado, no se duplica.',
      503, 'resultado_desconocido', { cause: causa });
    this.id = id; // hay que reintentar con este mismo id
  }
}

// --- tablas ---------------------------------------------------------------------

// Mismas columnas, en el mismo orden, que sql/001_tablas.sql. `!` = NOT NULL.
const CARGA = 'id_guardado STRING!, usuario STRING!, fecha TIMESTAMP!';
const ORDEN = ['fecha', 'id_guardado'];

function tabla(columnas, vigente = null) {
  const pares = columnas.split(',').map((texto) => {
    const [nombre, tipo] = texto.trim().split(' ');
    return [nombre, Object.freeze({ tipo: tipo.replace('!', ''), obligatoria: tipo.endsWith('!') })];
  });
  return Object.freeze({ columnas: Object.freeze(Object.fromEntries(pares)), vigente: vigente && Object.freeze(vigente) });
}
// Gana la última fila de cada clave natural. Las partes van escritas como en 002_vistas.sql.
const ultima = (...clave) => ({ clave, orden: ORDEN });
// Vale solo el último guardado de cada grupo. `marca` es la columna que va NULL
// en la fila que deja asentado un reemplazo sin filas.
const conjunto = (grupo, marca, orden = ORDEN) => ({ conjunto: grupo, marca, orden });

const CELDA = `ciclo INT64!, vista STRING!, clave STRING!, modo STRING, valor FLOAT64, comentario STRING, agregado BOOL, borrado BOOL, ${CARGA}`;
const BASES = 'ciclo INT64!, version INT64!, vista STRING!, parte STRING!, json STRING, fecha TIMESTAMP!';

const TABLAS = Object.freeze({
  vistas_version: tabla('ciclo INT64!, clave STRING!, version INT64!, fecha TIMESTAMP!'),
  guardados: tabla(`ciclo INT64!, clave STRING, version INT64, accion STRING, resumen JSON, ${CARGA}`),
  accesos: tabla(`ciclo INT64!, email STRING!, ambito STRING!, sucursal STRING, permiso STRING, predeterminada BOOL, borrado BOOL, ${CARGA}`,
    ultima('ciclo', 'LOWER(email)', 'ambito', "IFNULL(sucursal, '')")),
  bases_versiones: tabla(`ciclo INT64!, paso INT64!, version INT64!, estado STRING!, extraccion INT64, foto_paso1 STRING, per_cierre STRING, detalle JSON, ${CARGA}`,
    ultima('ciclo', 'paso', 'version')),
  bases_paso1: tabla(BASES),
  bases_paso2: tabla(BASES),
  referencias: tabla(`ciclo INT64!, nombre STRING!, version INT64!, fila INT64, datos JSON, ${CARGA}`,
    conjunto(['ciclo', 'nombre'], 'fila', ['version', ...ORDEN])),
  paso1_cargas: tabla(`ciclo INT64!, nivel STRING!, clave STRING!, base STRING, modo STRING, valor FLOAT64, mn_manual FLOAT64, borrado BOOL, ${CARGA}`,
    ultima('ciclo', 'nivel', 'clave')),
  paso1_nuevos: tabla(`ciclo INT64!, clave STRING!, linea STRING, sublinea STRING, rubro STRING, id_rubro STRING, mn_est FLOAT64, activo BOOL, ${CARGA}`,
    ultima('ciclo', 'clave')),
  paso1_resultado: tabla(`ciclo INT64!, foto STRING!, clave STRING!, kg FLOAT64, detalle STRING, ${CARGA}`, ultima('ciclo', 'foto', 'clave')),
  paso2_cargas: tabla(CELDA, ultima('ciclo', 'vista', 'clave')),
  paso2_reajustes: tabla(CELDA, ultima('ciclo', 'vista', 'clave')),
  paso2_resumen: tabla(`ciclo INT64!, vista STRING!, datos JSON, ${CARGA}`, ultima('ciclo', 'vista')),
  paso2_resumen_claves: tabla(`ciclo INT64!, vista STRING!, clave STRING, sub STRING, cargado FLOAT64, fijo FLOAT64, base FLOAT64, sug FLOAT64, reg FLOAT64, ${CARGA}`,
    conjunto(['ciclo', 'vista'], 'clave')),
  paso2_partes: tabla(`ciclo INT64!, origen STRING!, destino STRING, tipo STRING!, k STRING, clave STRING, kg FLOAT64, ${CARGA}`,
    conjunto(['ciclo', 'origen', 'tipo'], 'clave')),
  proceso_estado: tabla(`ciclo INT64!, etapa STRING!, desde STRING, motivo STRING, ${CARGA}`, ultima('ciclo')),
  coeficientes: tabla(`ciclo INT64!, cierre STRING!, clave STRING!, mkt FLOAT64, cargado FLOAT64, fijo FLOAT64, coef FLOAT64, nota STRING, ${CARGA}`,
    ultima('ciclo', 'cierre', 'clave')),
  coeficientes_vista: tabla(`ciclo INT64!, cierre STRING!, vista STRING!, clave STRING!, cargado FLOAT64, fijo FLOAT64, sug FLOAT64, ajustado FLOAT64, coef FLOAT64, nota STRING, ${CARGA}`,
    ultima('ciclo', 'cierre', 'vista', 'clave')),
  bases_cierre: tabla(`ciclo INT64!, cierre STRING!, vista STRING!, clave STRING!, sub STRING, base FLOAT64, ${CARGA}`,
    ultima('ciclo', 'cierre', 'vista', 'clave', "IFNULL(sub, '')")),
  confirmaciones: tabla(`ciclo INT64!, vista STRING!, ajustado FLOAT64, final FLOAT64, anulada BOOL, ${CARGA}`, ultima('ciclo', 'vista')),
  paso2_final: tabla(`ciclo INT64!, cierre STRING, vista STRING!, segmento STRING, nodo STRING, clave STRING, cargado FLOAT64, ajustado FLOAT64, final FLOAT64, ${CARGA}`,
    conjunto(['ciclo', 'vista'], 'clave')),
});

function definicion(nombre) {
  if (!Object.hasOwn(TABLAS, nombre)) throw new ErrorDatos(`No existe la tabla ${nombre}`);
  return TABLAS[nombre];
}

// El valor de una parte de la clave natural, escrita como en el SQL.
function parteDeClave(fila, parte) {
  const [, funcion, columna] = /^(?:(LOWER|IFNULL)\()?(\w+)/.exec(parte);
  const valor = fila[columna];
  if (funcion === 'LOWER') return valor.toLowerCase();
  return funcion === 'IFNULL' ? valor ?? '' : valor;
}
const claveNatural = (fila, partes) => JSON.stringify(partes.map((p) => parteDeClave(fila, p)));

// --- valores --------------------------------------------------------------------

function esObjeto(v) {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function normalizarJson(valor, donde, nivel = 0) {
  if (nivel > 100) throw new ErrorDatos(`${donde}: hay demasiados niveles, o una referencia circular`);
  if (valor === null || typeof valor === 'boolean') return valor;
  if (typeof valor === 'string' && valor.isWellFormed()) return valor;
  if (Number.isFinite(valor)) return valor + 0; // -0 pasa a 0
  if (Array.isArray(valor)) {
    return Array.from(valor, (v) => (v === undefined ? null : normalizarJson(v, donde, nivel + 1)));
  }
  if (esObjeto(valor)) {
    return Object.fromEntries(Object.entries(valor).filter(([, v]) => v !== undefined)
      .map(([k, v]) => [normalizarJson(k, donde), normalizarJson(v, donde, nivel + 1)]));
  }
  throw new ErrorDatos(`${donde}: hay un valor que no se puede guardar como JSON`);
}

// Las fechas van siempre con seis decimales: así se comparan como texto.
function normalizarFecha(valor, donde) {
  const m = typeof valor === 'string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?Z$/.exec(valor);
  if (!m || Number.isNaN(Date.parse(`${m[1]}Z`))) throw new ErrorDatos(`${donde}: no es una fecha`);
  return `${m[1]}.${(m[2] || '').padEnd(6, '0').slice(0, 6)}Z`;
}

function normalizar(valor, tipo, donde) {
  if (valor === null) return null;
  switch (tipo) {
    case 'STRING': if (typeof valor === 'string' && valor.isWellFormed()) return valor; break;
    case 'INT64': if (Number.isSafeInteger(valor)) return valor + 0; break;
    case 'FLOAT64': if (Number.isFinite(valor)) return valor + 0; break;
    case 'BOOL': if (typeof valor === 'boolean') return valor; break;
    case 'TIMESTAMP': return normalizarFecha(valor, donde);
    case 'JSON': return normalizarJson(valor, donde);
    default:
  }
  throw new ErrorDatos(`${donde}: el valor no es ${tipo}`);
}

function controlarCiclo(ciclo) {
  if (!Number.isSafeInteger(ciclo) || ciclo <= 0) throw new ErrorDatos('El ciclo tiene que ser un año');
  return ciclo;
}

// --- pedidos --------------------------------------------------------------------

function normalizarFila(nombre, fila, automaticas) {
  const { columnas, vigente } = definicion(nombre);
  if (!esObjeto(fila)) throw new ErrorDatos(`${nombre}: cada fila tiene que ser un objeto`);
  for (const columna of Object.keys(fila)) {
    if (!Object.hasOwn(columnas, columna)) throw new ErrorDatos(`${nombre}: no existe la columna ${columna}`);
  }
  const salida = {};
  for (const [columna, { tipo, obligatoria }] of Object.entries(columnas)) {
    const donde = `${nombre}.${columna}`;
    if (AUTOMATICAS.includes(columna)) {
      if (fila[columna] !== undefined && (columna === 'fecha' || fila[columna] !== automaticas[columna])) {
        throw new ErrorDatos(`${donde} la completa el almacén: la fila trae otro valor`);
      }
      if (columna !== 'fecha') salida[columna] = automaticas[columna];
      continue;
    }
    salida[columna] = normalizar(fila[columna] ?? null, tipo, donde);
    if (obligatoria && salida[columna] === null) throw new ErrorDatos(`${donde} no puede quedar vacía`);
  }
  if (vigente?.marca && salida[vigente.marca] === null) {
    const sobra = Object.keys(salida).find((c) => !columnas[c].obligatoria && salida[c] !== null);
    if (sobra) throw new ErrorDatos(`${nombre}: una fila sin ${vigente.marca} es la marca de conjunto vacío y no lleva ${sobra}`);
  }
  return salida;
}

function normalizarVersiones(versiones, campo) {
  if (!esObjeto(versiones)) throw new ErrorDatos(`${campo} tiene que ser un objeto {clave: versión}`);
  return Object.entries(versiones).map(([clave, esperada]) => {
    if (!clave.trim() || !clave.isWellFormed() || clave === CANDADO.clave) throw new ErrorDatos(`${campo}: "${clave}" no es una clave válida`);
    if (!Number.isSafeInteger(esperada) || esperada < 0) throw new ErrorDatos(`${campo}: la versión de ${clave} no es un número`);
    return { clave, esperada, sube: campo === 'versiones' };
  });
}

const CAMPOS = ['ciclo', 'id', 'usuario', 'accion', 'versiones', 'solo_leidas', 'filas', 'resumen'];

// Controla el pedido y lo deja listo para escribir: `claves` a comparar, `filas`
// completas (menos la fecha) y `parametros`, lo que viaja a BigQuery. Es una copia:
// si después cambia lo que mandó quien llama, no importa.
function prepararCommit(pedido) {
  if (!esObjeto(pedido)) throw new ErrorDatos('Falta el pedido');
  // Un `solo_leidas` mal escrito dejaría de controlar la etapa sin que nadie lo note.
  const raro = Object.keys(pedido).find((c) => !CAMPOS.includes(c));
  if (raro) throw new ErrorDatos(`El guardado no lleva ${raro}`);
  const { id, usuario } = pedido;
  const ciclo = controlarCiclo(pedido.ciclo);
  for (const [campo, valor] of Object.entries({ id, usuario })) {
    if (typeof valor !== 'string' || !valor.trim() || !valor.isWellFormed()) throw new ErrorDatos(`Falta ${campo} en el guardado`);
  }

  const suben = normalizarVersiones(pedido.versiones ?? {}, 'versiones');
  const leidas = normalizarVersiones(pedido.solo_leidas ?? {}, 'solo_leidas');
  const doble = leidas.find((l) => suben.some((s) => s.clave === l.clave));
  if (doble) throw new ErrorDatos(`La clave ${doble.clave} está en versiones y en solo_leidas`);

  const automaticas = { ciclo, id_guardado: id, usuario };
  const filas = {};
  if (!esObjeto(pedido.filas ?? {})) throw new ErrorDatos('filas tiene que ser un objeto {tabla: [fila]}');
  for (const [nombre, lista] of Object.entries(pedido.filas ?? {})) {
    const { vigente } = definicion(nombre);
    if (PROPIAS.includes(nombre)) throw new ErrorDatos(`${nombre} la escribe solo el almacén`);
    if (!Array.isArray(lista)) throw new ErrorDatos(`${nombre}: las filas tienen que venir en una lista`);
    const normales = Array.from(lista, (f) => normalizarFila(nombre, f, automaticas));
    if (vigente?.clave && new Set(normales.map((f) => claveNatural(f, vigente.clave))).size < normales.length) {
      throw new ErrorDatos(`${nombre}: hay dos filas con la misma clave en un guardado`);
    }
    if (normales.length) filas[nombre] = normales;
  }
  const { accion, resumen } = pedido;
  filas.guardados = (suben.length ? suben.map((s) => ({ clave: s.clave, version: s.esperada + 1 })) : [{}])
    .map((f) => normalizarFila('guardados', { ...f, accion, resumen }, automaticas));

  // Los NULL no viajan: una propiedad que falta se lee como NULL.
  const sinNulos = (f) => Object.fromEntries(Object.entries(f).filter(([c, v]) => v !== null && !AUTOMATICAS.includes(c)));
  const claves = [...suben, ...leidas];
  const parametros = { ciclo, id, usuario, claves: JSON.stringify(claves) };
  for (const [nombre, lista] of Object.entries(filas)) parametros[`filas_${nombre}`] = JSON.stringify(lista.map(sinNulos));
  // Se mide como viaja: dentro del pedido las comillas van con barra y ocupan dos bytes.
  const bytes = Buffer.byteLength(JSON.stringify(parametros), 'utf8');
  if (bytes > LIMITE_BYTES) throw new ErrorTamano(bytes);
  return { ciclo, id, usuario, claves, filas, parametros };
}

// Lo que devuelve un commit, a partir de sus filas de `guardados`. Sirve igual para uno
// nuevo y para uno repetido. Si no subió ninguna versión hay una sola fila, sin clave.
const versionesGuardadas = (guardados) => Object.fromEntries(
  guardados.filter((g) => g.clave !== null).map((g) => [g.clave, g.version]));

const errorIdAjeno = (id) => new ErrorDatos(`El identificador ${id} ya se usó en un guardado de otra persona o de otro ciclo`);

// [{columna, tipo, valores, nulo}]: la columna vale alguno de `valores`, o es NULL si `nulo`.
function prepararFiltro(nombre, filtro = {}) {
  const { columnas } = definicion(nombre);
  if (!esObjeto(filtro)) throw new ErrorDatos('El filtro tiene que ser un objeto {columna: valor}');
  return Object.entries(filtro).map(([columna, valor]) => {
    const donde = `${nombre}.${columna}`;
    if (!Object.hasOwn(columnas, columna)) throw new ErrorDatos(`${nombre}: no existe la columna ${columna}`);
    const { tipo } = columnas[columna];
    if (tipo === 'JSON') throw new ErrorDatos(`${donde}: no se puede filtrar por una columna JSON`);
    const lista = Array.isArray(valor);
    // Un filtro sin valor es un descuido: no se toma como NULL.
    const valores = Array.from(lista ? valor : [valor], (v) => {
      if (v === undefined) throw new ErrorDatos(`${donde}: falta el valor del filtro`);
      return normalizar(v, tipo, donde);
    });
    return { columna, tipo, lista, valores: valores.filter((v) => v !== null), nulo: valores.includes(null) };
  });
}

// Las filas de un conjunto que se reemplaza entero, con el grupo completo en cada
// una. Si no hay filas devuelve la marca que deja asentado que quedó vacío.
//   filasDeConjunto('paso2_partes', { origen: 'Norte', tipo: 'ext' }, filas)
function filasDeConjunto(nombre, grupo, filas) {
  const { columnas, vigente } = definicion(nombre);
  if (!vigente?.conjunto) throw new ErrorDatos(`${nombre} no se reemplaza por conjuntos`);
  const necesarias = Object.keys(columnas).filter((c) => columnas[c].obligatoria && !AUTOMATICAS.includes(c));
  const falta = necesarias.find((c) => grupo[c] === undefined || grupo[c] === null);
  if (falta) throw new ErrorDatos(`${nombre}: falta ${falta} para identificar el conjunto`);
  const sobra = Object.keys(grupo).find((c) => !necesarias.includes(c));
  if (sobra) throw new ErrorDatos(`${nombre}: ${sobra} no identifica al conjunto`);
  if (!filas.length) return [{ ...grupo, [vigente.marca]: null }];
  return filas.map((fila) => {
    if ((fila[vigente.marca] ?? null) === null) throw new ErrorDatos(`${nombre}: hay una fila sin ${vigente.marca}`);
    const otra = necesarias.find((c) => fila[c] !== undefined && fila[c] !== grupo[c]);
    if (otra) throw new ErrorDatos(`${nombre}: hay una fila con otro valor en ${otra}`);
    return { ...fila, ...grupo };
  });
}

// --- orden y reintento ----------------------------------------------------------

// Corre las tareas de a una, en el orden en que llegan. Si una falla, sigue la otra.
function crearCola() {
  let anterior = Promise.resolve();
  return (tarea) => {
    const resultado = anterior.then(tarea);
    anterior = resultado.catch(() => {});
    return resultado;
  };
}

const dormir = (ms) => new Promise((listo) => { setTimeout(listo, ms); });

// Corre `fn` hasta `intentos` veces mientras dé ErrorVersion, sin empezar otra vuelta
// pasado el `plazo`. `fn` tiene que releer y fusionar cada vez. La espera se duplica
// en cada vuelta, más un resto al azar, y nunca pasa de `tope`. Al final tira el
// último ErrorVersion: con `motivo` 'concurrencia' no se guardó nada, y se puede
// volver a guardar con el mismo id.
//
// Google recomienda esperar al menos 60 segundos antes de reintentar una transacción
// cancelada por otra, porque puede tardar unos segundos en soltar la tabla:
// https://docs.cloud.google.com/bigquery/docs/transactions#transaction_concurrency
// Acá se espera menos a propósito: hay una persona mirando la pantalla, y dos
// servidores a la vez solo hay un momento, al publicar una versión nueva.
async function conReintento(fn, {
  intentos = 5, plazo = 30_000, espera = 200, esperaConcurrencia = 1000, tope = 8000,
  esperar = dormir, azar = Math.random, ahora = () => performance.now(),
} = {}) {
  if (!Number.isInteger(intentos) || intentos < 1) throw new RangeError('intentos tiene que ser 1 o más');
  const inicio = ahora();
  for (let vuelta = 0; ; vuelta += 1) {
    try {
      return await fn();
    } catch (error) {
      if (!(error instanceof ErrorVersion) || vuelta + 1 >= intentos) throw error;
      const minima = error.motivo === 'concurrencia' ? esperaConcurrencia : espera;
      // El azar suma hasta la mitad: se recorta antes para que siga habiendo azar en el tope.
      const pausa = Math.round(Math.min(minima * 2 ** vuelta, tope / 1.5) * (1 + azar() / 2));
      if (ahora() - inicio + pausa >= plazo) throw error;
      await esperar(pausa);
      if (ahora() - inicio >= plazo) throw error; // la espera pudo durar más de lo pedido
    }
  }
}

// El almacén que corresponde a la configuración. BigQuery se carga solo si hace falta.
function crearAlmacen(config, { reloj } = {}) {
  if (config.modo === 'local') return require('./memoria').crearMemoria({ reloj });
  return require('./bigquery').crearBigQuery(config);
}

module.exports = {
  AUTOMATICAS, CANDADO, LIMITE_BYTES, TABLAS,
  ErrorConfiguracion, ErrorDatos, ErrorResultadoDesconocido, ErrorTamano, ErrorVersion, TEXTO_TAMANO,
  claveNatural, conReintento, controlarCiclo, crearAlmacen, crearCola, definicion, errorIdAjeno, filasDeConjunto,
  normalizarFecha, prepararCommit, prepararFiltro, versionesGuardadas,
};
