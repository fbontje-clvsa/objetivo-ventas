-- Plan (PM) por mes, rubro y canal.
SELECT
  FORMAT_DATE('%Y%m', CALMONTH) AS periodo,
  COALESCE(NULLIF(TRIM(desc_comp_linea), ''),    'SIN JERARQUIA') AS linea,
  COALESCE(NULLIF(TRIM(desc_comp_sublinea), ''), 'SIN JERARQUIA') AS sublinea,
  COALESCE(NULLIF(TRIM(desc_comp_rubro), ''),    'SIN JERARQUIA') AS rubro,
  SAFE_CAST(TRIM(rubro_id_comp) AS INT64) AS id_rubro,
  IFNULL(TRIM(ZCANAL_DIST), '') AS canal,
  SUM(total_zkilos_pm) AS kilos_pm
FROM `${ORIGEN}.fact_metas_pm`
WHERE CALMONTH >= DATE(@desde)
GROUP BY periodo, linea, sublinea, rubro, id_rubro, canal
