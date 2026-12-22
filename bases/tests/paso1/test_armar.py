"""El armado completo: parches que antes se corrían a mano, PM de Excel, avisos y partes."""

import json

import pandas as pd
import pytest

from ovbases.ciclo import Ciclo
from ovbases.paso1.armar import PARTES, armar_paso1, partes_paso1
from ovbases.paso1.config import COLS_ANUAL, COLS_AVISOS, COLS_DATOS, COLS_EQUIVALENCIAS, COLS_LISTAS, COLS_MARGEN, COLS_ME, COLS_SERIE
from ovbases.paso1.equivalencias import Equivalencias
from ovbases.referencias import ErrorReferencia

from datos_paso1 import margenes, meses, metas, ventas

C28 = Ciclo(2028, "202710")
UNO, DOS = ("LINEA A", "SUB A", "RUBRO UNO"), ("LINEA A", "SUB A", "RUBRO DOS")
k = "|".join


def ext(v=(), m=(), mg=()):
    v = list(v) or [(p, UNO, "10", 100, 0) for p in meses(2027, 1, 10)]
    return {"ventas": ventas(v), "metas": metas(m), "margen": margenes(mg)}


def equiv(*filas):
    return pd.DataFrame(filas, columns=["tipo", "desde", "hasta"])


def pm(*filas):
    return pd.DataFrame(filas, columns=["mercado", "id_rubro", "nombre", "periodo", "kilos_pm"])


def dicc(*filas):
    return pd.DataFrame(filas, columns=["linea", "sublinea", "rubro", "id_rubro", "nombre_sac", "orden"])


DIC = dicc((*UNO, 1, "RUBRO UNO LARGO", 1), (*DOS, 2, "RUBRO DOS LARGO", 2))


def datos(t):
    return t["datos"].set_index("clave")


def avisos(t, tipo):
    a = t["avisos"]
    return a[a.tipo == tipo]


def test_columnas(ext_min, ciclo):
    t = armar_paso1(ext_min, {}, ciclo, incluir_mes_abierto=True)
    assert {n: list(d.columns) for n, d in t.items()} == {
        "datos": COLS_DATOS, "serie": COLS_SERIE, "margen": COLS_MARGEN, "anual": COLS_ANUAL, "listas": COLS_LISTAS,
        "me": COLS_ME, "avisos": COLS_AVISOS, "equivalencias": COLS_EQUIVALENCIAS}
    assert datos(t).loc["TES|TES COMUNES|A", "est_2026"] == 21150


def test_el_pm_interno_no_lleva_el_canal_50():
    t = armar_paso1(ext(m=[("202711", UNO, "10", 5), ("202711", UNO, "50", 900)]), {}, C28)
    assert datos(t).loc[k(UNO), "pm_2026"] == 5
    assert t["me"].set_index("clave").loc[k(UNO), "pm_2026"] == 900
    assert t["serie"].pm.sum() == 5


def test_equivalencias_mueven_todo_a_la_clave_nueva():
    vieja = ("LINEA B", "VIEJA", "RUBRO X")
    nueva = ("LINEA C", "NUEVA", "RUBRO X")
    e = ext([("202605", vieja, "10", 40, 0), ("202705", nueva, "10", 60, 0), ("202605", vieja, "50", 3, 0)],
            [("202711", vieja, "10", 7)], [("202710", vieja, 50, 10)])
    t = armar_paso1(e, {"equivalencias": equiv(("prefijo", "LINEA B|VIEJA", "LINEA C|NUEVA"))}, C28)
    f = datos(t).loc[k(nueva)]
    assert (f.v2025, f.real_2026_ytd, f.est_2026, f.mn_fin) == (40, 60, 67, 5)
    for parte in ("datos", "serie", "margen", "anual", "me"):
        assert set(t[parte].clave) == {k(nueva)}, parte
    assert avisos(t, "equivalencia_sin_destino").empty


def test_abrir_una_sublinea_en_dos():
    """Lo que antes hacía el parche de tostados: rubros puntuales a una y el resto a la otra."""
    viejas = [("LINEA A", "TODOS", r) for r in ("FUERTE", "SUAVE", "MEDIO")]
    e = ext([("202705", x, "10", 10, 0) for x in viejas])
    refs = {"equivalencias": equiv(("rubro", "LINEA A|TODOS|FUERTE", "LINEA A|MASIVOS|FUERTE"),
                                   ("prefijo", "LINEA A|TODOS", "LINEA A|DE  VALOR")),
            "dic_rubros": dicc(*((*x, i, "", i) for i, x in enumerate([viejas[1], viejas[0], viejas[2]], 1)))}
    t = armar_paso1(e, refs, C28)
    assert t["datos"][["sublinea", "rubro", "id_rubro"]].values.tolist() == [
        ["DE  VALOR", "SUAVE", 1], ["DE  VALOR", "MEDIO", 3], ["MASIVOS", "FUERTE", 2]]
    assert set(avisos(t, "equivalencia_sin_destino").clave) == {"LINEA A|MASIVOS|FUERTE", "LINEA A|DE  VALOR"}


def test_equivalencia_que_no_se_usa_se_avisa():
    t = armar_paso1(ext(), {"equivalencias": equiv(("rubro", "NADA|DE|NADA", k(UNO)))}, C28)
    assert avisos(t, "equivalencia_sin_uso").clave.tolist() == ["NADA|DE|NADA"]


