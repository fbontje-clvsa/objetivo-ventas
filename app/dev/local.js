// Servidor para probar en esta computadora (`npm run local`), con datos inventados y en
// memoria. No va en la imagen de la nube. Quién entra se elige con OV_USUARIO_LOCAL.
const { crearMemoria } = require('../src/almacen/memoria');
const { arrancar } = require('../src/inicio');
const { sembrarPaso1 } = require('./datos_paso1');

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
  const config = await arrancar({ almacen, servicios: { sucursales: async () => SUCURSALES } });
  if (!config) return;
  console.log(`http://127.0.0.1:${config.puerto}  entra ${config.usuarioLocal}\nPersonas (OV_USUARIO_LOCAL):`);
  for (const [email, [que]] of Object.entries(PERSONAS)) console.log(`  ${email}  ${que}`);
}

main().catch((error) => {
  console.error(`No se pudo arrancar: ${error.message}`);
  process.exitCode = 1;
});
