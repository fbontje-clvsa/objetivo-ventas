import pandas as pd
import pytest

from ovbases.paso1.avisos import Avisos
from ovbases.paso1.diccionario import Diccionario, ids_bigquery, ordenar
from ovbases.paso1.equivalencias import Equivalencias
from ovbases.referencias import ErrorReferencia

COLS = ["linea", "sublinea", "rubro", "id_rubro", "nombre_sac", "orden"]
SIN = Equivalencias.leer(None)


def dic(*filas, avisos=None, equiv=SIN):
    return Diccionario.leer(pd.DataFrame(filas, columns=COLS), equiv, avisos or Avisos())


def test_id_nombre_y_orden():
    d = dic(("TES", "COMUNES", "TE CORTADO", "3001", "TE CORTADO LARGO", 5))
    f = d.buscar(("TES", "COMUNES", "TE CORTADO"))
    assert (f.id_rubro, f.nombre_sac, f.orden) == (3001, "TE CORTADO LARGO", 5)


def test_duplicado_usa_el_menor_id_y_avisa():
    av = Avisos()
    d = dic(("TES", "COMUNES", "TE", 9, "NUEVE", 1), ("TES", "COMUNES", "TE", 4, "CUATRO", 2), avisos=av)
    assert d.buscar(("TES", "COMUNES", "TE")).id_rubro == 4
    assert av.tabla().tipo.tolist() == ["dic_duplicado"]


def test_por_nombre_solo_si_es_unico():
    d = dic(("TES", "VIEJA", "TE UNICO", 1, "U", 1), ("TES", "X", "TE DOBLE", 2, "D", 2), ("YERBA", "X", "TE DOBLE", 3, "D", 3))
    assert d.buscar(("TES", "NUEVA", "TE UNICO")).id_rubro == 1
    assert d.buscar(("TES", "NUEVA", "TE DOBLE")) is None


def test_sigue_a_las_equivalencias_que_no_cambian_el_nombre():
    e = Equivalencias.leer(pd.DataFrame([("prefijo", "TES|VIEJA", "TES|NUEVA"), ("rubro", "TES|X|UNO", "TES|X|DOS")],
                                        columns=["tipo", "desde", "hasta"]))
    d = dic(("TES", "VIEJA", "TE", 1, "T", 1), ("OTRA", "S", "TE", 8, "T", 1), ("TES", "X", "UNO", 7, "U", 2), equiv=e)
    assert d.buscar(("TES", "NUEVA", "TE")).id_rubro == 1
    assert d.buscar(("TES", "X", "DOS")) is None                # el ID de UNO no es el de DOS


@pytest.mark.parametrize("cambio", [{"id_rubro": "12a"}, {"orden": "1,5"}, {"rubro": ""}])
def test_fila_mal_cargada(cambio):
    fila = {"linea": "TES", "sublinea": "S", "rubro": "R", "id_rubro": 1, "nombre_sac": "", "orden": 1, **cambio}
    with pytest.raises(ErrorReferencia, match="dic_rubros, fila 1"):
        Diccionario.leer(pd.DataFrame([fila]), SIN, Avisos())


def test_ids_de_bigquery_el_mas_nuevo_y_propio():
    df = pd.DataFrame([("TES", "S", "R", "202701", 5, True), ("TES", "S", "R", "202605", 4, True),
                       ("TES", "S", "R", "202712", 99, False), ("TES", "S", "Q", "202601", None, True)],
                      columns=["linea", "sublinea", "rubro", "periodo", "id_rubro", "propia"])
    assert ids_bigquery(df) == {("TES", "S", "R"): 5}           # 99 viene de un rubro renombrado


# --- orden ---

def tabla(*filas):
    return pd.DataFrame([(l, l, s, r, r, i) for l, s, r, i in filas],
                        columns=["linea", "linea_larga", "sublinea", "rubro", "nombre_sac", "id_rubro"])


def test_orden_del_diccionario_y_lo_nuevo_al_final_de_su_padre():
    d = dic(("TES", "SEGUNDA", "TE X", 1, "", 30), ("TES", "PRIMERA", "TE B", 2, "", 20), ("TES", "PRIMERA", "TE Z", 3, "", 10),
            ("VARIOS", "S", "V", 4, "", 1))
    t = tabla(("ZZ NUEVA", "S", "R", 1), ("VARIOS", "S", "V", 4), ("TES", "ZZZ", "TE Y", 0), ("TES", "SEGUNDA", "TE X", 1),
              ("TES", "PRIMERA", "TE NUEVO", 0), ("TES", "PRIMERA", "TE B", 2), ("TES", "PRIMERA", "TE Z", 3))
    out = ordenar(t, d)
    assert out.rubro.tolist() == ["TE Z", "TE B", "TE NUEVO", "TE X", "TE Y", "V", "R"]
    assert out.orden.tolist() == list(range(1, 8))


def test_sin_orden_va_por_codigo():
    t = tabla(("TES", "A", "TE C", 9), ("TES", "B", "TE B", 2), ("TES", "B", "TE A", 5), ("TES", "B", "TE SIN", None))
    assert ordenar(t, dic()).rubro.tolist() == ["TE B", "TE A", "TE SIN", "TE C"]
