"""Rubros que cambiaron de nombre o de lugar: su historia pasa a la clave actual.

Primero se aplica la referencia `equivalencias`; después, una regla automática: un rubro sin
venta en el año en curso se une al que sí vende, en la misma línea y con el mismo nombre sin
tildes, puntuación ni espacios. Si hay más de un candidato no se une.
"""

import unicodedata

import pandas as pd

from ..referencias import ErrorReferencia, filas_de, texto
from .config import COLS_EQUIVALENCIAS, KEYS

FORMATO = {"rubro": '"linea|sublinea|rubro"', "prefijo": '"linea" o "linea|sublinea", con el mismo largo en desde y hasta'}


class Equivalencias:
    def __init__(self, reglas: dict[tuple, tuple]):
        """{partes de la clave vieja: las de la nueva}: 3 partes es un rubro; 1 o 2, un prefijo."""
        self.reglas = reglas

    @classmethod
    def leer(cls, df: pd.DataFrame | None) -> "Equivalencias":
        reglas = {}
        for n, fila in filas_de("equivalencias", df, ["tipo", "desde", "hasta"]):
            donde = f"equivalencias, fila {n}"
            tipo = texto(fila["tipo"]).lower()
            if tipo not in FORMATO:
                raise ErrorReferencia(f"{donde}: el tipo tiene que ser 'rubro' o 'prefijo', no {tipo!r}")
            desde, hasta = (tuple(p.strip() for p in texto(fila[c]).split("|")) for c in ("desde", "hasta"))
            largos = (3,) if tipo == "rubro" else (1, 2)
            if len(desde) not in largos or len(hasta) != len(desde) or not all(desde + hasta):
                raise ErrorReferencia(f"{donde}: un {tipo} va como {FORMATO[tipo]}")
            if reglas.setdefault(desde, hasta) != hasta:
                raise ErrorReferencia(f"{donde}: {'|'.join(desde)} ya tiene otro destino, {'|'.join(reglas[desde])}")
        e = cls(reglas)
        for desde in reglas:
            e.destino(desde + ("*",) * (3 - len(desde)))    # un círculo se informa al leer, no al armar
        return e

    def tabla(self, automaticas: dict[tuple, tuple]) -> pd.DataFrame:
        """Todas las uniones, en el formato de la referencia y siempre en el mismo orden.

        Las automáticas parten de claves a las que ya no les toca ninguna regla: sumarlas como
        rubro no cambia cuál manda, y siguen la cadena después de las otras.
        """
        todas = {**automaticas, **self.reglas}
        return pd.DataFrame(sorted(("rubro" if len(desde) == 3 else "prefijo", "|".join(desde), "|".join(hasta))
                                   for desde, hasta in todas.items()), columns=COLS_EQUIVALENCIAS)

    def destino(self, clave: tuple) -> tuple:
        return self.seguir(clave)[1]

    def seguir(self, clave: tuple) -> tuple[list[tuple], tuple]:
        """(los `desde` que se aplican, la clave actual), siguiendo las cadenas. Lo más específico manda."""
        usadas, camino = [], [clave]
        while True:
            desde = next((clave[:n] for n in (3, 2, 1) if clave[:n] in self.reglas), None)
            if desde is None:
                return usadas, clave
            usadas.append(desde)
            clave = self.reglas[desde] + clave[len(desde):]
            camino.append(clave)
            if clave in camino[:-1]:
                raise ErrorReferencia("equivalencias: hay un círculo, " + " -> ".join("|".join(c) for c in camino))


def normalizar(nombre: str) -> str:
    sin_tildes = unicodedata.normalize("NFKD", nombre).encode("ascii", "ignore").decode("ascii")
    return "".join(ch for ch in sin_tildes.upper() if ch.isalnum())


def candidatos(actuales) -> dict:
    """{(línea, nombre normalizado): claves}"""
    por_nombre = {}
    for a in sorted(actuales):
        por_nombre.setdefault((a[0], normalizar(a[2])), []).append(a)
    return por_nombre


def emparejar(viejos, actuales) -> dict:
    por_nombre = candidatos(actuales)
    mapa = {}
    for v in viejos:
        cand = [a for a in por_nombre.get((v[0], normalizar(v[2])), []) if a != v]
        if len(cand) == 1:
            mapa[v] = cand[0]
    return mapa


def claves_de(df: pd.DataFrame) -> set[tuple]:
    return set(df[KEYS].drop_duplicates().itertuples(index=False, name=None))


def actuales_de(ventas: pd.DataFrame, anio: int) -> set[tuple]:
    """Rubros con venta en el año en curso."""
    return claves_de(ventas[(ventas["kilos"] != 0) & (ventas["periodo"].str[:4] == str(anio))])


def mapa_automatico(ventas: pd.DataFrame, anio: int) -> dict:
    actuales = actuales_de(ventas, anio)
    return emparejar(claves_de(ventas[ventas["kilos"] != 0]) - actuales, actuales)


def aplicar(df: pd.DataFrame, destino) -> pd.DataFrame:
    """Reescribe línea, sublínea y rubro. `destino(clave)` da la clave nueva, o None si no cambia.

    La columna `propia` queda en False en las filas que vienen de otro rubro.
    """
    mapa = {k: destino(k) or k for k in claves_de(df)}
    viejas = list(df[KEYS].itertuples(index=False, name=None))
    nuevas = [mapa[k] for k in viejas]
    df = df.copy()
    for i, c in enumerate(KEYS):
        df[c] = [n[i] for n in nuevas]
    iguales = pd.Series([v == n for v, n in zip(viejas, nuevas)], index=df.index, dtype=bool)
    df["propia"] = iguales & df["propia"] if "propia" in df.columns else iguales
    return df
