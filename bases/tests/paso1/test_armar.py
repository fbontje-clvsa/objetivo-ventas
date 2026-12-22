"""El armado completo: parches que antes se corrían a mano, PM de Excel, avisos y partes."""

import json

import pandas as pd
import pytest

from ovbases.ciclo import Ciclo
from ovbases.paso1.armar import PARTES, armar_paso1, partes_paso1
from ovbases.paso1.config import COLS_ANUAL, COLS_AVISOS, COLS_DATOS, COLS_LISTAS, COLS_MARGEN, COLS_ME, COLS_SERIE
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
        "me": COLS_ME, "avisos": COLS_AVISOS}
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


def test_venta_sin_jerarquia_se_avisa():
    e = ext([("202705", UNO, "10", 10, 0), ("202705", ("SIN JERARQUIA",) * 3, "10", 4, 0)])
    assert avisos(armar_paso1(e, {}, C28), "sin_jerarquia").kg.tolist() == [4]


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
    assert "interno" in a.detalle.iloc[0] and "externo" in a.detalle.iloc[1]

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
    assert tuple(p) == PARTES == ("datos", "serie", "margen", "anual", "listas", "me", "avisos")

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
