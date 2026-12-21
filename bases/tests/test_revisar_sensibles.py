import gzip
import io
import os
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "herramientas" / "revisar_sensibles.py"

# Se arman en tiempo de ejecución para que este repo pase su propio control.
MAIL = "juan.perez" + "@" + "empresa-inventada.com"
ID_DRIVE = "1" + "AbCdEfGhIj" * 4
ID_SCRIPT = "AKf" + "ycbx" + "QrStUvWxYz" * 4

ENTORNO = {
    **os.environ,
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_AUTHOR_NAME": "Ana",
    "GIT_AUTHOR_EMAIL": "ana" + "@" + "autor-inventado.com",
    "GIT_COMMITTER_NAME": "Ana",
    "GIT_COMMITTER_EMAIL": "ana" + "@" + "autor-inventado.com",
}


def git(repo, *args):
    return subprocess.run(["git", *args], cwd=repo, env=ENTORNO, check=True,
                          capture_output=True, text=True).stdout.strip()


def escribir(repo, nombre, contenido):
    ruta = repo / nombre
    ruta.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(contenido, bytes):
        ruta.write_bytes(contenido)
    else:
        ruta.write_text(contenido, encoding="utf-8")
    return ruta


def commit(repo, mensaje="cambio"):
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "--allow-empty", "-m", mensaje)
    return git(repo, "rev-parse", "--short=7", "HEAD")


def correr(repo, *args):
    return subprocess.run([sys.executable, str(SCRIPT), *args], cwd=repo, env=ENTORNO,
                          capture_output=True, encoding="utf-8")


@pytest.fixture
def repo_tmp_limpio(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "principal")
    escribir(repo, "datos.txt", "CLIENTE UNO ana@example.com\n")
    commit(repo, "Inicio\n\nCo-Authored-By: Claude <noreply@anthropic.com>")
    return repo


@pytest.fixture
def repo_tmp(repo_tmp_limpio):
    """Un mail que se subió y después se borró: queda solo en el historial."""
    escribir(repo_tmp_limpio, "contactos.txt", f"uno\n{MAIL}\n")
    commit(repo_tmp_limpio)
    (repo_tmp_limpio / "contactos.txt").unlink()
    commit(repo_tmp_limpio)
    return repo_tmp_limpio


def lista(tmp_path, texto):
    ruta = tmp_path / "terminos.txt"
    ruta.write_text(texto, encoding="utf-8")
    return str(ruta)


def test_encuentra_mail_en_historial_aunque_ya_no_este(repo_tmp):
    r = correr(repo_tmp)
    assert r.returncode == 1
    hash_alta = git(repo_tmp, "log", "--format=%h", "--abbrev=7", "--diff-filter=A",
                    "--", "contactos.txt")
    assert f"commit {hash_alta} contactos.txt:2: mail" in r.stdout
    assert MAIL not in r.stdout + r.stderr
    assert "empresa-inventada" not in r.stdout + r.stderr


def test_example_com_pasa(repo_tmp_limpio):
    r = correr(repo_tmp_limpio)
    assert r.returncode == 0, r.stdout + r.stderr


def test_archivo_sin_commitear(repo_tmp_limpio):
    escribir(repo_tmp_limpio, "nuevo/a.js", f"\n// {MAIL}\n")
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1
    assert "archivo nuevo/a.js:2: mail" in r.stdout


def test_archivo_ignorado_no_se_revisa(repo_tmp_limpio):
    escribir(repo_tmp_limpio, ".gitignore", ".env\n")
    escribir(repo_tmp_limpio, ".env", MAIL)
    assert correr(repo_tmp_limpio).returncode == 0


def test_lo_preparado_para_commit_aunque_el_archivo_ya_cambio(repo_tmp_limpio):
    ruta = escribir(repo_tmp_limpio, "a.txt", MAIL + "\n")
    git(repo_tmp_limpio, "add", "a.txt")
    ruta.write_text("limpio\n", encoding="utf-8")
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1
    assert "preparado a.txt:1: mail" in r.stdout


def test_revisa_otras_ramas(repo_tmp_limpio):
    git(repo_tmp_limpio, "checkout", "-q", "-b", "otra")
    escribir(repo_tmp_limpio, "a.txt", MAIL)
    commit(repo_tmp_limpio)
    git(repo_tmp_limpio, "checkout", "-q", "principal")
    assert correr(repo_tmp_limpio).returncode == 1


