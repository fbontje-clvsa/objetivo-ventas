"""Cuentas por rubro. Los nombres de columna son posiciones; los años salen del ciclo."""

import numpy as np
import pandas as pd

from ..ciclo import Ciclo, mes_anterior
from .config import COLS_HIST, KEYS


def periodo_cierre(ventas: pd.DataFrame) -> str | None:
    """El último mes cerrado que sugieren los datos: el último con venta, si no tiene proyección."""
    por_mes = ventas.groupby("periodo")[["kilos", "kilos_proy"]].sum()
    por_mes = por_mes[por_mes["kilos"] != 0]
    if por_mes.empty:
        return None
    ultimo = por_mes.index.max()
    return mes_anterior(ultimo) if por_mes.at[ultimo, "kilos_proy"] != 0 else ultimo


def mes_proyectado(ventas: pd.DataFrame, ciclo: Ciclo) -> str | None:
    """El mes abierto, si tiene proyección."""
    abierto = ciclo.mes_abierto
    return abierto if ventas.loc[ventas["periodo"] == abierto, "kilos_proy"].sum() != 0 else None


def _suma(df: pd.DataFrame, col: str, filtro) -> pd.Series:
    return df[filtro].groupby(KEYS)[col].sum()


def _historia(ventas: pd.DataFrame, ciclo: Ciclo) -> pd.DataFrame:
    return ventas[ventas["periodo"] >= f"{ciclo.anios_hist[0]}01"]


def _kilos(ventas: pd.DataFrame, metas: pd.DataFrame, ciclo: Ciclo, incluir_mes_abierto: bool) -> pd.DataFrame:
    """Historia, estimado y PM de cada rubro con venta en esos años o PM. Índice: KEYS.

    El estimado es real hasta el cierre + PM de los meses que siguen. Con `incluir_mes_abierto`,
    si el mes abierto tiene proyección entra como real + proyectado y el PM arranca después.
    """
    v, m = _historia(ventas, ciclo), metas
    anio_v = v["periodo"].str[:4]
    cols = {c: _suma(v, "kilos", anio_v == str(a)) for c, a in zip(COLS_HIST, ciclo.anios_hist)}

    abierto = mes_proyectado(v, ciclo)
    real = _suma(v, "kilos", (v["periodo"] >= ciclo.inicio_ytd) & (v["periodo"] <= ciclo.per_cierre))
    if abierto:
        for col in ("kilos", "kilos_proy"):
            # si queda afuera suma 0: el rubro que recién vende ese mes igual es una fila
            real = real.add(_suma(v, col, v["periodo"] == abierto) * int(incluir_mes_abierto), fill_value=0.0)
    cols["real_2026_ytd"] = real
    cubierto = abierto if abierto and incluir_mes_abierto else ciclo.per_cierre
    cols["pm_2026_resto"] = _suma(m, "kilos_pm", (m["periodo"] > cubierto)
                                  & (m["periodo"] <= f"{ciclo.anio_est}12"))
    cols["pm_2026"] = _suma(m, "kilos_pm", m["periodo"].isin(ciclo.meses_pm))
    cols["v12m"] = _suma(v, "kilos", v["periodo"].between(*ciclo.rango_12m))
    cols["pm_2027_parcial"] = _suma(m, "kilos_pm", m["periodo"].str[:4] == str(ciclo.anio))

    t = pd.concat(cols, axis=1).fillna(0.0).sort_index()
    t.index.names = KEYS
    t["est_2026"] = t["real_2026_ytd"] + t["pm_2026_resto"]
    return t


def _venta_2018(ventas: pd.DataFrame, ciclo: Ciclo) -> pd.Series:
    return _suma(ventas, "kilos", ventas["periodo"].str[:4] == str(ciclo.anio_tea_larga)).rename("v2018")


def ratios_12m(ventas: pd.DataFrame, ciclo: Ciclo) -> pd.DataFrame:
    """UCOs/kg y $/kg de los 12 meses cerrados; si no vendió ahí, del último año con venta."""
    cols = ["kilos", "ucos", "valor"]
    v = _historia(ventas, ciclo)
    doce = v[v["periodo"].between(*ciclo.rango_12m)].groupby(KEYS)[cols].sum()
    doce = doce[doce["kilos"] > 0]
    anual = v.assign(anio=v["periodo"].str[:4]).groupby([*KEYS, "anio"])[cols].sum().reset_index("anio")
    anual = anual[anual["kilos"] > 0].sort_values("anio", kind="stable").groupby(KEYS).tail(1)
    t = pd.concat([doce, anual.loc[~anual.index.isin(doce.index), cols]])
    return pd.DataFrame({"ucos_kg": t["ucos"] / t["kilos"], "valor_kg": t["valor"] / t["kilos"]})


