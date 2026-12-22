import numpy as np
import pandas as pd
import pytest

from ovbases.ciclo import Ciclo
from ovbases.paso1.metricas import (anual_rubro, margen_rubro_mes, mes_proyectado, periodo_cierre, ratios_12m, serie_mensual,
                                    tabla_externo, tabla_rubro)
from ovbases.paso1.perimetro import mercado_externo, mercado_interno

from datos_paso1 import L, S, margenes, meses, metas, ventas

A = (L, S, "A")


@pytest.fixture
def t(ventas_min, metas_min, margen_min, ciclo):
    return tabla_rubro(mercado_interno(ventas_min), metas_min, margen_min, ciclo, abierto="202610").set_index("rubro")


def test_cierre_que_sugieren_los_datos(ventas_min):
    assert periodo_cierre(ventas_min) == "202609"                       # octubre tiene proyección
    assert periodo_cierre(ventas_min.assign(kilos_proy=0.0)) == "202610"
    assert periodo_cierre(ventas_min.iloc[:0]) is None


def test_pm_es_los_proximos_12_meses(ventas_min, margen_min, ciclo):
    m = metas([("202601", A, "10", 1000), ("202610", A, "10", 10), ("202612", A, "10", 20), ("202709", A, "10", 7),
               ("202710", A, "10", 500)])
    t = tabla_rubro(mercado_interno(ventas_min), m, margen_min, ciclo, abierto="202610").set_index("rubro")
    assert t.loc["A", "pm_2026"] == 37 and t.loc["A", "pm_2026_resto"] == 20      # octubre abierto: resto = nov-dic


def test_v2018_y_tea8(ventas_min, metas_min, margen_min, ciclo):
    v = pd.concat([ventas_min, ventas([(p, A, "10", 900, 0) for p in meses(2018)]
                                      + [("201805", (L, S, "SOLO 2018"), "10", 5, 0)])], ignore_index=True)
    t = tabla_rubro(mercado_interno(v), metas_min, margen_min, ciclo).set_index("rubro")
    assert t.loc["A", "v2018"] == 10800
    assert t.loc["A", "tea8"] == pytest.approx((t.loc["A", "est_2026"] / 10800) ** (1 / 8) - 1)
    assert "SOLO 2018" not in t.index and t.loc["B", "v2018"] == 0 and np.isnan(t.loc["B", "tea8"])


def test_estimado_con_mes_abierto(t):
    assert t.loc["A", "real_2026_ytd"] == 9 * 2000 + 150                # octubre: 100 + 50 proyectados
    assert t.loc["A", "pm_2026_resto"] == 3000 and t.loc["A", "est_2026"] == 21150
    assert t.loc["A", "pm_2026"] == 18000 and t.loc["A", "pm_2027_parcial"] == 13500


def test_estimado_sin_mes_abierto(ventas_min, metas_min, margen_min, ciclo):
    f = tabla_rubro(mercado_interno(ventas_min), metas_min, margen_min, ciclo).set_index("rubro").loc["A"]
    assert (f.real_2026_ytd, f.pm_2026_resto, f.est_2026) == (18000, 4500, 22500)      # real a septiembre + PM oct-dic
    assert (f.pm_2026, f.v12m) == (18000, 3 * 1004 + 9 * 2000)                         # no dependen de la opción


def test_historia_y_12m(t):
    assert t.loc["A", "v2021"] == 12000 and t.loc["A", "v2025"] == 12048
    assert t.loc["A", "v12m"] == 3 * 1004 + 9 * 2000


def test_estados_sin_pm_y_negativos(t):
    assert t.estado.to_dict() == {"A": "activo", "B": "activo", "C": "lanzamiento", "D": "disc", "E": "disc"}
    assert t.loc["B", "pm_2026"] == 0 and np.isnan(t.loc["B", "var_vs_pm"])
    assert np.isnan(t.loc["D", "tea5"]) and np.isnan(t.loc["D", "var_vs_2025"])


def test_tea_y_variaciones(t):
    f = t.loc["A"]
    assert f.tea5 == pytest.approx((f.est_2026 / f.v2021) ** (1 / 5) - 1)
    assert f.tea3 == pytest.approx((f.est_2026 / f.v2023) ** (1 / 3) - 1)
    assert f.var_vs_2025 == pytest.approx(f.est_2026 / f.v2025 - 1) and f.var_vs_pm == pytest.approx(f.est_2026 / f.pm_2026 - 1)