def test_mismo_nombre_se_une_solo_en_venta_margen_y_externo():
    viejo, solo_margen = ("LINEA A", "OTRA", "RUBRO UNO."), ("LINEA A", "OTRA MAS", "RUBRO-UNO")
    e = ext([("202605", viejo, "10", 30, 0), ("202705", UNO, "10", 10, 0), ("202705", solo_margen, "50", 4, 0)],
            mg=[("202710", UNO, 10, 1), ("202710", solo_margen, 30, 1)])
    t = armar_paso1(e, {}, C28)
    assert t["datos"].clave.tolist() == [k(UNO)] and datos(t).loc[k(UNO), "v2025"] == 30
    assert datos(t).loc[k(UNO), "mn_fin"] == 20 and t["me"].clave.tolist() == [k(UNO)]


def test_lanzamiento_con_pm_y_sin_venta_es_una_fila():
    t = armar_paso1(ext(m=[("202801", DOS, "10", 50)]), {"dic_rubros": DIC}, C28)
    f = datos(t).loc[k(DOS)]
    assert (f.estado, f.pm_2026, f.est_2026, f.orden, f.id_rubro) == ("lanzamiento", 50, 0, 2, 2)


def test_solo_pm_con_el_nombre_de_otro_se_avisa_y_no_se_une():
    gemelo = ("LINEA A", "OTRA", "RUBRO-UNO")
    t = armar_paso1(ext(m=[("202801", gemelo, "10", 50)]), {}, C28)
    assert datos(t).loc[k(gemelo), "pm_2026"] == 50
    a = avisos(t, "posible_equivalencia")
    assert a.clave.tolist() == [k(gemelo)] and a.kg.tolist() == [50] and k(UNO) in a.detalle.iloc[0]


# --- PM de Excel ---

def test_el_pm_de_excel_manda():
    m = [(p, r, "10", 1000) for p in meses(2027, 9, 12) + ["202801"] for r in (UNO, DOS)] + [("202711", UNO, "50", 8)]
    refs = {"dic_rubros": DIC, "pm_excel": pm(("MI", 1, "como sea", "202711", 5), ("MI", None, " rubro  DOS ", 202711, "7.5"),
                                              ("MI", 1, "como sea", "202712", 6))}
    t = armar_paso1(ext(m=m), refs, C28)
    d = datos(t)
    assert d.loc[k(UNO), "est_2026"] == 1011 and d.loc[k(DOS), "est_2026"] == 7.5
    # enero no vino en el Excel: queda sin PM, como hoy, y se avisa cuánto traía BigQuery
    assert d.loc[k(UNO), "pm_2027_parcial"] == 0 and d.loc[k(UNO), "pm_2026"] == 11
    a = avisos(t, "pm_excel_mes_ausente")
    assert a.clave.tolist() == ["202801"] and a.kg.tolist() == [2000]
    assert t["me"].set_index("clave").loc[k(UNO), "pm_2026"] == 8         # el Excel no trajo ME: sigue BigQuery
    s = t["serie"].set_index(["clave", "periodo"]).pm
    assert s[(k(UNO), "202709")] == 1000 and s[(k(UNO), "202711")] == 5   # los meses cerrados no se tocan


def test_pm_de_excel_externo():
    refs = {"dic_rubros": DIC, "pm_excel": pm(("ME", 1, "RUBRO UNO", "202711", 5))}
    t = armar_paso1(ext(m=[("202711", UNO, "10", 9), ("202711", UNO, "50", 8)]), refs, C28)
    assert t["me"].pm_2026.tolist() == [5] and datos(t).loc[k(UNO), "pm_2026"] == 9


def test_pm_de_excel_sin_pareja_se_avisa():
    refs = {"dic_rubros": DIC, "pm_excel": pm(("MI", 77, "NADIE", "202711", 5), ("MI", 77, "NADIE", "202712", 6),
                                              ("MI", None, "CERO", "202711", 0))}
    t = armar_paso1(ext(), refs, C28)
    a = avisos(t, "pm_excel_sin_rubro")
    assert a.clave.tolist() == ["NADIE"] and a.kg.tolist() == [11]


def test_pm_de_excel_de_un_rubro_que_solo_esta_en_el_diccionario_crea_la_fila():
    t = armar_paso1(ext(), {"dic_rubros": DIC, "pm_excel": pm(("MI", 2, "X", "202801", 50))}, C28)
    assert datos(t).loc[k(DOS), "estado"] == "lanzamiento" and avisos(t, "pm_excel_sin_rubro").empty
    t = armar_paso1(ext(), {"dic_rubros": DIC, "pm_excel": pm(("MI", 2, "X", "202801", 0))}, C28)
    assert k(DOS) not in datos(t).index                                   # sin kilos no hace falta


def test_pm_de_excel_con_un_id_de_dos_rubros_va_al_del_nombre():
    e = ext([("202705", UNO, "10", 10, 0), ("202705", DOS, "10", 10, 0)])
    refs = {"dic_rubros": dicc((*UNO, 1, "", 1), (*DOS, 1, "", 2)), "pm_excel": pm(("MI", 1, "RUBRO DOS", "202711", 5))}
    t = armar_paso1(e, refs, C28)
    assert datos(t).pm_2026.to_dict() == {k(UNO): 0, k(DOS): 5}
    assert avisos(t, "pm_excel_id_repetido").clave.tolist() == [k(DOS)]


