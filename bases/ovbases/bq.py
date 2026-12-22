"""Lectura de BigQuery. El cliente lo crea quien llama; acá no hay credenciales ni proyectos."""

import datetime
import os
from pathlib import Path

import pandas as pd

from .nombres import validar_destino


class ErrorExtraccion(Exception):
    pass


def destino_de_entorno(var_proyecto: str, var_dataset: str, dataset_si_falta: str = "") -> str:
    return validar_destino(os.environ.get(var_proyecto, ""),
                           os.environ.get(var_dataset) or dataset_si_falta, (var_proyecto, var_dataset))


def origen_de_entorno() -> str:
    """proyecto.dataset de donde salen ventas, PM y margen."""
    return destino_de_entorno("OV_PROYECTO_ORIGEN", "OV_DATASET_ORIGEN")


def datos_de_entorno() -> str:
    """proyecto.dataset de la app."""
    return destino_de_entorno("OV_PROYECTO_DATOS", "OV_DATASET", "objetivo_ventas")


def consultar(cliente, sql: str, parametros: dict) -> pd.DataFrame:
    from google.cloud import bigquery
    tipos = {int: "INT64", str: "STRING", datetime.date: "DATE"}
    config = bigquery.QueryJobConfig(query_parameters=[
        bigquery.ScalarQueryParameter(n, tipos[type(v)], v) for n, v in parametros.items()])
    # Sin la API de Storage: la cuenta no tiene ese permiso.
    return cliente.query(sql, job_config=config).to_dataframe(create_bqstorage_client=False)


def _numero(x) -> float:
    return 0.0 if pd.isna(x) else float(x)


def extraer(cliente, archivo: Path, destino: str, columnas: list[str], numericas: list[str],
            parametros: dict | None = None) -> pd.DataFrame:
    """Corre un archivo .sql y controla lo que vuelve. NUMERIC llega como Decimal: pasa a float."""
    nombre = archivo.stem
    df = consultar(cliente, archivo.read_text(encoding="utf-8").replace("${ORIGEN}", destino), parametros or {})
    faltan = [c for c in columnas if c not in df.columns]
    if faltan:
        raise ErrorExtraccion(f"La consulta de {nombre} no trajo: {', '.join(faltan)}")
    if df.empty:
        raise ErrorExtraccion(f"La consulta de {nombre} no trajo filas")
    df = df[columnas].copy()
    for c in numericas:
        df[c] = pd.Series([_numero(x) for x in df[c]], index=df.index, dtype=float)
    return df
