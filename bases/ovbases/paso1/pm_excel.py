"""PM cargado como referencia `pm_excel`, para cuando el de BigQuery no está al día."""

import re

import pandas as pd

from ..ciclo import Ciclo
from ..referencias import ErrorReferencia, entero, filas_de, numero, texto
from .avisos import Avisos
from .config import KEYS

NOMBRE_MERCADO = {"MI": "mercado interno", "ME": "mercado externo"}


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


def reemplazar_pm(metas: pd.DataFrame, excel: pd.DataFrame, rubros: pd.DataFrame, del_dic: dict[int, tuple],
                  ciclo: Ciclo, mercado: str, avisos: Avisos) -> pd.DataFrame:
    """El Excel reemplaza entero al PM de los meses que siguen al cierre: un mes que no trae
    queda sin PM. Los meses ya cerrados que no trae siguen con BigQuery (solo van a la serie).

    Cada renglón va al rubro con su ID; si no, al del mismo nombre cuando es uno solo; si no, al
    del diccionario con ese ID, aunque todavía no tenga fila. `rubros` son KEYS e id_rubro;
    `del_dic`, {ID: clave}.
    """
    por_id, por_nombre = {}, {}
    for *k, id_rubro in rubros[[*KEYS, "id_rubro"]].itertuples(index=False, name=None):
        por_nombre.setdefault(_norm(k[2]), []).append(tuple(k))
        if not pd.isna(id_rubro):
            por_id.setdefault(int(id_rubro), []).append(tuple(k))

    def asignar(nombre, id_rubro):
        con_id = por_id.get(id_rubro, [])
        if len(con_id) > 1:
            elegido = next((k for k in con_id if _norm(k[2]) == nombre), con_id[0])
            avisos.agregar("pm_excel_id_repetido", "|".join(elegido),
                           f"El ID {id_rubro} está en {len(con_id)} rubros: el PM de {nombre} ({mercado}) va a este")
            return elegido
        con_nombre = por_nombre.get(nombre, [])
        return con_id[0] if con_id else con_nombre[0] if len(con_nombre) == 1 else del_dic.get(id_rubro)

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
                           f"PM de {NOMBRE_MERCADO[mercado]} sin rubro que le corresponda: no se cargó", kg)

    traidos = set(excel["periodo"])
    futuro = metas["periodo"] > ciclo.per_cierre
    for periodo, kg in metas[futuro & ~metas["periodo"].isin(traidos)].groupby("periodo")["kilos_pm"].sum().items():
        if kg and (periodo in ciclo.meses_pm or periodo[:4] == str(ciclo.anio)):
            avisos.agregar("pm_excel_mes_ausente", periodo,
                           f"El Excel no trae este mes para {NOMBRE_MERCADO[mercado]}: queda sin PM. "
                           "Los kilos son los que tiene BigQuery", kg)
    # En cero y no borradas: un rubro que solo tenía PM sigue siendo una fila.
    base = metas.assign(kilos_pm=metas["kilos_pm"].mask(futuro | metas["periodo"].isin(traidos), 0.0))
    return pd.concat([base, pd.DataFrame(nuevas, columns=[*KEYS, "periodo", "kilos_pm"])], ignore_index=True)
