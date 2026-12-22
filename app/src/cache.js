// Guarda por un rato el resultado de una lectura. Los pedidos simultáneos comparten la
// misma, y una falla no se guarda: el próximo pedido vuelve a leer.
function conCache(obtener, { dura, ahora }) {
  let valor;
  let vence = -Infinity;
  let enCurso = null;

  function leer() {
    if (ahora() < vence) return Promise.resolve(valor);
    if (enCurso) return enCurso;
    const inicio = ahora();
    const esta = (async () => {
      try {
        const nuevo = await obtener();
        // Si mientras tanto se pidió olvidar, lo leído puede ser viejo.
        if (enCurso === esta) {
          valor = nuevo;
          vence = inicio + dura;
        }
        return nuevo;
      } finally {
        if (enCurso === esta) enCurso = null;
      }
    })();
    enCurso = esta;
    return esta;
  }

  function olvidar() {
    vence = -Infinity;
    enCurso = null;
  }

  return { leer, olvidar };
}

module.exports = { conCache };
