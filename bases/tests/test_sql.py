"""Pruebas del SQL y de sql/aplicar.py.

No se conectan a BigQuery: todavía no hay un dataset con escritura. Revisan el
texto del SQL y ensayan la lógica de las vistas en SQLite, que NO es BigQuery:
la sintaxis y los tipos de BigQuery quedan sin verificar.
"""

import importlib.util
import re
import sqlite3
import subprocess
import sys
import types
from pathlib import Path

import pytest

SQL = Path(__file__).resolve().parents[2] / "sql"
APLICAR = SQL / "aplicar.py"

CARGA = "id_guardado usuario fecha"

# tabla -> columnas propias. Todas llevan además `ciclo`.
TABLAS = {
    "vistas_version": "clave version fecha",
    "guardados": f"clave version accion resumen {CARGA}",
    "accesos": f"email ambito sucursal permiso predeterminada borrado {CARGA}",
    "bases_versiones": f"paso version estado extraccion foto_paso1 per_cierre detalle {CARGA}",
    "bases_paso1": "version vista parte json fecha",
    "bases_paso2": "version vista parte json fecha",
    "referencias": f"nombre version fila datos {CARGA}",
    "paso1_cargas": f"nivel clave base modo valor mn_manual borrado {CARGA}",
    "paso1_nuevos": f"clave linea sublinea rubro id_rubro mn_est activo {CARGA}",
    "paso1_resultado": f"foto clave kg detalle {CARGA}",
    "paso2_cargas": f"vista clave modo valor comentario agregado borrado {CARGA}",
    "paso2_reajustes": f"vista clave modo valor comentario agregado borrado {CARGA}",
    "paso2_resumen": f"vista datos {CARGA}",
    "paso2_resumen_claves": f"vista clave sub cargado fijo base sug reg {CARGA}",
    "paso2_partes": f"origen destino tipo k clave kg {CARGA}",
    "proceso_estado": f"etapa desde motivo {CARGA}",
    "coeficientes": f"cierre clave mkt cargado fijo coef nota {CARGA}",
    "coeficientes_vista": f"cierre vista clave cargado fijo sug ajustado coef nota {CARGA}",
    "bases_cierre": f"cierre vista clave sub base {CARGA}",
    "confirmaciones": f"vista ajustado final anulada {CARGA}",
    "paso2_final": f"cierre vista segmento nodo clave cargado ajustado final {CARGA}",
}

# Último registro por clave natural.
POR_CLAVE = {
    "accesos": ["ciclo", "email", "ambito", "sucursal"],
    "bases_versiones": ["ciclo", "paso", "version"],
    "paso1_cargas": ["ciclo", "nivel", "clave"],
    "paso1_nuevos": ["ciclo", "clave"],
    "paso1_resultado": ["ciclo", "foto", "clave"],
    "paso2_cargas": ["ciclo", "vista", "clave"],
    "paso2_reajustes": ["ciclo", "vista", "clave"],
    "paso2_resumen": ["ciclo", "vista"],
    "proceso_estado": ["ciclo"],
    "coeficientes": ["ciclo", "cierre", "clave"],
    "coeficientes_vista": ["ciclo", "cierre", "vista", "clave"],
    "bases_cierre": ["ciclo", "cierre", "vista", "clave", "sub"],
    "confirmaciones": ["ciclo", "vista"],
}

# Conjuntos que se reemplazan enteros: (grupo, columna que es NULL en la marca).
ENTERAS = {
    "referencias": (["ciclo", "nombre"], "fila"),
    "paso2_resumen_claves": (["ciclo", "vista"], "clave"),
    "paso2_partes": (["ciclo", "origen", "tipo"], "clave"),
    "paso2_final": (["ciclo", "vista"], "clave"),
}

RESERVADAS = set("""
    all and any array as asc assert_rows_modified at between by case cast collate
    contains create cross cube current default define desc distinct else end enum
    escape except exclude exists extract false fetch following for from full group
    grouping groups hash having if ignore in inner intersect interval into is join
    lateral left like limit lookup merge natural new no not null nulls of on or
    order outer over partition preceding proto qualify range recursive respect
    right rollup rows select set some struct tablesample then to treat true
    unbounded union unnest using when where window with within
""".split())


def sin_comentarios(texto):
    return re.sub(r"--[^\n]*", "", texto)


def sentencias(archivo):
    texto = sin_comentarios((SQL / archivo).read_text(encoding="utf-8"))
    return [s.strip() for s in texto.split(";") if s.strip()]


