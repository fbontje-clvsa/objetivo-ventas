"""Qué entra en el objetivo: mercado interno, sin las líneas y sublíneas excluidas."""

import pandas as pd

from .config import CANAL_EXPORT, EXCL_LINEAS, EXCL_SUBLINEAS, NOMBRE_LINEA


def mercado_interno(df: pd.DataFrame) -> pd.DataFrame:
    return df[df["canal"] != CANAL_EXPORT]


def mercado_externo(df: pd.DataFrame) -> pd.DataFrame:
    return df[df["canal"] == CANAL_EXPORT]


def excluido(linea: str, sublinea: str) -> bool:
    return linea in EXCL_LINEAS or (linea, sublinea) in EXCL_SUBLINEAS


def excluir(df: pd.DataFrame) -> pd.DataFrame:
    dentro = [not excluido(l, s) for l, s in zip(df["linea"], df["sublinea"])]
    return df[pd.Series(dentro, index=df.index, dtype=bool)]


def nombre_linea(linea: str) -> str:
    return NOMBRE_LINEA.get(linea, linea)


def clave(linea: str, sublinea: str, rubro: str) -> str:
    return f"{linea}|{sublinea}|{rubro}"
