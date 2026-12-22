// El mismo juego de pruebas corre sobre la memoria y, con OV_PRUEBA_BQ=1, sobre un
// dataset de BigQuery de prueba al que ya se le corrió sql/aplicar.py.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomInt } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const {
  TABLAS, ErrorDatos, ErrorTamano, ErrorVersion, conReintento, crearAlmacen, filasDeConjunto,
} = require('../src/almacen/interfaz');
const { crearMemoria } = require('../src/almacen/memoria');

const USUARIO = 'ana@example.com';
const SQL = join(__dirname, '..', '..', 'sql');

// Nunca el dataset de verdad: las pruebas escriben.
function destinoDePrueba(env) {
  if (!env.OV_PROYECTO_DATOS || !env.OV_DATASET || env.OV_DATASET.toLowerCase() === 'objetivo_ventas') {
    throw new Error('Para probar contra BigQuery hacen falta OV_PROYECTO_DATOS y un OV_DATASET de prueba, que no sea objetivo_ventas');
  }
  return {
    modo: 'nube',
    proyectoDatos: env.OV_PROYECTO_DATOS,
    proyectoJobs: env.OV_PROYECTO_JOBS || env.OV_PROYECTO_DATOS,
    dataset: env.OV_DATASET,
    region: env.OV_REGION || '',
  };
}

