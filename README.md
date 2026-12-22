# Objetivo de Ventas

> **En desarrollo.** Todavía no hay una app para usar ni para publicar.

Una sola app web para armar el objetivo de ventas anual: Paso 1, Paso 2 y
Tablero. Está pensada para publicarse en Cloud Run, leer las bases de BigQuery
y guardar todo en BigQuery.

## Carpetas

| Carpeta | Contenido |
|---|---|
| `app/` | Servidor y páginas (Node 24) |
| `bases/` | Extracción y armado de las bases (Python 3.12) |
| `herramientas/` | Utilidades del repo |

La configuración va en variables de entorno; están explicadas en `.env.example`.

Las tablas de referencia que carga el administrador, con sus columnas, están
explicadas en `bases/ovbases/referencias.py`.

## Probar en esta computadora

```sh
cd app && npm install && npm run local
```

Abre en <http://127.0.0.1:8080>, con datos inventados que se pierden al cerrar.
Quién entra se elige con `OV_USUARIO_LOCAL` y el puerto con `PORT`; al arrancar
muestra las personas disponibles.

## Pruebas

```sh
cd app && npm test
cd bases && pip install -r requirements-pruebas.txt && python -m pytest -q
```

## Reglas de seguridad del repo

- No se suben datos, mails, IDs, nombres de clientes ni claves, tampoco en las
  pruebas ni en los mensajes de commit. Lo que entra al historial queda ahí.
- Los datos de prueba son inventados: `CLIENTE UNO`, `ana@example.com`.
- No hacer push mientras el repo sea público.
- Antes de subir, correr el control:

  ```sh
  python herramientas/revisar_sensibles.py --lista <archivo fuera del repo>
  ```

  La lista tiene un término por línea (nombres de clientes, personas, proyectos)
  y vive fuera del repo. Sin `--lista` solo busca mails e IDs de Google.

- No van al repo archivos comprimidos u opacos (Office, PDF, ZIP, gzip,
  Parquet y similares): el control no puede leerlos y los informa como
  hallazgo, aunque tengan otra extensión o ya se hayan borrado. Las imágenes
  de la web (PNG, ICO, SVG) sí pueden ir.
