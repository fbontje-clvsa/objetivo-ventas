-- Vistas *_vigente: lo que vale hoy de cada tabla.
--
-- 1) Por clave natural: gana la fila más nueva (fecha, id_guardado). Vale la fila
--    entera: un cambio tiene que repetir todas las columnas, no solo la que cambió.
--    Las borradas se sacan DESPUÉS de elegir, para que no reviva la anterior.
--    Un mismo guardado no debe traer dos filas con la misma clave natural.
--
-- 2) Conjuntos que se reemplazan enteros (al final): se toma solo el último
--    guardado de cada grupo. Un reemplazo sin filas no dejaría rastro y seguiría
--    a la vista el conjunto viejo. Por eso se guarda una MARCA: una fila con el
--    grupo completo y clave NULL (en referencias, fila NULL). La marca gana como
--    cualquier guardado y la vista no la muestra.
--
-- WHERE TRUE está porque BigQuery pide WHERE, GROUP BY o HAVING junto a QUALIFY.

CREATE OR REPLACE VIEW `${DATASET}.accesos_vigente` AS
SELECT * FROM (
SELECT * FROM `${DATASET}.accesos` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, LOWER(email), ambito, IFNULL(sucursal, '')
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1
)
WHERE borrado IS NOT TRUE;

CREATE OR REPLACE VIEW `${DATASET}.bases_versiones_vigente` AS
SELECT * FROM `${DATASET}.bases_versiones` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, paso, version
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1;

CREATE OR REPLACE VIEW `${DATASET}.paso1_cargas_vigente` AS
SELECT * FROM (
SELECT * FROM `${DATASET}.paso1_cargas` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, nivel, clave
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1
)
WHERE borrado IS NOT TRUE;

CREATE OR REPLACE VIEW `${DATASET}.paso1_nuevos_vigente` AS
SELECT * FROM `${DATASET}.paso1_nuevos` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, clave
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1;

CREATE OR REPLACE VIEW `${DATASET}.paso1_resultado_vigente` AS
SELECT * FROM `${DATASET}.paso1_resultado` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, foto, clave
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1;

CREATE OR REPLACE VIEW `${DATASET}.paso2_cargas_vigente` AS
SELECT * FROM (
SELECT * FROM `${DATASET}.paso2_cargas` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, vista, clave
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1
)
WHERE borrado IS NOT TRUE;

CREATE OR REPLACE VIEW `${DATASET}.paso2_reajustes_vigente` AS
SELECT * FROM (
SELECT * FROM `${DATASET}.paso2_reajustes` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, vista, clave
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1
)
WHERE borrado IS NOT TRUE;

CREATE OR REPLACE VIEW `${DATASET}.paso2_resumen_vigente` AS
SELECT * FROM `${DATASET}.paso2_resumen` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, vista
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1;

CREATE OR REPLACE VIEW `${DATASET}.proceso_estado_vigente` AS
SELECT * FROM `${DATASET}.proceso_estado` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1;

-- Una corrección de rubro agrega filas con el mismo cierre.
CREATE OR REPLACE VIEW `${DATASET}.coeficientes_vigente` AS
SELECT * FROM `${DATASET}.coeficientes` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, cierre, clave
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1;

CREATE OR REPLACE VIEW `${DATASET}.coeficientes_vista_vigente` AS
SELECT * FROM `${DATASET}.coeficientes_vista` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, cierre, vista, clave
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1;

CREATE OR REPLACE VIEW `${DATASET}.bases_cierre_vigente` AS
SELECT * FROM `${DATASET}.bases_cierre` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, cierre, vista, clave, IFNULL(sub, '')
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1;

CREATE OR REPLACE VIEW `${DATASET}.confirmaciones_vigente` AS
SELECT * FROM `${DATASET}.confirmaciones` AS t
WHERE TRUE
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY ciclo, vista
  ORDER BY fecha DESC, id_guardado DESC, TO_JSON_STRING(t) DESC) = 1;

-- Conjuntos enteros ------------------------------------------------------

-- La versión más alta de cada referencia, completa.
CREATE OR REPLACE VIEW `${DATASET}.referencias_vigente` AS
SELECT * FROM (
SELECT * FROM `${DATASET}.referencias`
WHERE TRUE
QUALIFY id_guardado = FIRST_VALUE(id_guardado) OVER (
  PARTITION BY ciclo, nombre
  ORDER BY version DESC, fecha DESC, id_guardado DESC)
)
WHERE fila IS NOT NULL;

CREATE OR REPLACE VIEW `${DATASET}.paso2_resumen_claves_vigente` AS
SELECT * FROM (
SELECT * FROM `${DATASET}.paso2_resumen_claves`
WHERE TRUE
QUALIFY id_guardado = FIRST_VALUE(id_guardado) OVER (
  PARTITION BY ciclo, vista
  ORDER BY fecha DESC, id_guardado DESC)
)
WHERE clave IS NOT NULL;

CREATE OR REPLACE VIEW `${DATASET}.paso2_partes_vigente` AS
SELECT * FROM (
SELECT * FROM `${DATASET}.paso2_partes`
WHERE TRUE
QUALIFY id_guardado = FIRST_VALUE(id_guardado) OVER (
  PARTITION BY ciclo, origen, tipo
  ORDER BY fecha DESC, id_guardado DESC)
)
WHERE clave IS NOT NULL;

CREATE OR REPLACE VIEW `${DATASET}.paso2_final_vigente` AS
SELECT * FROM (
SELECT * FROM `${DATASET}.paso2_final`
WHERE TRUE
QUALIFY id_guardado = FIRST_VALUE(id_guardado) OVER (
  PARTITION BY ciclo, vista
  ORDER BY fecha DESC, id_guardado DESC)
)
WHERE clave IS NOT NULL;
