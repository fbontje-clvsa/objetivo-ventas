// Claves que cambiaron de nombre o de lugar, según la parte `equivalencias` de las bases: las
// de la referencia más los rubros que se unieron solos por el nombre. Traduce igual que
// bases/ovbases/paso1/equivalencias.py (lo más específico manda y se siguen las cadenas); los
// dos corren los casos de bases/tests/paso1/equivalencias_casos.json. Allá una regla mal
// cargada frena el armado; acá se ignora, para que la carga se pueda ver igual.
const LARGOS = { rubro: [3], prefijo: [1, 2] };

const partesDe = (texto) => texto.normalize('NFC').split('|').map((p) => p.trim());

// filas: [{tipo, desde, hasta}]. Devuelve clave => clave actual.
function traductor(filas) {
  const reglas = new Map(); // clave vieja -> partes de la nueva, o null si tiene dos destinos
  for (const fila of filas) {
    if (typeof fila?.tipo !== 'string' || typeof fila.desde !== 'string' || typeof fila.hasta !== 'string') continue;
    const largos = LARGOS[fila.tipo.trim().toLowerCase()] || [];
    const [desde, hasta] = [partesDe(fila.desde), partesDe(fila.hasta)];
    if (!largos.includes(desde.length) || hasta.length !== desde.length || ![...desde, ...hasta].every(Boolean)) continue;
    const vieja = desde.join('|');
    const otra = reglas.has(vieja) && reglas.get(vieja)?.join('|') !== hasta.join('|');
    reglas.set(vieja, otra ? null : hasta);
  }

  return (clave) => {
    let partes = clave.split('|');
    const vistas = new Set();
    for (;;) {
      const actual = partes.join('|');
      if (vistas.has(actual)) return clave; // un círculo
      vistas.add(actual);
      const largo = [3, 2, 1].find((n) => n <= partes.length && reglas.get(partes.slice(0, n).join('|')));
      if (!largo) return actual;
      partes = [...reglas.get(partes.slice(0, largo).join('|')), ...partes.slice(largo)];
    }
  };
}

module.exports = { traductor };