def test_contenido_agregado_solo_al_resolver_un_merge(repo_tmp_limpio):
    git(repo_tmp_limpio, "checkout", "-q", "-b", "otra")
    escribir(repo_tmp_limpio, "b.txt", "b\n")
    commit(repo_tmp_limpio)
    git(repo_tmp_limpio, "checkout", "-q", "principal")
    git(repo_tmp_limpio, "merge", "-q", "--no-ff", "--no-commit", "otra")
    escribir(repo_tmp_limpio, "b.txt", MAIL + "\n")
    commit(repo_tmp_limpio, "une")
    escribir(repo_tmp_limpio, "b.txt", "b\n")
    commit(repo_tmp_limpio)
    assert correr(repo_tmp_limpio).returncode == 1


def test_mensaje_de_commit(repo_tmp_limpio):
    h = commit(repo_tmp_limpio, f"Arreglo\n\npedido por {MAIL}")
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1
    assert f"commit {h} mensaje:3: mail" in r.stdout


def test_mensaje_de_tag_anotado(repo_tmp_limpio):
    git(repo_tmp_limpio, "tag", "-a", "v1", "-m", f"para {MAIL}")
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1
    assert "tag v1:1: mail" in r.stdout


@pytest.mark.parametrize("valor", [ID_DRIVE, ID_SCRIPT])
def test_ids_de_google(repo_tmp_limpio, valor):
    escribir(repo_tmp_limpio, "a.js", f"const id = '{valor}';\n")
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1
    assert "a.js:1: ID de Google" in r.stdout
    assert valor not in r.stdout


def test_hashes_no_son_ids(repo_tmp_limpio):
    escribir(repo_tmp_limpio, "package-lock.json",
             '"integrity": "sha512-ab+' + "1" + "XyZw" * 12 + '/cd=="\n')
    escribir(repo_tmp_limpio, "hashes.txt",
             "1" + "a0b1c2d3" * 5 + "\n"                        # SHA de git
             + "1" + "0f" * 32 + "\n"                           # SHA-256
             + "1234abcd-12ab-34cd-56ef-1234567890ab\n")        # UUID
    r = correr(repo_tmp_limpio)
    assert r.returncode == 0, r.stdout


def test_terminos_de_la_lista_sin_mayusculas_ni_acentos(repo_tmp_limpio, tmp_path):
    escribir(repo_tmp_limpio, "a.txt", "venta a DISTRIBUIDORA ÑANDÚ sa\n")
    archivo = lista(tmp_path, "# clientes\n\nDistribuidora Nandu\n")
    r = correr(repo_tmp_limpio, "--lista", archivo)
    assert r.returncode == 1
    assert "a.txt:1: término de la lista" in r.stdout
    assert "ANDU" not in r.stdout.upper()


def test_sin_lista_los_terminos_no_se_buscan(repo_tmp_limpio):
    escribir(repo_tmp_limpio, "a.txt", "Distribuidora Nandu\n")
    assert correr(repo_tmp_limpio).returncode == 0


def test_termino_en_archivo_ansi_de_excel(repo_tmp_limpio, tmp_path):
    escribir(repo_tmp_limpio, "a.txt", "ÑANDÚ\n".encode("cp1252"))
    commit(repo_tmp_limpio)
    r = correr(repo_tmp_limpio, "--lista", lista(tmp_path, "nandu\n"))
    assert "archivo a.txt:1" in r.stdout
    assert "commit " in r.stdout


def test_termino_en_nombre_de_archivo_se_tapa(repo_tmp_limpio, tmp_path):
    escribir(repo_tmp_limpio, "clientes/nandu.txt", "nada\n")
    commit(repo_tmp_limpio)
    r = correr(repo_tmp_limpio, "--lista", lista(tmp_path, "Ñandú\n"))
    assert r.returncode == 1
    assert "nombre de archivo" in r.stdout
    assert "nandu" not in r.stdout


def test_binarios_y_utf16(repo_tmp_limpio):
    escribir(repo_tmp_limpio, "img.bin", bytes(range(256)) * 4)
    escribir(repo_tmp_limpio, "u.txt", MAIL.encode("utf-16"))
    commit(repo_tmp_limpio)
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1, r.stderr
    assert "archivo u.txt:1: mail" in r.stdout
    assert "u.txt:1: mail" in r.stdout.split("commit ", 1)[1]
    assert "img.bin" not in r.stdout


def test_la_lista_no_puede_estar_en_el_repo(repo_tmp_limpio):
    escribir(repo_tmp_limpio, "terminos.txt", "secreto\n")
    r = correr(repo_tmp_limpio, "--lista", "terminos.txt")
    assert r.returncode == 2
    assert "fuera del repo" in r.stderr


