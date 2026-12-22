// Lo que se puede controlar de BigQuery sin conectarse: el texto del SQL, los
// parámetros y la traducción de errores, con un cliente falso. Que BigQuery acepte
// y ejecute este SQL queda NO VERIFICADO hasta correr almacen.test.js con OV_PRUEBA_BQ=1.
const test = require('node:test');
const assert = require('node:assert/strict');
const { BigQuery } = require('@google-cloud/bigquery');
const { crearBigQuery } = require('../src/almacen/bigquery');
const {
  ErrorConfiguracion, ErrorDatos, ErrorResultadoDesconocido, ErrorTamano, ErrorVersion,
} = require('../src/almacen/interfaz');

const base = { ciclo: 2028, id: 'g1', usuario: 'ana@example.com', accion: 'guardar' };

function armar(responder = () => [{ estado: 'ok', claves: '[]' }], opciones = {}) {
  const pedidos = [];
  const cliente = { query: async (pedido) => { pedidos.push(pedido); return [await responder(pedido)]; } };
  const almacen = crearBigQuery({ cliente, proyectoDatos: 'proyecto-datos', dataset: 'pruebas', region: 'region-uno', ...opciones });
  return { almacen, pedidos };
}

const sentencias = (sql) => sql.replace(/--[^\n]*/g, '').split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
const fallo = (message, reason, code = 400) => Object.assign(new Error(message), { code, errors: [{ message, reason }] });

test('el SQL va con parámetros: un valor con comilla no aparece en el texto', async () => {
  const { almacen, pedidos } = armar();
  const raro = "O'Hig`gins\"; DROP";
  await almacen.commit({
    ...base, id: raro, usuario: raro, accion: raro, resumen: { raro }, versiones: { [raro]: 0 }, solo_leidas: { [`${raro}2`]: 0 },
    filas: { paso2_cargas: [{ vista: raro, clave: raro, comentario: raro }] },
  });
  await almacen.leer('paso2_cargas', { vista: raro, clave: [raro] });
  for (const { query, params } of pedidos) {
    assert.ok(!query.includes('Hig'), query);
    const usados = [...new Set([...query.matchAll(/@(?<!@@)(?!@)(\w+)/g)].map((m) => m[1]))].filter((n) => n !== 'row_count');
    assert.deepEqual(usados.sort(), Object.keys(params).sort());
  }
});

