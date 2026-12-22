-- La fila que cada guardado actualiza para que dos servidores no escriban a la vez.
-- BigQuery cancela una de dos transacciones que actualizan la misma tabla, pero no
-- dos que solo agregan filas. Va en el ciclo 0 y no es la versión de ninguna vista.
-- Se puede correr las veces que haga falta: si la fila ya está, no cambia nada.

MERGE `${DATASET}.vistas_version` AS v
USING (SELECT 0 AS ciclo, 'CANDADO' AS clave) AS n
ON v.ciclo = n.ciclo AND v.clave = n.clave
WHEN NOT MATCHED THEN
  INSERT (ciclo, clave, version, fecha) VALUES (n.ciclo, n.clave, 0, CURRENT_TIMESTAMP());
