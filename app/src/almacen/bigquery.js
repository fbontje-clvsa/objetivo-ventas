// Almacén en BigQuery. Cada commit es un solo script con una transacción.
//
// NO VERIFICADO contra BigQuery: falta un dataset con escritura. Se controla con
// test/bigquery_sql.test.js (texto y cliente falso) y, cuando haya dataset, con
// OV_PRUEBA_BQ=1 en test/almacen.test.js.
const {
  AUTOMATICAS, CANDADO, TABLAS,
  ErrorConfiguracion, ErrorResultadoDesconocido, ErrorVersion,
  controlarCiclo, crearCola, definicion, errorIdAjeno, normalizarFecha, prepararCommit, prepararFiltro, versionesGuardadas,
} = require('./interfaz');

// Un guardado trabado no puede frenar la cola para siempre. El plazo corta el trabajo
// en BigQuery; el límite, un poco mayor, corta la espera si la librería no contesta.
const PLAZO_MS = 120_000;
const LIMITE_MS = PLAZO_MS + 15_000;
const PROYECTO = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const DATASET = /^[A-Za-z0-9_]{1,1024}$/;

// --- SQL ------------------------------------------------------------------------
// En el texto solo entran nombres de tablas y columnas de interfaz.js. Todo lo que
// viene de afuera va por parámetro.

function expresion(columna, tipo) {
  const valor = `JSON_VALUE(f, '$.${columna}')`;
  if (columna === 'fecha') return 'ahora';
  if (AUTOMATICAS.includes(columna)) return { ciclo: '@ciclo', id_guardado: '@id', usuario: '@usuario' }[columna];
  if (tipo === 'STRING') return valor;
  if (tipo === 'JSON') return `PARSE_JSON(JSON_QUERY(f, '$.${columna}'), wide_number_mode => 'round')`;
  return `CAST(${valor} AS ${tipo})`;
}

function sqlInsertar(donde, nombre) {
  const columnas = Object.entries(TABLAS[nombre].columnas);
  return `  INSERT INTO ${donde(nombre)} (${columnas.map(([c]) => c).join(', ')})
  SELECT ${columnas.map(([c, { tipo }]) => expresion(c, tipo)).join(', ')}
  FROM UNNEST(JSON_QUERY_ARRAY(@filas_${nombre})) AS f;
  ASSERT @@row_count = ARRAY_LENGTH(JSON_QUERY_ARRAY(@filas_${nombre})) AS 'No entraron todas las filas de ${nombre}';`;
}

const PEDIDAS = `(
      SELECT JSON_VALUE(c, '$.clave') AS clave, CAST(JSON_VALUE(c, '$.esperada') AS INT64) AS esperada,
        CAST(JSON_VALUE(c, '$.sube') AS BOOL) AS sube
      FROM UNNEST(JSON_QUERY_ARRAY(@claves)) AS c)`;

