"""Arma las bases del Paso 1 con la extracción y las referencias.

Avisos, por tipo:
  sin_diccionario          rubro sin ficha en dic_rubros: va con nombre e ID de BigQuery
  dic_vacio, dic_duplicado
  equivalencia_sin_destino la clave nueva no existe en los datos ni en el diccionario
  equivalencia_sin_uso     la clave vieja no aparece en los datos
  posible_equivalencia     rubro sin venta este año que se llama como otro que sí vende
  pm_excel_sin_rubro, pm_excel_mes_ausente, pm_excel_id_repetido
  activo_sin_margen, activo_sin_ratio, margen_sin_rubro
  sin_jerarquia            venta sin línea en BigQuery: queda fuera del objetivo
  mes_abierto_afuera       el mes abierto tiene proyección y no se incluyó (uno por mercado)
  cierre_distinto          los datos sugieren otro mes de cierre
"""

import json
from numbers import Integral, Real

import pandas as pd

from ..ciclo import Ciclo
from .avisos import Avisos
from .config import (BASES, COLS_ANUAL, COLS_DATOS, COLS_LISTAS, COLS_MARGEN, COLS_ME, COLS_SERIE, KEYS, MODOS)
from .diccionario import Diccionario, identificar, ids_bigquery, ordenar
from .equivalencias import (Equivalencias, actuales_de, aplicar, candidatos, claves_de, emparejar, mapa_automatico,
                            normalizar)
from .extraer import ahora
from .metricas import (anual_rubro, margen_rubro_mes, mes_proyectado, meses_margen, periodo_cierre, serie_mensual,
                       tabla_externo, tabla_rubro)
from .perimetro import clave, excluido, excluir, mercado_externo, mercado_interno, nombre_linea
from .pm_excel import leer_pm_excel, reemplazar_pm

PARTES = ("datos", "serie", "margen", "anual", "listas", "me", "avisos")
COLUMNAS_EXT = {
    "ventas": ["periodo", *KEYS, "canal", "kilos", "kilos_proy", "ucos", "valor"],
    "metas": ["periodo", *KEYS, "canal", "kilos_pm"],
    "margen": ["periodo", *KEYS, "margen", "pronostico"],
}
MESES = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")


def armar_paso1(ext: dict[str, pd.DataFrame], refs: dict[str, pd.DataFrame], ciclo: Ciclo,
                generado: str | None = None, *, incluir_mes_abierto: bool = False) -> dict[str, pd.DataFrame]:
    """Las tablas de PARTES. De `refs` usa dic_rubros, equivalencias y pm_excel; pueden faltar.

    El mercado externo sale de las filas de canal 50 de ventas y metas, no de ext["me"].
    `incluir_mes_abierto` vale para los dos mercados: ver metricas._kilos.
    """
    avisos = Avisos()
    equiv = Equivalencias.leer(refs.get("equivalencias"))
    dic = Diccionario.leer(refs.get("dic_rubros"), equiv, avisos)
    excel = leer_pm_excel(refs.get("pm_excel"))
    todas, metas, margen = (_preparar(ext, n) for n in COLUMNAS_EXT)
    _avisar_equivalencias(equiv, dic, (todas, metas, margen), avisos)
    todas, metas, margen = (aplicar(d, equiv.destino) for d in (todas, metas, margen))

    # mercado interno; la regla automática mira solo su venta
    ventas = mercado_interno(todas)
    mapa = mapa_automatico(ventas, ciclo.anio_est)
    actuales = actuales_de(ventas, ciclo.anio_est)
    todas, metas = aplicar(todas, mapa.get), aplicar(metas, mapa.get)
    ventas, pm = mercado_interno(todas), mercado_interno(metas)
    ids = ids_bigquery(todas, metas)
    del_dic = {}
    for k, ficha in sorted(dic.fichas.items()):
        if ficha.id_rubro is not None and not excluido(*k[:2]):
            del_dic.setdefault(ficha.id_rubro, mapa.get(k, k))
    if "MI" in excel:
        rubros = _rubros(dic, ids, ventas[ventas["periodo"] >= f"{ciclo.anios_hist[0]}01"],
                         pm[pm["periodo"] > ciclo.per_cierre])
        pm = reemplazar_pm(pm, excel["MI"], rubros, del_dic, ciclo, "MI", avisos)

    def ubicar(df, filas):
        """Lo que no es fila va al rubro que vende con el mismo nombre, si hay uno solo."""
        return aplicar(df, {**emparejar(claves_de(df) - filas, actuales), **mapa}.get)

    filas = claves_de(tabla_rubro(ventas, pm, margen, ciclo, incluir_mes_abierto))        # el margen no suma filas
    margen = ubicar(margen, filas)
    tabla = identificar(tabla_rubro(ventas, pm, margen, ciclo, incluir_mes_abierto), dic, ids)
    tabla["linea_larga"] = tabla["linea"].map(nombre_linea)
    tabla = _con_clave(ordenar(tabla, dic))

    # mercado externo
    ventas_me, pm_me = ubicar(mercado_externo(todas), filas), ubicar(mercado_externo(metas), filas)
    if "ME" in excel:
        pm_me = reemplazar_pm(pm_me, excel["ME"], _rubros(dic, ids, tabla, ventas_me), del_dic, ciclo, "ME", avisos)
    me = tabla_externo(ventas_me, pm_me, ciclo, incluir_mes_abierto)
    me["linea_larga"] = me["linea"].map(nombre_linea)
    me = _con_clave(me).sort_values("clave")

    _avisar_rubros(tabla, dic, actuales, margen, avisos)
    if not incluir_mes_abierto:
        _avisar_mes_abierto(ventas, "interno", ciclo, avisos)
        _avisar_mes_abierto(ventas_me, "externo", ciclo, avisos)
    abierto = mes_proyectado(ventas, ciclo) if incluir_mes_abierto else None
    _avisar_ventas(ext["ventas"], ventas, ciclo, abierto, avisos)
    return {
        "datos": tabla[COLS_DATOS],
        "serie": _con_clave(serie_mensual(ventas, pm, ciclo))[COLS_SERIE],
        "margen": _con_clave(margen_rubro_mes(margen))[COLS_MARGEN],
        "anual": _con_clave(anual_rubro(ventas, ciclo))[COLS_ANUAL],
        "listas": _listas(ext, ciclo, meses_margen(margen), incluir_mes_abierto, abierto, generado or ahora()),
        "me": me[COLS_ME].reset_index(drop=True),
        "avisos": avisos.tabla(),
    }


