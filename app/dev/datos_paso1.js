// Bases del Paso 1 inventadas, para recorrer la pantalla en esta computadora. Nombres y
// números no salen de ningún dato real: los kilos se arman mes a mes con una cuenta fija.
const OV = require('../web/paso1/calculo.js');
const { crearPaso1 } = require('../src/servicios/paso1');

const LINEAS = [
  ['ALFA', 'LINEA ALFA', ['ALFA UNO', 'ALFA DOS']], ['BETA', 'LINEA BETA', ['BETA UNO', 'BETA DOS']],
  ['GAMA', 'LINEA GAMA', ['GAMA UNO', 'GAMA DOS']], ['DELTA', 'LINEA DELTA', ['DELTA UNO', 'DELTA DOS']],
];
const COLORES = ['AZUL', 'ROJO', 'VERDE'];
const DISCONTINUADO = 'DELTA|DELTA DOS|PRODUCTO VERDE 24';
const LANZAMIENTO = 'BETA|BETA DOS|PRODUCTO BLANCO 25';
const RENOMBRADO = ['GAMA|GAMA UNO|PRODUCTO ROJO 14', 'GAMA|GAMA UNO|PRODUCTO NARANJA 14'];
// Cambió de sublínea con el mismo nombre: las bases lo unen solas, sin que nadie lo cargue.
const MUDADO = ['DELTA|DELTA UNO|PRODUCTO AZUL 19', 'DELTA|DELTA DOS|PRODUCTO AZUL 19'];
// Lo que cambia cambiarBases(): uno queda discontinuado y otro ya no viene.
const BAJAS = { disc: 'ALFA|ALFA UNO|PRODUCTO ROJO 02', falta: 'ALFA|ALFA UNO|PRODUCTO VERDE 03' };
const SOLO_EXTERNO = 'DELTA|DELTA UNO|PRODUCTO EXPORTADO 26';
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const suma = (lista) => lista.reduce((a, b) => a + b, 0);
const dos = (n) => String(n).padStart(2, '0');
const tasa = (hasta, desde, anios) => (hasta > 0 && desde > 0 ? (hasta / desde) ** (1 / anios) - 1 : null);
const mesMas = (anio, mes, n) => `${anio + Math.floor((mes - 1 + n) / 12)}${dos(((mes - 1 + n) % 12) + 1)}`;

function rubros() {
  const lista = [];
  for (const [linea, larga, sublineas] of LINEAS) {
    for (const sublinea of sublineas) {
      for (const color of COLORES) {
        const n = lista.length + 1;
        lista.push({ n, linea, larga, sublinea, rubro: `PRODUCTO ${color} ${dos(n)}` });
      }
    }
  }
  return lista.map((r) => ({ ...r, clave: `${r.linea}|${r.sublinea}|${r.rubro}` }));
}

// Las cuentas de un rubro con `cierre` meses cerrados del año en curso.
function cuentas(n, { ciclo, cierre, escala = 1, historia = true, venta = true, ajustePm = 1 }) {
  const kg = (anio, mes) => (venta && (historia || anio === ciclo - 1) && (anio < ciclo - 1 || mes <= cierre)
    ? Math.round(escala * (200 + 37 * n) * (1 + ((n % 7) - 2) / 40) ** (anio - ciclo) * (1 + ((mes * 5 + n) % 6) / 20)) : 0);
  const pm = (periodo) => (venta ? Math.round(escala * ajustePm * (210 + 38 * n) * (1 + ((Number(periodo.slice(4)) * 5 + n) % 6) / 20)) : 0);
  const anual = (anio) => suma(MESES.map((_, i) => kg(anio, i + 1)));
  const en = ciclo - 1;
  const meses = MESES.map((_, i) => `${en}${dos(i + 1)}`);
  const pm12 = MESES.map((_, i) => mesMas(en, cierre + 1, i));
  const v = Object.fromEntries([2021, 2022, 2023, 2024, 2025].map((a) => [`v${a}`, anual(a + ciclo - 2027)]));
  const real = anual(en);
  const resto = suma(meses.slice(cierre).map(pm));
  const m = {
    v2018: anual(ciclo - 9), ...v, real_2026_ytd: real, pm_2026_resto: resto, est_2026: real + resto, pm_2026: suma(pm12.map(pm)),
    v12m: real + suma(MESES.slice(cierre).map((_, i) => kg(en - 1, cierre + i + 1))),
    pm_2027_parcial: suma(pm12.filter((p) => p > `${en}12`).map(pm)),
  };
  const anios = [...Array(6)].map((_, i) => ({ anio: ciclo - 6 + i, kilos: anual(ciclo - 6 + i) }));
  const serie = [
    ...meses.map((periodo, i) => ({ periodo, real: kg(en, i + 1), pm: pm(periodo) })),
    ...pm12.filter((p) => p > `${en}12`).map((periodo) => ({ periodo, real: 0, pm: pm(periodo) })),
  ];
  return { m, anios, serie };
}