def tablas():
    """nombre -> (columnas {nombre: (tipo, not_null)}, resto de la sentencia)."""
    salida = {}
    for s in sentencias("001_tablas.sql"):
        m = re.match(r"CREATE TABLE IF NOT EXISTS `\$\{DATASET\}\.(\w+)` \(\n(.*?)\n\)\n?(.*)$", s, re.S)
        assert m, f"sentencia que no es una tabla: {s[:80]}"
        columnas = {}
        for linea in m.group(2).split("\n"):
            c = re.match(r"\s*(\w+) (STRING|INT64|FLOAT64|BOOL|TIMESTAMP|JSON)( NOT NULL)?\b", linea)
            assert c, f"columna que no se entiende en {m.group(1)}: {linea}"
            columnas[c.group(1)] = (c.group(2), bool(c.group(3)))
        assert m.group(1) not in salida, f"tabla repetida: {m.group(1)}"
        salida[m.group(1)] = (columnas, m.group(3))
    return salida


def vistas():
    salida = {}
    for s in sentencias("002_vistas.sql"):
        m = re.match(r"CREATE OR REPLACE VIEW `\$\{DATASET\}\.(\w+)_vigente`.*?\sAS\s+(SELECT\b.*)$", s, re.S)
        assert m, f"sentencia que no es una vista vigente: {s[:80]}"
        assert m.group(1) not in salida, f"vista repetida: {m.group(1)}"
        salida[m.group(1)] = m.group(2)
    return salida


# --- tablas -----------------------------------------------------------------

def test_estan_todas_las_tablas_con_sus_columnas():
    reales = {nombre: set(cols) for nombre, (cols, _) in tablas().items()}
    assert reales == {n: {"ciclo", *c.split()} for n, c in TABLAS.items()}


def test_tipos_y_columnas_de_control():
    for nombre, (cols, _) in tablas().items():
        assert cols["ciclo"] == ("INT64", True), nombre
        for col, tipo in (("id_guardado", "STRING"), ("usuario", "STRING"), ("fecha", "TIMESTAMP")):
            if col in TABLAS[nombre].split() and nombre != "vistas_version":
                assert cols[col] == (tipo, True), f"{nombre}.{col}"


def test_ninguna_columna_usa_una_palabra_reservada():
    for nombre, (cols, _) in tablas().items():
        assert not RESERVADAS & {c.lower() for c in cols}, nombre


def test_particion_y_cluster():
    for nombre, (cols, resto) in tablas().items():
        if nombre == "vistas_version":
            assert "PARTITION BY" not in resto
            continue
        assert "PARTITION BY DATE(fecha)" in resto, nombre
        m = re.search(r"CLUSTER BY ([\w, ]+?)\s*(?:\nOPTIONS|$)", resto)
        assert m, nombre
        cluster = [c.strip() for c in m.group(1).split(",")]
        assert cluster[0] == "ciclo" and len(cluster) <= 4, nombre
        for c in cluster:
            assert cols[c][0] not in ("JSON", "FLOAT64"), f"{nombre}: no se puede agrupar por {c}"
        if "vista" in cols:
            assert "vista" in cluster, nombre


# --- vistas -----------------------------------------------------------------

def test_cada_tabla_de_carga_tiene_su_vigente():
    assert set(vistas()) == set(POR_CLAVE) | set(ENTERAS)
    sin_vista = set(TABLAS) - set(vistas())
    assert sin_vista == {"vistas_version", "guardados", "bases_paso1", "bases_paso2"}


@pytest.mark.parametrize("nombre", sorted(POR_CLAVE))
def test_vigente_por_clave_natural(nombre):
    cuerpo = vistas()[nombre]
    cols = tablas()[nombre][0]
    m = re.search(r"WHERE TRUE\s+QUALIFY ROW_NUMBER\(\) OVER \(\s*PARTITION BY (.*?)\s+ORDER BY "
                  r"fecha DESC, id_guardado DESC, TO_JSON_STRING\(t\) DESC\) = 1", cuerpo, re.S)
    assert m, nombre
    partes = [p.strip() for p in re.split(r",(?![^()]*\))", m.group(1))]
    assert [re.sub(r"^(?:IFNULL|LOWER)\((\w+).*\)$", r"\1", p) for p in partes] == POR_CLAVE[nombre]
    # Una parte de la clave que admite NULL tiene que normalizarse con IFNULL.
    for columna, parte in zip(POR_CLAVE[nombre], partes):
        assert cols[columna][1] or parte == f"IFNULL({columna}, '')", f"{nombre}.{columna}"
    # Los borrados se sacan después de elegir el último; antes, revivirían los viejos.
    assert ("WHERE borrado IS NOT TRUE" in cuerpo[m.end():]) == ("borrado" in cols), nombre
    assert "borrado" not in cuerpo[:m.end()], nombre


