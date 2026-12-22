"""ID, nombre y orden de los rubros: de la referencia `dic_rubros` y, lo que falte, de BigQuery."""

from collections import Counter
from typing import NamedTuple

import pandas as pd

from ..referencias import ErrorReferencia, entero, filas_de, numero, texto
from .avisos import Avisos
from .config import KEYS, ORDEN_LINEAS
from .equivalencias import Equivalencias
from .perimetro import clave

FINAL = float("inf")


class Ficha(NamedTuple):
    id_rubro: int | None
    nombre_sac: str
    orden: float | None


class Diccionario:
    def __init__(self, fichas: dict[tuple, Ficha], cargadas: set[tuple]):
        self.fichas = fichas
        self.cargadas = cargadas        # las claves como vinieron, antes de las equivalencias
        veces = Counter(k[2] for k in fichas)
        self.por_nombre = {k[2]: f for k, f in fichas.items() if veces[k[2]] == 1}
        self.con_orden = any(f.orden is not None for f in fichas.values())

    @classmethod
    def leer(cls, df: pd.DataFrame | None, equiv: Equivalencias, avisos: Avisos) -> "Diccionario":
        repetidas = {}
        for n, fila in filas_de("dic_rubros", df, KEYS):
            donde = f"dic_rubros, fila {n}"
            k = tuple(texto(fila[c]) for c in KEYS)
            if not all(k):
                raise ErrorReferencia(f"{donde}: faltan la línea, la sublínea o el rubro")
            ficha = Ficha(entero(fila.get("id_rubro"), donde), texto(fila.get("nombre_sac")) or k[2],
                          numero(fila.get("orden"), donde))
            repetidas.setdefault(k, []).append(ficha)
        fichas = {}
        for k, varias in repetidas.items():
            varias.sort(key=lambda f: (FINAL if f.id_rubro is None else f.id_rubro, f.nombre_sac))
            fichas[k] = varias[0]
            ids = [f.id_rubro for f in varias]
            if len(set(ids)) > 1:
                avisos.agregar("dic_duplicado", clave(*k), f"Está con los ID {ids}: se usa {ids[0]}")
        # Una clave que solo cambió de lugar conserva su ficha; si cambió de nombre, el ID es de otro rubro.
        cargadas = set(fichas)
        for k in sorted(cargadas):
            nueva = equiv.destino(k)
            if nueva[2] == k[2] and nueva != k:
                ficha = fichas.pop(k)
                fichas.setdefault(nueva, ficha)
        return cls(fichas, cargadas)

    def buscar(self, k: tuple) -> Ficha | None:
        """Por clave o, si no está, por nombre cuando es único."""
        return self.fichas.get(k) or self.por_nombre.get(k[2])


def ids_bigquery(*cuadros: pd.DataFrame) -> dict[tuple, int]:
    """El ID más nuevo de cada rubro. Los que traen las filas de un rubro renombrado, solo si no hay otro."""
    t = pd.concat([d[[*KEYS, "propia", "periodo", "id_rubro"]] for d in cuadros]).dropna(subset=["id_rubro"])
    t = t.sort_values(["propia", "periodo", "id_rubro"])
    return {tuple(f[:3]): int(f[3]) for f in t[[*KEYS, "id_rubro"]].itertuples(index=False, name=None)}


def identificar(rubros: pd.DataFrame, dic: Diccionario, ids: dict[tuple, int]) -> pd.DataFrame:
    """Agrega id_rubro, nombre_sac, en_dic e id_dic (si el ID sale del diccionario)."""
    out = rubros.copy()
    claves = list(out[KEYS].itertuples(index=False, name=None))
    fichas = [dic.buscar(k) for k in claves]
    out["id_rubro"] = pd.array([f.id_rubro if f and f.id_rubro is not None else ids.get(k)
                                for k, f in zip(claves, fichas)], dtype="Int64")
    out["nombre_sac"] = [f.nombre_sac if f else k[2] for k, f in zip(claves, fichas)]
    out["en_dic"] = [f is not None for f in fichas]
    out["id_dic"] = [f is not None and f.id_rubro is not None for f in fichas]
    return out


def ordenar(tabla: pd.DataFrame, dic: Diccionario) -> pd.DataFrame:
    """Líneas por ORDEN_LINEAS; adentro, por el orden del diccionario y lo que no lo tiene, al
    final de su padre y por nombre. Si el diccionario no trae orden, todo va por código de rubro."""
    def lugar(k, id_rubro):
        ficha = dic.buscar(k)
        if ficha and ficha.orden is not None:
            return ficha.orden
        return FINAL if dic.con_orden or pd.isna(id_rubro) else float(id_rubro)

    claves = list(tabla[KEYS].itertuples(index=False, name=None))
    lugares = [lugar(k, i) for k, i in zip(claves, tabla["id_rubro"])]
    de_sublinea = {}
    for k, x in [*zip(claves, lugares), *((k, f.orden) for k, f in dic.fichas.items() if f.orden is not None)]:
        de_sublinea[k[:2]] = min(x, de_sublinea.get(k[:2], FINAL))
    linea = {l: (ORDEN_LINEAS.index(l) if l in ORDEN_LINEAS else FINAL, l) for l in tabla["linea_larga"]}
    llaves = [(linea[larga], de_sublinea[k[:2]], k[1], x, nombre, k[2])
              for larga, k, x, nombre in zip(tabla["linea_larga"], claves, lugares, tabla["nombre_sac"])]
    t = tabla.iloc[sorted(range(len(tabla)), key=llaves.__getitem__)].reset_index(drop=True)
    t["orden"] = range(1, len(t) + 1)
    return t
