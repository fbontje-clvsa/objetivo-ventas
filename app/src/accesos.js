// Qué puede hacer cada persona, según las filas de la tabla `accesos`.
// Ante la duda no se da acceso: una fila que no se entiende se ignora.

// De menor a mayor: cada permiso incluye a los anteriores.
const PERMISOS = ['ver', 'cargar', 'revisar'];
const AMBITOS = ['paso1', 'tablero', 'sucursal', 'gc', 'admin'];
const TODAS = '*';
// Claves de `vistas_version` que no son vistas: ninguna sucursal se puede llamar así.
const CLAVES_RESERVADAS = Object.freeze(['PROCESO', 'ACCESOS', 'BASES', 'PASO1']);
const porNombre = new Intl.Collator('es').compare;

class ErrorAcceso extends Error {
  constructor() {
    super('No tenés acceso a esta parte de la aplicación. Si lo necesitás, pedíselo a quien la administra.');
    this.name = 'ErrorAcceso';
    this.status = 403;
    this.codigo = 'acceso';
  }
}

// Misma regla que `vistaDe()` de las páginas actuales, y además junta los espacios repetidos.
function vistaDe(nombre) {
  const n = String(nombre || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
  return n === 'buenos aires' || n === 'casa central' ? 'gba' : n;
}

// Para comparar con nombres que no son de sucursal se ignoran además los signos y los espacios.
const compacto = (nombre) => vistaDe(nombre).replace(/[^a-z0-9]/g, '');
// Grandes Clientes (guardada como `GC`) no es una sucursal: solo se entra con el ámbito `gc`.
const NO_SON_SUCURSAL = new Set(['GC', 'Grandes Clientes', ...CLAVES_RESERVADAS].map(compacto));

const rango = (permiso) => PERMISOS.indexOf(permiso); // -1 si no hay o no se conoce
const mayor = (a, b) => (rango(a) >= rango(b) ? a : b);

function contexto(filas, email, { adminInicial } = {}) {
  const yo = String(email || '').trim().toLowerCase();
  const inicial = String(adminInicial || '').trim().toLowerCase();
  const ctx = {
    email: yo,
    admin: yo !== '' && yo === inicial,
    paso1: null,
    tablero: false,
    gc: null,
    sucursales: [],
    predeterminada: null,
  };
  if (!yo) return ctx;

  const sucursales = new Map(); // vistaDe(nombre) -> {vista, permiso, marcada}
  for (const fila of filas) {
    if (!fila || typeof fila !== 'object') continue;
    const { ambito, permiso } = fila;
    if (fila.borrado || typeof fila.email !== 'string' || fila.email.trim().toLowerCase() !== yo) continue;
    if (!AMBITOS.includes(ambito) || !PERMISOS.includes(permiso)) continue;

    if (ambito === 'admin') ctx.admin = true;
    if (ambito === 'tablero') ctx.tablero = true;
    if (ambito === 'gc') ctx.gc = mayor(ctx.gc, permiso);
    // En el Paso 1 no hay revisión: el máximo es cargar.
    if (ambito === 'paso1') ctx.paso1 = mayor(ctx.paso1, permiso === 'revisar' ? 'cargar' : permiso);
    if (ambito !== 'sucursal') continue;

    if (typeof fila.sucursal !== 'string') continue;
    const vista = fila.sucursal.trim();
    const clave = vistaDe(vista);
    if (!clave || NO_SON_SUCURSAL.has(compacto(vista))) continue;
    const marcada = fila.predeterminada === true && clave !== TODAS;
    const previa = sucursales.get(clave);
    if (!previa) {
      sucursales.set(clave, { vista, permiso, marcada });
      continue;
    }
    // Se muestra como está escrita en la fila de mayor permiso, sin depender del orden de las filas.
    const gana = rango(permiso) - rango(previa.permiso) || porNombre(previa.vista, vista);
    if (gana > 0) Object.assign(previa, { vista, permiso });
    previa.marcada ||= marcada;
  }

  const ordenadas = [...sucursales.values()].sort((a, b) => porNombre(a.vista, b.vista));
  ctx.sucursales = ordenadas.map(({ vista, permiso }) => ({ vista, permiso }));
  const propias = ordenadas.filter((s) => s.vista !== TODAS);
  ctx.predeterminada = (propias.find((s) => s.marcada) || propias[0])?.vista ?? null;
  return ctx;
}

// El permiso que da el contexto para lo que se pide, o null.
function permisoPara(ctx, ambito, vista) {
  if (ambito === 'admin') return ctx.admin === true ? 'revisar' : null;
  if (ambito === 'tablero') return ctx.tablero === true ? 'ver' : null;
  if (ambito !== 'sucursal') return ctx[ambito];

  // La vista llega del navegador: tiene que ser una sucursal concreta.
  if (typeof vista !== 'string') return null;
  const clave = vistaDe(vista);
  if (!clave || clave === TODAS || NO_SON_SUCURSAL.has(compacto(vista))) return null;
  return ctx.sucursales
    .filter((s) => s.vista === TODAS || vistaDe(s.vista) === clave)
    .reduce((mejor, s) => mayor(mejor, s.permiso), null);
}

function exigir(ctx, { ambito, vista, permiso }) {
  // Un nombre mal escrito en el código no puede terminar dejando pasar.
  if (!AMBITOS.includes(ambito)) throw new Error(`Ámbito desconocido: ${ambito}`);
  if (!PERMISOS.includes(permiso)) throw new Error(`Permiso desconocido: ${permiso}`);
  if (rango(permisoPara(ctx, ambito, vista)) < rango(permiso)) throw new ErrorAcceso();
}

// En la revisión de los regionales (RV), quien revisa sigue trabajando como en la etapa 1.
function etapaPara(etapa, permiso) {
  return etapa === 'RV' && permiso === 'revisar' ? '1' : etapa;
}

module.exports = { contexto, exigir, permisoPara, etapaPara, vistaDe, ErrorAcceso, AMBITOS, PERMISOS, CLAVES_RESERVADAS };