// Por qué es así:
// - Actualizar la fila del candado toma la tabla vistas_version hasta el COMMIT.
//   Otra transacción a la vez se cancela en vez de mezclarse; un INSERT solo no choca.
// - La fecha sale del candado y siempre crece, aunque los relojes se crucen.
//   CURRENT_TIMESTAMP() adentro de la transacción es la hora en que empezó.
// - No hay EXCEPTION: si algo falla, BigQuery deshace todo solo, y un ROLLBACK
//   sobre una transacción ya cancelada taparía el error original.
// - El resultado es la última sentencia, que es la que devuelve getQueryResults.
function sqlCommit(donde, tablas) {
  return `DECLARE bloqueadas, previos, ajenos, duplicadas, cambiadas INT64;
DECLARE ahora TIMESTAMP;
DECLARE claves, guardadas, estado STRING;

BEGIN TRANSACTION;
UPDATE ${donde('vistas_version')}
SET version = version + 1, fecha = GREATEST(CURRENT_TIMESTAMP(), TIMESTAMP_ADD(fecha, INTERVAL 1 MICROSECOND))
WHERE ciclo = ${CANDADO.ciclo} AND clave = '${CANDADO.clave}';
SET bloqueadas = @@row_count;

SET (previos, ajenos, guardadas) = (
  SELECT AS STRUCT COUNT(*), COUNTIF(usuario != @usuario OR ciclo != @ciclo),
    TO_JSON_STRING(ARRAY_AGG(STRUCT(clave, version)))
  FROM ${donde('guardados')} WHERE id_guardado = @id);
SET (ahora, duplicadas, cambiadas, claves) = (
  SELECT AS STRUCT
    (SELECT MAX(fecha) FROM ${donde('vistas_version')} WHERE ciclo = ${CANDADO.ciclo} AND clave = '${CANDADO.clave}'),
    COUNTIF(filas > 1), COUNTIF(version != esperada),
    TO_JSON_STRING(ARRAY_AGG(STRUCT(clave, esperada, version, filas)))
  FROM (
    SELECT p.clave, p.esperada, IFNULL(v.version, 0) AS version, IFNULL(v.filas, 0) AS filas
    FROM ${PEDIDAS} AS p
    LEFT JOIN (
      SELECT clave, MAX(version) AS version, COUNT(*) AS filas
      FROM ${donde('vistas_version')} WHERE ciclo = @ciclo GROUP BY clave) AS v
    ON v.clave = p.clave));
SET estado = CASE
  WHEN bloqueadas != 1 THEN 'candado'
  WHEN ajenos > 0 THEN 'id_ajeno'
  WHEN previos > 0 THEN 'repetido'
  WHEN duplicadas > 0 THEN 'duplicada'
  WHEN cambiadas > 0 THEN 'version'
  ELSE 'ok' END;

IF estado != 'ok' THEN
  ROLLBACK TRANSACTION;
ELSE
  MERGE ${donde('vistas_version')} AS v
  USING (SELECT * FROM ${PEDIDAS} WHERE sube) AS p
  ON v.ciclo = @ciclo AND v.clave = p.clave
  WHEN MATCHED AND v.version = p.esperada THEN UPDATE SET version = p.esperada + 1, fecha = ahora
  WHEN NOT MATCHED AND p.esperada = 0 THEN INSERT (ciclo, clave, version, fecha) VALUES (@ciclo, p.clave, 1, ahora);
  ASSERT @@row_count = (SELECT COUNT(*) FROM ${PEDIDAS} WHERE sube) AS 'No subieron todas las versiones';
${tablas.map((t) => sqlInsertar(donde, t)).join('\n')}
  COMMIT TRANSACTION;
END IF;

SELECT estado, claves, guardadas;`;
}

// --- errores --------------------------------------------------------------------

function traducirError(error, { id, claves }) {
  const detalles = [error, ...(Array.isArray(error?.errors) ? error.errors : [])];
  const texto = detalles.map((d) => d?.message || '').join('\n');
  if (/concurrent update|could not serialize access|too many dml statements/i.test(texto)) {
    return new ErrorVersion(claves.map((c) => c.clave), 'concurrencia', { cause: error });
  }
  // Seguro que no entró: BigQuery rechazó el script. Si el problema fue al
  // consultar el trabajo ("Not found: Job ..."), no se sabe.
  const seguro = detalles.some((d) => d?.reason === 'invalidQuery'
    || (['accessDenied', 'notFound', 'invalid'].includes(d?.reason) && !/\bjob\b/i.test(texto)));
  return seguro ? error : new ErrorResultadoDesconocido(id, error);
}

function resultado(fila, preparado) {
  const desdeJson = (texto) => JSON.parse(texto || 'null') || []; // sin filas, el SQL devuelve 'null'
  const claves = desdeJson(fila?.claves);
  const nombres = (filtro) => claves.filter(filtro).map((c) => c.clave);
  switch (fila?.estado) {
    case 'ok': return { versiones: versionesGuardadas(preparado.filas.guardados), repetido: false };
    case 'repetido': return { versiones: versionesGuardadas(desdeJson(fila.guardadas)), repetido: true };
    case 'version': throw new ErrorVersion(nombres((c) => c.version !== c.esperada));
    case 'id_ajeno': throw errorIdAjeno(preparado.id);
    case 'candado':
      throw new ErrorConfiguracion('Falta la fila CANDADO en vistas_version, o está repetida: no se puede guardar. Hay que correr sql/aplicar.py y revisar esa tabla.');
    case 'duplicada':
      throw new ErrorConfiguracion(`Hay claves repetidas en vistas_version (${nombres((c) => c.filas > 1).join(', ')}): no se puede guardar hasta corregirlas.`);
    default: throw new ErrorResultadoDesconocido(preparado.id);
  }
}