function juego(nombre, crear, opciones = {}) {
  const probar = (titulo, fn) => test(`${nombre}: ${titulo}`, opciones, async () => {
    const almacen = crear();
    const ciclo = randomInt(10_000, 2_000_000_000);
    const guardar = (pedido) => almacen.commit({ ciclo, id: randomUUID(), usuario: USUARIO, accion: 'guardar', ...pedido });
    await fn({ almacen, ciclo, guardar });
  });
  const carga = (vista, clave, valor, mas) => ({ vista, clave, modo: 'kg', valor, ...mas });

  probar('dos guardados con la misma versión: uno entra y el otro da ErrorVersion', async ({ almacen, ciclo, guardar }) => {
    const r = await Promise.allSettled([1, 2].map((v) => guardar({
      versiones: { Norte: 0 }, filas: { paso2_cargas: [carga('Norte', 'a', v)] },
    })));
    assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    const { reason } = r.find((x) => x.status === 'rejected');
    assert.ok(reason instanceof ErrorVersion);
    assert.deepEqual(reason.claves, ['Norte']);
    assert.deepEqual(await almacen.versiones(ciclo), { Norte: 1 });
    assert.equal((await almacen.leer('paso2_cargas', { ciclo })).length, 1);
  });

  probar('si falla una tabla no queda ninguna fila ni sube la versión', async ({ almacen, ciclo, guardar }) => {
    await assert.rejects(guardar({
      versiones: { Norte: 0 },
      filas: { paso2_cargas: [carga('Norte', 'a', 1)], paso2_resumen: [{ vista: null }] },
    }), ErrorDatos);
    assert.deepEqual(await almacen.versiones(ciclo), {});
    assert.deepEqual(await almacen.leer('paso2_cargas', { ciclo }), []);
    assert.deepEqual(await almacen.leer('guardados', { ciclo }), []);
  });

  probar('mismo id dos veces: repetido=true y una sola copia de las filas', async ({ almacen, ciclo, guardar }) => {
    const pedido = { id: randomUUID(), versiones: { Norte: 0 }, filas: { paso2_cargas: [carga('Norte', 'a', 1)] } };
    assert.deepEqual(await guardar(pedido), { versiones: { Norte: 1 }, repetido: false });
    await guardar({ versiones: { Norte: 1 } });
    // La versión que dejó ese guardado, no la de ahora.
    assert.deepEqual(await guardar({ ...pedido, solo_leidas: { PROCESO: 0 } }), { versiones: { Norte: 1 }, repetido: true });
    assert.equal((await almacen.leer('guardados', { ciclo, id_guardado: pedido.id })).length, 1);
    assert.equal((await almacen.leer('paso2_cargas', { ciclo })).length, 1);
  });

  probar('un reintento repetido no habilita a pisar lo que otra persona guardó en el medio', async ({ almacen, ciclo, guardar }) => {
    const de = (usuario, valor, esperada) => ({
      id: randomUUID(), usuario, versiones: { Norte: esperada }, filas: { paso2_cargas: [carga('Norte', 'a', valor)] },
    });
    const deAna = de('ana@example.com', 1, 0);
    await guardar(deAna); // se corta la respuesta
    await guardar(de('beto@example.com', 2, 1));
    const { versiones, repetido } = await guardar(deAna);
    assert.equal(repetido, true);
    await assert.rejects(guardar(de('ana@example.com', 3, versiones.Norte)),
      (e) => e instanceof ErrorVersion && e.claves.join() === 'Norte');
    assert.deepEqual((await almacen.leer('paso2_cargas', { ciclo })).map((f) => f.valor), [2]);
  });

  probar('un repetido que no subió ninguna versión no devuelve ninguna', async ({ guardar }) => {
    const pedido = { id: randomUUID(), solo_leidas: { PROCESO: 0 } };
    assert.deepEqual(await guardar(pedido), { versiones: {}, repetido: false });
    assert.deepEqual(await guardar(pedido), { versiones: {}, repetido: true });
  });

  probar('el id de otra persona, o de otro ciclo, es un error y no un repetido', async ({ ciclo, guardar }) => {
    const id = randomUUID();
    await guardar({ id });
    await assert.rejects(guardar({ id, usuario: 'beto@example.com' }), ErrorDatos);
    await assert.rejects(guardar({ id, ciclo: ciclo + 1 }), ErrorDatos);
  });

  probar('la etapa cambió entre leer y guardar (solo_leidas PROCESO): ErrorVersion y nada guardado', async ({ almacen, ciclo, guardar }) => {
    await guardar({ versiones: { PROCESO: 0 }, filas: { proceso_estado: [{ etapa: 'C' }] } });
    await assert.rejects(guardar({
      versiones: { Norte: 0 }, solo_leidas: { PROCESO: 0 }, filas: { paso2_cargas: [carga('Norte', 'a', 1)] },
    }), (e) => e instanceof ErrorVersion && e.claves.join() === 'PROCESO');
    assert.deepEqual(await almacen.versiones(ciclo), { PROCESO: 1 });
    assert.deepEqual(await almacen.leer('paso2_cargas', { ciclo }), []);
    // Lo leído no sube, y tampoco se devuelve.
    assert.deepEqual((await guardar({ versiones: { Norte: 0 }, solo_leidas: { PROCESO: 1, ACCESOS: 0 } })).versiones,
      { Norte: 1 });
    assert.deepEqual(await almacen.versiones(ciclo), { PROCESO: 1, Norte: 1 });
  });

  probar('vistas distintas no se bloquean', async ({ almacen, ciclo, guardar }) => {
    await Promise.all(['Norte', 'Sur'].map((v) => conReintento(
      () => guardar({ versiones: { [v]: 0 }, filas: { paso2_cargas: [carga(v, 'a', 1)] } }))));
    assert.deepEqual(await almacen.versiones(ciclo), { Norte: 1, Sur: 1 });
    assert.equal((await almacen.leer('paso2_cargas', { ciclo })).length, 2);
  });

  probar('ErrorVersion nombra solo las claves que cambiaron', async ({ guardar }) => {
    await guardar({ versiones: { Norte: 0, Sur: 0 } });
    await assert.rejects(guardar({ versiones: { Norte: 0, Sur: 1 }, solo_leidas: { PROCESO: 4 } }),
      (e) => e instanceof ErrorVersion && e.claves.toSorted().join() === 'Norte,PROCESO');
  });

  probar('guardados: una fila por clave que subió, o una sin clave', async ({ almacen, ciclo, guardar }) => {
    await guardar({ versiones: { Norte: 0, Sur: 0 }, solo_leidas: { PROCESO: 0 }, resumen: { filas: 2, nota: 'así' } });
    const dos = await almacen.leer('guardados', { ciclo });
    assert.deepEqual(dos.map((g) => [g.clave, g.version]).sort(), [['Norte', 1], ['Sur', 1]]);
    assert.equal(new Set(dos.map((g) => g.fecha)).size, 1);
    assert.deepEqual(dos[0].resumen, { filas: 2, nota: 'así' });
    const id = randomUUID();
    assert.deepEqual(await guardar({ id, accion: undefined }), { versiones: {}, repetido: false });
    const [una] = await almacen.leer('guardados', { id_guardado: id });
    assert.deepEqual({ ...una, fecha: '' }, {
      ciclo, clave: null, version: null, accion: null, resumen: null, id_guardado: id, usuario: USUARIO, fecha: '',
    });
  });

  probar('los valores vuelven con el mismo tipo, y undefined es NULL', async ({ almacen, ciclo, guardar }) => {
    const datos = { a: [1, 2.5, null, 'x"\'\\\n'], b: { c: true }, '__proto__x': 'ñ 😀' };
    await guardar({
      filas: {
        paso2_resumen: [{ vista: 'Río Cuarto', datos }],
        paso2_cargas: [carga('Norte', "O'Hig\"gins", 0.1, { agregado: false, comentario: undefined })],
        bases_versiones: [{ paso: 2, version: 7, estado: 'lista', detalle: ['x'] }],
      },
    });
    const [r] = await almacen.leer('paso2_resumen', { ciclo });
    assert.deepEqual(r.datos, datos);
    assert.match(r.fecha, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/);
    const [c] = await almacen.leer('paso2_cargas', { ciclo });
    assert.deepEqual({ ...c, id_guardado: '', fecha: '' }, {
      ciclo, vista: 'Norte', clave: "O'Hig\"gins", modo: 'kg', valor: 0.1, comentario: null, agregado: false,
      borrado: null, id_guardado: '', usuario: USUARIO, fecha: '',
    });
    const [b] = await almacen.leer('bases_versiones', { ciclo });
    assert.deepEqual([b.version, b.extraccion, b.detalle], [7, null, ['x']]);
  });

  probar('leer filtra por igualdad, NULL y listas', async ({ almacen, ciclo, guardar }) => {
    await guardar({
      filas: { paso2_cargas: [carga('Norte', 'a', 1, { borrado: false }), carga('Sur', 'b', 2), carga('Este', 'c', null)] },
    });
    const claves = async (filtro) => (await almacen.leer('paso2_cargas', { ciclo, ...filtro })).map((f) => f.clave).sort().join('');
    assert.equal(await claves({}), 'abc');
    assert.equal(await claves({ vista: 'Norte' }), 'a');
    assert.equal(await claves({ vista: ['Norte', 'Este', 'Otra'] }), 'ac');
    assert.equal(await claves({ vista: [] }), '');
    assert.equal(await claves({ valor: null }), 'c');
    assert.equal(await claves({ valor: [2, null] }), 'bc');
    assert.equal(await claves({ borrado: false }), 'a');
    const [{ fecha }] = await almacen.leer('paso2_cargas', { ciclo, clave: 'a' });
    assert.equal(await claves({ fecha }), 'abc');
    assert.equal(await claves({ fecha: '2001-01-01T00:00:00Z' }), '');
  });

  probar('vigente: gana la última, los borrados no reviven y los conjuntos se reemplazan', async ({ almacen, ciclo, guardar }) => {
    const parte = (clave, kg) => ({ destino: 'Sur', k: 'CLIENTE UNO', clave, kg });
    const conjunto = (tipo, filas) => filasDeConjunto('paso2_partes', { origen: 'Norte', tipo }, filas);
    await guardar({
      filas: {
        paso2_cargas: [carga('Norte', 'a', 1), carga('Norte', 'b', 2)],
        accesos: [{ email: 'Ana@Example.com', ambito: 'paso1', permiso: 'ver' }],
        paso2_partes: [...conjunto('ext', [parte('a', 1), parte('b', 2)]), ...conjunto('nac', [parte('a', 3)])],
        referencias: filasDeConjunto('referencias', { nombre: 'zonas', version: 1 }, [{ fila: 1, datos: { z: 1 } }]),
      },
    });
    await guardar({
      filas: {
        paso2_cargas: [carga('Norte', 'a', 9), carga('Norte', 'b', 2, { borrado: true })],
        accesos: [{ email: 'ana@example.com', ambito: 'paso1', sucursal: '', permiso: 'cargar' }],
        paso2_partes: conjunto('ext', []),
        referencias: filasDeConjunto('referencias', { nombre: 'zonas', version: 2 }, []),
      },
    });
    assert.deepEqual((await almacen.leer('paso2_cargas', { ciclo })).map((f) => f.valor), [9]);
    assert.deepEqual((await almacen.leer('accesos', { ciclo })).map((f) => f.permiso), ['cargar']);
    assert.deepEqual((await almacen.leer('paso2_partes', { ciclo })).map((f) => f.tipo), ['nac']);
    assert.deepEqual(await almacen.leer('referencias', { ciclo }), []);
  });

  probar('la fecha crece con cada guardado', async ({ almacen, ciclo, guardar }) => {
    for (let i = 0; i < 3; i += 1) await guardar({ versiones: { Norte: i } });
    const filas = await almacen.leer('guardados', { ciclo });
    const fechas = filas.sort((a, b) => a.version - b.version).map((f) => f.fecha);
    assert.deepEqual(fechas, [...new Set(fechas)].sort());
    assert.equal(fechas.length, 3);
  });
}

