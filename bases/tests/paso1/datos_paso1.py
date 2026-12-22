"""Arma extracciones inventadas a partir de filas cortas."""

import pandas as pd

L, S = "TES", "TES COMUNES"
COLS_VENTAS = ["periodo", "linea", "sublinea", "rubro", "canal", "kilos", "kilos_proy", "ucos", "valor"]
COLS_METAS = ["periodo", "linea", "sublinea", "rubro", "canal", "kilos_pm"]
COLS_MARGEN = ["periodo", "linea", "sublinea", "rubro", "categoria", "margen", "pronostico"]


def ventas(filas):
    """(periodo, (línea, sublínea, rubro), canal, kilos, proyección): 2 kg por UCO y $10 por kg."""
    return pd.DataFrame([(p, *k, c, float(kg), float(py), kg / 2, kg * 10.0) for p, k, c, kg, py in filas],
                        columns=COLS_VENTAS)


def metas(filas):
    return pd.DataFrame([(p, *k, c, float(kg)) for p, k, c, kg in filas], columns=COLS_METAS)


def margenes(filas):
    return pd.DataFrame([(p, *k, "A1", float(m), float(q)) for p, k, m, q in filas], columns=COLS_MARGEN)


def meses(anio, desde=1, hasta=12):
    return [f"{anio}{m:02d}" for m in range(desde, hasta + 1)]