@pytest.mark.parametrize("nombre", sorted(ENTERAS))
def test_vigente_de_conjuntos_enteros(nombre):
    grupo, marca = ENTERAS[nombre]
    cuerpo = vistas()[nombre]
    cols = tablas()[nombre][0]
    m = re.search(r"WHERE TRUE\s+QUALIFY id_guardado = FIRST_VALUE\(id_guardado\) OVER \(\s*"
                  r"PARTITION BY (.*?)\s+ORDER BY (.*?)\)", cuerpo, re.S)
    assert m, nombre
    assert [p.strip() for p in m.group(1).split(",")] == grupo
    orden = "fecha DESC, id_guardado DESC"
    assert m.group(2).strip() == ("version DESC, " + orden if nombre == "referencias" else orden)
    assert all(cols[c][1] for c in grupo), nombre
    assert not cols[marca][1], f"{nombre}.{marca} tiene que admitir NULL: es la marca de vacío"
    assert f"WHERE {marca} IS NOT NULL" in cuerpo[m.end():]


def test_la_marca_de_reemplazo_vacio_esta_explicada():
    texto = (SQL / "002_vistas.sql").read_text(encoding="utf-8")
    assert "marca" in "\n".join(l for l in texto.splitlines() if l.lstrip().startswith("--")).lower()


@pytest.mark.parametrize("archivo", ["001_tablas.sql", "002_vistas.sql"])
def test_ningun_proyecto_ni_dataset_fijo(archivo):
    texto = (SQL / archivo).read_text(encoding="utf-8")
    referencias = re.findall(r"`([^`]*)`", texto)
    assert referencias
    assert all(r.startswith("${DATASET}.") for r in referencias), referencias
    for s in sentencias(archivo):
        for nombre in re.findall(r"\b(?:FROM|JOIN|TABLE IF NOT EXISTS|VIEW)\s+([^\s(]+)", s):
            assert nombre.startswith("`${DATASET}."), nombre


# --- candado ----------------------------------------------------------------

def test_el_candado_se_crea_una_sola_vez():
    (sql,) = sentencias("003_candado.sql")
    base = sqlite3.connect(":memory:")
    base.execute("CREATE TABLE vistas_version (ciclo, clave, version, fecha)")
    base.execute("INSERT INTO vistas_version VALUES (2028, 'Norte', 3, '')")
    # Solo agrega: nunca toca una fila que ya está.
    assert "WHEN MATCHED" not in sql and not re.search(r"\b(UPDATE|DELETE)\b", sql)
    m = re.fullmatch(r"MERGE `\$\{DATASET\}\.vistas_version` AS v\s+USING \((.*?)\) AS n\s+ON (.*?)\s+"
                     r"WHEN NOT MATCHED THEN\s+INSERT \((.*?)\) VALUES \((.*)\)", sql, re.S)
    assert m, sql
    # SQLite no tiene MERGE: se traduce a un INSERT con la misma condición.
    equivalente = (f"INSERT INTO vistas_version ({m[3]}) SELECT {m[4]} FROM ({m[1]}) AS n "
                   f"WHERE NOT EXISTS (SELECT 1 FROM vistas_version AS v WHERE {m[2]})").replace("CURRENT_TIMESTAMP()", "'x'")
    for _ in range(2):
        base.execute(equivalente)
    assert base.execute("SELECT * FROM vistas_version ORDER BY ciclo").fetchall() == [
        (0, "CANDADO", 0, "x"), (2028, "Norte", 3, "")]


# --- la lógica de las vistas, ensayada en SQLite (no es BigQuery) -----------

