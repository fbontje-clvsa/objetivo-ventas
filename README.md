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

Para ver el Paso 1 en cada situación:

| Qué ver | Cómo arrancar |
|---|---|
| Cargar | `OV_USUARIO_LOCAL=fede@example.com npm run local` |
| Solo mirar | `OV_USUARIO_LOCAL=gabi@example.com npm run local` |
| Sin permiso para el Paso 1 | `OV_USUARIO_LOCAL=ana@example.com npm run local` y entrar a `/paso1` |
| Dos personas a la vez | `OV_USUARIO_LOCAL=fede@example.com OV_OTRA_PERSONA=caro@example.com npm run local`: la segunda entra por el puerto siguiente |
| Cambian las bases mientras se carga | agregar `OV_BASES_NUEVAS_EN=60`: a los 60 segundos PRODUCTO ROJO 02 queda discontinuado y PRODUCTO VERDE 03 deja de venir |

En PowerShell las variables se ponen antes: `$env:OV_USUARIO_LOCAL='gabi@example.com'; npm run local`.

Para leer y armar los Excel del Paso 1 se usa `@e965/xlsx`, que republica SheetJS en npm. Para
pasar al archivo oficial, bajar `xlsx.mini.min.js` de <https://cdn.sheetjs.com>, dejarlo en el repo,
apuntar ahí la constante `XLSX` de `app/src/servidor.js` y sacar la dependencia (las pruebas también
la usan).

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