def _preparar(ext: dict[str, pd.DataFrame], nombre: str) -> pd.DataFrame:
    df = ext[nombre]
    faltan = [c for c in COLUMNAS_EXT[nombre] if c not in df.columns]
    if faltan:
        raise ValueError(f"A la extracción de {nombre} le falta: {', '.join(faltan)}")
    # BigQuery no garantiza el orden y sumar en otro orden cambia el último decimal
    df = excluir(df.sort_values(COLUMNAS_EXT[nombre])).reset_index(drop=True)
    return df if "id_rubro" in df.columns else df.assign(id_rubro=None)


def _con_clave(df: pd.DataFrame) -> pd.DataFrame:
    return df.assign(clave=[clave(*k) for k in df[KEYS].itertuples(index=False, name=None)])


def _rubros(dic: Diccionario, ids: dict, *cuadros: pd.DataFrame) -> pd.DataFrame:
    claves = sorted(set().union(*(claves_de(d) for d in cuadros)))
    return identificar(pd.DataFrame(claves, columns=KEYS), dic, ids)


# --- avisos -------------------------------------------------------------------------------

def _avisar_equivalencias(equiv: Equivalencias, dic: Diccionario, cuadros, avisos: Avisos):
    en_datos = set().union(*(claves_de(d) for d in cuadros))
    conocidas = {k[:n] for k in en_datos | dic.cargadas for n in (1, 2, 3)}
    con_datos = {k[:n] for k in en_datos for n in (1, 2, 3)}
    for desde, hasta in equiv.reglas.items():
        if desde not in con_datos:
            avisos.agregar("equivalencia_sin_uso", "|".join(desde), "No hay datos con esta clave")
        elif hasta not in conocidas and hasta not in equiv.reglas:
            avisos.agregar("equivalencia_sin_destino", "|".join(hasta),
                           f"{'|'.join(desde)} pasa a una clave que no está en los datos ni en el diccionario")


def _avisar_rubros(tabla: pd.DataFrame, dic: Diccionario, actuales: set, margen: pd.DataFrame, avisos: Avisos):
    if not dic.fichas:
        avisos.agregar("dic_vacio", "", "No hay diccionario de rubros: nombres, ID y orden salen de BigQuery")
    else:
        for f in tabla[~tabla["en_dic"]].itertuples():
            avisos.agregar("sin_diccionario", f.clave, "No está en el diccionario: va con nombre e ID de BigQuery",
                           f.est_2026)
    por_nombre = candidatos(actuales)
    for f in tabla.itertuples():
        k = (f.linea, f.sublinea, f.rubro)
        parecidos = [] if k in actuales else por_nombre.get((f.linea, normalizar(f.rubro)), [])
        if parecidos:
            avisos.agregar("posible_equivalencia", f.clave, "No vende este año y se llama como "
                           + ", ".join(clave(*p) for p in parecidos), f.pm_2026)
    activos = tabla[tabla["estado"] == "activo"]
    for f in activos[activos["mn_fin"].isna()].itertuples():
        avisos.agregar("activo_sin_margen", f.clave, "Sin margen en el último mes", f.est_2026)
    for f in activos[activos["ucos_kg"].isna()].itertuples():
        avisos.agregar("activo_sin_ratio", f.clave, "Sin venta para calcular UCOs y $ por kg", f.est_2026)
    por_rubro = _con_clave(margen_rubro_mes(margen)).groupby("clave")["pronostico"].sum()
    for k, kg in por_rubro[~por_rubro.index.isin(tabla["clave"])].items():
        avisos.agregar("margen_sin_rubro", k, "Tiene margen y no es fila: no vendió ni tiene PM", kg)