def consultar(nombre, filas):
    """Carga `filas` en SQLite y corre la vista, traduciendo QUALIFY."""
    base = sqlite3.connect(":memory:")
    base.row_factory = sqlite3.Row
    columnas = list(tablas()[nombre][0])
    base.execute(f"CREATE TABLE t_{nombre} ({', '.join(columnas)})")
    for fila in filas:
        completa = {"ciclo": 2028, "usuario": "ana@example.com", **fila}
        base.execute(f"INSERT INTO t_{nombre} VALUES ({', '.join('?' * len(columnas))})",
                     [completa.get(c) for c in columnas])
    sql = vistas()[nombre].replace(f"`${{DATASET}}.{nombre}`", f"t_{nombre}")
    sql = sql.replace("TO_JSON_STRING(t)", "''")
    sql, n = re.subn(r"SELECT \* FROM (t_\w+)( AS t)?\s+WHERE TRUE\s+QUALIFY (.*?)\n\)",
                     r"SELECT * FROM (SELECT *, (\3) AS elegida FROM \1\2) WHERE elegida\n)",
                     sql, flags=re.S)
    if not n:
        sql, n = re.subn(r"^SELECT \* FROM (t_\w+)( AS t)?\s+WHERE TRUE\s+QUALIFY (.*)$",
                         r"SELECT * FROM (SELECT *, (\3) AS elegida FROM \1\2) WHERE elegida",
                         sql, flags=re.S)
    assert n == 1, sql
    return [dict(f) for f in base.execute(sql)]


def g(n, **campos):
    """Una fila del guardado número n."""
    return {"id_guardado": f"g{n}", "fecha": f"2027-01-{n:02d}", **campos}


def test_gana_el_ultimo_y_el_borrado_no_revive_al_anterior():
    filas = [g(1, vista="Norte", clave="a", valor=1), g(2, vista="Norte", clave="a", valor=2),
             g(1, vista="Norte", clave="b", valor=3), g(2, vista="Norte", clave="b", borrado=1),
             g(1, vista="Sur", clave="a", valor=4)]
    vigentes = consultar("paso2_cargas", filas)
    assert sorted((f["vista"], f["clave"], f["valor"]) for f in vigentes) == [("Norte", "a", 2), ("Sur", "a", 4)]


def test_un_acceso_no_se_parte_por_mayusculas_ni_por_sucursal_vacia():
    filas = [g(1, email="Ana@Example.com", ambito="paso1", sucursal=None, permiso="ver"),
             g(2, email="ana@example.com", ambito="paso1", sucursal="", permiso="cargar")]
    assert [f["permiso"] for f in consultar("accesos", filas)] == ["cargar"]


def test_el_reemplazo_entero_saca_lo_que_ya_no_viene():
    filas = [g(1, vista="Norte", clave="a"), g(1, vista="Norte", clave="b"), g(2, vista="Norte", clave="b"),
             g(1, vista="Sur", clave="a")]
    vigentes = consultar("paso2_resumen_claves", filas)
    assert sorted((f["vista"], f["clave"]) for f in vigentes) == [("Norte", "b"), ("Sur", "a")]


def test_el_reemplazo_vacio_con_marca_no_deja_el_conjunto_viejo():
    filas = [g(1, origen="Norte", tipo="ext", destino="Sur", clave="a"),
             g(1, origen="Norte", tipo="nac", destino="Sur", clave="a"),
             g(2, origen="Norte", tipo="ext", clave=None)]
    assert [f["tipo"] for f in consultar("paso2_partes", filas)] == ["nac"]
    despues = filas + [g(3, origen="Norte", tipo="ext", destino="Sur", clave="c")]
    assert sorted(f["clave"] for f in consultar("paso2_partes", despues)) == ["a", "c"]
    final = [g(1, vista="Norte", clave="a"), g(2, vista="Norte", clave=None)]
    assert consultar("paso2_final", final) == []


def test_referencias_toma_la_version_mas_alta_como_conjunto():
    filas = [g(1, nombre="zonas", version=1, fila=1), g(1, nombre="zonas", version=1, fila=2),
             g(2, nombre="zonas", version=2, fila=1), g(1, nombre="horeca", version=5, fila=1)]
    vigentes = consultar("referencias", filas)
    assert sorted((f["nombre"], f["version"], f["fila"]) for f in vigentes) == [("horeca", 5, 1), ("zonas", 2, 1)]
    assert [f["nombre"] for f in consultar("referencias", filas + [g(3, nombre="zonas", version=3, fila=None)])] == ["horeca"]


# --- aplicar.py -------------------------------------------------------------

def cargar_aplicar():
    spec = importlib.util.spec_from_file_location("aplicar", APLICAR)
    modulo = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(modulo)
    return modulo