juego('memoria', () => crearMemoria());

const conBigQuery = process.env.OV_PRUEBA_BQ === '1';
const soloBigQuery = conBigQuery ? {} : { skip: 'no verificado: falta OV_PRUEBA_BQ=1 y un dataset de prueba' };
let deBigQuery;
juego('BigQuery', () => (deBigQuery ??= crearAlmacen(destinoDePrueba(process.env))),
  soloBigQuery);

// El juego de arriba usa un solo almacén y su cola ordena los guardados: no prueba
// ni el candado ni la vuelta atrás de BigQuery. Estas dos sí.

test('BigQuery: dos servidores a la vez no se pisan ni repiten claves', soloBigQuery, async () => {
  const servidores = [1, 2].map(() => crearAlmacen(destinoDePrueba(process.env)));
  const ciclo = randomInt(10_000, 2_000_000_000);
  // Lee el valor y guarda uno más, tantas veces como `veces`.
  const sumar = async (almacen, vista, veces) => {
    for (let i = 0; i < veces; i += 1) {
      const id = randomUUID();
      await conReintento(async () => {
        const esperada = (await almacen.versiones(ciclo))[vista] ?? 0;
        const [actual] = await almacen.leer('paso2_cargas', { ciclo, vista });
        return almacen.commit({
          ciclo, id, usuario: USUARIO, accion: 'sumar', versiones: { [vista]: esperada },
          filas: { paso2_cargas: [{ vista, clave: 'a', valor: (actual?.valor ?? 0) + 1 }] },
        });
      }, { intentos: 100, plazo: 600_000 });
    }
  };
  const [uno, dos] = servidores;
  await Promise.all([sumar(uno, 'Norte', 3), sumar(dos, 'Norte', 3), sumar(uno, 'Sur', 2), sumar(dos, 'Este', 2)]);

  const esperadas = { Este: 2, Norte: 6, Sur: 2 };
  const porVista = (filas, clave, valor) => filas.map((f) => [f[clave], f[valor]]).sort();
  assert.deepEqual(porVista(await uno.leer('paso2_cargas', { ciclo }), 'vista', 'valor'), Object.entries(esperadas));
  // Una fila por clave: si dos servidores la crearan a la vez, habría dos.
  assert.deepEqual(porVista(await uno.leer('vistas_version', { ciclo }), 'clave', 'version'), Object.entries(esperadas));
  const guardados = await uno.leer('guardados', { ciclo });
  assert.equal(new Set(guardados.map((g) => g.fecha)).size, 10);
  for (const [vista, veces] of Object.entries(esperadas)) {
    const suyos = guardados.filter((g) => g.clave === vista).sort((a, b) => a.version - b.version);
    assert.deepEqual(suyos.map((g) => g.version), Array.from({ length: veces }, (_, i) => i + 1));
    assert.deepEqual(suyos.map((g) => g.fecha), suyos.map((g) => g.fecha).sort());
  }
});

