// La fusión es por campo: de cada fila se toma solo lo que la persona tocó.
const test = require('node:test');
const assert = require('node:assert/strict');
const OV = require('../web/paso1/calculo.js');

const CLAVE = 'L1|S1|A';
const fila = (mas) => ({ nivel: 'rubro', clave: CLAVE, base: '', modo: '', valor: '', mn_manual: '', ...mas });
const cambio = (campo, anterior) => ({ nivel: 'rubro', clave: CLAVE, campo, anterior });
// guardada: lo que hay · tocados: [campo, lo que se veía] · mandada: la fila del navegador, o null
function fusion(guardada, tocados, mandada) {
  const r = OV.fusionarCarga(guardada ? [fila({ ...guardada, usuario: 'beto@example.com' })] : [], tocados.map((t) => cambio(...t)), mandada ? [fila(mandada)] : []);
  const [f] = r.filas;
  return { queda: f ? [f.base, f.modo, f.valor, f.mn_manual] : null, conflictos: r.conflictos.map((c) => [c.campo, c.enHoja, c.esperado]) };
}

test('base, margen y valor son independientes', () => {
  assert.deepEqual(fusion({ base: 'PM 2026', mn_manual: 7 }, [['valor', null]], { valor: 0.1 }), { queda: ['PM 2026', '', 0.1, 7], conflictos: [] });
  assert.deepEqual(fusion({ modo: 'kg', valor: 1500 }, [['base', null]], { base: 'PM 2026' }), { queda: ['PM 2026', 'kg', 1500, ''], conflictos: [] });
  assert.deepEqual(fusion({ base: 'PM 2026' }, [['mnManual', null]], { mn_manual: 9 }), { queda: ['PM 2026', '', '', 9], conflictos: [] });
});

test('modo y valor van juntos, y el conflicto nombra a los dos', () => {
  // Otro pasó 0,05 a 1.500 kg; quien guarda cargó 6 % sin ver los kilos.
  assert.deepEqual(fusion({ modo: 'kg', valor: 1500 }, [['valor', 0.05]], { valor: 0.06 }),
    { queda: ['', '', 0.06, ''], conflictos: [['valor', 1500, 0.05], ['modo', 'kg', null]] });
  // Al revés: otro cambió el %; quien guarda pasó a kilos.
  assert.deepEqual(fusion({ valor: 0.06 }, [['modo', null], ['valor', 0.05]], { modo: 'kg', valor: 1500 }),
    { queda: ['', 'kg', 1500, ''], conflictos: [['valor', 0.06, 0.05]] });
  // Solo el modo cambió en el medio, o solo se tocó el modo.
  assert.deepEqual(fusion({ modo: 'kg', valor: 0.05 }, [['valor', 0.05]], { valor: 0.06 }), { queda: ['', '', 0.06, ''], conflictos: [['modo', 'kg', null]] });
  assert.deepEqual(fusion({ valor: 0.06 }, [['modo', null]], { modo: 'kg', valor: 0.05 }), { queda: ['', 'kg', 0.05, ''], conflictos: [['valor', 0.06, 0.05]] });
  assert.deepEqual(fusion({ modo: 'kg', valor: 100 }, [['valor', 100]], { modo: 'kg', valor: 200 }), { queda: ['', 'kg', 200, ''], conflictos: [] });
});

test('borrar un campo no borra lo que puso otro; una fila sin nada desaparece', () => {
  assert.deepEqual(fusion({ base: 'PM 2026', valor: 0.1 }, [['valor', 0.1]], null), { queda: ['PM 2026', '', '', ''], conflictos: [] });
  assert.deepEqual(fusion({ modo: 'kg', valor: 100 }, [['valor', 0.1]], null), { queda: null, conflictos: [['valor', 100, 0.1], ['modo', 'kg', null]] });
  assert.deepEqual(fusion({ valor: 0.1 }, [['valor', 0.1]], null), { queda: null, conflictos: [] });
  assert.deepEqual(fusion(null, [['base', 'PM 2026']], { valor: 0.1 }), { queda: null, conflictos: [['base', null, 'PM 2026']] }, 'otro la borró: no revive lo que no se tocó');
});