// Las partes de una versión de bases, como las deja bases/ovbases/paso1/armar.py.
function partes(ciclo, { cierre, conLanzamiento = false, conCambios = false, conBajas = false, ajustePm = 1 }) {
  const datos = [], anual = [], serie = [], margen = [], me = [];
  const agregar = (r, clave, nombre, opciones, estado) => {
    const { m, anios, serie: meses } = cuentas(r.n, { ciclo, cierre, ajustePm, ...opciones });
    const [ucosKg, valorKg] = [0.5 + (r.n % 4) / 10, 900 + 25 * r.n];
    const mn = r.n === 5 ? null : 300 + 11 * r.n; // uno sin margen, para ver el aviso
    datos.push({
      clave, linea: r.linea, linea_larga: r.larga, sublinea: r.sublinea, rubro: nombre, id_rubro: 9000 + r.n, nombre_sac: nombre, orden: r.n, ...m,
      tea5: tasa(m.est_2026, m.v2021, 5), tea3: tasa(m.est_2026, m.v2023, 3), tea8: tasa(m.est_2026, m.v2018, 8),
      var_vs_2025: m.v2025 > 0 ? m.est_2026 / m.v2025 - 1 : null, var_vs_pm: m.pm_2026 > 0 ? m.est_2026 / m.pm_2026 - 1 : null,
      mn_ini: mn && mn * 0.9, mn_fin: mn, mn_var: mn && 1 / 0.9 - 1, estado, ucos_kg: ucosKg, valor_kg: valorKg,
    });
    for (const a of anios) if (a.kilos) anual.push({ clave, ...a, ucos: a.kilos * ucosKg, valor: a.kilos * valorKg * 0.8 });
    for (const s of meses) if (s.real || s.pm) serie.push({ clave, ...s });
    if (mn) margen.push({ clave, periodo: `${ciclo - 1}${dos(cierre)}`, margen: mn * 100, pronostico: 100, mn });
    return m;
  };
  const externo = (clave, larga, n) => {
    const { m, anios } = cuentas(n, { ciclo, cierre, escala: 0.15 });
    const [linea, sublinea, rubro] = clave.split('|');
    const ucos = Object.fromEntries(anios.slice(0, 5).map((a, i) => [`ucos_${2021 + i}`, a.kilos * 0.6]));
    me.push({ clave, linea, linea_larga: larga, sublinea, rubro, ...m, ucos_kg: 0.6, ...ucos });
  };

  const uniones = conCambios ? [MUDADO, RENOMBRADO] : [];
  for (const viejo of rubros()) {
    const clave = uniones.find(([desde]) => desde === viejo.clave)?.[1] ?? viejo.clave;
    const [, sublinea, nombre] = clave.split('|');
    const r = { ...viejo, sublinea };
    if (conBajas && r.clave === BAJAS.falta) continue;
    if (r.clave === DISCONTINUADO || (conBajas && r.clave === BAJAS.disc)) {
      const antes = cuentas(r.n, { ciclo, cierre }).m;
      const m = agregar(r, clave, nombre, { venta: false }, 'disc');
      Object.assign(datos.at(-1), m, { v2021: antes.v2021, v2022: antes.v2022 });
    } else agregar(r, clave, nombre, {}, 'activo');
    if (r.n % 6 === 1) externo(clave, r.larga, r.n);
  }
  if (conLanzamiento) {
    const [linea, sublinea, rubro] = LANZAMIENTO.split('|');
    agregar({ n: 25, linea, larga: 'LINEA BETA', sublinea }, LANZAMIENTO, rubro, { historia: false, escala: 0.4 }, 'lanzamiento');
  }
  externo(SOLO_EXTERNO, 'LINEA DELTA', 26);

  const en = ciclo - 1;
  const corto = (p) => `${MESES[Number(p.slice(4)) - 1]} ${p.slice(0, 4)}`;
  const listas = {
    ciclo, per_cierre: `${en}${dos(cierre)}`, incluir_mes_abierto: 'no', mes_abierto: '', mes_mn_ini: `${en}01`, mes_mn_fin: `${en}${dos(cierre)}`,
    fecha_ventas: `${en}-${dos(cierre + 1)}-05T09:00:00`, fecha_metas: `${en}-${dos(cierre + 1)}-05T09:01:00`, fecha_margen: `${en}-${dos(cierre + 1)}-05T09:02:00`,
    bases: OV.BASES.join('|'), modos: OV.MODOS.join('|'), generado: `${en}-${dos(cierre + 1)}-05T09:05:00`,
    bases_texto: `${en} estimado|PM ${en}|Venta ${en - 1}`, per_cierre_texto: corto(`${en}${dos(cierre)}`),
    est_texto: `Real ene–${MESES[cierre - 1]} + PM ${MESES[cierre]}–dic`, pm12_texto: `${corto(mesMas(en, cierre + 1, 0))} – ${corto(mesMas(en, cierre + 1, 11))}`,
  };
  return { datos, serie, margen, anual, me, listas: Object.entries(listas).map(([nombre, valor]) => ({ nombre, valor: String(valor) })), avisos: [], equivalencias: uniones.map(([desde, hasta]) => ({ tipo: 'rubro', desde, hasta })) };
}