@pytest.mark.parametrize("fila", [
    ("MI", 1, "X", "2027-11", 5), ("MI", 1, "X", "202713", 5), ("XX", 1, "X", "202711", 5),
    ("MI", 1, "X", "202711", "1.234,5"), ("MI", None, "", "202711", 5),
])
def test_pm_de_excel_mal_cargado_dice_la_fila(fila):
    with pytest.raises(ErrorReferencia, match="pm_excel, fila 2"):
        armar_paso1(ext(), {"pm_excel": pm(("MI", 1, "X", "202711", 5), fila)}, C28)


# --- avisos ---

def test_rubro_sin_diccionario_queda_y_se_avisa():
    e = ext([("202705", UNO, "10", 10, 0), ("202705", DOS, "10", 30, 0)])
    t = armar_paso1(e, {"dic_rubros": DIC[:1]}, C28)
    a = avisos(t, "sin_diccionario")
    assert a.clave.tolist() == [k(DOS)] and a.kg.tolist() == [30]
    assert datos(t).loc[k(DOS), "est_2026"] == 30 and datos(t).loc[k(DOS), "nombre_sac"] == "RUBRO DOS"


def test_diccionario_vacio_usa_bigquery_y_avisa_una_vez():
    e = ext([("202705", DOS, "10", 10, 0), ("202705", UNO, "10", 30, 0)])
    e["ventas"]["id_rubro"] = pd.array([20, 10], dtype="Int64")
    t = armar_paso1(e, {}, C28)
    assert t["datos"][["rubro", "id_rubro", "orden"]].values.tolist() == [["RUBRO UNO", 10, 1], ["RUBRO DOS", 20, 2]]
    assert len(avisos(t, "dic_vacio")) == 1 and avisos(t, "sin_diccionario").empty


def test_avisos_de_margen_y_cierre():
    otro = ("LINEA Z", "S", "NO ES FILA")
    e = ext([("202705", UNO, "10", 10, 0), ("202709", UNO, "10", 5, 0)], mg=[("202709", otro, 8, 4)])
    t = armar_paso1(e, {}, C28)
    assert avisos(t, "activo_sin_margen")[["clave", "kg"]].values.tolist() == [[k(UNO), 15]]
    assert avisos(t, "margen_sin_rubro")[["clave", "kg"]].values.tolist() == [[k(otro), 4]]
    assert "202709" in avisos(t, "cierre_distinto").detalle.iloc[0]


def test_venta_posterior_al_cierre_dice_cuanto_queda_afuera():
    e = ext([("202710", UNO, "10", 10, 0), ("202711", UNO, "10", 5, 0)])
    assert avisos(armar_paso1(e, {}, C28), "cierre_distinto").kg.tolist() == [5]


SIN = ("SIN JERARQUIA",) * 3


def test_sin_jerarquia_se_avisa_por_mercado_venta_y_pm():
    v = [("202705", UNO, "10", 10, 0), ("202705", SIN, "10", 4, 0), ("202605", SIN, "10", 9, 0), ("202705", SIN, "50", 70, 0)]
    m = [("202711", SIN, "10", 800), ("202801", SIN, "50", 30), ("202705", SIN, "10", 5)]      # mayo ya cerró
    a = avisos(armar_paso1(ext(v, m), {}, C28), "sin_jerarquia")
    assert dict(zip(a.detalle.str.split(":").str[0], a.kg)) == {
        "Venta interna de 2026": 9, "Venta interna de 2027": 4, "Venta externa de 2027": 70,
        "PM interno de 2027": 800, "PM externo de 2028": 30}
    assert set(a.clave) == {"SIN JERARQUIA"}


def test_sin_jerarquia_no_cuenta_el_pm_que_reemplaza_el_excel():
    refs = {"dic_rubros": DIC, "pm_excel": pm(("MI", 1, "X", "202711", 5))}
    a = avisos(armar_paso1(ext(m=[("202711", SIN, "10", 800), ("202711", SIN, "50", 30)]), refs, C28), "sin_jerarquia")
    assert a.kg.tolist() == [30]


# --- corte ---

def test_el_mes_abierto_es_uno_solo_para_los_dos_mercados():
    v = [("202710", UNO, "10", 100, 0), ("202711", UNO, "10", 30, 40), ("202710", UNO, "50", 10, 0), ("202711", UNO, "50", 300, 0)]
    t = armar_paso1(ext(v), {}, C28)
    assert t["me"].real_2026_ytd.tolist() == [10]
    assert avisos(t, "mes_abierto_afuera")[["clave", "kg"]].values.tolist() == [["202711", 70], ["202711", 300]]
    t = armar_paso1(ext(v), {}, C28, incluir_mes_abierto=True)
    assert t["datos"].real_2026_ytd.tolist() == [170] and t["me"].real_2026_ytd.tolist() == [310]
    assert avisos(t, "mes_abierto_afuera").empty


def test_con_proyeccion_solo_afuera_tambien_entra_en_los_dos():
    v = [("202710", UNO, "10", 100, 0), ("202711", UNO, "10", 30, 0), ("202711", UNO, "50", 3, 4)]
    t = armar_paso1(ext(v), {}, C28, incluir_mes_abierto=True)
    assert t["datos"].real_2026_ytd.tolist() == [130] and t["me"].real_2026_ytd.tolist() == [7]
    assert dict(t["listas"].values)["mes_abierto"] == "202711"


@pytest.mark.parametrize("incluir", [True, False])
def test_todo_lo_posterior_al_corte_se_avisa(incluir):
    v = [("202709", UNO, "10", 100, 0), ("202710", UNO, "50", 8, 0), ("202711", DOS, "10", 30, 5)]
    t = armar_paso1(ext(v), {}, Ciclo(2028, "202709"), incluir_mes_abierto=incluir)       # octubre no tiene proyección
    a = t["avisos"]
    assert a[a.tipo.isin(["mes_abierto_afuera", "venta_posterior"])][["tipo", "clave", "kg"]].values.tolist() == [
        ["venta_posterior", "202711", 35], ["mes_abierto_afuera", "202710", 8]]
    assert k(DOS) in datos(t).index


