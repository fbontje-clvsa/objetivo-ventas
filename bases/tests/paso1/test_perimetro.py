import pandas as pd

from ovbases.paso1.perimetro import clave, excluir, mercado_externo, mercado_interno, nombre_linea


def test_separa_el_canal_50(ventas_min):
    assert (mercado_interno(ventas_min).canal != "50").all()
    assert mercado_externo(ventas_min).kilos.tolist() == [999.0]


def test_excluye_lineas_y_sublineas():
    df = pd.DataFrame({"linea": ["VARIOS", "VARIOS", "VARIOS", "MAQUINAS HORECA", "TES", "VARIOS", "VARIOS"],
                       "sublinea": ["FILTROS", ".", "VAJILLA", "ACCESORIOS", "TES COMUNES", "PROMOCION/DONACION",
                                    "COMP. DE INFUSIÓN"], "kilos": [1] * 7})
    assert excluir(df).sublinea.tolist() == ["FILTROS", "TES COMUNES"]


def test_nombre_y_clave():
    assert nombre_linea("PRODUCTOS FUERA DEL") == "PRODUCTOS FUERA DEL HOGAR" and nombre_linea("TES") == "TES"
    assert clave("TES", "TES COMUNES", "TE X") == "TES|TES COMUNES|TE X"