const version = (ciclo, numero, estado, cierre) => ({ paso: 1, version: numero, estado, per_cierre: `${ciclo - 1}${dos(cierre)}` });
const filasDe = (numero, deParte) => Object.entries(deParte).map(([parte, filas]) => ({ version: numero, vista: 'PASO1', parte, json: JSON.stringify(filas) }));
const SEGUNDAS = { cierre: 10, conLanzamiento: true, conCambios: true, ajustePm: 1.04 };

// Dos cierres: con el de septiembre se carga y se saca una foto; con el de octubre cambian la
// venta y el PM, aparece un lanzamiento, un rubro cambia de nombre y otro de sublínea. Así el Comparativo tiene
// algo de cada cosa.
async function sembrarPaso1(almacen, ciclo) {
  const paso1 = crearPaso1({ almacen });
  let nro = 0;
  const ctx = (email) => ({ email, ciclo, permiso: 'cargar', id: `prueba-paso1-${nro += 1}` });
  const sembrar = async (accion, filas) => {
    const { BASES = 0 } = await almacen.versiones(ciclo);
    await almacen.commit({ ciclo, id: `prueba-bases-${nro += 1}`, usuario: 'prueba@example.com', accion, versiones: { BASES }, filas });
  };
  const cargar = async (email, cambios) => {
    let modelo = OV.armarModelo(await paso1.getEstado(ctx(email)));
    const logs = cambios.map(([nivel, clave, campo, valor]) => {
      const r = OV.aplicarCambio(modelo, { nivel, clave, campo, valor });
      modelo = r.modelo;
      return r.log;
    });
    await paso1.guardar(ctx(email), { cambios: logs, carga: OV.filasCarga(modelo) });
  };

  await sembrar('prueba', { bases_versiones: [version(ciclo, 1, 'activa', 9)], bases_paso1: filasDe(1, partes(ciclo, { cierre: 9 })) });
  const [r1, , , r4, , , r7] = rubros();
  await cargar('fede@example.com', [
    ['general', OV.CLAVE_GENERAL, 'valor', 0.03], ['linea', 'BETA', 'valor', 0.05], ['sublinea', 'GAMA|GAMA UNO', 'base', 'PM 2026'],
    ['rubro', RENOMBRADO[0], 'valor', 0.08], ['rubro', MUDADO[0], 'valor', -0.04], ['rubro', r1.clave, 'modo', 'kg'], ['rubro', r1.clave, 'valor', 4000], ['rubro', r4.clave, 'mnManual', 500],
  ]);
  await paso1.fotoPaso1(ctx('caro@example.com'));

  await sembrar('prueba', {
    bases_versiones: [version(ciclo, 1, 'lista', 9), version(ciclo, 2, 'activa', 10)],
    bases_paso1: filasDe(2, partes(ciclo, SEGUNDAS)),
    referencias: [{ nombre: 'equivalencias', version: 1, fila: 1, datos: { tipo: 'rubro', desde: RENOMBRADO[0], hasta: RENOMBRADO[1] } }],
  });
  await cargar('caro@example.com', [['rubro', r7.clave, 'valor', 0.12]]);
}

// Activa otras bases, como haría la administradora con gente cargando: quien tenía la página
// abierta y tocó alguno de los BAJAS no lo puede guardar.
async function cambiarBases(almacen, ciclo) {
  const { BASES = 0 } = await almacen.versiones(ciclo);
  await almacen.commit({
    ciclo, id: 'prueba-bases-nuevas', usuario: 'prueba@example.com', accion: 'prueba', versiones: { BASES },
    filas: {
      bases_versiones: [version(ciclo, 2, 'lista', 10), version(ciclo, 3, 'activa', 10)],
      bases_paso1: filasDe(3, partes(ciclo, { ...SEGUNDAS, conBajas: true })),
    },
  });
}

module.exports = { sembrarPaso1, cambiarBases };