// La promesa, o un error si no termina en `ms`. No deja el reloj prendido.
async function conLimite(promesa, ms) {
  let reloj;
  const corte = new Promise((_, rechazar) => {
    reloj = setTimeout(() => rechazar(new Error(`BigQuery no contestó en ${ms / 1000} segundos`)), ms);
  });
  try {
    return await Promise.race([promesa, corte]);
  } finally {
    clearTimeout(reloj);
  }
}

// --- almacén --------------------------------------------------------------------

// `cliente` es un BigQuery de @google-cloud/bigquery; las pruebas pasan uno falso.
function crearBigQuery({ cliente, proyectoDatos, proyectoJobs, dataset, region, limiteMs = LIMITE_MS }) {
  if (!PROYECTO.test(proyectoDatos || '') || !DATASET.test(dataset || '')) {
    throw new ErrorConfiguracion('El proyecto o el dataset de BigQuery no están bien escritos');
  }
  if (!cliente) {
    const { BigQuery } = require('@google-cloud/bigquery');
    cliente = new BigQuery({ projectId: proyectoJobs || proyectoDatos });
  }
  const donde = (nombre) => `\`${proyectoDatos}.${dataset}.${nombre}\``;
  const enCola = crearCola();
  const consultar = async (pedido) => (await cliente.query({ ...pedido, ...(region && { location: region }) }))[0];

  return {
    async leer(nombre, filtro) {
      const params = {};
      const types = {};
      // El candado no es la versión de nada.
      const condiciones = nombre === 'vistas_version' ? [`ciclo != ${CANDADO.ciclo}`] : [];
      prepararFiltro(nombre, filtro).forEach(({ columna, tipo, lista, valores, nulo }, i) => {
        const c = `\`${columna}\``;
        if (!lista && nulo) { condiciones.push(`${c} IS NULL`); return; }
        // Las fechas viajan como texto: la librería no toma un texto como TIMESTAMP.
        const fecha = tipo === 'TIMESTAMP';
        const base = fecha ? 'STRING' : tipo;
        params[`f${i}`] = lista ? valores : valores[0];
        types[`f${i}`] = lista ? [base] : base;
        if (!lista) condiciones.push(`${c} = ${fecha ? `TIMESTAMP(@f${i})` : `@f${i}`}`);
        else {
          const en = `${c} IN ${fecha ? `(SELECT TIMESTAMP(x) FROM UNNEST(@f${i}) AS x)` : `UNNEST(@f${i})`}`;
          condiciones.push(nulo ? `(${en} OR ${c} IS NULL)` : en);
        }
      });
      const { columnas, vigente } = definicion(nombre);
      const query = `SELECT * FROM ${donde(vigente ? `${nombre}_vigente` : nombre)}${
        condiciones.length ? ` WHERE ${condiciones.join(' AND ')}` : ''}`;
      const filas = await consultar({ query, params, types, parseJSON: true });
      const fechas = Object.keys(columnas).filter((c) => columnas[c].tipo === 'TIMESTAMP');
      return filas.map((f) => {
        const salida = { ...f };
        for (const c of fechas) if (salida[c]) salida[c] = normalizarFecha(salida[c].value ?? salida[c], c);
        return salida;
      });
    },

    async versiones(ciclo) {
      const filas = await consultar({
        query: `SELECT clave, MAX(version) AS version FROM ${donde('vistas_version')} WHERE ciclo = @ciclo GROUP BY clave`,
        params: { ciclo: controlarCiclo(ciclo) }, // el candado está en el ciclo 0, que no se acepta
        types: { ciclo: 'INT64' },
      });
      return Object.fromEntries(filas.map((f) => [f.clave, f.version]));
    },

    async commit(pedido) {
      const preparado = prepararCommit(pedido);
      const { parametros } = preparado;
      return enCola(async () => {
        let filas;
        try {
          filas = await conLimite(consultar({
            query: sqlCommit(donde, Object.keys(preparado.filas)),
            params: parametros,
            types: Object.fromEntries(Object.keys(parametros).map((p) => [p, p === 'ciclo' ? 'INT64' : 'STRING'])),
            jobTimeoutMs: PLAZO_MS,
          }), limiteMs);
        } catch (error) {
          throw traducirError(error, preparado);
        }
        return resultado(filas[0], preparado);
      });
    },
  };
}

module.exports = { crearBigQuery };
