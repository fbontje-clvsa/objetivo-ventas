-- Venta real por mes, rubro y canal. El canal 50 es mercado externo: se separa después.
-- kilos_proy es lo que falta vender del mes abierto. valor del canal 50 está en dólares: no se usa.
SELECT
  FORMAT_DATE('%Y%m', CALMONTH) AS periodo,
  COALESCE(NULLIF(TRIM(desc_comp_linea), ''),    'SIN JERARQUIA') AS linea,
  COALESCE(NULLIF(TRIM(desc_comp_sublinea), ''), 'SIN JERARQUIA') AS sublinea,
  COALESCE(NULLIF(TRIM(desc_comp_rubro), ''),    'SIN JERARQUIA') AS rubro,
  SAFE_CAST(TRIM(rubro_id_comp) AS INT64) AS id_rubro,
  IFNULL(TRIM(ZCANAL_DIST), '') AS canal,
  SUM(zkilos) AS kilos,
  SUM(ZKILOSPROY) AS kilos_proy,
  SUM(uco_totales) AS ucos,
  SUM(NETVAL_INV) AS valor
FROM `${ORIGEN}.fact_ventas_incentivos`
WHERE CALMONTH >= DATE(@desde)
GROUP BY periodo, linea, sublinea, rubro, id_rubro, canal