def test_lista_que_no_existe(repo_tmp_limpio, tmp_path):
    r = correr(repo_tmp_limpio, "--lista", str(tmp_path / "no-esta.txt"))
    assert r.returncode == 2


def test_fuera_de_un_repo_no_da_bien(tmp_path):
    assert correr(tmp_path).returncode == 2


def test_nombre_viejo_de_un_archivo_renombrado(repo_tmp_limpio, tmp_path):
    escribir(repo_tmp_limpio, "nandu.txt", "nada\n")
    commit(repo_tmp_limpio)
    git(repo_tmp_limpio, "mv", "nandu.txt", "otro.txt")
    commit(repo_tmp_limpio)
    r = correr(repo_tmp_limpio, "--lista", lista(tmp_path, "nandu\n"))
    assert r.returncode == 1
    assert "nombre de archivo ***" in r.stdout


def comprimido_zip():
    salida = io.BytesIO()
    with zipfile.ZipFile(salida, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("hoja.xml", MAIL * 20)
    return salida.getvalue()


OPACOS = {
    "informe.docx": comprimido_zip(),
    "presentacion.pptx": comprimido_zip(),
    "tabla.xlsx": comprimido_zip(),
    "todo.zip": comprimido_zip(),
    "todo.gz": gzip.compress(MAIL.encode()),
    "informe.pdf": b"%PDF-1.7\n\x93\x8c\n",
    "base.parquet": b"PAR1\x15\x04\x15\x10PAR1",
}


@pytest.mark.parametrize("nombre", OPACOS)
def test_archivo_que_no_se_puede_revisar(repo_tmp_limpio, nombre):
    escribir(repo_tmp_limpio, ".gitignore", "*.xlsx\n*.parquet\n")
    escribir(repo_tmp_limpio, nombre, OPACOS[nombre])
    git(repo_tmp_limpio, "add", "-f", nombre)
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1, r.stdout
    assert f"archivo {nombre}: no se puede revisar" in r.stdout
    assert f"preparado {nombre}: no se puede revisar" in r.stdout


@pytest.mark.parametrize("nombre", OPACOS)
def test_opaco_subido_y_despues_borrado(repo_tmp_limpio, nombre):
    escribir(repo_tmp_limpio, nombre, OPACOS[nombre])
    alta = commit(repo_tmp_limpio)
    (repo_tmp_limpio / nombre).unlink()
    commit(repo_tmp_limpio)
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1, r.stdout
    assert f"commit {alta} {nombre}: no se puede revisar" in r.stdout


@pytest.mark.parametrize("original", OPACOS)
def test_opaco_con_extension_inocente(repo_tmp_limpio, original):
    escribir(repo_tmp_limpio, "notas.txt", OPACOS[original])
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1, r.stdout
    assert "archivo notas.txt: no se puede revisar" in r.stdout

    alta = commit(repo_tmp_limpio)
    (repo_tmp_limpio / "notas.txt").unlink()
    commit(repo_tmp_limpio)
    r = correr(repo_tmp_limpio)
    assert f"commit {alta} notas.txt: no se puede revisar" in r.stdout


def test_opaco_renombrado_en_el_historial(repo_tmp_limpio):
    escribir(repo_tmp_limpio, "a.zip", OPACOS["todo.zip"])
    commit(repo_tmp_limpio)
    git(repo_tmp_limpio, "mv", "a.zip", "logo.png")
    renombre = commit(repo_tmp_limpio)
    r = correr(repo_tmp_limpio)
    assert r.returncode == 1
    assert "archivo logo.png: no se puede revisar" in r.stdout
    assert f"commit {renombre} logo.png: no se puede revisar" in r.stdout


def test_opaco_en_nombre_con_dato_se_tapa(repo_tmp_limpio, tmp_path):
    escribir(repo_tmp_limpio, "nandu.pdf", OPACOS["informe.pdf"])
    commit(repo_tmp_limpio)
    r = correr(repo_tmp_limpio, "--lista", lista(tmp_path, "nandu\n"))
    assert "***: no se puede revisar" in r.stdout
    assert "nandu" not in r.stdout


def test_las_imagenes_de_la_web_pasan(repo_tmp_limpio):
    escribir(repo_tmp_limpio, "logo.png", b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR" + bytes(20))
    escribir(repo_tmp_limpio, "favicon.ico", b"\0\0\x01\0\x01\0\x10\x10" + bytes(20))
    escribir(repo_tmp_limpio, "icono.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>\n')
    commit(repo_tmp_limpio)
    r = correr(repo_tmp_limpio)
    assert r.returncode == 0, r.stdout