test('BigQuery: si falla después de escribir las versiones y las filas, no queda nada', soloBigQuery, async () => {
  const { BigQuery } = require('@google-cloud/bigquery');
  const { crearBigQuery } = require('../src/almacen/bigquery');
  const destino = destinoDePrueba(process.env);
  const real = new BigQuery({ projectId: destino.proyectoJobs });
  // Rompe el último INSERT, el de guardados: cuando falla, el resto ya se escribió.
  let roto = 0;
  const cliente = {
    query: (pedido) => {
      if (!pedido.params.filas_guardados) return real.query(pedido);
      roto += 1;
      return real.query({ ...pedido, params: { ...pedido.params, filas_guardados: '[{"clave":"Norte","version":"no es un número"}]' } });
    },
  };
  const ciclo = randomInt(10_000, 2_000_000_000);
  const pedido = {
    ciclo, id: randomUUID(), usuario: USUARIO, versiones: { Norte: 0 },
    filas: { paso2_cargas: [{ vista: 'Norte', clave: 'a', valor: 1 }] },
  };
  await assert.rejects(crearBigQuery({ ...destino, cliente }).commit(pedido),
    (e) => /no es un número/.test(`${e.message} ${e.cause?.message}`));
  assert.equal(roto, 1);
  const almacen = crearBigQuery({ ...destino, cliente: real });
  assert.deepEqual(await almacen.versiones(ciclo), {});
  assert.deepEqual(await almacen.leer('paso2_cargas', { ciclo }), []);
  assert.deepEqual(await almacen.leer('guardados', { id_guardado: pedido.id }), []);
  // Y el mismo id sigue sirviendo.
  assert.deepEqual(await almacen.commit(pedido), { versiones: { Norte: 1 }, repetido: false });
});

// --- lo que es igual en los dos porque se controla antes de escribir ----------

const base = { ciclo: 2028, id: 'g1', usuario: USUARIO, accion: 'guardar' };
const fila = { vista: 'Norte', clave: 'a', valor: 1 };