def test_margen(t, margen_min):
    assert t.loc["A", "mn_ini"] == 75 and t.loc["A", "mn_fin"] == 120 and t.loc["A", "mn_var"] == pytest.approx(0.6)
    assert np.isnan(t.loc["B", "mn_fin"])                               # pronóstico 0: sin margen
    m = margen_rubro_mes(margen_min)
    assert m[m.periodo == "202609"].to_dict("records") == [
        {"linea": L, "sublinea": S, "rubro": "A", "periodo": "202609", "margen": 1800.0, "pronostico": 15.0, "mn": 120.0}]


def test_margen_suma_todo_el_rubro_y_despues_mira_el_pronostico():
    m = margenes([("202606", A, 100, 10), ("202606", A, 50, 0), ("202607", A, 30, 5), ("202607", A, 10, -5)])
    assert margen_rubro_mes(m)[["periodo", "margen", "pronostico", "mn"]].values.tolist() == [["202606", 150, 10, 15]]


def test_serie(ventas_min, metas_min, ciclo):
    s = serie_mensual(mercado_interno(ventas_min), metas_min, ciclo)
    assert s.periodo.min() == "202101" and s.periodo.max() == "202709"
    a = s[s.rubro == "A"].set_index("periodo")
    assert a.loc["202610", "real"] == 100 and a.loc["202701", "pm"] == 1500 and a.loc["202701", "real"] == 0


def test_anual(ventas_min, ciclo):
    a = anual_rubro(mercado_interno(ventas_min), ciclo).set_index(["rubro", "anio"])
    assert a.loc[("A", 2021), ["kilos", "ucos", "valor"]].tolist() == [12000, 6000, 120000]
    assert a.loc[("A", 2026), "kilos"] == 18150 and a.loc[("A", 2026), "ucos"] == 9050   # la proyección, solo en kilos


def test_ratios(ventas_min, t, ciclo):
    assert t.loc["A", "ucos_kg"] == 0.5 and t.loc["A", "valor_kg"] == 10
    assert t.loc["E", "ucos_kg"] == 0.5 and np.isnan(t.loc["C", "ucos_kg"])      # E: su último año con venta
    # devoluciones: ningún año suma, pero los últimos 12 meses sí
    v = ventas([("202501", A, "10", -50, 0), ("202512", A, "10", 10, 0)])
    assert ratios_12m(v, ciclo).ucos_kg.tolist() == [0.5]


def test_externo(ventas_min, ciclo):
    v = pd.concat([ventas_min, ventas([("201801", A, "50", 5, 0), ("202512", A, "50", 40, 0), ("202610", A, "50", 0, 1),
                                       ("202601", (L, S, "NADA"), "50", 0, 0)])], ignore_index=True)
    e = tabla_externo(mercado_externo(v), metas([("202610", A, "50", 7), ("202611", A, "50", 3), ("202701", A, "50", 2)]), ciclo,
                      abierto="202610")
    assert e.rubro.tolist() == ["A"]
    f = e.iloc[0]
    assert (f.v2018, f.v2025, f.real_2026_ytd, f.pm_2026_resto, f.est_2026, f.pm_2026, f.v12m) == (5, 40, 1000, 3, 1003, 12, 40)
    assert f.ucos_2025 == 20 and f.ucos_kg == 0.5


# --- otros ciclos y meses de borde ---

def test_ciclo_2028_estima_con_real_a_octubre_y_pm_a_diciembre():
    v = ventas([(p, A, "10", 100, 0) for p in meses(2026) + meses(2027, 1, 10)])
    m = metas([(p, A, "10", 7) for p in meses(2027) + meses(2028)])
    f = tabla_rubro(v, m, margenes([]), Ciclo(2028, "202710")).iloc[0]
    assert f.real_2026_ytd == 1000 and f.pm_2026_resto == 14 and f.est_2026 == 1014
    assert f.v2025 == 1200 and f.v2024 == 0 and f.pm_2026 == 84 and f.pm_2027_parcial == 84


def test_sin_meses_cerrados_todo_es_pm():
    v = ventas([(p, A, "10", 100, 0) for p in meses(2026)])
    m = metas([(p, A, "10", 7) for p in meses(2027)])
    f = tabla_rubro(v, m, margenes([]), Ciclo(2028, "202612")).iloc[0]
    assert (f.real_2026_ytd, f.est_2026, f.v2025, f.v12m) == (0, 84, 1200, 1200)


def test_anio_completo_no_suma_el_enero_siguiente():
    c = Ciclo(2028, "202712")
    v = ventas([(p, A, "10", 100, 0) for p in meses(2027)] + [("202801", A, "10", 30, 70)])
    m = metas([(p, A, "10", 7) for p in meses(2027) + meses(2028)])
    f = tabla_rubro(v, m, margenes([]), c, abierto=mes_proyectado(v, c)).iloc[0]
    assert f.est_2026 == 1200 and f.pm_2026_resto == 0 and f.pm_2026 == 84
