// Arranque del servidor (`npm start`). Nunca carga datos de prueba: eso es dev/local.js.
const { cargarConfig } = require('./config');
const { crearAlmacen } = require('./almacen/interfaz');
const { crearIdentidad } = require('./identidad');
const { crearServidor } = require('./servidor');
const METODOS = require('./metodos');

// En modo local entra cualquiera que llegue al puerto: se atiende solo a esta computadora.
function escuchar(app, config) {
  return new Promise((listo, mal) => {
    const servidor = app.listen(config.puerto, config.modo === 'local' ? '127.0.0.1' : '0.0.0.0');
    servidor.once('listening', () => listo(servidor));
    servidor.once('error', mal);
  });
}

async function iniciar(env, { servicios, almacen } = {}) {
  const config = cargarConfig(env);
  const app = crearServidor({
    config, almacen: almacen || crearAlmacen(config), identidad: crearIdentidad(config),
    servicios: { metodos: METODOS, ...servicios },
  });
  const servidor = await escuchar(app, config);
  return { config, servidor };
}

function arrancar(opciones) {
  return iniciar(process.env, opciones).then(({ config, servidor }) => {
    console.log(`Objetivo de Ventas ${config.ciclo}, modo ${config.modo}, puerto ${config.puerto}`);
    // Cloud Run avisa antes de apagar: se deja terminar lo que está en curso.
    process.once('SIGTERM', () => servidor.close());
    return config;
  }).catch((error) => {
    console.error(`No se pudo arrancar: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { iniciar, arrancar };

if (require.main === module) arrancar();
