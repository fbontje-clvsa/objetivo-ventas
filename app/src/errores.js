// Qué se le contesta a la persona ante cada error, y qué queda en el registro.
const { randomBytes } = require('node:crypto');
const { ErrorAcceso } = require('./accesos');
const { ErrorIngreso, ErrorServicio } = require('./identidad');
const { ErrorVersion, ErrorTamano, ErrorResultadoDesconocido, TEXTO_TAMANO } = require('./almacen/interfaz');

class ErrorApp extends Error {
  constructor(mensaje, status, codigo, opciones) {
    super(mensaje, opciones);
    this.name = new.target.name;
    this.status = status;
    this.codigo = codigo;
  }
}

// Lo que mandó la persona no sirve. El mensaje se le muestra tal cual. `claves`, si viene, dice
// qué filas ([{nivel, clave}], como las mandó la página) no se pudieron guardar.
class ErrorPedido extends ErrorApp {
  constructor(mensaje, { claves } = {}) {
    super(mensaje, 400, 'pedido');
    if (claves) this.claves = claves;
  }
}

class ErrorEtapa extends ErrorApp {
  constructor() {
    super('En la etapa actual del proceso esto no se puede hacer. Recargá la página para ver en qué etapa está.', 409, 'etapa');
  }
}

// Las bases no están, o no se pueden usar. Lo resuelve quien administra, no quien carga.
class ErrorBases extends ErrorApp {
  constructor(mensaje) { super(mensaje, 409, 'bases'); }
}

// Falló BigQuery: no es falta de acceso ni culpa de quien entra.
class ErrorNoDisponible extends ErrorApp {
  constructor(causa) {
    super('No pudimos leer los datos en este momento. Probá de nuevo en un rato.', 503, 'servicio', { cause: causa });
  }
}

const PARA_LA_PERSONA = [
  ErrorIngreso, ErrorServicio, ErrorAcceso, ErrorTamano, ErrorResultadoDesconocido, ErrorPedido, ErrorEtapa, ErrorBases, ErrorNoDisponible,
];

function respuestaDeError(error) {
  if (error instanceof ErrorVersion) return { status: 409, codigo: error.motivo, error: error.message };
  if (PARA_LA_PERSONA.some((Clase) => error instanceof Clase)) {
    const { status, codigo, message, claves } = error;
    return { status, codigo, error: message, ...(claves && { claves }) };
  }
  // Los que arma Express al leer el pedido. Su mensaje puede repetir lo que se mandó.
  if (error?.type === 'entity.too.large') {
    return { status: 413, codigo: 'tamano', error: TEXTO_TAMANO };
  }
  if (error?.expose === true || error instanceof URIError) {
    return { status: 400, codigo: 'pedido', error: 'El pedido llegó mal armado. Recargá la página y probá de nuevo.' };
  }
  const incidente = randomBytes(4).toString('hex');
  return {
    status: 500, codigo: 'interno', incidente,
    error: `Algo falló de nuestro lado y no se pudo completar. Si sigue igual, avisá con este código: ${incidente}.`,
  };
}

// Solo el tipo de error y en qué línea del código pasó. El mensaje no va: puede traer
// valores cargados, un pedazo del pedido o el ingreso.
function paraRegistro(error) {
  const datos = { error: String(error?.name ?? typeof error).slice(0, 80) };
  const codigo = error?.codigo ?? error?.code;
  if (typeof codigo === 'number' || (typeof codigo === 'string' && /^\w{1,40}$/.test(codigo))) datos.codigo = codigo;
  if (typeof error?.stack === 'string') {
    datos.lugar = error.stack.split('\n').filter((l) => /^ {4}at .*:\d+:\d+\)?$/.test(l)).slice(0, 8).map((l) => l.trim());
  }
  if (error?.cause) datos.causa = paraRegistro(error.cause);
  return datos;
}

module.exports = { ErrorPedido, ErrorEtapa, ErrorBases, ErrorNoDisponible, respuestaDeError, paraRegistro };
