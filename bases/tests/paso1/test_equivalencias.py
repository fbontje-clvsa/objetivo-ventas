import json
from pathlib import Path

import pandas as pd
import pytest

from ovbases.paso1.equivalencias import Equivalencias, aplicar, emparejar, mapa_automatico, normalizar
from ovbases.referencias import ErrorReferencia

from datos_paso1 import ventas

L = "LINEA UNO"
VIEJO, NUEVO = (L, "COMUNES", "CAFE INV. PRUEBA"), (L, "NUEVOS", "CAFÉ INV PRUEBA")


# Los mismos casos los corre app/test/equivalencias.test.js: las dos traducciones tienen que coincidir.
CASOS = json.loads((Path(__file__).parent / "equivalencias_casos.json").read_text(encoding="utf-8"))


def ref(*filas):
    return pd.DataFrame(filas, columns=["tipo", "desde", "hasta"])


# --- regla automática ---

def test_normalizar_ignora_tildes_puntos_y_espacios():
    assert normalizar(VIEJO[2]) == normalizar(NUEVO[2]) == "CAFEINVPRUEBA"


def test_emparejar_misma_linea_y_un_solo_candidato():
    assert emparejar([VIEJO], [NUEVO]) == {VIEJO: NUEVO}
    assert emparejar([VIEJO], [("OTRA LINEA", "X", VIEJO[2])]) == {}
    assert emparejar([VIEJO], [NUEVO, (L, "GRANEL", "CAFE INV PRUEBA")]) == {}      # ambiguo: no se adivina


def test_el_viejo_es_el_que_no_vende_en_el_anio_en_curso():
    otro = (L, "COMUNES", "CAFE QUE SIGUE")
    v = ventas([("202505", VIEJO, "10", 100, 0), ("202505", otro, "10", 500, 0), ("202601", NUEVO, "10", 20, 0),
                ("202601", otro, "10", 50, 0)])
    mapa = mapa_automatico(v, 2026)
    assert mapa == {VIEJO: NUEVO}
    u = aplicar(v, mapa.get)
    assert u[u.rubro == NUEVO[2]].kilos.sum() == 120 and VIEJO[2] not in set(u.rubro)
    assert mapa_automatico(v, 2027) == {}                       # sin venta en el año no hay a quién pasarla


# --- referencia ---

def test_rubro_y_prefijo():
    e = Equivalencias.leer(ref(("rubro", "A|B|UNO", "C|D|DOS"), ("prefijo", "A|B", "A|X"), ("prefijo", "Z", "Y")))
    assert e.destino(("A", "B", "UNO")) == ("C", "D", "DOS")    # el rubro manda sobre el prefijo
    assert e.destino(("A", "B", "TRES")) == ("A", "X", "TRES")
    assert e.destino(("A", "BB", "TRES")) == ("A", "BB", "TRES")   # prefijo por nivel, no por letras
    assert e.destino(("Z", "S", "R")) == ("Y", "S", "R")


def test_prefijo_mas_largo_gana_y_los_espacios_dobles_valen():
    e = Equivalencias.leer(ref(("prefijo", "A", "Q"), ("prefijo", " A | B ", "A2|B  DOBLE")))
    assert e.destino(("A", "B", "R")) == ("A2", "B  DOBLE", "R") and e.destino(("A", "C", "R")) == ("Q", "C", "R")


def test_cadenas():
    e = Equivalencias.leer(ref(("rubro", "A|B|UNO", "A|B|DOS"), ("rubro", "A|B|DOS", "A|B|TRES"), ("prefijo", "A|B", "A|C")))
    assert e.destino(("A", "B", "UNO")) == ("A", "C", "TRES")


@pytest.mark.parametrize("filas", [
    [("rubro", "A|B|1", "A|B|2"), ("rubro", "A|B|2", "A|B|1")],
    [("rubro", "A|B|1", "A|B|1")],
    [("prefijo", "A|B", "A|C"), ("prefijo", "A|C", "A|B")],
    [("prefijo", "A", "Z"), ("rubro", "Z|B|1", "A|B|1")],
])
def test_ciclos(filas):
    with pytest.raises(ErrorReferencia, match="vuelve a|círculo"):
        Equivalencias.leer(ref(*filas))


@pytest.mark.parametrize("fila, dice", [
    (("otro", "A|B|1", "A|B|2"), "tipo"), (("rubro", "A|B", "A|B|2"), "linea|sublinea|rubro"),
    (("rubro", "A|B|1", "A||2"), "linea|sublinea|rubro"), (("prefijo", "A|B", "A"), "mismo"),
    (("prefijo", "A|B|C", "A|B|D"), "mismo"), (("rubro", "A|B|1", ""), "linea|sublinea|rubro"),
])
def test_filas_mal_armadas_dicen_cual(fila, dice):
    with pytest.raises(ErrorReferencia, match="fila 2") as e:
        Equivalencias.leer(ref(("rubro", "X|Y|1", "X|Y|2"), fila))
    assert dice in str(e.value)


def test_dos_destinos_para_el_mismo_rubro():
    with pytest.raises(ErrorReferencia, match="fila 2"):
        Equivalencias.leer(ref(("rubro", "A|B|1", "A|B|2"), ("rubro", "A|B|1", "A|B|3")))
    assert len(Equivalencias.leer(ref(("rubro", "A|B|1", "A|B|2"), ("rubro", "A|B|1", "A|B|2"))).reglas) == 1


def test_sin_referencia_no_cambia_nada():
    for vacia in (None, pd.DataFrame(), ref()):
        assert Equivalencias.leer(vacia).destino(("A", "B", "1")) == ("A", "B", "1")


@pytest.mark.parametrize("caso", CASOS, ids=[c["que"] for c in CASOS])
def test_casos_compartidos_con_la_app(caso):
    e = Equivalencias.leer(ref(*caso["reglas"]))
    assert {c: "|".join(e.destino(tuple(c.split("|")))) for c in caso["claves"]} == caso["claves"]
