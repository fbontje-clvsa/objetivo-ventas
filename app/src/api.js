// Los métodos que las páginas pueden llamar con google.script.run. Cada uno declara
// quién lo puede usar; uno mal declarado no deja arrancar el servidor.
const { exigir, permisoPara, etapaPara, vistaDe, ErrorAcceso, AMBITOS, PERMISOS } = require('./accesos');
const { ErrorPedido, ErrorEtapa } = require('./errores');

const ETAPAS = ['1', 'RV', 'C', '2', '2R', 'CR', '3'];
const OPCIONES = ['ambito', 'permiso', 'etapas', 'vistaDe'];
const CON_VISTA = ['sucursal', 'vista'];
// Nombres que el adaptador del navegador usa para otra cosa.
const DEL_ADAPTADOR = ['then', 'withSuccessHandler', 'withFailureHandler', 'withUserObject'];
const ID = /^[\w-]{8,64}$/;
const GC = 'GC'; // como se guarda Grandes Clientes

const esGC = (vista) => ['gc', 'grandes clientes'].includes(vistaDe(vista));

// La vista pedida, con el nombre de la lista, y el ámbito que la controla. Una sucursal
// que no existe da lo mismo que una sin acceso.
function resolverVista(ctx, pedida, { conGC = true } = {}) {
  if (typeof pedida !== 'string') throw new ErrorAcceso();
  if (esGC(pedida)) {
    if (!conGC) throw new ErrorAcceso();
    return { ambito: 'gc', vista: GC };
  }
  const propia = ctx.sucursales.find((s) => vistaDe(s.vista) === vistaDe(pedida));
  if (!propia) throw new ErrorAcceso();
  return { ambito: 'sucursal', vista: propia.vista };
}

function crearRegistro() {
  const metodos = new Map(); // con un Map no se llega a constructor, __proto__, etc.

  // definir(nombre, {ambito, permiso, etapas?, vistaDe?}, async (ctx, ...args) => resultado)
  //   ambito    paso1 | tablero | sucursal | gc | admin, o 'vista': Grandes Clientes se
  //             controla con gc y cualquier otra con sucursal
  //   permiso   ver | cargar | revisar. Los de 'ver' solo leen: si se corta la conexión, el
  //             navegador no avisa que algo pudo quedar sin guardar
  //   etapas    en cuáles se puede usar, según etapaPara(); sin esto, en todas
  //   vistaDe   (args) => la vista que se pide; obligatoria con sucursal y vista
  function definir(nombre, opciones, fn) {
    const mal = (que) => { throw new Error(`Método ${nombre}: ${que}`); };
    if (typeof nombre !== 'string' || !/^[a-zA-Z]\w*$/.test(nombre) || DEL_ADAPTADOR.includes(nombre)) mal('el nombre no sirve');
    if (metodos.has(nombre)) mal('está definido dos veces');
    if (!opciones || typeof opciones !== 'object') mal('falta declarar ámbito y permiso');
    const rara = Object.keys(opciones).find((o) => !OPCIONES.includes(o));
    if (rara) mal(`no existe la opción ${rara}`);
    const { ambito, permiso, etapas, vistaDe: cual } = opciones;
    if (ambito !== 'vista' && !AMBITOS.includes(ambito)) mal(`ámbito desconocido (${ambito})`);
    if (!PERMISOS.includes(permiso)) mal(`permiso desconocido (${permiso})`);
    if (CON_VISTA.includes(ambito) !== (typeof cual === 'function')) mal('vistaDe va con los ámbitos sucursal y vista, y solo con esos');
    if (etapas !== undefined && !(Array.isArray(etapas) && etapas.length && etapas.every((e) => ETAPAS.includes(e)))) mal('hay una etapa que no existe');
    if (typeof fn !== 'function') mal('falta la función');
    metodos.set(nombre, Object.freeze({ nombre, ambito, permiso, etapas: etapas && [...etapas], vistaDe: cual, fn }));
  }

  return { definir, buscar: (nombre) => metodos.get(nombre), lista: () => [...metodos.values()] };
}

function vistaPedida(metodo, args) {
  try {
    return metodo.vistaDe(args);
  } catch {
    return undefined; // argumentos con otra forma: no se pidió ninguna vista
  }
}

// Controla acceso y etapa, en ese orden, y corre el método.
async function ejecutar(metodo, cuerpo, { persona, ciclo, leerEtapa }) {
  if (!cuerpo || !Array.isArray(cuerpo.args)) throw new ErrorPedido('Al pedido le faltan los datos. Recargá la página y probá de nuevo.');
  const { args, id = null } = cuerpo;
  if (id !== null && !(typeof id === 'string' && ID.test(id))) throw new ErrorPedido('El identificador del guardado no es válido. Recargá la página y probá de nuevo.');

  let donde = { ambito: metodo.ambito, vista: metodo.ambito === 'gc' ? GC : null };
  if (CON_VISTA.includes(metodo.ambito)) {
    donde = resolverVista(persona, vistaPedida(metodo, args), { conGC: metodo.ambito === 'vista' });
  }
  exigir(persona, { ...donde, permiso: metodo.permiso });

  const permiso = permisoPara(persona, donde.ambito, donde.vista);
  const etapaReal = await leerEtapa();
  const etapa = etapaPara(etapaReal, permiso);
  if (metodo.etapas && !metodo.etapas.includes(etapa)) throw new ErrorEtapa();
  return metodo.fn({ ...persona, ciclo, vista: donde.vista, permiso, etapa, etapaReal, id }, ...args);
}

module.exports = { crearRegistro, ejecutar, resolverVista, ErrorPedido, GC };