test('se rechaza lo que está mal formado, sin escribir', async () => {
  const cargas = (cambio) => ({ filas: { paso2_cargas: [{ ...fila, ...cambio }] } });
  const profundo = {};
  profundo.yo = profundo;
  const casos = {
    'sin id': { id: '' }, 'sin usuario': { usuario: ' ' }, 'id que no es texto': { id: 7 },
    'sin ciclo': { ciclo: undefined }, 'ciclo 0, el del candado': { ciclo: 0 }, 'ciclo texto': { ciclo: '2028' },
    'clave que sube y también es leída': { versiones: { Norte: 0 }, solo_leidas: { Norte: 0 } },
    'versión negativa': { versiones: { Norte: -1 } }, 'versión texto': { versiones: { Norte: '0' } },
    'versión sin valor': { solo_leidas: { Norte: undefined } }, 'clave vacía': { versiones: { '': 0 } },
    'clave del candado': { versiones: { CANDADO: 0 } },
    'campo desconocido': { soloLeidas: { PROCESO: 1 } },
    'tabla desconocida': { filas: { otra: [] } }, 'tabla heredada': { filas: { constructor: [] } },
    'tabla del almacén': { filas: { guardados: [] } }, 'versiones a mano': { filas: { vistas_version: [] } },
    'filas que no son lista': { filas: { paso2_cargas: fila } }, 'fila nula': { filas: { paso2_cargas: [null] } },
    'columna desconocida': cargas({ otra: 1 }), 'columna desconocida sin valor': cargas({ otra: undefined }),
    NaN: cargas({ valor: NaN }), Infinity: cargas({ valor: Infinity }), 'texto por número': cargas({ valor: '1' }),
    'número por texto': cargas({ clave: 1 }), 'texto por booleano': cargas({ borrado: 'sí' }),
    'texto cortado': cargas({ comentario: '\ud83d' }), 'obligatoria sin valor': cargas({ clave: undefined }),
    'otro usuario': cargas({ usuario: 'beto@example.com' }), 'otro ciclo': cargas({ ciclo: 2029 }),
    'otro id': cargas({ id_guardado: 'g0' }), 'fecha propia': cargas({ fecha: '2027-01-01T00:00:00Z' }),
    'entero con decimales': { filas: { bases_versiones: [{ paso: 1.5, version: 1, estado: 'lista' }] } },
    'JSON con NaN': { filas: { paso2_resumen: [{ vista: 'Norte', datos: { a: [NaN] } }] } },
    'JSON con fecha': { filas: { paso2_resumen: [{ vista: 'Norte', datos: { a: new Date(0) } }] } },
    'JSON circular': { resumen: profundo },
    'misma clave dos veces': { filas: { paso2_cargas: [fila, { ...fila, valor: 2 }] } },
    'misma clave con mayúsculas': {
      filas: { accesos: [{ email: 'a@example.com', ambito: 'gc' }, { email: 'A@example.com', ambito: 'gc', sucursal: '' }] },
    },
    'marca con datos': { filas: { paso2_final: [{ vista: 'Norte', clave: null, final: 5 }] } },
  };
  for (const [caso, cambio] of Object.entries(casos)) {
    const almacen = crearMemoria();
    await assert.rejects(almacen.commit({ ...base, ...cambio }), ErrorDatos, caso);
    assert.deepEqual(await almacen.leer('guardados', {}), [], caso);
  }
  const almacen = crearMemoria();
  await almacen.commit({ ...base, ...cargas({ ciclo: 2028, usuario: USUARIO, id_guardado: 'g1', fecha: undefined }) });
  assert.equal((await almacen.leer('paso2_cargas')).length, 1);
});

test('leer rechaza tablas, columnas y valores que no corresponden', async () => {
  const almacen = crearMemoria();
  for (const [tabla, filtro] of [
    ['otra'], ['toString'], ['paso2_cargas', { otra: 1 }], ['paso2_cargas', { valor: '1' }],
    ['paso2_cargas', { vista: undefined }], ['paso2_cargas', { vista: ['a', undefined] }],
    ['paso2_resumen', { datos: {} }], ['paso2_cargas', { fecha: 'ayer' }],
  ]) await assert.rejects(almacen.leer(tabla, filtro), ErrorDatos, `${tabla} ${JSON.stringify(filtro)}`);
  await assert.rejects(almacen.versiones(0), ErrorDatos);
});

test('más de 9 MB: ErrorTamano, contando bytes y no letras', async () => {
  const almacen = crearMemoria();
  const con = (n, id) => almacen.commit({ ...base, id, filas: { paso2_cargas: [{ ...fila, comentario: 'ñ'.repeat(n) }] } });
  await assert.rejects(con(5_000_000, 'g1'), ErrorTamano);
  assert.deepEqual(await almacen.leer('guardados', {}), []);
  await con(4_000_000, 'g2');
});

