// Todos los métodos que las páginas pueden llamar. Es la única lista: la usan el arranque
// (inicio.js, y a través de él dev/local.js) y las pruebas que recorren el registro.
const { metodosPaso1 } = require('./servicios/paso1');

module.exports = Object.freeze([metodosPaso1]);