def margen_rubro_mes(margen: pd.DataFrame) -> pd.DataFrame:
    """MN $/kg por rubro y mes, de los meses con pronóstico."""
    mg = margen[margen["pronostico"] > 0].groupby([*KEYS, "periodo"])[["margen", "pronostico"]].sum().reset_index()
    mg["mn"] = mg["margen"] / mg["pronostico"]
    return mg


def meses_margen(margen: pd.DataFrame) -> tuple[str, str]:
    """Primer y último mes con pronóstico."""
    periodos = margen.loc[margen["pronostico"] > 0, "periodo"]
    return (periodos.min(), periodos.max()) if len(periodos) else ("", "")


def tabla_rubro(ventas: pd.DataFrame, metas: pd.DataFrame, margen: pd.DataFrame, ciclo: Ciclo,
                incluir_mes_abierto: bool = False) -> pd.DataFrame:
    """Una fila por rubro de mercado interno. Uno que solo vendió en el año de v2018 no suma fila."""
    t = _kilos(ventas, metas, ciclo, incluir_mes_abierto)
    t = t.join(_venta_2018(ventas, ciclo)).fillna({"v2018": 0.0})
    est = t["est_2026"]
    for col, base, n in (("tea5", "v2021", 5), ("tea3", "v2023", 3), ("tea8", "v2018", 8)):
        ok = (t[base] > 0) & (est > 0)
        t[col] = (est[ok] / t.loc[ok, base]) ** (1 / n) - 1
    for col, base in (("var_vs_2025", "v2025"), ("var_vs_pm", "pm_2026")):
        ok = t[base] > 0
        t[col] = est[ok] / t.loc[ok, base] - 1

    mn = margen_rubro_mes(margen).set_index(KEYS)
    for col, mes in zip(("mn_ini", "mn_fin"), meses_margen(margen)):
        t = t.join(mn.loc[mn["periodo"] == mes, "mn"].rename(col))
    t["mn_var"] = (t["mn_fin"] / t["mn_ini"].where(t["mn_ini"] > 0) - 1)

    hist = t[COLS_HIST].sum(axis=1) + t["real_2026_ytd"]
    t["estado"] = np.select(
        [(est == 0) & (t["pm_2027_parcial"] == 0), (t["pm_2027_parcial"] > 0) & (hist == 0)],
        ["disc", "lanzamiento"], default="activo")
    return t.join(ratios_12m(ventas, ciclo)).reset_index()


def tabla_externo(ventas: pd.DataFrame, metas: pd.DataFrame, ciclo: Ciclo,
                  incluir_mes_abierto: bool = False) -> pd.DataFrame:
    """Una fila por rubro con venta o PM de mercado externo, con las mismas cuentas que el interno.
    Sin venta $: la de ese canal está en dólares."""
    t = _kilos(ventas, metas, ciclo, incluir_mes_abierto).join(_venta_2018(ventas, ciclo), how="outer")
    v = _historia(ventas, ciclo)
    for col, anio in zip(COLS_HIST, ciclo.anios_hist):
        t = t.join(_suma(v, "ucos", v["periodo"].str[:4] == str(anio)).rename(f"ucos_{col[1:]}"))
    t = t.fillna(0.0)
    con_algo = (t[["v2018", *COLS_HIST, "v12m", "real_2026_ytd", "pm_2026", "pm_2026_resto", "pm_2027_parcial"]] != 0).any(axis=1)
    return t[con_algo].join(ratios_12m(ventas, ciclo)["ucos_kg"]).reset_index()


def anual_rubro(ventas: pd.DataFrame, ciclo: Ciclo) -> pd.DataFrame:
    """Kilos, UCOs y valor por año real. En el mes abierto, la proyección suma solo a kilos."""
    v = _historia(ventas, ciclo)
    v = v[v["periodo"] <= f"{ciclo.anio_est}12"]
    v = v.assign(anio=v["periodo"].str[:4].astype(int), kilos=v["kilos"] + v["kilos_proy"])
    return v.groupby([*KEYS, "anio"])[["kilos", "ucos", "valor"]].sum().reset_index()


def serie_mensual(ventas: pd.DataFrame, metas: pd.DataFrame, ciclo: Ciclo) -> pd.DataFrame:
    real = _historia(ventas, ciclo).groupby([*KEYS, "periodo"])["kilos"].sum().rename("real")
    pm = _historia(metas, ciclo).groupby([*KEYS, "periodo"])["kilos_pm"].sum().rename("pm")
    return pd.concat([real, pm], axis=1).fillna(0.0).sort_index().rename_axis([*KEYS, "periodo"]).reset_index()