def test_cierre_de_diciembre_cuenta_la_venta_de_enero():
    t = armar_paso1(ext([("202712", UNO, "10", 100, 0), ("202801", UNO, "10", 25, 0)]), {}, Ciclo(2028, "202712"))
    assert avisos(t, "cierre_distinto").kg.tolist() == [25] and avisos(t, "venta_posterior").kg.tolist() == [25]
    assert datos(t).loc[k(UNO), "est_2026"] == 100
    t = armar_paso1(ext([("202712", UNO, "10", 100, 0), ("202801", UNO, "10", 25, 60)]), {}, Ciclo(2028, "202712"))
    assert avisos(t, "cierre_distinto").empty and avisos(t, "venta_posterior").kg.tolist() == [85]


# --- equivalencias y perímetro ---

def test_equivalencia_desde_una_linea_excluida_dice_que_esta_excluida():
    afuera = ("MAQUINAS HORECA", "X", "MAQUINA")
    e = ext([("202705", UNO, "10", 10, 0), ("202705", afuera, "10", 6, 0)], [("202711", afuera, "50", 2)])
    refs = {"equivalencias": equiv(("rubro", k(afuera), k(UNO)), ("prefijo", "VARIOS|VAJILLA", "LINEA A|SUB A"))}
    t = armar_paso1(e, refs, C28)
    a = avisos(t, "equivalencia_excluida")
    assert a[["clave", "kg"]].values.tolist() == [[k(afuera), 6], [k(afuera), 2], ["VARIOS|VAJILLA", 0]]
    assert avisos(t, "equivalencia_sin_uso").empty and datos(t).loc[k(UNO), "est_2026"] == 10


def test_equivalencia_hacia_una_linea_excluida_sale_del_objetivo_y_se_avisa():
    e = ext([("202705", UNO, "10", 10, 0), ("202705", DOS, "10", 30, 0), ("202705", DOS, "50", 3, 0)], [("202711", DOS, "10", 7)])
    refs = {"dic_rubros": DIC, "equivalencias": equiv(("rubro", k(DOS), "VARIOS|VAJILLA|RUBRO DOS"))}
    t = armar_paso1(e, refs, C28)
    assert t["datos"].clave.tolist() == [k(UNO)] and t["me"].empty
    assert avisos(t, "equivalencia_sin_destino").empty
    a = avisos(t, "equivalencia_a_excluida")
    assert set(a.clave) == {k(DOS)} and sorted(a.kg) == [3, 7, 30] and "VARIOS|VAJILLA|RUBRO DOS" in a.detalle.iloc[0]


def equivalencias_avisadas(t):
    a = t["avisos"][t["avisos"].tipo.str.startswith("equivalencia")]
    return [(f.tipo, f.clave, f.detalle.split(":")[0], f.kg) for f in a.itertuples()]


def test_prefijo_de_linea_que_cae_en_una_sublinea_excluida():
    e = ext([("202705", UNO, "10", 10, 0), ("202705", ("LX", "VAJILLA", "T"), "10", 777, 0), ("202705", ("LX", "VAJILLA", "T"), "50", 8, 0)],
            [("202711", ("LX", "VAJILLA", "T"), "10", 55)])
    t = armar_paso1(e, {"equivalencias": equiv(("prefijo", "LX", "VARIOS"))}, C28)
    assert t["datos"].clave.tolist() == [k(UNO)] and t["me"].empty
    assert sorted(equivalencias_avisadas(t)) == [
        ("equivalencia_a_excluida", "LX", "PM interno de 2027", 55),
        ("equivalencia_a_excluida", "LX", "Venta externa de 2027", 8),
        ("equivalencia_a_excluida", "LX", "Venta interna de 2027", 777)]
    assert "VARIOS|VAJILLA|T" in avisos(t, "equivalencia_a_excluida").detalle.iloc[0]


def test_prefijo_que_cae_solo_en_parte_en_una_excluida():
    e = ext([("202705", ("LX", "OTRA", "Z"), "10", 10, 0), ("202705", ("LX", "VAJILLA", "T"), "10", 777, 0)])
    t = armar_paso1(e, {"equivalencias": equiv(("prefijo", "LX", "VARIOS"))}, C28)
    assert datos(t).est_2026.to_dict() == {"VARIOS|OTRA|Z": 10}
    assert sorted(equivalencias_avisadas(t)) == [                      # la línea nueva tampoco se conoce, y eso también es cierto
        ("equivalencia_a_excluida", "LX", "Venta interna de 2027", 777),
        ("equivalencia_sin_destino", "VARIOS", "LX pasa a una clave que no está en los datos ni en el diccionario", 0)]


def test_cadena_que_termina_en_una_excluida_se_carga_a_la_ultima_regla():
    e = ext([("202705", UNO, "10", 10, 0), ("202705", ("L", "A", "R"), "10", 777, 0)], [("202711", ("L", "A", "R"), "50", 55)])
    refs = {"equivalencias": equiv(("prefijo", "L|A", "L|B"), ("rubro", "L|B|R", "VARIOS|VAJILLA|R"))}
    t = armar_paso1(e, refs, C28)
    assert t["datos"].clave.tolist() == [k(UNO)] and t["me"].empty
    assert sorted(equivalencias_avisadas(t)) == [
        ("equivalencia_a_excluida", "L|B|R", "PM externo de 2027", 55),
        ("equivalencia_a_excluida", "L|B|R", "Venta interna de 2027", 777)]