test('el guardado va entero dentro de una transacción, y primero toma el candado', async () => {
  const { almacen, pedidos } = armar();
  await almacen.commit({
    ...base, versiones: { Norte: 2 }, solo_leidas: { PROCESO: 1 },
    filas: { paso2_cargas: [{ vista: 'Norte', clave: 'a', valor: 1.5, borrado: false }], paso2_resumen: [{ vista: 'Norte', datos: { a: 1 } }] },
  });
  const [{ query, params, types, location }] = pedidos;
  const s = sentencias(query);
  const donde = (patron) => {
    const i = s.findIndex((x) => patron.test(x));
    assert.ok(i >= 0, `falta ${patron}`);
    return i;
  };
  const inicio = donde(/^BEGIN TRANSACTION$/);
  assert.match(s[inicio + 1], /^UPDATE `proyecto-datos\.pruebas\.vistas_version` SET version = version \+ 1, fecha = GREATEST\(CURRENT_TIMESTAMP\(\), TIMESTAMP_ADD\(fecha, INTERVAL 1 MICROSECOND\)\) WHERE ciclo = 0 AND clave = 'CANDADO'$/);
  assert.match(s[inicio + 2], /^SET bloqueadas = @@row_count$/);
  const orden = [donde(/ROLLBACK TRANSACTION$/), donde(/MERGE/), donde(/INSERT INTO `[^`]*paso2_cargas`/),
    donde(/INSERT INTO `[^`]*paso2_resumen`/), donde(/INSERT INTO `[^`]*guardados`/), donde(/^COMMIT TRANSACTION$/), donde(/^SELECT estado/)];
  assert.deepEqual(orden, orden.toSorted((a, b) => a - b));
  assert.equal(orden.at(-1), s.length - 1, 'el resultado es la última sentencia');
  // Qué se controla antes de escribir, y en qué orden se decide.
  const plano = s.join('; ');
  for (const parte of [
    'SELECT AS STRUCT COUNT(*), COUNTIF(usuario != @usuario OR ciclo != @ciclo), '
      + "TO_JSON_STRING(ARRAY_AGG(STRUCT(clave, version))) FROM `proyecto-datos.pruebas.guardados` WHERE id_guardado = @id",
    'COUNTIF(filas > 1), COUNTIF(version != esperada),',
    'IFNULL(v.version, 0) AS version',
    "CASE WHEN bloqueadas != 1 THEN 'candado' WHEN ajenos > 0 THEN 'id_ajeno' WHEN previos > 0 THEN 'repetido' "
      + "WHEN duplicadas > 0 THEN 'duplicada' WHEN cambiadas > 0 THEN 'version' ELSE 'ok' END",
    "IF estado != 'ok' THEN ROLLBACK TRANSACTION; ELSE MERGE",
    'WHEN MATCHED AND v.version = p.esperada THEN UPDATE',
    'WHEN NOT MATCHED AND p.esperada = 0 THEN INSERT',
  ]) assert.ok(plano.includes(parte), `falta: ${parte}`);
  // Después de cada escritura se controla cuántas filas entraron.
  s.forEach((x, i) => { if (/INSERT INTO|MERGE/.test(x)) assert.match(s[i + 1], /^ASSERT @@row_count = .* AS '[^']+'$/); });
  // Una sola fecha: la del candado.
  assert.equal(query.match(/CURRENT_TIMESTAMP/g).length, 1);
  assert.equal(s.filter((x) => /INSERT INTO/.test(x) && /\bahora\b/.test(x)).length, 3);
  assert.doesNotMatch(query, /\b(DELETE|TRUNCATE|CREATE|DROP)\b/);

  assert.equal(location, 'region-uno');
  assert.deepEqual(types, { ciclo: 'INT64', ...Object.fromEntries(Object.keys(params).filter((p) => p !== 'ciclo').map((p) => [p, 'STRING'])) });
  assert.deepEqual(JSON.parse(params.claves), [
    { clave: 'Norte', esperada: 2, sube: true }, { clave: 'PROCESO', esperada: 1, sube: false }]);
  assert.deepEqual(JSON.parse(params.filas_paso2_cargas), [{ vista: 'Norte', clave: 'a', valor: 1.5, borrado: false }]);
  assert.deepEqual(JSON.parse(params.filas_guardados), [{ clave: 'Norte', version: 3, accion: 'guardar' }]);
});

test('cada columna se convierte a su tipo', async () => {
  const { almacen, pedidos } = armar();
  await almacen.commit({ ...base, filas: { bases_versiones: [{ paso: 1, version: 1, estado: 'lista' }], paso2_cargas: [{ vista: 'a', clave: 'b' }] } });
  const { query } = pedidos[0];
  assert.match(query, /JSON_VALUE\(f, '\$\.estado'\)/);
  assert.match(query, /CAST\(JSON_VALUE\(f, '\$\.paso'\) AS INT64\)/);
  assert.match(query, /CAST\(JSON_VALUE\(f, '\$\.valor'\) AS FLOAT64\)/);
  assert.match(query, /CAST\(JSON_VALUE\(f, '\$\.borrado'\) AS BOOL\)/);
  assert.match(query, /PARSE_JSON\(JSON_QUERY\(f, '\$\.detalle'\), wide_number_mode => 'round'\)/);
});

test('más de 9 MB: ErrorTamano antes de llamar a BigQuery', async () => {
  const { almacen, pedidos } = armar();
  // Las comillas ocupan más al viajar: cuenta lo que se manda, no lo que se ve.
  for (const comentario of ['x'.repeat(9_500_000), '"'.repeat(3_000_000)]) {
    await assert.rejects(almacen.commit({ ...base, filas: { paso2_cargas: [{ vista: 'Norte', clave: 'a', comentario }] } }), ErrorTamano);
  }
  assert.equal(pedidos.length, 0);
});

test('cada resultado del guardado se traduce', async () => {
  const claves = JSON.stringify([
    { clave: 'Norte', esperada: 0, version: 4, filas: 1 }, { clave: 'PROCESO', esperada: 1, version: 1, filas: 1 }]);
  const pedido = { ...base, versiones: { Norte: 0 }, solo_leidas: { PROCESO: 1 } };
  const guardadas = JSON.stringify([{ clave: 'Norte', version: 1 }]);
  const con = (estado) => armar(() => [{ estado, claves, guardadas }]).almacen.commit(pedido);
  assert.deepEqual(await con('ok'), { versiones: { Norte: 1 }, repetido: false });
  assert.deepEqual(await con('repetido'), { versiones: { Norte: 1 }, repetido: true }, 'la que dejó ese guardado, no la 4 de ahora');
  await assert.rejects(con('version'), (e) => e instanceof ErrorVersion && e.claves.join() === 'Norte' && e.motivo === 'version');
  await assert.rejects(con('id_ajeno'), ErrorDatos);
  await assert.rejects(con('candado'), (e) => e instanceof ErrorConfiguracion && /aplicar\.py/.test(e.message));
  await assert.rejects(con('duplicada'), ErrorConfiguracion);
  await assert.rejects(con('otra cosa'), ErrorResultadoDesconocido);
});

test('un guardado repetido sin claves devuelve versiones vacías', async () => {
  // Ese guardado dejó una fila sin clave. TO_JSON_STRING de un ARRAY_AGG sin filas es el texto 'null'.
  const { almacen } = armar(() => [{ estado: 'repetido', claves: 'null', guardadas: '[{"clave":null,"version":null}]' }]);
  assert.deepEqual(await almacen.commit(base), { versiones: {}, repetido: true });
});

test('un aborto por cambio concurrente es ErrorVersion con las claves pedidas', async () => {
  for (const mensaje of [
    'Query error: Transaction is aborted due to concurrent update against table p:d.vistas_version. at [9:1]',
    'Could not serialize access to table p:d.vistas_version due to concurrent update',
  ]) {
    const { almacen } = armar(() => { throw fallo(mensaje, 'invalidQuery'); });
    await assert.rejects(almacen.commit({ ...base, versiones: { Norte: 0 }, solo_leidas: { PROCESO: 1 } }),
      (e) => e instanceof ErrorVersion && e.motivo === 'concurrencia' && e.claves.join() === 'Norte,PROCESO' && e.cause.message === mensaje);
  }
});

test('si se corta la respuesta, el error pide reintentar con el mismo id', async () => {
  for (const error of [
    Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }), fallo('Service unavailable', 'backendError', 503),
    fallo('Job timed out', 'timeout'), new Error('sin detalle'),
  ]) {
    const { almacen } = armar(() => { throw error; });
    await assert.rejects(almacen.commit(base), (e) => e instanceof ErrorResultadoDesconocido && e.id === 'g1' && e.cause === error);
  }
});

test('un error seguro de BigQuery pasa tal cual', async () => {
  const error = fallo('Syntax error', 'invalidQuery');
  const { almacen } = armar(() => { throw error; });
  await assert.rejects(almacen.commit(base), (e) => e === error);
});

test('la cola manda de a uno, en orden, y sigue después de un error', async () => {
  let activos = 0;
  let maximo = 0;
  const { almacen, pedidos } = armar(async ({ params }) => {
    activos += 1;
    maximo = Math.max(maximo, activos);
    await new Promise((r) => setImmediate(r));
    activos -= 1;
    if (params.id === 'g1') throw fallo('Syntax error', 'invalidQuery');
    return [{ estado: 'ok', claves: '[]' }];
  });
  const r = await Promise.allSettled(['g1', 'g2', 'g3'].map((id) => almacen.commit({ ...base, id })));
  assert.deepEqual(r.map((x) => x.status), ['rejected', 'fulfilled', 'fulfilled']);
  assert.deepEqual(pedidos.map((p) => p.params.id), ['g1', 'g2', 'g3']);
  assert.equal(maximo, 1);
});

test('si la librería no contesta nunca, el guardado se corta y la cola sigue', { timeout: 5000 }, async () => {
  const { almacen, pedidos } = armar(({ params }) => (params.id === 'g1' ? new Promise(() => {}) : [{ estado: 'ok', claves: '[]' }]),
    { limiteMs: 30 });
  const r = await Promise.allSettled(['g1', 'g2'].map((id) => almacen.commit({ ...base, id })));
  assert.ok(r[0].reason instanceof ErrorResultadoDesconocido);
  assert.equal(r[0].reason.id, 'g1');
  assert.equal(r[1].status, 'fulfilled');
  assert.equal(pedidos.length, 2);
});

test('el límite de espera es algo mayor que el de BigQuery y no deja relojes prendidos', async () => {
  const relojes = [];
  const { setTimeout: prender, clearTimeout: apagar } = globalThis;
  globalThis.setTimeout = (fn, ms) => { const r = prender(fn, ms); relojes.push({ r, ms }); return r; };
  globalThis.clearTimeout = (r) => { relojes.find((x) => x.r === r).apagado = true; apagar(r); };
  let pedidos;
  try {
    for (const responder of [undefined, () => { throw fallo('Syntax error', 'invalidQuery'); }]) {
      const armado = armar(responder);
      await armado.almacen.commit(base).catch(() => {});
      pedidos = armado.pedidos;
    }
  } finally {
    Object.assign(globalThis, { setTimeout: prender, clearTimeout: apagar });
    relojes.forEach(({ r }) => apagar(r));
  }
  assert.equal(relojes.length, 2);
  for (const { ms, apagado } of relojes) {
    assert.ok(apagado);
    assert.ok(ms > pedidos[0].jobTimeoutMs && ms <= pedidos[0].jobTimeoutMs + 30_000);
  }
});

test('versiones: el máximo por clave y nunca el candado', async () => {
  const { almacen, pedidos } = armar(() => [{ clave: 'Norte', version: 3 }]);
  assert.deepEqual(await almacen.versiones(2028), { Norte: 3 });
  assert.match(pedidos[0].query, /MAX\(version\)[\s\S]*ciclo = @ciclo[\s\S]*GROUP BY clave/);
  await assert.rejects(almacen.versiones(0), ErrorDatos);
  await almacen.leer('vistas_version');
  assert.match(pedidos[1].query, /WHERE ciclo != 0/);
});

test('leer usa la vista vigente si existe, con cada filtro tipado', async () => {
  const { almacen, pedidos } = armar(() => []);
  await almacen.leer('paso2_cargas', { ciclo: 2028, valor: 3, comentario: null, vista: ['a', null], clave: [], fecha: '2027-01-02T03:04:05Z' });
  await almacen.leer('guardados');
  const [{ query, params, types }, otra] = pedidos;
  assert.match(query, /FROM `proyecto-datos\.pruebas\.paso2_cargas_vigente`/);
  assert.match(query, /`comentario` IS NULL/);
  assert.match(query, /\(`vista` IN UNNEST\(@f3\) OR `vista` IS NULL\)/);
  assert.deepEqual(params, { f0: 2028, f1: 3, f3: ['a'], f4: [], f5: '2027-01-02T03:04:05.000000Z' });
  assert.deepEqual(types, { f0: 'INT64', f1: 'FLOAT64', f3: ['STRING'], f4: ['STRING'], f5: 'STRING' });
  assert.match(query, /`fecha` = TIMESTAMP\(@f5\)/);
  assert.match(otra.query, /`proyecto-datos\.pruebas\.guardados`$/);
  // La librería de verdad acepta esos tipos, sin conectarse.
  const { params: armados } = new BigQuery({ projectId: 'proyecto-datos' }).buildQueryParams_(params, types);
  assert.deepEqual(armados.map((p) => p.parameterType.type), ['INT64', 'FLOAT64', 'ARRAY', 'ARRAY', 'STRING']);
  assert.equal(armados[4].parameterValue.value, '2027-01-02T03:04:05.000000Z');
});

test('leer devuelve valores simples', async () => {
  const { almacen, pedidos } = armar(() => [{
    ciclo: 2028, vista: 'Norte', datos: { a: 1 }, fecha: BigQuery.timestamp('2027-01-02T03:04:05.123456Z'),
  }, { ciclo: 2028, vista: 'Sur', datos: null, fecha: BigQuery.timestamp('2027-01-02T03:04:05Z') }]);
  assert.deepEqual(await almacen.leer('paso2_resumen'), [
    { ciclo: 2028, vista: 'Norte', datos: { a: 1 }, fecha: '2027-01-02T03:04:05.123456Z' },
    { ciclo: 2028, vista: 'Sur', datos: null, fecha: '2027-01-02T03:04:05.000000Z' }]);
  assert.equal(pedidos[0].parseJSON, true);
});

test('un proyecto o dataset mal escrito no llega al SQL', () => {
  for (const [proyectoDatos, dataset] of [['proyecto-datos', 'a`b'], ['x`; DROP', 'pruebas'], ['', 'pruebas'], ['proyecto-datos', 'a\n']]) {
    assert.throws(() => crearBigQuery({ cliente: {}, proyectoDatos, dataset }), ErrorConfiguracion);
  }
});

test('con la librería de verdad y la red reemplazada, el pedido y la respuesta se entienden', async () => {
  const cliente = new BigQuery({ projectId: 'proyecto-jobs' });
  const enviados = [];
  const campo = (name, type) => ({ name, type, mode: 'NULLABLE' });
  const respuesta = (fields, ...filas) => ({
    jobComplete: true, schema: { fields }, rows: filas.map((f) => ({ f: f.map((v) => ({ v })) })),
    jobReference: { jobId: 'j1', location: 'region-uno' },
  });
  let siguiente;
  cliente.request = (pedido, listo) => {
    enviados.push(pedido);
    if (pedido.uri === '/jobs') listo(null, { status: {}, jobReference: { jobId: 'j1', location: 'region-uno' } });
    else listo(null, structuredClone(siguiente));
  };
  const almacen = crearBigQuery({ cliente, proyectoDatos: 'proyecto-datos', dataset: 'pruebas', region: 'region-uno' });

  siguiente = respuesta([campo('estado', 'STRING'), campo('claves', 'STRING')], ['ok', 'null']);
  await almacen.commit({ ...base, filas: { paso2_cargas: [{ vista: 'Norte', clave: 'ñ"' }] } });
  const { configuration, jobReference } = enviados[0].json;
  assert.deepEqual(enviados.map((p) => p.uri), ['/jobs', `/queries/${jobReference.jobId}`]);
  assert.equal(jobReference.location, 'region-uno');
  assert.equal(String(configuration.jobTimeoutMs), '120000');
  assert.deepEqual(configuration.query.queryParameters.map((p) => [p.name, p.parameterType.type]), [
    ['ciclo', 'INT64'], ['id', 'STRING'], ['usuario', 'STRING'], ['claves', 'STRING'],
    ['filas_paso2_cargas', 'STRING'], ['filas_guardados', 'STRING']]);
  assert.ok(!configuration.query.useLegacySql);

  siguiente = respuesta([campo('ciclo', 'INTEGER'), campo('datos', 'JSON'), campo('fecha', 'TIMESTAMP')],
    ['2028', '{"a":[1,null]}', '2027-01-02T03:04:05.123456Z'], ['2028', null, '2027-01-02T03:04:05Z']);
  assert.deepEqual(await almacen.leer('paso2_resumen', { ciclo: 2028 }), [
    { ciclo: 2028, datos: { a: [1, null] }, fecha: '2027-01-02T03:04:05.123456Z' },
    { ciclo: 2028, datos: null, fecha: '2027-01-02T03:04:05.000000Z' }]);
});