def _avisar_mes_abierto(ventas: pd.DataFrame, mercado: str, ciclo: Ciclo, avisos: Avisos):
    abierto = mes_proyectado(ventas, ciclo)
    if abierto:
        kg = ventas.loc[ventas["periodo"] == abierto, ["kilos", "kilos_proy"]].sum().sum()
        avisos.agregar("mes_abierto_afuera", abierto, f"Mercado {mercado}: el mes abierto no entra en el estimado, "
                       "va su PM. Los kilos son su venta real + proyectada", kg)


def _avisar_ventas(original: pd.DataFrame, ventas: pd.DataFrame, ciclo: Ciclo, abierto: str | None, avisos: Avisos):
    v = mercado_interno(original)
    sin = v.loc[(v["linea"] == "SIN JERARQUIA") & (v["periodo"].str[:4] == str(ciclo.anio_est)), "kilos"].sum()
    if sin:
        avisos.agregar("sin_jerarquia", "SIN JERARQUIA", "Venta del año en curso sin línea: queda afuera", sin)
    sugerido = periodo_cierre(ventas)
    if sugerido != ciclo.per_cierre:
        hasta = abierto or ciclo.per_cierre
        afuera = ventas.loc[(ventas["periodo"] > hasta) & (ventas["periodo"] <= f"{ciclo.anio_est}12"), "kilos"].sum()
        avisos.agregar("cierre_distinto", ciclo.per_cierre,
                       f"Los datos sugieren cerrar en {sugerido}. Los kilos son venta posterior que no entra", afuera)


# --- listas -------------------------------------------------------------------------------

def _mes(periodo: str) -> str:
    return MESES[int(periodo[4:]) - 1]


def _texto_estimado(ciclo: Ciclo, abierto: str | None) -> str:
    cerrados = int(ciclo.per_cierre[4:]) if ciclo.per_cierre >= ciclo.inicio_ytd else 0
    partes = []
    if cerrados:
        partes.append("Real " + "–".join(dict.fromkeys(("ene", MESES[cerrados - 1]))))
    if abierto:
        partes.append(f"{_mes(abierto)} proyectado")
    desde = cerrados + bool(abierto)
    if desde < 12:
        partes.append("PM " + "–".join(dict.fromkeys((MESES[desde], "dic"))))
    return " + ".join(partes)


def _listas(ext, ciclo: Ciclo, mn: tuple[str, str], incluir: bool, abierto: str | None, generado: str) -> pd.DataFrame:
    """Todo texto. Las `bases` son identificadores; lo que se muestra va en las que terminan en _texto."""
    def corto(p):
        return f"{_mes(p)} {p[:4]}"

    est = ciclo.anio_est
    return pd.DataFrame([
        ("ciclo", str(ciclo.anio)),
        ("per_cierre", ciclo.per_cierre),
        ("incluir_mes_abierto", "si" if incluir else "no"),
        ("mes_abierto", abierto or ""),
        ("mes_mn_ini", mn[0]),
        ("mes_mn_fin", mn[1]),
        *((f"fecha_{n}", ext[n].attrs.get("fecha_extraccion", "")) for n in COLUMNAS_EXT),
        ("bases", "|".join(BASES)),
        ("modos", "|".join(MODOS)),
        ("generado", generado),
        ("bases_texto", f"{est} estimado|PM {est}|Venta {est - 1}"),
        ("per_cierre_texto", corto(ciclo.per_cierre)),
        ("est_texto", _texto_estimado(ciclo, abierto)),
        ("pm12_texto", f"{corto(ciclo.meses_pm[0])} – {corto(ciclo.meses_pm[-1])}"),
    ], columns=COLS_LISTAS)


# --- partes -------------------------------------------------------------------------------

def _valor(x):
    if isinstance(x, str):
        return x
    if pd.isna(x) or x in (float("inf"), float("-inf")):
        return None
    if isinstance(x, Integral):
        return int(x)
    return float(x) if isinstance(x, Real) else str(x)


def partes_paso1(tablas: dict[str, pd.DataFrame]) -> dict[str, str]:
    """{parte: JSON}, un arreglo de objetos por parte, para bases_paso1 con vista 'PASO1'."""
    return {p: json.dumps([{c: _valor(x) for c, x in fila.items()} for fila in tablas[p].to_dict("records")],
                          ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            for p in PARTES}