test('memoria: lo leído y lo mandado son copias', async () => {
  const almacen = crearMemoria();
  const datos = { a: [1] };
  const espera = almacen.commit({ ...base, filas: { paso2_resumen: [{ vista: 'Norte', datos }] } });
  datos.a.push(2);
  await espera;
  const [r] = await almacen.leer('paso2_resumen');
  r.datos.a.push(3);
  r.vista = 'Sur';
  const [otra] = await almacen.leer('paso2_resumen');
  assert.deepEqual([otra.vista, otra.datos], ['Norte', { a: [1] }]);
});

test('memoria: la fecha crece aunque el reloj se quede quieto o atrase', async () => {
  const horas = [5000, 5000, 1000];
  const almacen = crearMemoria({ reloj: () => horas.shift() });
  for (const id of ['g1', 'g2', 'g3']) await almacen.commit({ ...base, id });
  assert.deepEqual((await almacen.leer('guardados')).map((g) => g.fecha), [
    '1970-01-01T00:00:05.000000Z', '1970-01-01T00:00:05.000001Z', '1970-01-01T00:00:05.000002Z']);
});

test('memoria: un guardado que falla no frena al siguiente', async () => {
  const almacen = crearMemoria();
  const r = await Promise.allSettled([
    almacen.commit({ ...base, versiones: { Norte: 3 } }), almacen.commit({ ...base, versiones: { Norte: 0 } })]);
  assert.deepEqual(r.map((x) => x.status), ['rejected', 'fulfilled']);
});

test('filasDeConjunto completa el grupo y arma la marca si no hay filas', () => {
  assert.deepEqual(filasDeConjunto('paso2_final', { vista: 'Norte' }, []), [{ vista: 'Norte', clave: null }]);
  assert.deepEqual(filasDeConjunto('paso2_final', { vista: 'Norte' }, [{ clave: 'a', final: 1 }]),
    [{ clave: 'a', final: 1, vista: 'Norte' }]);
  assert.deepEqual(filasDeConjunto('referencias', { nombre: 'zonas', version: 2 }, []),
    [{ nombre: 'zonas', version: 2, fila: null }]);
  assert.throws(() => filasDeConjunto('paso2_cargas', { vista: 'Norte' }, []), ErrorDatos);
  assert.throws(() => filasDeConjunto('paso2_partes', { origen: 'Norte' }, []), /tipo/);
  assert.throws(() => filasDeConjunto('paso2_final', { vista: 'Norte', nodo: 'z' }, []), /nodo/);
  assert.throws(() => filasDeConjunto('paso2_final', { vista: 'Norte' }, [{ vista: 'Sur', clave: 'a' }]), /vista/);
  assert.throws(() => filasDeConjunto('paso2_final', { vista: 'Norte' }, [{ clave: null }]), /clave/);
});

// --- reintento ----------------------------------------------------------------

test('conReintento repite solo ante ErrorVersion y devuelve lo que sale bien', async () => {
  const esperas = [];
  const opciones = { esperar: async (ms) => { esperas.push(ms); }, azar: () => 0.5 };
  let veces = 0;
  assert.equal(await conReintento(async () => {
    veces += 1;
    if (veces < 4) throw new ErrorVersion(['Norte']);
    return 'listo';
  }, opciones), 'listo');
  assert.equal(veces, 4);
  assert.ok(esperas.length === 3 && esperas[0] > 0 && esperas[0] < esperas[1] && esperas[1] < esperas[2]);

  veces = 0;
  await assert.rejects(conReintento(() => { veces += 1; throw new TypeError('otro'); }, opciones), TypeError);
  assert.equal(veces, 1);
});

test('conReintento corta a los `intentos` y tira el último ErrorVersion', async () => {
  let veces = 0;
  const opciones = { esperar: async () => {}, intentos: 3 };
  await assert.rejects(conReintento(async () => { veces += 1; throw new ErrorVersion([`v${veces}`]); }, opciones),
    (e) => e.claves[0] === 'v3');
  assert.equal(veces, 3);
  await assert.rejects(conReintento(async () => 1, { intentos: 0 }), RangeError);
});

// Corre conReintento con un reloj de mentira: cada vuelta tarda `tarda` ms y siempre choca.
async function agotar({ motivo, azar = 0, tarda = 0, ...opciones }) {
  let hora = 1_000_000;
  const esperas = [];
  const inicios = [];
  let ultimo;
  await assert.rejects(conReintento(async () => {
    inicios.push(hora - 1_000_000);
    hora += tarda;
    ultimo = new ErrorVersion([`v${inicios.length}`], motivo);
    throw ultimo;
  }, { ahora: () => hora, esperar: async (ms) => { esperas.push(ms); hora += ms; }, azar: () => azar, ...opciones }),
  (e) => e === ultimo && e.motivo === motivo);
  return { esperas, inicios, total: hora - 1_000_000 };
}

