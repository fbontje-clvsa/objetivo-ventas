"""Extracción y referencias contra un cliente falso: nunca se conecta a BigQuery."""

import datetime
import types
from decimal import Decimal

import pandas as pd
import pytest

from ovbases import bq
from ovbases.ciclo import Ciclo
from ovbases.paso1.extraer import extraer_paso1
from ovbases.referencias import ErrorReferencia, leer_referencia

JER = {"linea": ["TES", "TES"], "sublinea": ["TES COMUNES"] * 2, "rubro": ["TE UNO", "TE UNO"]}


def respuestas():
    return {
        "fact_ventas": pd.DataFrame({"periodo": ["202701", "202701"], **JER, "id_rubro": pd.array([7, None], dtype="Int64"),
                                     "canal": ["10", "50"], "kilos": [Decimal("10.5"), Decimal("3")],
                                     "kilos_proy": [None, Decimal("1")], "ucos": [Decimal("5"), None],
                                     "valor": [Decimal("100"), Decimal("1")]}),
        "fact_metas": pd.DataFrame({"periodo": ["202711", "202711"], **JER, "id_rubro": [7, 7],
                                    "canal": ["10", "50"], "kilos_pm": [Decimal("20"), Decimal("4")]}),
        "fact_rentabilidad": pd.DataFrame({"periodo": ["202709", "202710"], **JER,
                                           "margen": [Decimal("8"), Decimal("9")], "pronostico": [Decimal("2"), Decimal("3")]}),
    }


class Cliente:
    def __init__(self, tablas):
        self.tablas, self.consultas, self.tipos = tablas, [], set()

    def query(self, sql, job_config=None):
        self.consultas.append((sql, {p.name: p.value for p in job_config.query_parameters}))
        self.tipos |= {p.type_ for p in job_config.query_parameters}
        df = next(t for nombre, t in self.tablas.items() if nombre in sql)

        def to_dataframe(create_bqstorage_client=True):
            assert create_bqstorage_client is False
            return df.copy()
        return types.SimpleNamespace(to_dataframe=to_dataframe)


@pytest.fixture
def entorno(monkeypatch):
    monkeypatch.setenv("OV_PROYECTO_ORIGEN", "proyecto-origen")
    monkeypatch.setenv("OV_DATASET_ORIGEN", "ventas")
    return monkeypatch


def test_extrae_los_cuatro_cuadros_con_tres_consultas(entorno):
    c = Cliente(respuestas())
    ext = extraer_paso1(c, Ciclo(2028, "202710"))
    assert set(ext) == {"ventas", "metas", "margen", "me"} and len(c.consultas) == 3
    assert [p["desde"] for _, p in c.consultas[:2]] == [datetime.date(2019, 1, 1), datetime.date(2022, 1, 1)]
    assert c.tipos == {"DATE"} and all("CALMONTH >= @desde" in sql for sql, _ in c.consultas[:2])
    assert all("`proyecto-origen.ventas.fact_" in sql and "${" not in sql for sql, _ in c.consultas)
    v = ext["ventas"]
    assert v.kilos.tolist() == [10.5, 3.0] and v.kilos.dtype == float
    assert v.kilos_proy.tolist() == [0.0, 1.0] and v.ucos.tolist() == [5.0, 0.0]
    assert ext["me"].canal.tolist() == ["50"] and ext["me"].kilos.tolist() == [3.0]
    assert ext["metas"].canal.tolist() == ["10", "50"]
    assert len(ext["ventas"].attrs["fecha_extraccion"]) == 19


def test_origen_por_parametro_gana_a_las_variables(entorno):
    c = Cliente(respuestas())
    extraer_paso1(c, Ciclo(2028, "202710"), origen="otro-proyecto.otra")
    assert "`otro-proyecto.otra.fact_" in c.consultas[0][0]


def test_falta_una_columna(entorno):
    r = respuestas()
    r["fact_metas"] = r["fact_metas"].drop(columns="canal")
    with pytest.raises(bq.ErrorExtraccion, match="metas.*canal"):
        extraer_paso1(Cliente(r), Ciclo(2028, "202710"))


def test_consulta_sin_filas(entorno):
    r = respuestas()
    r["fact_rentabilidad"] = r["fact_rentabilidad"].iloc[:0]
    with pytest.raises(bq.ErrorExtraccion, match="margen.*filas"):
        extraer_paso1(Cliente(r), Ciclo(2028, "202710"))


@pytest.mark.parametrize("variable, valor", [
    ("OV_PROYECTO_ORIGEN", "x`; DROP TABLE y"), ("OV_PROYECTO_ORIGEN", ""),
    ("OV_DATASET_ORIGEN", "a.b"), ("OV_DATASET_ORIGEN", ""),
])
def test_origen_mal_formado_no_consulta(entorno, variable, valor):
    entorno.setenv(variable, valor)
    c = Cliente(respuestas())
    with pytest.raises(ValueError, match=variable):
        extraer_paso1(c, Ciclo(2028, "202710"))
    assert c.consultas == []


def test_leer_referencia(monkeypatch):
    monkeypatch.setenv("OV_PROYECTO_DATOS", "proyecto-datos")
    monkeypatch.setenv("OV_DATASET", "objetivo")
    c = Cliente({"referencias_vigente": pd.DataFrame({
        "fila": [1, 2], "datos": ['{"tipo":"rubro","desde":"A|B|C","hasta":"A|B|D"}',
                                  {"tipo": "prefijo", "desde": "A|X", "hasta": "A|Y"}]})})
    df = leer_referencia("equivalencias", c, 2028)
    assert df.tipo.tolist() == ["rubro", "prefijo"] and df.hasta.tolist() == ["A|B|D", "A|Y"]
    sql, parametros = c.consultas[0]
    assert "`proyecto-datos.objetivo.referencias_vigente`" in sql
    assert parametros == {"ciclo": 2028, "nombre": "equivalencias"}


def test_referencia_vacia_trae_sus_columnas(monkeypatch):
    monkeypatch.setenv("OV_PROYECTO_DATOS", "proyecto-datos")
    c = Cliente({"referencias_vigente": pd.DataFrame({"fila": [], "datos": []})})
    df = leer_referencia("pm_excel", c, 2028)
    assert df.empty and list(df.columns) == ["mercado", "id_rubro", "nombre", "periodo", "kilos_pm"]


def test_referencia_desconocida():
    with pytest.raises(ErrorReferencia, match="clientes"):
        leer_referencia("clientes", None, 2028)
