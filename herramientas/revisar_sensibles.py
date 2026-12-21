"""Busca datos sensibles en los archivos del repo y en todo su historial.

    python herramientas/revisar_sensibles.py [--lista <archivo fuera del repo>]

Busca mails que no sean de prueba, IDs de Google y los términos de la lista
(uno por línea; se ignoran las vacías y las que empiezan con #), sin distinguir
mayúsculas ni acentos. No mira autor ni committer de los commits.

Los archivos comprimidos u opacos (.docx, .pdf, .zip, .parquet, etc.) no se
pueden revisar por dentro: su sola presencia es un hallazgo.

Sale con 0 si está limpio, 1 si encontró algo y 2 si no pudo revisar.
"""

import argparse
import codecs
import os
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

MAIL = re.compile(r"[\w.%+-]+@(?:[\w-]+\.)+[^\W\d_]{2,}")
ID_GOOGLE = re.compile(r"(?<![A-Za-z0-9_-])(?:1[A-Za-z0-9_-]{32,}|AKfy[A-Za-z0-9_-]{10,})")
DOMINIO_DE_PRUEBA = "example.com"
MAILS_PERMITIDOS = {"noreply@anthropic.com"}

# Cadenas largas que se parecen a un ID y no lo son.
HASH_DE_INTEGRIDAD = re.compile(r"sha(?:1|256|384|512)-[A-Za-z0-9+/=]+")
HEXADECIMAL = re.compile(r"[0-9a-f]+|[0-9A-F]+")
UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")

# Archivos que por dentro no se pueden leer. Se reconocen por la extensión o,
# si la cambiaron, por los primeros bytes. Las imágenes no entran.
EXTENSIONES_OPACAS = frozenset("""
    .zip .gz .tgz .bz2 .xz .zst .7z .rar .tar .jar .whl
    .doc .docx .xls .xlsx .xlsm .xlsb .ppt .pptx .odt .ods .odp .pdf
    .parquet .feather .arrow .avro .orc .pkl .pickle .npy .npz .db .sqlite
""".split())
FIRMAS_OPACAS = re.compile(
    rb"PK(?:\x03\x04|\x05\x06)|%PDF|PAR1|\x1f\x8b|BZh[1-9]|\xfd7zXZ\x00|7z\xbc\xaf\x27\x1c"
    rb"|Rar!\x1a\x07|\x28\xb5\x2f\xfd|\xd0\xcf\x11\xe0|SQLite format 3\x00|ARROW1")


class NoSePudoRevisar(Exception):
    pass


def git(raiz, *args, entrada=None):
    entorno = {**os.environ, "GIT_NO_REPLACE_OBJECTS": "1"}
    r = subprocess.run(["git", "-c", "core.quotepath=false", *args], cwd=raiz,
                       env=entorno, capture_output=True, input=entrada)
    if r.returncode != 0:
        raise NoSePudoRevisar(f"git {args[0]}: {texto_de(r.stderr).strip()}")
    return r.stdout


def texto_de(datos):
    """UTF-8 y, si no, el ANSI de Windows (lo que guarda Excel en español)."""
    datos = datos.replace(b"\0", b"")
    try:
        return datos.decode("utf-8-sig")
    except UnicodeDecodeError:
        return datos.decode("cp1252", errors="replace")


def lineas_de(datos):
    if datos.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        return datos.decode("utf-16", errors="replace").split("\n")
    return [texto_de(linea) for linea in datos.split(b"\n")]


def normalizar(texto):
    partes = unicodedata.normalize("NFKD", texto)
    return "".join(c for c in partes if not unicodedata.combining(c)).casefold()


def mail_permitido(mail):
    mail = mail.lower()
    return mail in MAILS_PERMITIDOS or mail.rsplit("@", 1)[1] == DOMINIO_DE_PRUEBA


def buscar(linea, terminos):
    """Devuelve (tipo, valor tapado) por cada dato sensible de la línea."""
    for m in MAIL.finditer(linea):
        if not mail_permitido(m.group()):
            yield "mail", f"{m.group()[0]}***@***"
    for m in ID_GOOGLE.finditer(HASH_DE_INTEGRIDAD.sub(" ", linea)):
        valor = m.group()
        if not (HEXADECIMAL.fullmatch(valor) or UUID.fullmatch(valor)):
            yield "ID de Google", f"{valor[:2]}*** ({len(valor)} caracteres)"
    if terminos:
        normal = normalizar(linea)
        for termino in terminos:
            if termino in normal:
                yield "término de la lista", f"{termino[0]}***"


