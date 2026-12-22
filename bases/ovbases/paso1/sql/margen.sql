-- Margen neto por mes, rubro y categoría de cliente: todos los meses que tenga la tabla.
SELECT
  FORMAT_DATE('%Y%m', CALMONTH) AS periodo,
  COALESCE(NULLIF(TRIM(desc_comp_linea), ''),    'SIN JERARQUIA') AS linea,
  COALESCE(NULLIF(TRIM(desc_comp_sublinea), ''), 'SIN JERARQUIA') AS sublinea,
  COALESCE(NULLIF(TRIM(desc_comp_rubro), ''),    'SIN JERARQUIA') AS rubro,
  IFNULL(TRIM(categoria), '') AS categoria,
  SUM(total_margen) AS margen,
  SUM(total_pronostico) AS pronostico
FROM `${ORIGEN}.fact_rentabilidad_margen`
WHERE CALMONTH IS NOT NULL
GROUP BY periodo, linea, sublinea, rubro, categoria