def test_regla_que_solo_se_usa_dentro_de_una_cadena_no_figura_sin_uso():
    e = ext([("202705", ("L", "A", "R"), "10", 7, 0), ("202705", ("L", "C", "R"), "10", 3, 0)])
    t = armar_paso1(e, {"equivalencias": equiv(("prefijo", "L|A", "L|B"), ("prefijo", "L|B", "L|C"))}, C28)
    assert datos(t).est_2026.to_dict() == {"L|C|R": 10} and equivalencias_avisadas(t) == []


def test_prefijo_de_linea_con_una_sublinea_excluida_en_el_origen():
    e = ext([("202705", ("VARIOS", "OTRA", "Z"), "10", 10, 0), ("202705", ("VARIOS", "VAJILLA", "T"), "10", 6, 0), ("202705", ("LX", "S", "R"), "10", 1, 0)])
    t = armar_paso1(e, {"equivalencias": equiv(("prefijo", "VARIOS", "LX"))}, C28)
    assert datos(t).est_2026.to_dict() == {"LX|OTRA|Z": 10, "LX|S|R": 1}
    assert equivalencias_avisadas(t) == [("equivalencia_excluida", "VARIOS", "Venta interna de 2027", 6)]


def test_lo_proyectado_en_meses_cerrados_se_avisa_y_no_suma():
    v = [("202709", UNO, "10", 100, 4), ("202710", UNO, "10", 100, 5), ("202710", UNO, "50", 10, 7), ("202711", UNO, "10", 1, 2)]
    t = armar_paso1(ext(v), {}, C28, incluir_mes_abierto=True)
    a = avisos(t, "proyeccion_cerrada")
    assert [(f.clave, f.detalle.split(":")[0], f.kg) for f in a.itertuples()] == [
        ("202710", "Venta interna", 9), ("202710", "Venta externa", 7)]
    assert "202709, 202710" in a.detalle.iloc[0]
    assert t["datos"].real_2026_ytd.tolist() == [203] and t["me"].real_2026_ytd.tolist() == [10]


# --- PM de Excel con ID compartidos o renombrados ---

@pytest.mark.parametrize("nombre", ["RUBRO DOS", "OTRO"])
def test_pm_de_excel_de_un_rubro_renombrado_va_al_actual(nombre):
    refs = {"dic_rubros": DIC, "equivalencias": equiv(("rubro", k(DOS), k(UNO))), "pm_excel": pm(("MI", 2, nombre, "202711", 500))}
    t = armar_paso1(ext(), refs, C28)
    assert datos(t).est_2026.to_dict() == {k(UNO): 1500} and datos(t).loc[k(UNO), "id_rubro"] == 1
    # y con historia propia en la clave vieja
    t = armar_paso1(ext([("202705", UNO, "10", 10, 0), ("202605", DOS, "10", 40, 0)]), refs, C28)
    assert datos(t)[["v2025", "est_2026"]].T.to_dict() == {k(UNO): {"v2025": 40, "est_2026": 510}}


ANTIGUO, ZETA = ("LINEA A", "SUB A", "ANTIGUO"), ("LINEA A", "SUB A", "ZETA")


def con_ids(v, ids):
    e = ext(v)
    e["ventas"]["id_rubro"] = pd.array(ids, dtype="Int64")
    return e


@pytest.mark.parametrize("nombre, dic, gana", [
    ("UNO LARGO", dicc((*UNO, 1, "OTRO NOMBRE", 1)), UNO),         # el ID de UNO sale del diccionario
    ("ANTIGUO", dicc((*UNO, 1, "OTRO NOMBRE", 1)), ANTIGUO),       # el nombre exacto manda
    ("uno  largo", dicc((*ANTIGUO, None, "UNO LARGO", 1)), ANTIGUO),   # también el nombre SAC
    ("NADA", None, UNO),                                             # sin diccionario, el que vende este año
])
def test_pm_de_excel_con_id_compartido(nombre, dic, gana):
    e = con_ids([("202205", ANTIGUO, "10", 5, 0), ("202705", UNO, "10", 10, 0)], [1, 1])
    t = armar_paso1(e, {"dic_rubros": dic, "pm_excel": pm(("MI", 1, nombre, "202711", 500), ("MI", 1, nombre, "202712", 20))}, C28)
    assert datos(t).pm_2026.to_dict() == {k(r): 520 if r == gana else 0 for r in (UNO, ANTIGUO)}
    a = avisos(t, "pm_excel_id_repetido")
    assert a[["clave", "kg"]].values.tolist() == [[k(gana), 520]]


def test_pm_de_excel_un_lanzamiento_del_diccionario_gana_al_discontinuado_con_su_id():
    e = con_ids([("202205", ANTIGUO, "10", 5, 0), ("202705", UNO, "10", 10, 0)], [2, 1])
    t = armar_paso1(e, {"dic_rubros": DIC, "pm_excel": pm(("MI", 2, "X", "202801", 50))}, C28)
    assert datos(t).pm_2026.to_dict() == {k(UNO): 0, k(DOS): 50, k(ANTIGUO): 0}


# --- conservación ---

