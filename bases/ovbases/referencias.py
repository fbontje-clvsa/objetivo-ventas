"""Tablas de referencia que carga el administrador, una por ciclo.

Columnas de las que usa el Paso 1 (los textos se recortan en las puntas; los espacios de
adentro se respetan, porque BigQuery tiene nombres con dos espacios):

dic_rubros     linea, sublinea, rubro   nombres de BigQuery (rubro de 20 caracteres)
               id_rubro                 número; puede faltar
               nombre_sac               nombre que se muestra; si falta, el de BigQuery
               orden                    número; ubica el rubro en su sublínea y la sublínea en su línea
equivalencias  tipo                     'rubro' o 'prefijo'
               desde, hasta             rubro: "linea|sublinea|rubro" en los dos lados
                                        prefijo: "linea" o "linea|sublinea", lo mismo en los dos lados
pm_excel       mercado                  'MI' o 'ME'
               id_rubro                 número; puede faltar
               nombre                   nombre del rubro en Planning
               periodo                  AAAAMM
               kilos_pm                 número con punto decimal; vacío es 0

Las demás se devuelven como se cargaron; las valida quien las usa.
"""

import json

import pandas as pd

from . import bq

COLUMNAS = {
    "dic_rubros": ["linea", "sublinea", "rubro", "id_rubro", "nombre_sac", "orden"],
    "equivalencias": ["tipo", "desde", "hasta"],
    "pm_excel": ["mercado", "id_rubro", "nombre", "periodo", "kilos_pm"],
}
NOMBRES = (*COLUMNAS, "horeca_cpb", "horeca_resto", "zonas", "ejecutivos", "encargadas", "sin_ov", "kg_fijos")

SQL = """SELECT fila, datos FROM `{destino}.referencias_vigente`
WHERE ciclo = @ciclo AND nombre = @nombre
ORDER BY fila"""


class ErrorReferencia(ValueError):
    pass


def leer_referencia(nombre: str, cliente, ciclo: int, destino: str | None = None) -> pd.DataFrame:
    """La versión vigente de una referencia. `destino` es proyecto.dataset; si falta, el de la app."""
    if nombre not in NOMBRES:
        raise ErrorReferencia(f"No existe la referencia {nombre!r}")
    destino = bq.validar_destino(*destino.partition(".")[::2]) if destino else bq.datos_de_entorno()
    filas = bq.consultar(cliente, SQL.format(destino=destino), {"ciclo": ciclo, "nombre": nombre})
    datos = [json.loads(d) if isinstance(d, str) else d for d in filas["datos"]]
    df = pd.DataFrame(datos)
    # el servidor guarda la fila como objeto: una columna vacía en todas puede no venir
    for c in COLUMNAS.get(nombre, []):
        if c not in df.columns:
            df[c] = None
    return df


# --- valores de una fila ----------------------------------------------------------------

def filas_de(nombre: str, df: pd.DataFrame | None, obligatorias: list[str]):
    """(número, fila) de cada fila con algo. La fila 1 es la primera de datos."""
    if df is None or not len(df):
        return
    faltan = [c for c in obligatorias if c not in df.columns]
    if faltan:
        raise ErrorReferencia(f"{nombre}: falta la columna {', '.join(faltan)}")
    for n, fila in enumerate(df.to_dict("records"), 1):
        if any(texto(v) for v in fila.values()):
            yield n, fila


def texto(v) -> str:
    if v is None or (not isinstance(v, str) and pd.isna(v)):
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def numero(v, donde: str) -> float | None:
    """None si está vacío. No adivina: "1.234,5" o "12 kg" son un error."""
    t = texto(v)
    if not t:
        return None
    try:
        n = float(t)
    except ValueError:
        n = float("nan")
    if isinstance(v, bool) or not abs(n) < float("inf"):
        raise ErrorReferencia(f"{donde}: {t!r} no es un número")
    return n


def entero(v, donde: str) -> int | None:
    n = numero(v, donde)
    if n is None:
        return None
    if not n.is_integer():
        raise ErrorReferencia(f"{donde}: {texto(v)!r} no es un número entero")
    return int(n)
