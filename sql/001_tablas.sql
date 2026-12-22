-- Tablas del Objetivo de Ventas (BigQuery).
-- Se crean con sql/aplicar.py, que reemplaza ${DATASET} por proyecto.dataset.
-- Lo guardado solo se agrega: la única tabla que se actualiza es vistas_version.
-- Las tablas ext_* (extracciones) las crea el proceso que prepara las bases.
-- IF NOT EXISTS no cambia una tabla que ya existe: un cambio de columnas va aparte.

-- Control de versiones y guardados
-- vistas_version arranca con una sola fila, el candado de los guardados (003_candado.sql).

CREATE TABLE IF NOT EXISTS `${DATASET}.vistas_version` (
  ciclo INT64 NOT NULL,
  clave STRING NOT NULL OPTIONS(description='PROCESO, PASO1, ACCESOS, BASES o una vista. CANDADO, en el ciclo 0, es de uso interno'),
  version INT64 NOT NULL OPTIONS(description='Si la clave no está, la versión es 0'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Último cambio')
)
OPTIONS(description='Versión actual de cada vista. Es la única tabla que se actualiza.');

CREATE TABLE IF NOT EXISTS `${DATASET}.guardados` (
  ciclo INT64 NOT NULL,
  clave STRING OPTIONS(description='Clave de vistas_version que cambió, NULL si no cambió ninguna'),
  version INT64 OPTIONS(description='Versión que quedó'),
  accion STRING,
  resumen JSON,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, clave
OPTIONS(description='Una fila por cada versión que subió un guardado.');

-- Accesos, bases y referencias

CREATE TABLE IF NOT EXISTS `${DATASET}.accesos` (
  ciclo INT64 NOT NULL,
  email STRING NOT NULL OPTIONS(description='En minúscula'),
  ambito STRING NOT NULL OPTIONS(description='paso1, tablero, sucursal, gc o admin'),
  sucursal STRING OPTIONS(description='Nombre o *, solo si ambito = sucursal'),
  permiso STRING OPTIONS(description='ver, cargar o revisar'),
  predeterminada BOOL,
  borrado BOOL,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, email
OPTIONS(description='Quién puede ver o cargar cada cosa, con historial.');

CREATE TABLE IF NOT EXISTS `${DATASET}.bases_versiones` (
  ciclo INT64 NOT NULL,
  paso INT64 NOT NULL OPTIONS(description='1 o 2'),
  version INT64 NOT NULL,
  estado STRING NOT NULL OPTIONS(description='pedida, en_curso, lista, activa o error'),
  extraccion INT64 OPTIONS(description='Versión de las tablas ext_*'),
  foto_paso1 STRING OPTIONS(description='Foto del Paso 1 usada'),
  per_cierre STRING OPTIONS(description='Último mes cerrado, AAAAMM'),
  detalle JSON,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, paso
OPTIONS(description='Pedidos de bases y sus cambios de estado. Cada cambio es una fila completa nueva.');

CREATE TABLE IF NOT EXISTS `${DATASET}.bases_paso1` (
  ciclo INT64 NOT NULL,
  version INT64 NOT NULL,
  vista STRING NOT NULL,
  parte STRING NOT NULL,
  json STRING,
  fecha TIMESTAMP NOT NULL
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, version, vista, parte
OPTIONS(description='Datos preparados del Paso 1, por versión y vista.');

CREATE TABLE IF NOT EXISTS `${DATASET}.bases_paso2` (
  ciclo INT64 NOT NULL,
  version INT64 NOT NULL,
  vista STRING NOT NULL OPTIONS(description='Sucursal o GC'),
  parte STRING NOT NULL,
  json STRING,
  fecha TIMESTAMP NOT NULL
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, version, vista, parte
OPTIONS(description='Datos preparados del Paso 2, por versión y vista.');

CREATE TABLE IF NOT EXISTS `${DATASET}.referencias` (
  ciclo INT64 NOT NULL,
  nombre STRING NOT NULL,
  version INT64 NOT NULL,
  fila INT64 OPTIONS(description='NULL solo en la marca de carga vacía'),
  datos JSON,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, nombre
OPTIONS(description='Tablas de referencia que carga el administrador. Cada carga es una versión completa.');

-- Paso 1

CREATE TABLE IF NOT EXISTS `${DATASET}.paso1_cargas` (
  ciclo INT64 NOT NULL,
  nivel STRING NOT NULL,
  clave STRING NOT NULL,
  base STRING,
  modo STRING,
  valor FLOAT64,
  mn_manual FLOAT64,
  borrado BOOL,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, nivel, clave
OPTIONS(description='Lo que carga la Gerencia.');

CREATE TABLE IF NOT EXISTS `${DATASET}.paso1_nuevos` (
  ciclo INT64 NOT NULL,
  clave STRING NOT NULL,
  linea STRING,
  sublinea STRING,
  rubro STRING,
  id_rubro STRING,
  mn_est FLOAT64,
  activo BOOL,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, clave
OPTIONS(description='Rubros nuevos agregados a mano.');

CREATE TABLE IF NOT EXISTS `${DATASET}.paso1_resultado` (
  ciclo INT64 NOT NULL,
  foto STRING NOT NULL,
  clave STRING NOT NULL,
  kg FLOAT64,
  detalle STRING OPTIONS(description='JSON con los datos del rubro en esa foto, para compararla con la carga actual'),
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, foto, clave
OPTIONS(description='Fotos publicadas del Paso 1.');

-- Paso 2

CREATE TABLE IF NOT EXISTS `${DATASET}.paso2_cargas` (
  ciclo INT64 NOT NULL,
  vista STRING NOT NULL OPTIONS(description='Sucursal o GC'),
  clave STRING NOT NULL,
  modo STRING,
  valor FLOAT64,
  comentario STRING,
  agregado BOOL OPTIONS(description='Rubro sin venta en ese nodo, sumado a mano'),
  borrado BOOL,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, vista, clave
OPTIONS(description='Cargas por vista.');

CREATE TABLE IF NOT EXISTS `${DATASET}.paso2_reajustes` (
  ciclo INT64 NOT NULL,
  vista STRING NOT NULL OPTIONS(description='Sucursal o GC'),
  clave STRING NOT NULL,
  modo STRING,
  valor FLOAT64,
  comentario STRING,
  agregado BOOL OPTIONS(description='Rubro sin venta en ese nodo, sumado a mano'),
  borrado BOOL,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, vista, clave
OPTIONS(description='Reajustes por vista.');

CREATE TABLE IF NOT EXISTS `${DATASET}.paso2_resumen` (
  ciclo INT64 NOT NULL,
  vista STRING NOT NULL OPTIONS(description='Sucursal o GC'),
  datos JSON,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, vista
OPTIONS(description='Resumen de cada vista para el Tablero.');

CREATE TABLE IF NOT EXISTS `${DATASET}.paso2_resumen_claves` (
  ciclo INT64 NOT NULL,
  vista STRING NOT NULL OPTIONS(description='Sucursal o GC'),
  clave STRING OPTIONS(description='NULL solo en la marca de reemplazo vacío'),
  sub STRING,
  cargado FLOAT64,
  fijo FLOAT64,
  base FLOAT64,
  sug FLOAT64,
  reg FLOAT64 OPTIONS(description='Parte de base que es de regionales propios'),
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, vista, clave
OPTIONS(description='Totales por rubro de cada vista. Se reemplaza entero por vista.');

CREATE TABLE IF NOT EXISTS `${DATASET}.paso2_partes` (
  ciclo INT64 NOT NULL,
  origen STRING NOT NULL OPTIONS(description='Vista que lo escribió'),
  destino STRING OPTIONS(description='Sucursal que lo recibe'),
  tipo STRING NOT NULL OPTIONS(description='ext, nac o nac_fin'),
  k STRING OPTIONS(description='Consolidador'),
  clave STRING OPTIONS(description='NULL solo en la marca de reemplazo vacío'),
  kg FLOAT64,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, origen, tipo, destino
OPTIONS(description='Kilos de grandes clientes y regionales que van a cada sucursal. Se reemplaza entero por origen y tipo.');

-- Cierre

CREATE TABLE IF NOT EXISTS `${DATASET}.proceso_estado` (
  ciclo INT64 NOT NULL,
  etapa STRING NOT NULL OPTIONS(description='1, RV, C, 2, 2R, CR o 3'),
  desde STRING OPTIONS(description='Etapa anterior'),
  motivo STRING,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo
OPTIONS(description='Cambios de etapa. Sin filas, la etapa es 1.');

CREATE TABLE IF NOT EXISTS `${DATASET}.coeficientes` (
  ciclo INT64 NOT NULL,
  cierre STRING NOT NULL OPTIONS(description='Identificador de la publicación'),
  clave STRING NOT NULL,
  mkt FLOAT64,
  cargado FLOAT64,
  fijo FLOAT64,
  coef FLOAT64,
  nota STRING,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, cierre, clave
OPTIONS(description='Coeficiente por rubro de cada publicación.');

CREATE TABLE IF NOT EXISTS `${DATASET}.coeficientes_vista` (
  ciclo INT64 NOT NULL,
  cierre STRING NOT NULL,
  vista STRING NOT NULL OPTIONS(description='Sucursal o GC'),
  clave STRING NOT NULL,
  cargado FLOAT64,
  fijo FLOAT64,
  sug FLOAT64,
  ajustado FLOAT64,
  coef FLOAT64,
  nota STRING,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, cierre, vista, clave
OPTIONS(description='Coeficiente por vista y rubro de cada publicación.');

CREATE TABLE IF NOT EXISTS `${DATASET}.bases_cierre` (
  ciclo INT64 NOT NULL,
  cierre STRING NOT NULL,
  vista STRING NOT NULL OPTIONS(description='Sucursal o GC'),
  clave STRING NOT NULL,
  sub STRING,
  base FLOAT64,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, cierre, vista, clave
OPTIONS(description='Base de cada vista y rubro al publicar los coeficientes.');

CREATE TABLE IF NOT EXISTS `${DATASET}.confirmaciones` (
  ciclo INT64 NOT NULL,
  vista STRING NOT NULL OPTIONS(description='Sucursal o GC'),
  ajustado FLOAT64,
  final FLOAT64,
  anulada BOOL,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, vista
OPTIONS(description='Quién confirmó el OV, cuándo y con qué total.');

CREATE TABLE IF NOT EXISTS `${DATASET}.paso2_final` (
  ciclo INT64 NOT NULL,
  cierre STRING,
  vista STRING NOT NULL OPTIONS(description='Sucursal o GC'),
  segmento STRING,
  nodo STRING OPTIONS(description='Consolidador o zona'),
  clave STRING OPTIONS(description='NULL solo en la marca de reemplazo vacío'),
  cargado FLOAT64,
  ajustado FLOAT64,
  final FLOAT64,
  id_guardado STRING NOT NULL OPTIONS(description='Identificador del guardado'),
  usuario STRING NOT NULL OPTIONS(description='Mail de quien guardó'),
  fecha TIMESTAMP NOT NULL OPTIONS(description='Momento del guardado, uno solo por guardado')
)
PARTITION BY DATE(fecha)
CLUSTER BY ciclo, vista, clave
OPTIONS(description='Resultado final. Se reemplaza entero por vista.');