@pytest.mark.parametrize("con_excel", [False, True])
@pytest.mark.parametrize("incluir", [False, True])
def test_no_se_pierden_kilos(incluir, con_excel):
    """extracción = filas + avisos + perímetro, por mercado, en venta y PM."""
    gemelo, viejo, lanza = ("LINEA A", "OTRA", "RUBRO-UNO"), ("LINEA B", "S", "VIEJO"), ("LINEA B", "S", "LANZA")
    vajilla, a_vajilla, solo_me = ("VARIOS", "VAJILLA", "TAZA"), ("LINEA B", "S", "SE VA"), ("LINEA B", "S", "EXPO")
    se_apaga = ("LINEA B", "S", "SE APAGA")                     # vende hasta el cierre y nada en el mes abierto
    por_prefijo, en_cadena = ("LINEA C", "VIEJA", "P"), ("LINEA C", "ANTES", "Q")
    lx_adentro, lx_afuera, ly_afuera = ("LX", "OTRA", "Z"), ("LX", "VAJILLA", "T"), ("LY", "A", "R")
    todos = [UNO, DOS, gemelo, viejo, lanza, vajilla, a_vajilla, solo_me, SIN, se_apaga, por_prefijo, en_cadena,
             lx_adentro, lx_afuera, ly_afuera]
    filas_v, filas_m, n = [], [], 0
    for c in ("10", "50"):
        for p in [*meses(2019)[:2], "202205", *meses(2026, 10), *meses(2027, 1, 12)]:
            for r in todos:
                if r == lanza or (r == solo_me and c == "10") or (r in (gemelo, viejo) and p >= "202701") or (
                        r == se_apaga and p > C28.per_cierre):
                    continue
                n += 1
                filas_v.append((p, r, c, 1000 + n, 7 * n % 50 if p in ("202709", "202711") else 0))
        for p in meses(2027) + meses(2028):
            for r in todos:
                n += 1
                filas_m.append((p, r, c, 100 + n))
    e = ext(filas_v, filas_m)
    e["ventas"]["id_rubro"] = pd.array([1 if f[1] in (UNO, viejo) else None for f in filas_v], dtype="Int64")
    refs = {"dic_rubros": DIC, "equivalencias": equiv(
        ("rubro", k(viejo), k(DOS)), ("rubro", k(a_vajilla), k(vajilla)), ("prefijo", "LINEA C|VIEJA", "LINEA C|NUEVA"),
        ("prefijo", "LINEA C|ANTES", "LINEA C|VIEJA"), ("prefijo", "LX", "VARIOS"),
        ("prefijo", "LY|A", "LY|B"), ("rubro", "LY|B|R", "VARIOS|VAJILLA|R"))}
    if con_excel:
        refs["pm_excel"] = pm(*((c, i, nom, p, 10 * i + j) for c in ("MI", "ME") for j, p in enumerate(C28.meses_pm[:9])
                                for i, nom in ((1, "UNO"), (2, "DOS"), (9, "NADIE"))))
    t = armar_paso1(e, refs, C28, incluir_mes_abierto=incluir)
    av, dentro = t["avisos"], {r: r not in (vajilla, a_vajilla, SIN, lx_afuera, ly_afuera) for r in todos}
    claves = lambda d: [dentro[r] for r in d[["linea", "sublinea", "rubro"]].itertuples(index=False, name=None)]
    assert {"LINEA C|NUEVA|P", "LINEA C|NUEVA|Q", "VARIOS|OTRA|Z", k(se_apaga)} <= set(t["datos"].clave) & set(t["me"].clave)
    for c, tabla, venta, plan in (("10", t["datos"], "Venta interna", "PM interno"), ("50", t["me"], "Venta externa", "PM externo")):
        v, m = e["ventas"][e["ventas"].canal == c], e["metas"][e["metas"].canal == c]
        a = av[av.detalle.str.startswith((venta, plan))]

        # lo que excluye el perímetro sin ser elección documentada, en avisos y por año
        for df, que, desde in ((v.assign(kg=v.kilos + v.kilos_proy), venta, "000000"), (m.assign(kg=m.kilos_pm), plan, C28.per_cierre)):
            for tipo, regla, r in (("sin_jerarquia", "SIN JERARQUIA", SIN), ("equivalencia_a_excluida", k(a_vajilla), a_vajilla),
                                   ("equivalencia_a_excluida", "LX", lx_afuera), ("equivalencia_a_excluida", "LY|B|R", ly_afuera)):
                x = df[(df.linea == r[0]) & (df.rubro == r[2]) & (df.periodo > desde)]
                esperado = {} if con_excel and que == plan else x.groupby(x.periodo.str[:4]).kg.sum().to_dict()
                b = a[(a.tipo == tipo) & (a.clave == regla) & a.detalle.str.startswith(que)]
                assert dict(zip(b.detalle.str.extract(r" de (\d{4})")[0], b.kg)) == esperado, (tipo, regla, que)

        # venta: historia por año, y el año en curso partido en el corte
        v = v[claves(v)]
        v = v.assign(kg=v.kilos + v.kilos_proy)
        por_anio = v.groupby(v.periodo.str[:4]).kilos.sum()
        assert [tabla[x].sum() for x in ("v2018", "v2021", "v2025")] == [por_anio["2019"], por_anio["2022"], por_anio["2026"]]
        adentro = "202711" if incluir else "202710"
        cerrado = v.periodo <= C28.per_cierre
        proy = av[(av.tipo == "proyeccion_cerrada") & av.detalle.str.startswith(venta)]
        assert proy.kg.tolist() == [v[cerrado].kilos_proy.sum()] and proy.kg.iloc[0] > 0
        v = v.assign(kg=v.kg.where(~cerrado, v.kilos))
        en_curso = v[v.periodo >= "202701"].groupby("periodo").kg.sum()
        assert tabla.real_2026_ytd.sum() == en_curso[:adentro].sum()
        afuera = av[av.tipo.isin(["mes_abierto_afuera", "venta_posterior"]) & av.detalle.str.startswith(venta)]
        assert dict(zip(afuera.clave, afuera.kg)) == en_curso[en_curso.index > adentro].to_dict()

        # PM: lo que se usa es lo de BigQuery, o lo del Excel menos lo que no tuvo rubro
        m = m[claves(m)].rename(columns={"kilos_pm": "kg"})
        if con_excel:
            x = refs["pm_excel"][refs["pm_excel"].mercado == ("MI" if c == "10" else "ME")]
            sin_rubro = av[(av.tipo == "pm_excel_sin_rubro") & av.detalle.str.startswith(plan)]
            assert sin_rubro.kg.tolist() == [x[x.id_rubro == 9].kilos_pm.sum()]
            ausentes = av[(av.tipo == "pm_excel_mes_ausente") & av.detalle.str.startswith(plan)]
            assert dict(zip(ausentes.clave, ausentes.kg)) == m[m.periodo > "202807"].groupby("periodo").kg.sum().to_dict()
            m = x[x.id_rubro != 9].rename(columns={"kilos_pm": "kg"})
        pm_mes = m.groupby("periodo").kg.sum()
        assert tabla.pm_2026.sum() == pm_mes[C28.meses_pm[0]:C28.meses_pm[-1]].sum()
        assert tabla.pm_2026_resto.sum() == pm_mes["202712" if incluir else "202711":"202712"].sum()
        assert tabla.pm_2027_parcial.sum() == pm_mes["202801":].sum()
        assert tabla.est_2026.sum() == tabla.real_2026_ytd.sum() + tabla.pm_2026_resto.sum()
        if c == "10":                                               # el interno también se guarda mes a mes
            s = t["serie"].groupby("periodo")[["real", "pm"]].sum()
            assert s.real[s.real != 0].to_dict() == v.groupby("periodo").kilos.sum()["202201":].to_dict()
            assert s.pm[s.index > C28.per_cierre].loc[lambda x: x != 0].to_dict() == pm_mes[pm_mes.index > C28.per_cierre].to_dict()