test('conReintento ante un choque en BigQuery espera desde 1 s, creciendo, con azar y hasta 8 s', async () => {
  assert.deepEqual((await agotar({ motivo: 'concurrencia' })).esperas, [1000, 2000, 4000, 5333]);
  assert.deepEqual((await agotar({ motivo: 'concurrencia', azar: 0.5 })).esperas, [1250, 2500, 5000, 6667]);
  const largo = await agotar({ motivo: 'concurrencia', azar: 0.9999, intentos: 50, plazo: 600_000 });
  assert.ok(Math.max(...largo.esperas) <= 8000);
  assert.deepEqual((await agotar({ motivo: 'version' })).esperas, [200, 400, 800, 1600]);
});

test('conReintento no empieza otra vuelta pasados los 30 s, y tira el último ErrorVersion', async () => {
  for (const motivo of ['concurrencia', 'version']) {
    const r = await agotar({ motivo, azar: 0.5, tarda: 3000, intentos: 100 });
    assert.ok(r.inicios.length > 3 && r.inicios.at(-1) < 30_000, motivo);
    // Si la próxima vuelta ya no entra en el plazo, no hace esperar de más.
    assert.equal(r.esperas.length, r.inicios.length - 1);
    // Una sola vuelta que se comió todo el plazo no se repite.
    assert.equal((await agotar({ motivo, tarda: 30_000 })).inicios.length, 1);
  }
});

test('conReintento tampoco sigue si la espera duró más de lo pedido y se pasó del plazo', async () => {
  let hora = 0;
  let veces = 0;
  await assert.rejects(conReintento(async () => { veces += 1; throw new ErrorVersion(['Norte'], 'concurrencia'); },
    { ahora: () => hora, esperar: async () => { hora += 60_000; } }), ErrorVersion);
  assert.equal(veces, 1);
});

// --- modo local y dataset de prueba -------------------------------------------

test('en modo local no se carga la librería de BigQuery', async () => {
  const { execFileSync } = require('node:child_process');
  const salida = execFileSync(process.execPath, ['-e', `
    const { crearAlmacen } = require('./src/almacen/interfaz');
    crearAlmacen({ modo: 'local' }).versiones(2028).then((v) => console.log(JSON.stringify(v),
      Object.keys(require.cache).some((r) => r.includes('google-cloud') || /almacen.bigquery/.test(r))));`],
  { cwd: join(__dirname, '..'), encoding: 'utf8' });
  assert.equal(salida.trim(), '{} false');
});

test('las pruebas contra BigQuery se niegan a usar el dataset de verdad', () => {
  for (const OV_DATASET of [undefined, '', 'objetivo_ventas', 'Objetivo_Ventas']) {
    assert.throws(() => destinoDePrueba({ OV_PROYECTO_DATOS: 'proyecto-datos', OV_DATASET }), /objetivo_ventas/);
  }
  assert.equal(destinoDePrueba({ OV_PROYECTO_DATOS: 'proyecto-datos', OV_DATASET: 'pruebas' }).dataset, 'pruebas');
});

// --- los metadatos no se pueden separar de sql/ -------------------------------

const leerSql = (archivo) => readFileSync(join(SQL, archivo), 'utf8').replace(/\r/g, '').replace(/--[^\n]*/g, '');
const vistasSql = () => Object.fromEntries([...leerSql('002_vistas.sql')
  .matchAll(/CREATE OR REPLACE VIEW `\$\{DATASET\}\.(\w+)_vigente` AS\s+([^;]+);/g)].map((m) => [m[1], m[2]]));

test('las columnas de interfaz.js son las de 001_tablas.sql', () => {
  const reales = {};
  for (const [, tabla, cuerpo] of leerSql('001_tablas.sql').matchAll(/CREATE TABLE IF NOT EXISTS `\$\{DATASET\}\.(\w+)` \(\n([\s\S]*?)\n\)/g)) {
    reales[tabla] = cuerpo.split('\n').map((l) => /^\s*(\w+) (\w+)( NOT NULL)?/.exec(l)).map((m) => [m[1], m[2], Boolean(m[3])]);
  }
  const nuestras = Object.fromEntries(Object.entries(TABLAS).map(([tabla, { columnas }]) => [
    tabla, Object.entries(columnas).map(([c, { tipo, obligatoria }]) => [c, tipo, obligatoria])]));
  assert.deepEqual(nuestras, reales);
});

