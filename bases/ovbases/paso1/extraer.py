"""Las tres consultas del Paso 1. La venta y el PM traen todos los canales."""

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

from .. import bq
from ..ciclo import Ciclo
from .config import KEYS
from .perimetro import mercado_externo

SQL = Path(__file__).resolve().parent / "sql"
HORA_ARGENTINA = timezone(timedelta(hours=-3))


def ahora() -> str:
    return datetime.now(HORA_ARGENTINA).strftime("%Y-%m-%dT%H:%M:%S")


def extraer_paso1(cliente, ciclo: Ciclo, origen: str | None = None) -> dict[str, pd.DataFrame]:
    """ventas, metas y margen como salen de BigQuery, y `me`: las filas de ventas del canal 50.

    `origen` es proyecto.dataset; si falta, OV_PROYECTO_ORIGEN y OV_DATASET_ORIGEN. La hora
    de cada consulta queda en `attrs["fecha_extraccion"]`.
    """
    origen = bq.validar_destino(*origen.partition(".")[::2]) if origen else bq.origen_de_entorno()
    consultas = {
        "ventas": (["periodo", *KEYS, "id_rubro", "canal"], ["kilos", "kilos_proy", "ucos", "valor"],
                   {"desde": f"{ciclo.anio_tea_larga}-01-01"}),
        "metas": (["periodo", *KEYS, "id_rubro", "canal"], ["kilos_pm"], {"desde": f"{ciclo.anios_hist[0]}-01-01"}),
        "margen": (["periodo", *KEYS, "categoria"], ["margen", "pronostico"], {}),
    }
    ext = {}
    for nombre, (textos, numeros, parametros) in consultas.items():
        df = bq.extraer(cliente, SQL / f"{nombre}.sql", origen, textos + numeros, numeros, parametros)
        df.attrs["fecha_extraccion"] = ahora()
        ext[nombre] = df
    ext["me"] = mercado_externo(ext["ventas"])
    return ext