# --- listas y partes ---

def test_listas(ext_min):
    ext_min["ventas"].attrs["fecha_extraccion"] = "2026-10-06T15:30:00"
    l = armar_paso1(ext_min, {}, Ciclo(2027, "202609"), generado="2026-10-06T16:00:00",
                    incluir_mes_abierto=True)["listas"]
    v = dict(l.values)
    assert all(isinstance(x, str) for x in l.valor)
    assert v["incluir_mes_abierto"] == "si" and v["ciclo"] == "2027" and v["per_cierre"] == "202609" and v["mes_abierto"] == "202610"
    assert v["mes_mn_ini"] == "202606" and v["mes_mn_fin"] == "202609"
    assert v["fecha_ventas"] == "2026-10-06T15:30:00" and v["fecha_metas"] == "" and v["generado"] == "2026-10-06T16:00:00"
    assert v["bases"] == v["bases_texto"] == "2026 estimado|PM 2026|Venta 2025" and v["modos"] == "%|kg"
    assert v["est_texto"] == "Real ene–sep + oct proyectado + PM nov–dic" and v["pm12_texto"] == "oct 2026 – sep 2027"


@pytest.mark.parametrize("cierre, texto", [
    ("202612", "PM ene–dic"), ("202701", "Real ene + PM feb–dic"), ("202710", "Real ene–oct + PM nov–dic"),
    ("202711", "Real ene–nov + PM dic"), ("202712", "Real ene–dic")])
def test_textos_del_ciclo_2028(cierre, texto):
    v = dict(armar_paso1(ext(), {}, Ciclo(2028, cierre))["listas"].values)
    assert v["est_texto"] == texto and v["mes_abierto"] == ""
    assert v["bases"] == "2026 estimado|PM 2026|Venta 2025"          # identificadores: no cambian
    assert v["bases_texto"] == "2027 estimado|PM 2027|Venta 2026"


def test_mes_abierto_afuera_o_adentro():
    """Por defecto: real hasta el cierre + PM de los meses que siguen, igual en interno y externo."""
    m = [(p, UNO, c, kg) for p in ("202711", "202712") for c, kg in (("10", 7), ("50", 2))]
    v = [("202710", UNO, "10", 100, 0), ("202711", UNO, "10", 30, 40), ("202710", UNO, "50", 10, 0), ("202711", UNO, "50", 3, 4)]
    cols = ["real_2026_ytd", "pm_2026_resto", "est_2026", "pm_2026"]

    def armar(**opcion):
        t = armar_paso1(ext(v, m), {}, C28, **opcion)
        return t, t["datos"][cols].values.tolist(), t["me"][cols].values.tolist(), dict(t["listas"].values)

    t, mi, me, listas = armar()
    assert mi == [[100, 14, 114, 14]] and me == [[10, 4, 14, 4]]
    assert listas["incluir_mes_abierto"] == "no" and listas["mes_abierto"] == ""
    assert listas["est_texto"] == "Real ene–oct + PM nov–dic"
    a = avisos(t, "mes_abierto_afuera")
    assert a[["clave", "kg"]].values.tolist() == [["202711", 70], ["202711", 7]]
    assert "interna" in a.detalle.iloc[0] and "externa" in a.detalle.iloc[1]

    t, mi, me, listas = armar(incluir_mes_abierto=True)
    assert mi == [[170, 7, 177, 14]] and me == [[17, 2, 19, 4]]
    assert listas["incluir_mes_abierto"] == "si" and listas["mes_abierto"] == "202711"
    assert avisos(t, "mes_abierto_afuera").empty


