// Quién entra. En la nube, el mail sale únicamente de la firma que agrega Identity-Aware Proxy:
// ningún otro encabezado se lee, porque cualquiera los puede escribir.
const { OAuth2Client } = require('google-auth-library');

const EMISOR = 'https://cloud.google.com/iap';
const ENCABEZADO = 'x-goog-iap-jwt-assertion';

// Claves públicas de IAP: cuánto valen guardadas y cada cuánto se puede volver a bajarlas.
const VIGENCIA_CLAVES_MS = 3_600_000;
const ESPERA_CLAVE_NUEVA_MS = 60_000; // así un token inventado no dispara una descarga por pedido
const ESPERA_TRAS_FALLA_MS = 5_000;

// Los mensajes son fijos a propósito: los de la biblioteca repiten el token.
class ErrorIngreso extends Error {
  constructor() {
    super('No pudimos verificar tu ingreso. Volvé a entrar con la cuenta de la empresa.');
    this.name = 'ErrorIngreso';
    this.status = 401;
    this.codigo = 'ingreso';
  }
}

// No es culpa de quien entra: no se puede comprobar ninguna firma.
class ErrorServicio extends Error {
  constructor() {
    super('No pudimos comprobar el ingreso en este momento. Probá de nuevo en un rato.');
    this.name = 'ErrorServicio';
    this.status = 503;
    this.codigo = 'claves';
  }
}

// Devuelve las claves que incluyen a `kid`, o null si IAP no tiene esa clave.
function guardaClaves(obtener, ahora) {
  let claves = null;
  let bajadas = -Infinity; // última descarga buena
  let intento = -Infinity;
  let fallo = false;
  let enCurso = null;

  async function bajar() {
    intento = ahora();
    try {
      const nuevas = await obtener();
      const sirven = typeof nuevas === 'object' && nuevas !== null && Object.keys(nuevas).length > 0;
      if (sirven) {
        claves = nuevas;
        bajadas = intento;
      }
      fallo = !sirven;
    } catch {
      fallo = true;
    }
  }

  return async (kid) => {
    const conocida = () => claves !== null && Object.hasOwn(claves, kid);
    const vencidas = ahora() - bajadas >= VIGENCIA_CLAVES_MS;
    if (!conocida() || vencidas) {
      let espera = vencidas ? 0 : ESPERA_CLAVE_NUEVA_MS;
      if (fallo) espera = ESPERA_TRAS_FALLA_MS;
      if (!enCurso && ahora() - intento >= espera) {
        enCurso = bajar().finally(() => { enCurso = null; });
      }
      await enCurso; // los pedidos simultáneos comparten la descarga
    }
    // Si la descarga falló, las claves anteriores siguen sirviendo.
    if (conocida()) return claves;
    if (fallo) throw new ErrorServicio();
    return null;
  };
}

// El id de clave de un token con forma de firma de IAP, sin verificar nada todavía.
function idDeClave(jwt) {
  const partes = jwt.split('.');
  if (partes.length !== 3) return null;
  try {
    const { alg, kid } = JSON.parse(Buffer.from(partes[0], 'base64url').toString('utf8'));
    return alg === 'ES256' && typeof kid === 'string' && kid ? kid : null;
  } catch {
    return null;
  }
}

function verificadorIap({ obtenerClaves, ahora }) {
  const cliente = new OAuth2Client();
  const clavesPara = guardaClaves(
    obtenerClaves || (async () => (await cliente.getIapPublicKeys()).pubkeys),
    ahora,
  );
  return async (jwt, { audiencia, emisor }) => {
    const kid = idDeClave(jwt);
    const claves = kid && await clavesPara(kid);
    if (!claves) throw new ErrorIngreso();
    const firma = await cliente.verifySignedJwtWithCertsAsync(jwt, claves, audiencia, [emisor]);
    return firma.getPayload();
  };
}

// Mail en minúscula, solo si es una dirección simple del dominio exacto.
function mailDelDominio(email, dominio) {
  if (typeof email !== 'string' || !/^[!-~]+$/.test(email)) return null;
  const partes = /^[^@:<>(),;"[\]\\]+@([^@]+)$/.exec(email);
  return partes && partes[1].toLowerCase() === dominio.toLowerCase() ? email.toLowerCase() : null;
}

// Devuelve async (req) => mail. `verificar` y `obtenerClaves` se inyectan en las pruebas.
function crearIdentidad(config, { verificar, obtenerClaves, ahora = Date.now } = {}) {
  if (config.modo === 'local') {
    const email = (config.usuarioLocal || '').trim().toLowerCase();
    if (!email) throw new Error('En modo local hay que definir OV_USUARIO_LOCAL con el mail de quien entra');
    return async () => email;
  }

  if (!config.iapAudiencia) throw new Error('Falta OV_IAP_AUDIENCIA: sin audiencia no se puede validar el ingreso');
  if (!config.dominio) throw new Error('Falta OV_DOMINIO: sin dominio no se puede validar el ingreso');
  const comprobar = verificar || verificadorIap({ obtenerClaves, ahora });

  return async (req) => {
    const jwt = req?.headers?.[ENCABEZADO];
    if (typeof jwt !== 'string' || !jwt) throw new ErrorIngreso();
    let datos;
    try {
      datos = await comprobar(jwt, { audiencia: config.iapAudiencia, emisor: EMISOR });
    } catch (error) {
      if (error instanceof ErrorServicio) throw error;
      throw new ErrorIngreso();
    }
    const email = mailDelDominio(datos?.email, config.dominio);
    if (!email) throw new ErrorIngreso();
    return email;
  };
}

module.exports = { crearIdentidad, ErrorIngreso, ErrorServicio };