def tapar_ruta(ruta, terminos):
    """El nombre de un archivo también puede tener el dato: no se repite."""
    return "/".join("***" if any(buscar(parte, terminos)) else parte
                    for parte in ruta.split("/"))


def leer_lista(archivo, raiz):
    ruta = Path(archivo).resolve()
    if ruta.is_relative_to(raiz):
        raise NoSePudoRevisar("la lista de términos tiene que estar fuera del repo")
    try:
        lineas = lineas_de(ruta.read_bytes())
    except OSError as e:
        raise NoSePudoRevisar(f"no se pudo leer la lista: {e.strerror}") from e
    lineas = (linea.strip() for linea in lineas)
    return [normalizar(linea) for linea in lineas if linea and not linea.startswith("#")]


def archivos(raiz):
    """(lugar, ruta, número, línea) de lo que hay en la carpeta, sin lo ignorado."""
    salida = git(raiz, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
    for nombre in sorted(set(texto_nombres(salida)) - {""}):
        ruta = raiz / nombre
        if not ruta.is_file():  # borrado sin commitear o submódulo
            continue
        for numero, linea in enumerate(lineas_de(ruta.read_bytes()), 1):
            yield "archivo", nombre, numero, linea


def lineas_agregadas(diff, lugar):
    """Recorre la salida de `git log -p` o `git diff` y da solo lo agregado."""
    ruta, numero, en_bloque = "", 0, False
    for cruda in diff.split(b"\n"):
        if cruda.startswith(b"\x01"):
            lugar, en_bloque = f"commit {cruda[1:].decode()}", False
        elif cruda.startswith(b"diff --git "):
            en_bloque = False
        elif not en_bloque and cruda.startswith(b"+++ "):
            ruta = texto_de(cruda[4:]).rstrip("\t\r").strip('"').removeprefix("b/")
        elif cruda.startswith(b"@@ "):
            numero, en_bloque = int(re.search(rb"\+(\d+)", cruda).group(1)), True
        elif en_bloque and cruda.startswith(b"+"):
            yield lugar, ruta, numero, texto_de(cruda[1:])
            numero += 1


def historial(raiz):
    opciones = ["-p", "-U0", "--text", "--no-renames", "--no-color", "--no-ext-diff",
                "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"]
    # Lo preparado puede diferir de lo que hay en la carpeta.
    yield from lineas_agregadas(git(raiz, "diff", "--cached", *opciones), "preparado")
    # --diff-merges=separate: también lo que aparece recién al resolver un merge.
    yield from lineas_agregadas(
        git(raiz, "log", "--all", "--diff-merges=separate", "--no-show-signature",
            "--abbrev=7", "--format=%x01%h", *opciones), "")


def mensajes(raiz):
    salida = git(raiz, "log", "--all", "--no-show-signature", "--abbrev=7",
                 "--format=%x01%h%n%B")
    for bloque in salida.split(b"\x01")[1:]:
        commit, _, cuerpo = bloque.partition(b"\n")
        for numero, linea in enumerate(cuerpo.split(b"\n"), 1):
            yield f"commit {commit.decode()} mensaje", "", numero, texto_de(linea)
    tags = git(raiz, "for-each-ref", "--format=%01%(refname:short)%0a%(contents)", "refs/tags")
    for bloque in tags.split(b"\x01")[1:]:
        tag, _, cuerpo = bloque.partition(b"\n")
        for numero, linea in enumerate(cuerpo.split(b"\n"), 1):
            yield f"tag {texto_de(tag)}", "", numero, texto_de(linea)


def nombres(raiz):
    """Nombres de la carpeta y todos los que hubo en el historial."""
    en_carpeta = git(raiz, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
    en_historial = git(raiz, "log", "--all", "--diff-merges=separate", "--no-renames",
                       "--no-show-signature", "--name-only", "--format=", "-z")
    todos = texto_nombres(en_carpeta) + texto_nombres(en_historial)
    return sorted(set(todos) - {""})


def texto_nombres(salida):
    return [n.strip("\n") for n in salida.decode("utf-8", errors="replace").split("\0")]


def versiones(raiz):
    """(lugar, ruta, blob) de todo lo preparado y de cada cambio del historial."""
    opciones = ["--raw", "-z", "--no-abbrev", "--no-renames"]
    salidas = (
        ("preparado", git(raiz, "diff", "--cached", *opciones)),
        ("", git(raiz, "log", "--all", "--diff-merges=separate", "--no-show-signature",
                 "--format=%x01%H", *opciones)),
    )
    cambio = re.compile(rb"\x01([0-9a-f]+)|:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) \w+\0([^\0]*)\0")
    for lugar, salida in salidas:
        for m in cambio.finditer(salida):
            commit, modo, blob, ruta = m.groups()
            if commit:
                lugar = f"commit {commit[:7].decode()}"
            elif modo not in (b"000000", b"160000"):  # borrado o submódulo
                yield lugar, ruta.decode("utf-8", errors="replace"), blob


def blobs_opacos(raiz, blobs):
    """Los blobs que empiezan como un archivo comprimido u opaco."""
    if not blobs:
        return set()
    salida = git(raiz, "cat-file", "--batch", entrada=b"\n".join(blobs) + b"\n")
    opacos, inicio = set(), 0
    while inicio < len(salida):
        fin = salida.index(b"\n", inicio)
        blob, _, largo = salida[inicio:fin].split()
        if FIRMAS_OPACAS.match(salida, fin + 1):
            opacos.add(blob)
        inicio = fin + int(largo) + 2
    return opacos


def no_revisables(raiz):
    """(lugar, ruta) de cada archivo que no se puede revisar por dentro."""
    def por_extension(ruta):
        return Path(ruta).suffix.lower() in EXTENSIONES_OPACAS

    salida = git(raiz, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
    for nombre in sorted(set(texto_nombres(salida)) - {""}):
        ruta = raiz / nombre
        if not ruta.is_file():
            continue
        with ruta.open("rb") as archivo:
            inicio = archivo.read(16)
        if por_extension(nombre) or FIRMAS_OPACAS.match(inicio):
            yield "archivo", nombre
    cambios = list(versiones(raiz))
    opacos = blobs_opacos(raiz, sorted({blob for _, _, blob in cambios}))
    for lugar, ruta, blob in cambios:
        if blob in opacos or por_extension(ruta):
            yield lugar, ruta


def revisar(raiz, terminos):
    hallazgos = {}  # dict para no repetir y conservar el orden
    for origen in (archivos, historial, mensajes):
        for lugar, ruta, numero, linea in origen(raiz):
            for tipo, tapado in buscar(linea, terminos):
                donde = f"{lugar} {tapar_ruta(ruta, terminos)}" if ruta else lugar
                hallazgos[f"{donde}:{numero}: {tipo} {tapado}"] = None
    for lugar, ruta in no_revisables(raiz):
        hallazgos[f"{lugar} {tapar_ruta(ruta, terminos)}: no se puede revisar "
                  "(comprimido u opaco)"] = None
    for nombre in nombres(raiz):
        for tipo, tapado in buscar(nombre, terminos):
            hallazgos[f"nombre de archivo {tapar_ruta(nombre, terminos)}: {tipo} {tapado}"] = None
    return list(hallazgos)


def main():
    for salida in (sys.stdout, sys.stderr):
        salida.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="Busca datos sensibles en el repo.")
    parser.add_argument("--lista", help="archivo de términos prohibidos, fuera del repo")
    args = parser.parse_args()
    try:
        raiz = Path(texto_de(git(Path.cwd(), "rev-parse", "--show-toplevel")).strip()).resolve()
        terminos = leer_lista(args.lista, raiz) if args.lista else []
        hallazgos = revisar(raiz, terminos)
    except (NoSePudoRevisar, OSError) as e:
        print(f"No se pudo revisar: {e}", file=sys.stderr)
        return 2
    if hallazgos:
        print(*hallazgos, sep="\n")
        print(f"\n{len(hallazgos)} hallazgos.")
        return 1
    print("Sin datos sensibles." + ("" if args.lista else " (sin lista de términos)"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
