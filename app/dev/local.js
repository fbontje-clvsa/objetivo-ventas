// Servidor para probar en esta computadora (`npm run local`), con datos inventados y en
// memoria. No va en la imagen de la nube. Quién entra se elige con OV_USUARIO_LOCAL.
// OV_OTRA_PERSONA abre además el puerto siguiente con otra persona y los mismos datos, para ver
// dos cargando a la vez. OV_BASES_NUEVAS_EN activa otras bases a los tantos segundos.
const { crearMemoria } = require('../src/almacen/memoria');
const { arrancar, iniciar } = require('../src/inicio');
const { sembrarPaso1, cambiarBases } = require('./datos_paso1');

const CICLO = '2028';
const SUCURSALES = ['Rosario', 'Salta', 'Río Cuarto', 'GBA'];
const PERSONAS = {
  'ana@example.com': ['una sucursal', [['sucursal', 'cargar', 'Rosario']]],
  'beto@example.com': ['varias sucursales', [
    ['sucursal', 'cargar', 'Salta', true], ['sucursal', 'cargar', 'Rosario'], ['sucursal', 'ver', 'Río Cuarto'],
  ]],
  'caro@example.com': ['administradora, con todo', [
    ['admin', 'revisar'], ['tablero', 'ver'], ['paso1', 'cargar'], ['gc', 'revisar'], ['sucursal', 'revisar', '*'],
  ]],
  'dani@example.com': ['solo Grandes Clientes', [['gc', 'cargar']]],
  'fede@example.com': ['solo Paso 1', [['paso1', 'cargar']]],
  'gabi@example.com': ['Paso 1, solo mirar', [['paso1', 'ver']]],
  'nadie@example.com': ['sin accesos', []],
};

async function main() {
  if ((process.env.OV_MODO || 'local') !== 'local') throw new Error('dev/local.js solo funciona con OV_MODO=local');
  process.env.OV_MODO = 'local';
  process.env.OV_CICLO ||= CICLO;
  process.env.OV_USUARIO_LOCAL ||= Object.keys(PERSONAS)[0];

  const almacen = crearMemoria();
  const accesos = Object.entries(PERSONAS).flatMap(([email, [, filas]]) => filas.map(
    ([ambito, permiso, sucursal = null, predeterminada = false]) => ({ email, ambito, permiso, sucursal, predeterminada, borrado: false })));
  await almacen.commit({
    ciclo: Number(process.env.OV_CICLO), id: 'datos-de-prueba', usuario: 'prueba@example.com', accion: 'prueba', filas: { accesos },
  });

  await sembrarPaso1(almacen, Number(process.env.OV_CICLO));

  // Los métodos de la API los pone inicio.js: son los mismos que en la nube.
  const opciones = { almacen, servicios: { sucursales: async () => SUCURSALES } };
  const config = await arrancar(opciones);
  if (!config) return;
  if (process.env.OV_OTRA_PERSONA) {
    const otra = await iniciar({ ...process.env, OV_USUARIO_LOCAL: process.env.OV_OTRA_PERSONA, PORT: String(config.puerto + 1) }, opciones);
    console.log(`http://127.0.0.1:${otra.config.puerto}  entra ${otra.config.usuarioLocal}, con los mismos datos`);
  }
  const segundos = Number(process.env.OV_BASES_NUEVAS_EN);
  if (segundos > 0) {
    setTimeout(() => cambiarBases(almacen, config.ciclo).then(() => console.log('Se activaron las bases nuevas'), console.error), segundos * 1000);
  }
  console.log(`http://127.0.0.1:${config.puerto}  entra ${config.usuarioLocal}\nPersonas (OV_USUARIO_LOCAL):`);
  for (const [email, [que]] of Object.entries(PERSONAS)) console.log(`  ${email}  ${que}`);
}

main().catch((error) => {
  console.error(`No se pudo arrancar: ${error.message}`);
  process.exitCode = 1;
});