def test_rubro_que_recien_vende_en_el_mes_abierto_sigue_siendo_fila():
    t = armar_paso1(ext([("202710", UNO, "10", 100, 0), ("202711", DOS, "10", 30, 40)]), {}, C28)
    assert datos(t).loc[k(DOS), ["est_2026", "estado"]].tolist() == [0, "disc"]
    assert avisos(t, "mes_abierto_afuera").kg.tolist() == [70]


def test_sin_proyeccion_no_hay_aviso_de_mes_abierto():
    for opcion in (True, False):
        t = armar_paso1(ext(), {}, C28, incluir_mes_abierto=opcion)
        assert avisos(t, "mes_abierto_afuera").empty and dict(t["listas"].values)["mes_abierto"] == ""


def test_partes(ext_min, ciclo):
    ext_min["ventas"]["linea"] = "TÉS"
    t = armar_paso1(ext_min, {}, ciclo, generado="x")
    p = partes_paso1(t)
    assert tuple(p) == PARTES == ("datos", "serie", "margen", "anual", "listas", "me", "avisos", "equivalencias")

    def no(x):
        raise AssertionError(x)
    filas = {n: json.loads(j, parse_constant=no) for n, j in p.items()}
    a = next(f for f in filas["datos"] if f["clave"] == "TÉS|TES COMUNES|A")
    assert list(a) == COLS_DATOS and a["est_2026"] == 18000 and a["id_rubro"] is None and a["orden"] == 3
    assert "TÉS" in p["datos"] and filas["anual"][0]["anio"] == 2021 and {type(f["periodo"]) for f in filas["serie"]} == {str}


def test_partes_no_dejan_infinitos():
    t = {n: pd.DataFrame() for n in PARTES} | {"datos": pd.DataFrame({"x": [float("inf"), float("nan")], "f": [pd.NaT, 1]})}
    assert partes_paso1(t)["datos"] == '[{"x":null,"f":null},{"x":null,"f":1}]' and partes_paso1(t)["me"] == "[]"


def test_el_orden_de_las_filas_de_bigquery_no_cambia_nada(ext_min, ciclo):
    mezclado = {n: d.sample(frac=1, random_state=3) for n, d in ext_min.items()}
    a, b = (partes_paso1(armar_paso1(e, {}, ciclo, generado="x")) for e in (ext_min, mezclado))
    assert a == b


def test_no_modifica_la_extraccion(ext_min, ciclo):
    antes = {n: d.copy() for n, d in ext_min.items()}
    armar_paso1(ext_min, {}, ciclo)
    for n in antes:
        pd.testing.assert_frame_equal(antes[n], ext_min[n])


def test_falta_una_columna(ext_min, ciclo):
    ext_min["metas"] = ext_min["metas"].drop(columns="canal")
    with pytest.raises(ValueError, match="metas.*canal"):
        armar_paso1(ext_min, {}, ciclo)


def test_la_parte_equivalencias_dice_todo_lo_que_se_unio():
    """Con esas reglas la app muda la carga: tienen que llevar cada clave adonde fue su venta."""
    vieja, mudada = ("LINEA V", "SUB V", "RUBRO X."), ("LINEA A", "SUB V", "RUBRO X.")
    actual = ("LINEA A", "SUB N", "RUBRO X")
    solo_externo = ("LINEA A", "SUB E", "RUBRO-X")
    solo_margen = ("LINEA A", "SUB M", "RUBRO  X")
    e = ext([("202605", vieja, "10", 40, 0), ("202705", actual, "10", 60, 0), ("202705", UNO, "10", 9, 0), ("202705", solo_externo, "50", 5, 0)],
            [("202711", vieja, "10", 7)], [("202710", solo_margen, 50, 10)])
    reglas = equiv(("rubro", "LINEA Z|S|R", "LINEA Z|S|R2"), ("prefijo", " LINEA V ", "LINEA A"))
    t = armar_paso1(e, {"equivalencias": reglas}, C28)
    parte = t["equivalencias"]
    assert parte.values.tolist() == [
        ["prefijo", "LINEA V", "LINEA A"],
        ["rubro", k(solo_externo), k(actual)], ["rubro", k(solo_margen), k(actual)], ["rubro", k(mudada), k(actual)],
        ["rubro", "LINEA Z|S|R", "LINEA Z|S|R2"]]
    final = Equivalencias.leer(parte)
    assert {final.destino(c) for c in (vieja, mudada, solo_externo, solo_margen, actual)} == {actual}
    assert final.destino(UNO) == UNO and k(vieja) not in set(t["datos"].clave)
    # el orden de la referencia y de los datos no cambia la parte
    otra = armar_paso1({n: d.iloc[::-1] for n, d in e.items()}, {"equivalencias": reglas.iloc[::-1]}, C28)
    assert otra["equivalencias"].equals(parte)
    assert json.loads(partes_paso1(t)["equivalencias"])[0] == {"tipo": "prefijo", "desde": "LINEA V", "hasta": "LINEA A"}


def test_sin_uniones_la_parte_equivalencias_va_vacia():
    t = armar_paso1(ext(), {}, C28)
    assert t["equivalencias"].empty and partes_paso1(t)["equivalencias"] == "[]"
