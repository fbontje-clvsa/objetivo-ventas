// Los datos inventados del modo local tienen que alcanzar para recorrer toda la pantalla.
const test = require('node:test');
const assert = require('node:assert/strict');
const OV = require('../web/paso1/calculo.js');
const { crearMemoria } = require('../src/almacen/memoria');
const { crearPaso1 } = require('../src/servicios/paso1');
const { sembrarPaso1 } = require('../dev/datos_paso1');

test('datos de prueba del Paso 1: hay de todo y las cuentas cierran', async () => {
  for (const ciclo of [2028, 2030]) {
    const almacen = crearMemoria();
    await sembrarPaso1(almacen, ciclo);
    const e = await crearPaso1({ almacen }).getEstado({ email: 'fede@example.com', ciclo, permiso: 'cargar' });
    const modelo = OV.armarModelo(e);
    const calc = OV.calcular(modelo);
    const rubros = calc.filas.filter((f) => f.nivel === 'rubro');
    assert.equal(rubros.length, 25);
    assert.deepEqual(['lanzamiento', 'disc'].map((s) => rubros.filter((f) => f.estado === s).length), [1, 1]);
    assert.ok(e.me.length > 1 && modelo.nodos.some((n) => n.soloMe));
    assert.deepEqual(calc.kpi.sinDatos, [], 'los rubros que cambiaron de clave conservan su carga');
    assert.deepEqual(rubros.filter((f) => [0.08, -0.04].includes(f.carga.valor)).map((f) => f.clave), ['GAMA|GAMA UNO|PRODUCTO NARANJA 14', 'DELTA|DELTA DOS|PRODUCTO AZUL 19']);
    assert.equal(calc.kpi.sinMargen.length, 1);
    assert.deepEqual([...OV.clavesLanzar(modelo, e.anterior)], rubros.filter((f) => f.estado === 'lanzamiento').map((f) => f.clave));
    for (const d of e.datos) assert.equal(d.est_2026, d.real_2026_ytd + d.pm_2026_resto, d.clave);

    const total = OV.comparativo(modelo, e.anterior).get(OV.CLAVE_TOTAL).kg;
    for (const efecto of ['venta', 'pm', 'nuevos', 'mkt']) assert.ok(Math.abs(total[efecto]) > 1, `el Comparativo no muestra ${efecto}`);
    const serie = OV.serieAnual(calc, OV.CLAVE_TOTAL, 'kilos');
    assert.deepEqual([serie[0].anio, serie.at(-1).anio], [ciclo - 6, ciclo]);
    assert.ok(serie.every((s) => s.valor > 0));
    assert.ok(Math.abs(serie[4].valor - calc.porClave.get(OV.CLAVE_TOTAL).m.v2025) < 1);
  }
});
