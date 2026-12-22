"""PM cargado como referencia `pm_excel`, para cuando el de BigQuery no está al día."""

import re

import pandas as pd

from ..ciclo import Ciclo
from ..referencias import ErrorReferencia, entero, filas_de, numero, texto
from .avisos import Avisos
from .config import KEYS

NOMBRE_MERCADO = {"MI": "PM interno", "ME": "PM externo"}


def _norm(nombre: str) -> str:
    return re.sub(r"\s+", " ", nombre.strip().upper())


def leer_pm_excel(df: pd.DataFrame | None) -> dict[str, pd.DataFrame]:
    """{'MI' o 'ME': nombre, id_rubro, periodo, kilos_pm}. Un mercado sin filas no está."""
    filas = {}
    for n, fila in filas_de("pm_excel", df, ["mercado", "nombre", "periodo", "kilos_pm"]):
        donde = f"pm_excel, fila {n}"
        mercado, periodo = texto(fila["mercado"]).upper(), texto(fila["periodo"])
        nombre, id_rubro = _norm(texto(fila["nombre"])), entero(fila.get("id_rubro"), donde)
        if mercado not in NOMBRE_MERCADO:
            raise ErrorReferencia(f"{donde}: el mercado tiene que ser MI o ME, no {mercado!r}")
        if not re.fullmatch(r"[0-9]{4}(0[1-9]|1[0-2])", periodo):
            raise ErrorReferencia(f"{donde}: el período tiene que ser AAAAMM, no {periodo!r}")
        if not nombre and id_rubro is None:
            raise ErrorReferencia(f"{donde}: faltan el nombre y el ID del rubro")
        filas.setdefault(mercado, []).append((nombre, id_rubro, periodo, numero(fila["kilos_pm"], donde) or 0.0))
    return {m: pd.DataFrame(f, columns=["nombre", "id_rubro", "periodo", "kilos_pm"]).astype({"id_rubro": "Int64"})
            for m, f in filas.items()}


def reemplazar_pm(metas: pd.DataFrame, excel: pd.DataFrame, rubros: pd.DataFrame, actuales: set[tuple],
                  del_dic: dict[int, tuple], ciclo: Ciclo, mercado: str, avisos: Avisos) -> pd.DataFrame:
    """El Excel reemplaza entero al PM de los meses que siguen al cierre: un mes que no trae
    queda sin PM. Los meses ya cerrados que no trae siguen con BigQuery (solo van a la serie).

    Cada renglón va al rubro con su ID; si no, al del mismo nombre cuando es uno solo; si no, al
    del diccionario con ese ID, aunque todavía no tenga fila. Si el ID está en varios, gana el
    del mismo nombre, después el que lo tiene en el diccionario y después el que vende este año.
    `rubros` sale de identificar(); `del_dic` es {ID: clave actual}.
    """
    por_id, por_nombre, nombres, id_dic = {}, {}, {}, set()
    for *k, id_rubro, nombre_sac, en_dic in rubros[[*KEYS, "id_rubro", "nombre_sac", "id_dic"]].itertuples(
            index=False, name=None):
        k = tuple(k)
        nombres[k] = {_norm(k[2]), _norm(nombre_sac)}
        por_nombre.setdefault(_norm(k[2]), []).append(k)
        if not pd.isna(id_rubro):
            por_id.setdefault(int(id_rubro), set()).add(k)
            if en_dic:
                id_dic.add(k)

    def asignar(nombre, id_rubro):
        con_id = set(por_id.get(id_rubro, ()))
        if not con_id:
            con_nombre = por_nombre.get(nombre, [])
            return con_nombre[0] if len(con_nombre) == 1 else del_dic.get(id_rubro)
        if id_rubro in del_dic:
            con_id.add(del_dic[id_rubro])
        elegido = min(con_id, key=lambda k: (nombre not in nombres.get(k, {_norm(k[2])}),
                                             k not in id_dic and k != del_dic.get(id_rubro), k not in actuales, k))
        if len(con_id) > 1:
            kg = excel.loc[(excel["nombre"] == nombre) & (excel["id_rubro"] == id_rubro), "kilos_pm"].sum()
            avisos.agregar("pm_excel_id_repetido", "|".join(elegido),
                           f"{NOMBRE_MERCADO[mercado]}: el ID {id_rubro} está en {len(con_id)} rubros; "
                           f"lo de {nombre or 'ese ID'} va a este", kg)
        return elegido

    pares = {(n, None if pd.isna(i) else int(i)) for n, i in zip(excel["nombre"], excel["id_rubro"])}
    destino = {p: asignar(*p) for p in sorted(pares, key=str)}
    con_fila = {k for claves in por_nombre.values() for k in claves}
    nuevas, sin_rubro = [], {}
    for nombre, id_rubro, periodo, kg in excel.itertuples(index=False, name=None):
        id_rubro = None if pd.isna(id_rubro) else int(id_rubro)
        k = destino[(nombre, id_rubro)]
        if k and (kg or k in con_fila):
            nuevas.append((*k, periodo, kg))
        elif not k:
            sin_rubro[(nombre, id_rubro)] = sin_rubro.get((nombre, id_rubro), 0.0) + kg
    for (nombre, id_rubro), kg in sorted(sin_rubro.items(), key=str):
        if kg:
            avisos.agregar("pm_excel_sin_rubro", nombre or f"ID {id_rubro}",
                           f"{NOMBRE_MERCADO[mercado]} sin rubro que le corresponda: no se cargó", kg)

    traidos = set(excel["periodo"])
    futuro = metas["periodo"] > ciclo.per_cierre
    for periodo, kg in metas[futuro & ~metas["periodo"].isin(traidos)].groupby("periodo")["kilos_pm"].sum().items():
        if kg and (periodo in ciclo.meses_pm or periodo[:4] == str(ciclo.anio)):
            avisos.agregar("pm_excel_mes_ausente", periodo,
                           f"{NOMBRE_MERCADO[mercado]}: el Excel no trae este mes y queda sin PM. "
                           "Los kilos son los que tiene BigQuery", kg)
    # En cero y no borradas: un rubro que solo tenía PM sigue siendo una fila.
    base = metas.assign(kilos_pm=metas["kilos_pm"].mask(futuro | metas["periodo"].isin(traidos), 0.0))
    return pd.concat([base, pd.DataFrame(nuevas, columns=[*KEYS, "periodo", "kilos_pm"])], ignore_index=True)