@pytest.fixture
def entorno(monkeypatch):
    for nombre in ("OV_PROYECTO_JOBS", "OV_PROYECTO_DATOS", "OV_DATASET", "OV_REGION"):
        monkeypatch.delenv(nombre, raising=False)
    monkeypatch.setenv("OV_PROYECTO_DATOS", "proyecto-datos")
    return monkeypatch


def sin_bigquery(monkeypatch):
    for nombre in ("google", "google.cloud", "google.cloud.bigquery", "google.cloud.exceptions"):
        monkeypatch.setitem(sys.modules, nombre, None)  # importarlo lanza ImportError


def test_mostrar_reemplaza_las_variables_y_no_importa_bigquery(entorno, capsys):
    sin_bigquery(entorno)
    assert cargar_aplicar().main(["--mostrar"]) == 0
    salida = capsys.readouterr().out
    assert "${" not in salida
    assert "`proyecto-datos.objetivo_ventas.accesos`" in salida
    assert salida.index("CREATE TABLE IF NOT EXISTS") < salida.index("CREATE OR REPLACE VIEW")


def test_mostrar_como_programa_y_con_argumentos(entorno):
    r = subprocess.run([sys.executable, str(APLICAR), "--mostrar", "--proyecto", "otro-proyecto",
                        "--dataset", "ventas"], capture_output=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    assert "`otro-proyecto.ventas.paso2_final_vigente`" in r.stdout


@pytest.mark.parametrize("argumentos", [
    ["--proyecto", "x`; DROP TABLE y"], ["--proyecto", "Mayusculas-No"],
    ["--dataset", "con-guion"], ["--dataset", "a.b"], ["--dataset", "a\n"],
])
def test_rechaza_nombres_raros(entorno, capsys, argumentos):
    assert cargar_aplicar().main(["--mostrar", *argumentos]) != 0
    salida = capsys.readouterr()
    assert salida.out == "" and "no es válido" in salida.err


def test_sin_proyecto_dice_que_falta(entorno, capsys):
    entorno.delenv("OV_PROYECTO_DATOS")
    assert cargar_aplicar().main(["--mostrar"]) != 0
    assert "OV_PROYECTO_DATOS" in capsys.readouterr().err


def falso_bigquery(monkeypatch, existe=True):
    """Reemplaza la librería por una que solo anota lo que le piden."""
    anotado = {"consultas": []}

    class NotFound(Exception):
        pass

    class Trabajo:
        def result(self):
            return []

    class Client:
        def __init__(self, project=None, location=None):
            anotado["project"], anotado["location"] = project, location

        def get_dataset(self, nombre):
            anotado["dataset"] = nombre
            if not existe:
                raise NotFound(nombre)
            return types.SimpleNamespace(location="region-del-dataset")

        def query(self, sql, location=None):
            anotado["consultas"].append(sql)
            anotado["location_consulta"] = location
            return Trabajo()

    bigquery = types.SimpleNamespace(Client=Client)
    exceptions = types.SimpleNamespace(NotFound=NotFound)
    cloud = types.SimpleNamespace(bigquery=bigquery, exceptions=exceptions)
    for nombre, modulo in (("google", types.SimpleNamespace(cloud=cloud)), ("google.cloud", cloud),
                           ("google.cloud.bigquery", bigquery), ("google.cloud.exceptions", exceptions)):
        monkeypatch.setitem(sys.modules, nombre, modulo)
    return anotado


def test_aplica_los_archivos_en_orden(entorno):
    entorno.setenv("OV_PROYECTO_JOBS", "proyecto-jobs")
    anotado = falso_bigquery(entorno)
    assert cargar_aplicar().main([]) == 0
    assert anotado["project"] == "proyecto-jobs"
    assert anotado["dataset"] == "proyecto-datos.objetivo_ventas"
    assert anotado["location_consulta"] == "region-del-dataset"
    tablas_sql, vistas_sql, candado_sql = anotado["consultas"]
    assert "CREATE TABLE" in tablas_sql and "CREATE OR REPLACE VIEW" in vistas_sql
    assert "MERGE `proyecto-datos.objetivo_ventas.vistas_version`" in candado_sql
    assert "${" not in tablas_sql + vistas_sql + candado_sql


def test_sin_dataset_avisa_y_no_crea_nada(entorno, capsys):
    anotado = falso_bigquery(entorno, existe=False)
    assert cargar_aplicar().main([]) != 0
    assert anotado["consultas"] == []
    assert "No existe el dataset proyecto-datos.objetivo_ventas" in capsys.readouterr().err
