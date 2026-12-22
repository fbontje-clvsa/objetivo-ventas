"""Perímetro y nombres del Paso 1.

Los nombres de columna son posiciones, no años: v2025 es el último año cerrado (ciclo - 2),
est_2026 el año en curso y v2018 la base de la tasa de 8 años, sea cual sea el ciclo.
"""

CANAL_EXPORT = "50"

EXCL_LINEAS = {"MAQUINAS HORECA", "VARIOS INDUSTRIAL", "COMPLEMENTOS DE INFU", "SIN JERARQUIA"}
# Sin objetivo de venta: donaciones, promoción y complementos.
EXCL_SUBLINEAS = {("VARIOS", "."), ("VARIOS", "VAJILLA"), ("VARIOS", "COMP. DE INFUSIÓN"),
                  ("VARIOS", "PROMOCION/DONACION")}

# nombre cortado de BigQuery -> nombre largo
NOMBRE_LINEA = {
    "ESPECIAS Y CONDIMENT": "ESPECIAS Y CONDIMENTOS",
    "PRODUCTOS FUERA DEL": "PRODUCTOS FUERA DEL HOGAR",
}

# Orden de las líneas en la grilla (nombre largo). Una que no está va al final.
ORDEN_LINEAS = ["CAFÉ AMPLIADO", "CHOCOLINO", "TES", "HERBORISTERIA", "YERBA", "EDULCORANTES",
                "PRODUCTOS FUERA DEL HOGAR", "ESPECIAS Y CONDIMENTOS", "REPOSTERIA", "PREPARADOS", "GIACOMO", "VARIOS"]

KEYS = ["linea", "sublinea", "rubro"]

COLS_HIST = ["v2021", "v2022", "v2023", "v2024", "v2025"]
COLS_DATOS = [
    "clave", "linea", "linea_larga", "sublinea", "rubro", "id_rubro", "nombre_sac", "orden", *COLS_HIST,
    "real_2026_ytd", "pm_2026_resto", "est_2026", "pm_2026", "v12m", "pm_2027_parcial", "tea5", "tea3",
    "var_vs_2025", "var_vs_pm", "mn_ini", "mn_fin", "mn_var", "estado", "ucos_kg", "valor_kg", "v2018", "tea8"]
COLS_ANUAL = ["clave", "anio", "kilos", "ucos", "valor"]
COLS_SERIE = ["clave", "periodo", "real", "pm"]
COLS_MARGEN = ["clave", "periodo", "margen", "pronostico", "mn"]
COLS_LISTAS = ["nombre", "valor"]
COLS_ME = ["clave", "linea", "linea_larga", "sublinea", "rubro", "v2018", *COLS_HIST, "real_2026_ytd",
           "pm_2026_resto", "est_2026", "pm_2026", "v12m", "pm_2027_parcial", "ucos_kg",
           *(f"ucos_{c[1:]}" for c in COLS_HIST)]
COLS_EQUIVALENCIAS = ["tipo", "desde", "hasta"]
COLS_AVISOS = ["tipo", "clave", "detalle", "kg"]

# Son identificadores: la carga los guarda y calculo.js los busca así. Lo que se lee en
# pantalla va en `bases_texto`.
BASES = ["2026 estimado", "PM 2026", "Venta 2025"]
MODOS = ["%", "kg"]