test('las claves naturales y los conjuntos de interfaz.js son los de 002_vistas.sql', () => {
  const vistas = vistasSql();
  assert.deepEqual(Object.keys(TABLAS).filter((t) => TABLAS[t].vigente).sort(), Object.keys(vistas).sort());
  for (const [tabla, sql] of Object.entries(vistas)) {
    const { clave, conjunto, orden, marca } = TABLAS[tabla].vigente;
    const plano = sql.replace(/\s+/g, ' ').trim();
    const origen = `SELECT * FROM \`\${DATASET}.${tabla}\``;
    const desc = orden.map((c) => `${c} DESC`).join(', ');
    let esperado;
    if (clave) {
      esperado = `${origen} AS t WHERE TRUE QUALIFY ROW_NUMBER() OVER ( PARTITION BY ${clave.join(', ')} `
        + `ORDER BY ${desc}, TO_JSON_STRING(t) DESC) = 1`;
      if (TABLAS[tabla].columnas.borrado) esperado = `SELECT * FROM ( ${esperado} ) WHERE borrado IS NOT TRUE`;
    } else {
      esperado = `SELECT * FROM ( ${origen} WHERE TRUE QUALIFY id_guardado = FIRST_VALUE(id_guardado) OVER ( `
        + `PARTITION BY ${conjunto.join(', ')} ORDER BY ${desc}) ) WHERE ${marca} IS NOT NULL`;
    }
    assert.equal(plano, esperado, tabla);
  }
});

test('la memoria da lo mismo que las vistas de 002, corridas en SQLite', async () => {
  // SQLite no es BigQuery: esto prueba la lógica, no la sintaxis.
  let semilla = 7;
  const azar = (n) => { semilla = (semilla * 48271) % 2147483647; return semilla % n; };
  const valor = (columna, { tipo, obligatoria }) => {
    if (!obligatoria && azar(3) === 0) return null;
    if (tipo === 'STRING') return ['', 'a', 'A', 'b'][azar(4)];
    if (tipo === 'INT64' || tipo === 'FLOAT64') return azar(3);
    if (tipo === 'BOOL') return azar(2) === 0;
    return { n: azar(3) };
  };
  const almacen = crearMemoria();
  const { AUTOMATICAS } = require('../src/almacen/interfaz');
  const tablas = Object.keys(TABLAS).filter((t) => TABLAS[t].vigente);
  const guardadas = Object.fromEntries(tablas.map((t) => [t, []]));
  for (let i = 0; i < 400; i += 1) {
    const tabla = tablas[i % tablas.length];
    const { columnas, vigente: { marca } } = TABLAS[tabla];
    const filas = Array.from({ length: 1 + azar(3) }, () => {
      const f = Object.fromEntries(Object.entries(columnas).filter(([c]) => !AUTOMATICAS.includes(c))
        .map(([c, def]) => [c, valor(c, def)]));
      if (marca && f[marca] === null) for (const c of Object.keys(f)) if (!columnas[c].obligatoria) f[c] = null;
      return f;
    });
    const pedido = { ciclo: 2028 + azar(2), id: `g${azar(1e9)}`, usuario: USUARIO, filas: { [tabla]: filas } };
    try { await almacen.commit(pedido); } catch (e) {
      if (e instanceof ErrorDatos && /misma clave/.test(e.message)) continue;
      throw e;
    }
    const [{ fecha }] = await almacen.leer('guardados', { id_guardado: pedido.id });
    guardadas[tabla].push(...filas.map((f) => ({ ...f, ciclo: pedido.ciclo, id_guardado: pedido.id, usuario: USUARIO, fecha })));
  }
  const plano = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? Number(v) : v);
  const texto = (filas, columnas) => filas.map((f) => JSON.stringify(columnas.map((c) => plano(f[c])))).sort();
  const db = new DatabaseSync(':memory:');
  for (const [tabla, sql] of Object.entries(vistasSql())) {
    const columnas = Object.keys(TABLAS[tabla].columnas);
    db.exec(`CREATE TABLE ${tabla} (${columnas.join(', ')})`);
    const alta = db.prepare(`INSERT INTO ${tabla} VALUES (${columnas.map(() => '?').join(', ')})`);
    for (const f of guardadas[tabla]) alta.run(...columnas.map((c) => plano(f[c])));
    const traducida = sql.replaceAll('`${DATASET}.', '').replaceAll('`', '').replace(', TO_JSON_STRING(t) DESC', '')
      .replace(/SELECT \* FROM (\w+)( AS t)?\s+WHERE TRUE\s+QUALIFY ([\s\S]*?(?:= 1|id_guardado DESC\)))/,
        'SELECT * FROM (SELECT *, ($3) AS elegida FROM $1$2) WHERE elegida');
    const esperadas = texto(db.prepare(traducida).all(), columnas);
    assert.ok(esperadas.length > 0 && esperadas.length < guardadas[tabla].length, tabla);
    assert.deepEqual(texto(await almacen.leer(tabla), columnas), esperadas, tabla);
  }
});
