"""Extracción inventada para el ciclo 2027, con las columnas que devuelven las consultas.

Rubros: A (venta 2021-2026, PM 2026 y 2027), B (venta 2026, sin PM), C (solo PM),
D (kilos 2021 negativos), E (solo venta 2022). Octubre de 2026 está abierto: 100 kg
reales + 50 proyectados en A.
"""

import pandas as pd
import pytest

from ovbases.ciclo import Ciclo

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


@pytest.fixture
def ciclo():
    return Ciclo(2027, "202609")


@pytest.fixture
def ventas_min():
    filas = [(p, (L, S, "A"), "10", 1000 + a - 2021, 0) for a in range(2021, 2026) for p in meses(a)]
    for p in meses(2026, 1, 9):
        filas += [(p, (L, S, "A"), "10", 2000, 0), (p, (L, S, "B"), "10", 300, 0)]
    filas += [("202610", (L, S, "A"), "10", 100, 50), ("202610", (L, S, "A"), "50", 999, 0),
              ("202101", (L, S, "D"), "10", -70.75, 0), ("202205", (L, S, "E"), "10", 10, 0)]
    return ventas(filas)


@pytest.fixture
def metas_min():
    return metas([(p, (L, S, r), "10", kg) for p in meses(2026) + meses(2027, 1, 9)
                  for r, kg in (("A", 1500), ("C", 10))])


@pytest.fixture
def margen_min():
    return margenes([("202606", (L, S, "A"), 1000, 10), ("202606", (L, S, "A"), 500, 10),
                     ("202609", (L, S, "A"), 1200, 10), ("202609", (L, S, "A"), 600, 5),
                     ("202609", (L, S, "B"), 0, 0)])


@pytest.fixture
def ext_min(ventas_min, metas_min, margen_min):
    return {"ventas": ventas_min, "metas": metas_min, "margen": margen_min}
