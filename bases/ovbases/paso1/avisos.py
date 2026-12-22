"""Lo que no se pudo ubicar o conviene revisar. Nada se descarta en silencio."""

import pandas as pd

from .config import COLS_AVISOS


class Avisos:
    def __init__(self):
        self.filas = []

    def agregar(self, tipo: str, clave: str, detalle: str, kg: float = 0.0):
        self.filas.append((tipo, clave, detalle, float(kg)))

    def tabla(self) -> pd.DataFrame:
        return pd.DataFrame(self.filas, columns=COLS_AVISOS)
