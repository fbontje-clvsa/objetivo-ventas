"""Crea en BigQuery las tablas, las vistas y el candado del Objetivo de Ventas.

    python sql/aplicar.py --mostrar     solo imprime el SQL; no se conecta
    python sql/aplicar.py               lo ejecuta (001, 002 y 003, en ese orden)

Toma las mismas variables que la app: OV_PROYECTO_DATOS y OV_DATASET (dónde se
escribe), OV_PROYECTO_JOBS (qué proyecto paga las consultas; si falta, el de
datos) y OV_REGION. Los argumentos mandan sobre las variables.

El dataset tiene que existir: este script no lo crea.
"""

import argparse
import os
import sys
from pathlib import Path

CARPETA = Path(__file__).resolve().parent
sys.path.insert(0, str(CARPETA.parent / "bases"))

from ovbases.nombres import validar_destino  # noqa: E402

ARCHIVOS = ("001_tablas.sql", "002_vistas.sql", "003_candado.sql")


def leer_sql(destino):
    """El contenido de los archivos con ${DATASET} reemplazado."""
    return [(CARPETA / n).read_text(encoding="utf-8").replace("${DATASET}", destino)
            for n in ARCHIVOS]


def ejecutar(destino, proyecto_jobs, region):
    # Acá adentro para que --mostrar no necesite la librería ni credenciales.
    from google.cloud import bigquery
    from google.cloud.exceptions import NotFound

    cliente = bigquery.Client(project=proyecto_jobs, location=region or None)
    try:
        dataset = cliente.get_dataset(destino)
    except NotFound:
        print(f"No existe el dataset {destino}. Hay que crearlo antes, en la misma "
              "región que las bases.", file=sys.stderr)
        return 1
    for nombre, sql in zip(ARCHIVOS, leer_sql(destino)):
        cliente.query(sql, location=region or dataset.location).result()
        print(f"Listo: {nombre}")
    return 0


def main(argumentos=None):
    parser = argparse.ArgumentParser(description="Crea las tablas y vistas en BigQuery.")
    parser.add_argument("--mostrar", action="store_true", help="imprime el SQL sin conectarse")
    parser.add_argument("--proyecto", default=os.environ.get("OV_PROYECTO_DATOS"))
    parser.add_argument("--dataset", default=os.environ.get("OV_DATASET") or "objetivo_ventas")
    parser.add_argument("--proyecto-jobs", default=os.environ.get("OV_PROYECTO_JOBS"))
    parser.add_argument("--region", default=os.environ.get("OV_REGION"))
    args = parser.parse_args(argumentos)

    if not args.proyecto:
        print("Falta el proyecto: definí OV_PROYECTO_DATOS o usá --proyecto.", file=sys.stderr)
        return 2
    # Van pegados dentro del SQL: solo se aceptan nombres bien formados.
    try:
        destino = validar_destino(args.proyecto, args.dataset)
    except ValueError as e:
        print(e, file=sys.stderr)
        return 2

    if args.mostrar:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8")
        print(*leer_sql(destino), sep="\n")
        return 0
    return ejecutar(destino, args.proyecto_jobs or args.proyecto, args.region)


if __name__ == "__main__":
    sys.exit(main())
