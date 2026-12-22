"""Nombres de proyecto y dataset que van pegados dentro del SQL: solo se aceptan bien formados.

Lo usa también sql/aplicar.py, así que no importa ninguna librería.
"""

import re

PROYECTO = re.compile(r"[a-z][a-z0-9-]{4,28}[a-z0-9]")
DATASET = re.compile(r"[A-Za-z0-9_]{1,1024}")


def validar_destino(proyecto: str, dataset: str, de: tuple = ("proyecto", "dataset")) -> str:
    """Devuelve `proyecto.dataset`. `de` son los nombres con que se informa el error."""
    for que, valor, patron in ((de[0], proyecto, PROYECTO), (de[1], dataset, DATASET)):
        if not patron.fullmatch(valor or ""):
            raise ValueError(f"El nombre de {que} no es válido: {valor!r}")
    return f"{proyecto}.{dataset}"
