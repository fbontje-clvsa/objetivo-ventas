/* Paso 1 - lógica pura: modelo, herencia, cálculo, altas, importación, Excel.
   Corre en Node (tests) y en el navegador (window.OV). Sin dependencias. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OV = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BASES = ['2026 estimado', 'PM 2026', 'Venta 2025'];
  const MODOS = ['%', 'kg'];
  const NIVELES = ['general', 'linea', 'sublinea', 'rubro'];
  const CAMPO_BASE = { '2026 estimado': 'est2026', 'PM 2026': 'pm2026', 'Venta 2025': 'v2025' };
  const CLAVE_GENERAL = 'GENERAL';
  const CLAVE_TOTAL = 'TOTAL';
  const METRICAS = [{ id: 'kilos', etiqueta: 'Kilos' }, { id: 'ucos', etiqueta: 'UCOs' }, { id: 'valor', etiqueta: 'Venta $' }, { id: 'margen', etiqueta: 'Margen neto' }];
  const CAMPOS_MET = ['v2025', 'est2026', 'pm2026', 'baseKg', 'cmpKg', 'kg2027'];
  // Los años que aparecen en los nombres (v2025, est2026, kg2027, "Venta 2025"...) son POSICIONES del ciclo 2027, y no
  // cambian con el ciclo: v2025 es siempre el último año cerrado. El ciclo sale de listas.ciclo.
  const CICLO_NOMBRES = 2027;
  const ANIOS_SERIE = [2021, 2022, 2023, 2024, 2025, 2026, 2027];
  // columnas de la hoja Datos (= COLS_DATOS de csv_out.py), 1-based para VLOOKUP
  const COLS_DATOS = ['clave', 'linea', 'linea_larga', 'sublinea', 'rubro', 'id_rubro', 'nombre_sac', 'orden',
    'v2021', 'v2022', 'v2023', 'v2024', 'v2025', 'real_2026_ytd', 'pm_2026_resto', 'est_2026', 'pm_2026',
    'v12m', 'pm_2027_parcial', 'tea5', 'tea3', 'var_vs_2025', 'var_vs_pm', 'mn_ini', 'mn_fin', 'mn_var', 'estado', 'ucos_kg', 'valor_kg',
    'v2018', 'tea8'];                       // al final: la hoja espejo busca por posición (VLOOKUP)
  const COL_DATOS = {}; COLS_DATOS.forEach((c, i) => { COL_DATOS[c] = i + 1; });
  // columnas de la hoja Carga: key, nivel, clave, base, modo, valor, mn_manual, usuario, fecha
  const COL_CARGA = { base: 4, modo: 5, valor: 6, mn_manual: 7 };

  // ---------- helpers ----------
  /** Número desde DATOS (CSV, hojas): formato máquina, punto decimal; una coma decimal suelta se tolera. */
  function parseNum(s) {
    if (s === null || s === undefined) return null;
    if (typeof s === 'number') return isFinite(s) ? s : null;
    const t = String(s).trim();
    if (t === '') return null;
    const n = Number(t.indexOf(',') >= 0 && t.indexOf('.') < 0 ? t.replace(',', '.') : t);
    return isFinite(n) ? n : null;
  }
  /** Número desde lo que TIPEA el gerente: acepta "1.000.000", "1.500,5", "5 %", "0.05" y "12.5". null si no se entiende. */
  function parseEntrada(s) {
    if (s === null || s === undefined) return null;
    if (typeof s === 'number') return isFinite(s) ? s : null;
    let t = String(s).trim().replace(/%/g, '').replace(/\s+/g, '');
    if (t === '') return null;
    if (!/^-?[\d.,]+$/.test(t)) return null;
    const puntos = (t.match(/\./g) || []).length, comas = (t.match(/,/g) || []).length;
    if (comas > 1) return null;
    if (comas === 1) {                                   // la coma es el decimal; los puntos, miles
      if (puntos > 0 && !/^-?\d{1,3}(\.\d{3})*,\d+$/.test(t)) return null;
      t = t.replace(/\./g, '').replace(',', '.');
    } else if (puntos > 1 || /^-?\d{1,3}(\.\d{3})+$/.test(t)) {   // "1.000.000" o "1.000": miles
      if (!/^-?\d{1,3}(\.\d{3})+$/.test(t)) return null;
      t = t.replace(/\./g, '');
    }
    const n = Number(t);
    return isFinite(n) ? n : null;
  }
  function vacio(v) { return v === null || v === undefined || v === ''; }
  function str(v) { return vacio(v) ? '' : String(v).trim().normalize('NFC'); }   // NFC: 'CAFÉ' tipeado con tilde combinada también matchea
  function ratio(num, den) { return den > 0 ? num / den - 1 : null; }
  function esActivo(v) {
    const t = str(v).toLowerCase();
    return t === '' || t === 'true' || t === '1' || t === 'si' || t === 'sí' || t === 'x' || t === 'activo';
  }
  function fmtKg(n) { return n === null || n === undefined ? '' : Math.round(n).toLocaleString('es-AR'); }
  function fmtPct(n, dec) {
    if (n === null || n === undefined || !isFinite(n)) return '';
    return (n * 100).toLocaleString('es-AR', { minimumFractionDigits: dec === undefined ? 1 : dec, maximumFractionDigits: dec === undefined ? 1 : dec }) + ' %';
  }
  function fmtNum(n, dec) {
    if (n === null || n === undefined || !isFinite(n)) return '';
    return n.toLocaleString('es-AR', { minimumFractionDigits: dec || 0, maximumFractionDigits: dec || 0 });
  }
  function claveCarga(nivel, clave) { return nivel + '\u0001' + clave; }
  function cargaVacia() { return { base: '', modo: '', valor: null, mnManual: null }; }
  function cargaTieneAlgo(c) { return !!(c.base || c.modo || !vacio(c.valor) || !vacio(c.mnManual)); }

  // ---------- modelo ----------
  function metricas(d) {
    const n = k => parseNum(d[k]) || 0;
    const nn = k => parseNum(d[k]);
    return {
      v2018: n('v2018'), tea8: nn('tea8'),   // sin la columna (datos viejos) quedan en 0 / vacío
      v2021: n('v2021'), v2022: n('v2022'), v2023: n('v2023'), v2024: n('v2024'), v2025: n('v2025'),
      realYtd: n('real_2026_ytd'), pmResto: n('pm_2026_resto'), est2026: n('est_2026'), pm2026: n('pm_2026'),
      v12m: n('v12m'), pm2027: n('pm_2027_parcial'),
      tea5: nn('tea5'), tea3: nn('tea3'), varVs2025: nn('var_vs_2025'), varVsPm: nn('var_vs_pm'),
      mnIni: nn('mn_ini'), mnFin: nn('mn_fin'), mnVar: nn('mn_var'),
      ucosKg: nn('ucos_kg'), valorKg: nn('valor_kg'),
    };
  }
  function metricasCero() {
    return metricas({});
  }
  const CAMPOS_SUMA = ['v2018', 'v2021', 'v2022', 'v2023', 'v2024', 'v2025', 'realYtd', 'pmResto', 'est2026', 'pm2026', 'v12m', 'pm2027'];
  /** TEAs y variaciones 2026 que salen de los kilos (en totales y en MI + ME). */
  function derivadas(mk) {
    mk.tea8 = mk.v2018 > 0 && mk.est2026 > 0 ? Math.pow(mk.est2026 / mk.v2018, 1 / 8) - 1 : null;
    mk.tea5 = mk.v2021 > 0 && mk.est2026 > 0 ? Math.pow(mk.est2026 / mk.v2021, 1 / 5) - 1 : null;
    mk.tea3 = mk.v2023 > 0 && mk.est2026 > 0 ? Math.pow(mk.est2026 / mk.v2023, 1 / 3) - 1 : null;
    mk.varVs2025 = ratio(mk.est2026, mk.v2025);
    mk.varVsPm = ratio(mk.est2026, mk.pm2026);
    return mk;
  }
  /** Kilos MI + ME del rubro; margen y ratios quedan los de MI. */
  function sumarMe(m, e) {
    const mk = Object.assign({}, m);
    CAMPOS_SUMA.forEach(k => { mk[k] = (m[k] || 0) + (e[k] || 0); });
    return derivadas(mk);
  }

  function armarModelo(entrada) {
    const datos = entrada.datos || [], nuevos = entrada.nuevos || [], carga = entrada.carga || [], listasIn = entrada.listas || [];
    const listas = {};
    listasIn.forEach(l => { listas[str(l.nombre)] = str(l.valor); });
    const ciclo = parseNum(listas.ciclo) || CICLO_NOMBRES;
    const anualPorClave = new Map();         // clave -> { posición: ... }; en la hoja Anual los años son los reales
    (entrada.anual || []).forEach(a => {
      const k = str(a.clave), anio = parseNum(a.anio);
      if (!k || anio === null) return;
      if (!anualPorClave.has(k)) anualPorClave.set(k, {});
      anualPorClave.get(k)[anio - (ciclo - CICLO_NOMBRES)] = { kilos: parseNum(a.kilos) || 0, ucos: parseNum(a.ucos) || 0, valor: parseNum(a.valor) || 0 };
    });
    // mercado externo (canal 50, hoja ME): solo para ver la venta con el ME; el objetivo se define sobre MI
    const mePorClave = new Map();
    (entrada.me || []).forEach(d => {
      const k = str(d.clave);
      if (!k) return;
      const anual = {};
      ANIOS_SERIE.filter(a => a < 2026).forEach(a => { anual[a] = { kilos: parseNum(d['v' + a]) || 0, ucos: parseNum(d['ucos_' + a]) || 0, valor: 0 }; });
      mePorClave.set(k, { d, m: metricas(d), anual });
    });
    const bases = listas.bases ? listas.bases.split('|') : BASES.slice();
    const modos = listas.modos ? listas.modos.split('|') : MODOS.slice();

    const rubros = [];
    let maxOrden = 0;
    datos.forEach(d => {
      const orden = parseNum(d.orden) || 0;
      maxOrden = Math.max(maxOrden, orden);
      rubros.push({
        nivel: 'rubro', clave: str(d.clave), linea: str(d.linea), lineaLarga: str(d.linea_larga) || str(d.linea),
        sublinea: str(d.sublinea), rubro: str(d.rubro), nombre: str(d.nombre_sac) || str(d.rubro),
        idRubro: str(d.id_rubro), estado: str(d.estado) || 'activo', nuevo: false, orden, m: metricas(d), mnEst: null,
        anual: anualPorClave.get(str(d.clave)) || {}, me: mePorClave.get(str(d.clave)) || null,
      });
    });
    nuevos.forEach((d, i) => {
      if (!esActivo(d.activo)) return;
      rubros.push({
        nivel: 'rubro', clave: str(d.clave) || claveNuevo(d.linea, d.sublinea, d.rubro), linea: str(d.linea), lineaLarga: str(d.linea),
        sublinea: str(d.sublinea), rubro: str(d.rubro), nombre: str(d.rubro), idRubro: str(d.id_rubro), estado: 'nuevo', nuevo: true,
        orden: maxOrden + 1 + i, m: metricasCero(), mnEst: parseNum(d.mn_est), anual: {}, me: null,
      });
    });
    // rubros que venden solo en ME: filas que se ven únicamente con "Interno + Externo", al final de su sublínea
    const yaEstan = new Set(rubros.map(r => r.clave));
    let iMe = 0;
    mePorClave.forEach((e, k) => {
      if (yaEstan.has(k)) return;
      const d = e.d;
      rubros.push({
        nivel: 'rubro', clave: k, linea: str(d.linea), lineaLarga: str(d.linea_larga) || str(d.linea), sublinea: str(d.sublinea),
        rubro: str(d.rubro), nombre: str(d.rubro), idRubro: '', estado: 'soloMe', nuevo: false, soloMe: true,
        orden: maxOrden + 0.5 + (iMe++) / 1e4, m: metricasCero(), mnEst: null, anual: {}, me: e,
      });
    });
    rubros.sort((a, b) => a.orden - b.orden);

    // árbol
    const total = { nivel: 'total', clave: CLAVE_TOTAL, nombre: 'TOTALES', hijos: [] };
    const lineas = new Map(), sublineas = new Map();
    rubros.forEach(r => {
      let L = lineas.get(r.linea);
      if (!L) {
        L = { nivel: 'linea', clave: r.linea, linea: r.linea, lineaLarga: r.lineaLarga, sublinea: '', rubro: '', nombre: r.lineaLarga, hijos: [], nuevo: r.nuevo };
        lineas.set(r.linea, L); total.hijos.push(L);
      }
      const ks = r.linea + '|' + r.sublinea;
      let S = sublineas.get(ks);
      if (!S) {
        S = { nivel: 'sublinea', clave: ks, linea: r.linea, lineaLarga: r.lineaLarga, sublinea: r.sublinea, rubro: '', nombre: r.sublinea, hijos: [], nuevo: r.nuevo, padre: L };
        sublineas.set(ks, S); L.hijos.push(S);
      }
      r.padre = S;
      S.hijos.push(r);
    });

    const nodos = [], indice = new Map();
    (function rec(n) { nodos.push(n); indice.set(n.clave, n); (n.hijos || []).forEach(rec); }(total));
    // de abajo para arriba: la línea mira lo que ya se marcó en sus sublíneas
    nodos.slice().reverse().forEach(n => { if (n.nivel === 'linea' || n.nivel === 'sublinea') n.soloMe = n.hijos.every(h => !!h.soloMe); });

    const cargaMap = new Map();
    carga.forEach(c => {
      const nivel = str(c.nivel), clave = str(c.clave);
      if (!NIVELES.includes(nivel)) return;
      cargaMap.set(claveCarga(nivel, clave), {
        base: str(c.base), modo: str(c.modo), valor: parseNum(c.valor), mnManual: parseNum(c.mn_manual),
      });
    });

    return {
      ciclo, perCierre: listas.per_cierre || '', bases, modos, listas, raiz: total, nodos, indice, carga: cargaMap, hayMe: mePorClave.size > 0,
      entrada: { datos, nuevos, listas: listasIn, anual: entrada.anual || [], me: entrada.me || [] },
    };
  }

  /** Cómo se ve una base: "2026 estimado" (nombre interno) es "2027 estimado" en el ciclo 2028. */
  function textosBases(modelo) {
    const t = str(modelo.listas.bases_texto).split('|');
    return t.length === modelo.bases.length && t.every(x => x) ? t
      : modelo.bases.map(b => b.replace(/\d{4}/, a => String(+a + modelo.ciclo - CICLO_NOMBRES)));
  }
  function textoBase(modelo, base) {
    const i = modelo.bases.indexOf(base);
    return i < 0 ? str(base) : textosBases(modelo)[i];
  }
  /** Lo contrario: '' si está vacío, null si ese texto no es una base de este ciclo. */
  function baseDeTexto(modelo, texto) {
    const t = str(texto);
    return t === '' ? '' : modelo.bases[textosBases(modelo).indexOf(t)] || null;
  }
  /** El rubro de las bases con ese nombre, si hoy cuenta: ese no se agrega a mano. Un discontinuado se puede
   *  relanzar, y uno que vende solo en el mercado externo no lleva objetivo. */
  function rubroEnBases(modelo, linea, sublinea, rubro) {
    const igual = (a, b) => str(a).toLocaleUpperCase('es') === str(b).toLocaleUpperCase('es');
    return modelo.nodos.find(n => n.nivel === 'rubro' && !n.nuevo && !n.soloMe && n.estado !== 'disc' &&
      (igual(n.linea, linea) || igual(n.lineaLarga, linea)) && igual(n.sublinea, sublinea) && (igual(n.rubro, rubro) || igual(n.nombre, rubro))) || null;
  }

  function claveNuevo(linea, sublinea, rubro) { return 'NUEVO|' + str(linea) + '|' + str(sublinea) + '|' + str(rubro); }

  function getCarga(modelo, nivel, clave) {
    return modelo.carga.get(claveCarga(nivel, clave)) || cargaVacia();
  }

  // ---------- cálculo ----------
  /** opts.conME: suma el mercado externo para ver la venta total. Los % y el margen siguen siendo de MI:
   *  KG 2027 = MI 2027 (con la carga) + ME 2026 estimado (pedido del gerente 2026-10-28). Venta $ y margen
   *  quedan solo MI (la venta $ del canal 50 está en dólares).
   *  opts.excluir: Set de claves de rubro que no cuentan (productos a lanzar); una sublínea o línea que queda vacía tampoco. */
  function calcular(modelo, opts) {
    const comparar = (opts && opts.comparar) || modelo.bases[0];
    const conME = !!(opts && opts.conME) && !!modelo.hayMe;
    const excluir = (opts && opts.excluir) || new Set();
    const incluido = n => (conME || !n.soloMe) && (n.nivel === 'rubro' ? !excluir.has(n.clave) : n.nivel === 'total' || !excluir.size || n.hijos.some(incluido));
    const campoCmp = CAMPO_BASE[comparar] || 'est2026';
    const general = getCarga(modelo, 'general', CLAVE_GENERAL);
    const baseGeneral = general.base || modelo.bases[0];
    const porClave = new Map();

    function calcRubro(r) {
      const cR = getCarga(modelo, 'rubro', r.clave);
      const cS = getCarga(modelo, 'sublinea', r.padre.clave);
      const cL = getCarga(modelo, 'linea', r.padre.padre.clave);
      let baseEf = cR.base || (r.estado === 'lanzamiento' ? 'PM 2026' : (cS.base || cL.base || baseGeneral));
      let valorEf = null, modoEf = '%', origen = '';
      if (!vacio(cR.valor)) { valorEf = cR.valor; modoEf = cR.modo === 'kg' ? 'kg' : '%'; origen = 'propio'; }
      else if (!vacio(cS.valor)) { valorEf = cS.valor; origen = 'sublinea'; }
      else if (!vacio(cL.valor)) { valorEf = cL.valor; origen = 'linea'; }
      else if (!vacio(general.valor)) { valorEf = general.valor; origen = 'general'; }
      const m = r.m;
      let baseKg = r.nuevo ? 0 : (m[CAMPO_BASE[baseEf]] || 0);
      let kg2027;
      if (r.estado === 'disc' || r.soloMe) { kg2027 = 0; valorEf = null; origen = ''; }
      else if (valorEf === null) kg2027 = baseKg;
      else if (modoEf === 'kg') kg2027 = valorEf;
      else kg2027 = baseKg * (1 + valorEf);
      const mn = !vacio(cR.mnManual) ? cR.mnManual : (r.nuevo ? r.mnEst : m.mnFin);
      const cmpKgMi = m[campoCmp] || 0;
      // ME: se suma tal cual, sin %; el 2027 del ME es su 2026 estimado
      const e = conME && r.me ? r.me.m : null;
      const mv = e ? sumarMe(m, e) : m;
      const me2027 = e ? e.est2026 : 0, baseMe = e ? (e[CAMPO_BASE[baseEf]] || 0) : 0, cmpMe = e ? (e[campoCmp] || 0) : 0;
      const kgTot = kg2027 + me2027, baseTot = baseKg + baseMe, cmpKg = cmpKgMi + cmpMe;
      const f = Object.assign({}, r, {
        hijos: undefined, padre: undefined, m: mv,
        carga: cR, baseEf, modoEf, valorEf, origen, baseKg: baseTot, kg2027: kgTot,
        kgMi: kg2027, estMi: m.est2026, baseKgMi: baseKg, cmpKgMi, me2027,
        cmpKg, varBase: ratio(kgTot, baseTot), varCmp: ratio(kgTot, cmpKg),
        varEst: ratio(kgTot, mv.est2026), varPm: ratio(kgTot, mv.pm2026), var2025: ratio(kgTot, mv.v2025),
        difKg: kgTot - cmpKg, aporte: null, mn: vacio(mn) ? null : mn,
        masa2026: vacio(m.mnFin) ? null : m.est2026 * m.mnFin,
        masa2027: vacio(mn) ? null : kg2027 * mn,
        sinMargen: r.estado !== 'disc' && !r.soloMe && vacio(mn) && kg2027 !== 0,
      });
      f.met = metRubro(f, r, m, e);
      return f;
    }
    /** Métricas por kg de un lado (MI o ME); 2025 es historia: UCOs y venta $ reales del año (hoja Anual o ME),
     *  no kg × ratio de los últimos 12 meses. */
    function metDe(kg, factor, a25, baseEf) {
      const met = {};
      Object.keys(factor).forEach(id => { met[id] = {}; CAMPOS_MET.forEach(c => { met[id][c] = kg[c] * factor[id]; }); });
      ['ucos', 'valor'].forEach(id => {
        if (!met[id]) return;
        const real = a25 ? a25[id] : 0;
        met[id].v2025 = real;
        if (campoCmp === 'v2025') met[id].cmpKg = real;
        if (baseEf === 'Venta 2025') met[id].baseKg = real;
      });
      return met;
    }
    function metRubro(f, r, m, e) {
      const kg = { v2025: m.v2025, est2026: m.est2026, pm2026: m.pm2026, baseKg: f.baseKgMi, cmpKg: f.cmpKgMi, kg2027: f.kgMi };
      const met = metDe(kg, { kilos: 1, ucos: m.ucosKg || 0, valor: m.valorKg || 0, margen: f.mn || 0 }, (f.anual || {})[2025], f.baseEf);
      if (e) {   // ME: solo kilos y UCOs
        const kgMe = { v2025: e.v2025, est2026: e.est2026, pm2026: e.pm2026, baseKg: f.baseKg - f.baseKgMi, cmpKg: f.cmpKg - f.cmpKgMi, kg2027: f.me2027 };
        const mm = metDe(kgMe, { kilos: 1, ucos: e.ucosKg || m.ucosKg || 0 }, r.me.anual[2025], f.baseEf);
        ['kilos', 'ucos'].forEach(id => CAMPOS_MET.forEach(c => { met[id][c] += mm[id][c]; }));
      }
      return met;
    }

    function calcTotal(n) {
      const hijosCalc = n.hijos.filter(incluido).map(h => h.nivel === 'rubro' ? calcRubro(h) : calcTotal(h));
      const sum = k => hijosCalc.reduce((a, h) => a + (h[k] || 0), 0);
      const sumNull = k => { let hay = false, t = 0; hijosCalc.forEach(h => { if (h[k] !== null && h[k] !== undefined) { hay = true; t += h[k]; } }); return hay ? t : null; };
      const mk = {};
      CAMPOS_SUMA.forEach(k => {
        mk[k] = hijosCalc.reduce((a, h) => a + (h.m[k] || 0), 0);
      });
      derivadas(mk);
      const masa2026 = sumNull('masa2026'), masa2027 = sumNull('masa2027');
      const kg2027 = sum('kg2027'), baseKg = sum('baseKg'), cmpKg = sum('cmpKg');
      // el MN $/kg de un total es de MI (el ME no tiene margen)
      const kgMi = sum('kgMi'), estMi = sum('estMi');
      mk.mnFin = masa2026 !== null && estMi > 0 ? masa2026 / estMi : null;
      mk.mnIni = null; mk.mnVar = null;
      const c = getCarga(modelo, n.nivel === 'total' ? 'general' : n.nivel, n.nivel === 'total' ? CLAVE_GENERAL : n.clave);
      const met = {};
      METRICAS.forEach(mt => { met[mt.id] = {}; CAMPOS_MET.forEach(cp => { met[mt.id][cp] = hijosCalc.reduce((a, h) => a + (h.met[mt.id][cp] || 0), 0); }); });
      const f = Object.assign({}, n, {
        hijos: undefined, padre: undefined, m: mk, carga: c, estado: '', idRubro: '', met,
        baseEf: '', modoEf: '', valorEf: null, origen: '', baseKg, kg2027, cmpKg,
        kgMi, estMi, baseKgMi: sum('baseKgMi'), cmpKgMi: sum('cmpKgMi'), me2027: sum('me2027'),
        varBase: ratio(kg2027, baseKg), varCmp: ratio(kg2027, cmpKg),
        varEst: ratio(kg2027, mk.est2026), varPm: ratio(kg2027, mk.pm2026), var2025: ratio(kg2027, mk.v2025),
        difKg: kg2027 - cmpKg, aporte: null, mn: masa2027 !== null && kgMi > 0 ? masa2027 / kgMi : null,
        masa2026, masa2027, sinMargen: false,
      });
      porClave.set(f.clave, f);
      hijosCalc.forEach(h => { if (h.nivel === 'rubro') porClave.set(h.clave, h); });
      return f;
    }

    // recorrido en orden de visualización: total, línea, sublínea, rubros...
    const ordenadas = [];
    function visitar(n) {
      if (!incluido(n)) return;
      const f = porClave.get(n.clave);
      ordenadas.push(f);
      (n.hijos || []).forEach(visitar);
    }
    calcTotal(modelo.raiz);
    visitar(modelo.raiz);

    const tot = porClave.get(CLAVE_TOTAL);
    // comparativas de margen = las de kg, valuadas con el MN $/kg efectivo de cada rubro en los dos lados
    // (mismo criterio que los gráficos: el MN es uno solo, así que en los totales miden el mix)
    // la grilla compara siempre contra 2026 estimado (el "comparar contra" quedó solo para los gráficos)
    ordenadas.forEach(f => {
      const g = f.met.margen;
      f.difEst = f.kg2027 - f.m.est2026;
      f.varMasaEst = ratio(g.kg2027, g.est2026); f.varMasaPm = ratio(g.kg2027, g.pm2026);
      f.difMasaEst = g.kg2027 - g.est2026;
      f.varMasa2625 = ratio(g.est2026, g.v2025);
    });
    ordenadas.forEach(f => {
      f.aporte = tot.difKg !== 0 ? f.difKg / tot.difKg : null;
      f.aporteEst = tot.difEst !== 0 ? f.difEst / tot.difEst : null;
      f.aporteMasaEst = tot.difMasaEst !== 0 ? f.difMasaEst / tot.difMasaEst : null;
    });
    const sinMargen = ordenadas.filter(f => f.nivel === 'rubro' && f.sinMargen).map(f => f.clave);
    const sinRatio = ordenadas.filter(f => f.nivel === 'rubro' && f.kgMi > 0 && (vacio(f.m.ucosKg) || vacio(f.m.valorKg))).map(f => f.clave);
    const sinDatos = [];
    modelo.carga.forEach((c, k) => {
      const i = k.indexOf('\u0001'), nivel = k.slice(0, i), clave = k.slice(i + 1);
      if (nivel === 'general' || !cargaTieneAlgo(c)) return;
      const n = modelo.indice.get(clave);
      if (!n || n.nivel !== nivel) sinDatos.push({ nivel, clave });
    });
    const kpi = {
      comparar, kg2027: tot.kg2027, est2026: tot.m.est2026, pm2026: tot.m.pm2026, v2025: tot.m.v2025,
      varEst: tot.varEst, varPm: tot.varPm, var2025: tot.var2025, varCmp: tot.varCmp, difKg: tot.difKg,
      masa2026: tot.masa2026, masa2027: tot.masa2027,
      varMasa: tot.masa2026 ? tot.masa2027 / tot.masa2026 - 1 : null, sinMargen, sinDatos, sinRatio,
      conME, me2027: tot.me2027, meEst2026: tot.m.est2026 - tot.estMi,
    };
    return { filas: ordenadas, porClave, kpi, modelo, conME, excluir };
  }

  function valorMetrica(fila, metrica, campo) {
    return fila && fila.met && fila.met[metrica] ? (fila.met[metrica][campo] || 0) : 0;
  }

  /** Serie por año (real: 2022-2028 en el ciclo 2028) del nodo `clave` (TOTAL, línea, sublínea o rubro) en la métrica: 2021-2025 real (hoja Anual),
   *  2026 estimado (con PM como marca) y 2027 según el OV cargado. Margen histórico = kilos reales × mn (mide mix). */
  function serieAnual(calc, clave, metrica) {
    const modelo = calc.modelo;
    const nodo = clave === CLAVE_TOTAL ? modelo.raiz : modelo.indice.get(clave);
    if (!nodo) return [];
    const rubros = [];
    (function rec(n) { if (n.nivel === 'rubro') rubros.push(n); else (n.hijos || []).forEach(rec); }(nodo));
    const fila = calc.porClave.get(nodo.clave);
    return ANIOS_SERIE.map(pos => {
      const anio = pos + modelo.ciclo - CICLO_NOMBRES;
      if (pos === 2026) return { anio, tipo: 'est', valor: valorMetrica(fila, metrica, 'est2026'), pm: valorMetrica(fila, metrica, 'pm2026') };
      if (pos === 2027) return { anio, tipo: 'ov', valor: valorMetrica(fila, metrica, 'kg2027') };
      let v = 0;
      rubros.forEach(r => {
        const a = (r.anual || {})[pos];
        if (!a) return;
        const fr = calc.porClave.get(r.clave);
        if (metrica === 'kilos') v += a.kilos;
        else if (metrica === 'ucos') v += a.ucos;
        else if (metrica === 'valor') v += a.valor;
        else v += a.kilos * ((fr && fr.mn) || 0);
      });
      // ME: kilos y UCOs reales del año (venta $ y margen son solo MI)
      if (calc.conME && (metrica === 'kilos' || metrica === 'ucos')) rubros.forEach(r => { const b = r.me && r.me.anual[pos]; if (b) v += b[metrica]; });
      return { anio, tipo: 'real', valor: v };
    });
  }

  // ---------- cambios ----------
  /** Aplica un cambio y devuelve su registro. `modo` y `valor` son un solo dato en dos campos: el registro de cualquiera
   *  de los dos lleva el par que se veía (`visto`) y el que queda (`queda`), y así viajan, se reponen y se comparan. */
  function aplicarCambio(modelo, cambio) {
    const nivel = str(cambio.nivel), clave = str(cambio.clave), campo = str(cambio.campo);
    if (!NIVELES.includes(nivel)) throw new Error('nivel inválido: ' + nivel);
    if (!['base', 'modo', 'valor', 'mnManual'].includes(campo)) throw new Error('campo inválido: ' + campo);
    if (nivel !== 'general') {
      const n = modelo.indice.get(clave);
      if (!n || n.nivel !== nivel) throw new Error('clave desconocida: ' + nivel + ' ' + clave);
      if (n.estado === 'disc') throw new Error('rubro discontinuado: no recibe carga');
    }
    let nuevo = cambio.valor;
    if (campo === 'valor' || campo === 'mnManual') nuevo = parseNum(nuevo);
    else nuevo = str(nuevo);
    if (campo === 'modo' && nuevo === 'kg' && nivel !== 'rubro') throw new Error('kg solo en rubro');
    if (campo === 'modo' && nuevo && !MODOS.includes(nuevo)) throw new Error('modo inválido: ' + nuevo);
    if (campo === 'base' && nuevo && !modelo.bases.includes(nuevo)) throw new Error('base inválida: ' + nuevo);
    if ((campo === 'modo' || campo === 'mnManual') && nivel !== 'rubro' && !vacio(nuevo)) throw new Error(campo + ' solo en rubro');
    const k = claveCarga(nivel, clave);
    const actual = Object.assign(cargaVacia(), modelo.carga.get(k) || {});
    const anterior = actual[campo];
    const nueva = Object.assign({}, actual);
    nueva[campo] = vacio(nuevo) ? (campo === 'valor' || campo === 'mnManual' ? null : '') : nuevo;
    const cargaMap = new Map(modelo.carga);
    if (cargaTieneAlgo(nueva)) cargaMap.set(k, nueva); else cargaMap.delete(k);
    const log = { nivel, clave, campo, anterior: vacio(anterior) ? null : anterior, nuevo: vacio(nueva[campo]) ? null : nueva[campo] };
    if (PAREJA[campo]) { log.visto = parDe(actual); log.queda = parDe(nueva); }
    return { modelo: Object.assign({}, modelo, { carga: cargaMap }), log };
  }
  const PAREJA = { modo: 'valor', valor: 'modo' };
  function parDe(c) { return { modo: str(c && c.modo), valor: vacio(c && c.valor) ? null : c.valor }; }
  /** Sin modo y con modo % es lo mismo. */
  function mismoPar(a, b) { return (a.modo === 'kg') === (b.modo === 'kg') && a.valor === b.valor; }
  /** Pone cambios ya hechos sobre un modelo recién leído, que puede traer lo que guardó otra persona. Es la única forma
   *  de reponer: modo y valor van siempre juntos, para que un número nunca cambie de unidad. Falla si algo ya no se puede cargar. */
  function reponerCambios(modelo, cambios) {
    return cambios.reduce((m, c) => (c.queda ? ['modo', 'valor'] : [c.campo]).reduce((x, campo) =>
      aplicarCambio(x, { nivel: c.nivel, clave: c.clave, campo, valor: c.queda ? c.queda[campo] : c.nuevo }).modelo, m), modelo);
  }
  /** El modelo como lo veía quien está cargando esa fila: `visto` son los campos de su celda. */
  function conVisto(modelo, nivel, clave, visto) {
    const k = claveCarga(nivel, clave), carga = new Map(modelo.carga);
    carga.set(k, Object.assign(cargaVacia(), carga.get(k), visto));
    return Object.assign({}, modelo, { carga });
  }

  function filasCarga(modelo) {
    const out = [];
    modelo.carga.forEach((c, k) => {
      if (!cargaTieneAlgo(c)) return;
      const i = k.indexOf('\u0001');
      out.push({ nivel: k.slice(0, i), clave: k.slice(i + 1), base: c.base || '', modo: c.modo || '',
        valor: vacio(c.valor) ? '' : c.valor, mn_manual: vacio(c.mnManual) ? '' : c.mnManual });
    });
    const pos = n => NIVELES.indexOf(n.nivel);
    out.sort((a, b) => pos(a) - pos(b) || (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));
    return out;
  }

  /** Fusión en el servidor: parte de las filas que YA están guardadas (previas) y toma de la fila que manda el cliente
   *  solo los campos nombrados en `cambios`; el resto de la fila, y las demás filas, quedan como están. Sin fila del
   *  cliente, sus campos están vacíos. Una fila que queda sin nada se borra.
   *  `modo` y `valor` van juntos: si se tocó uno se toman los dos (0,05 con un modo kg ajeno serían 0,05 kilos).
   *  `base` y `mnManual` son independientes; `nuevo` (un alta) toma la fila entera.
   *  Conflicto = lo guardado no es lo que veía quien guarda: gana el último, pero se informa. Lo que veía es el
   *  "anterior" del primer cambio del campo; de modo y valor, el par `visto` del primer cambio de cualquiera de los dos.
   *  Si un cambio no trae `visto` y tocó uno solo, el otro es el de su propia fila. */
  const FILA_CARGA = { base: 'base', modo: 'modo', valor: 'valor', mnManual: 'mn_manual' };
  function fusionarCarga(previas, cambios, cliente) {
    const mapa = new Map();
    (previas || []).forEach(p => mapa.set(claveCarga(str(p.nivel), str(p.clave)), Object.assign({}, p)));
    const delCliente = new Map();
    (cliente || []).forEach(c => delCliente.set(claveCarga(str(c.nivel), str(c.clave)), c));
    const tocadas = [], conflictos = [], camposDe = new Map(), conVistos = new Set();
    const norm = v => (vacio(v) ? null : v);
    const leer = (fila, campo) => norm(!fila ? null : campo === 'valor' || campo === 'mnManual' ? parseNum(fila[FILA_CARGA[campo]]) : str(fila[FILA_CARGA[campo]]));
    const comparar = (k, nivel, clave, campo, esperado) => {
      const prev = mapa.get(k), enHoja = leer(prev, campo);
      const igual = conVistos.has(k) && campo === 'modo' ? (enHoja === 'kg') === (esperado === 'kg') : enHoja === esperado;
      if (!igual) conflictos.push({ nivel, clave, campo, enHoja, esperado, usuario: prev ? str(prev.usuario) : '' });
    };
    (cambios || []).forEach(c => {
      const k = claveCarga(str(c.nivel), str(c.clave));
      if (!camposDe.has(k)) { camposDe.set(k, new Set()); tocadas.push(k); }
      const campo = str(c.campo), campos = camposDe.get(k);
      if (campos.has(campo)) return;
      const primeroDelPar = !!PAREJA[campo] && !campos.has(PAREJA[campo]);
      campos.add(campo);
      if (primeroDelPar && c.visto) {
        conVistos.add(k);
        [campo, PAREJA[campo]].forEach(x => comparar(k, str(c.nivel), str(c.clave), x, norm(c.visto[x])));
        return;
      }
      if (PAREJA[campo] && conVistos.has(k)) return;
      if (campo !== 'nuevo') comparar(k, str(c.nivel), str(c.clave), campo, norm(c.anterior));
    });
    tocadas.forEach(k => {
      const fila = delCliente.get(k), prev = mapa.get(k), campos = camposDe.get(k), i = k.indexOf('\u0001');
      const nivel = k.slice(0, i), clave = k.slice(i + 1), entera = campos.has('nuevo');
      if (!entera && !conVistos.has(k)) {
        const solo = Object.keys(PAREJA).filter(c => campos.has(c));
        if (solo.length === 1) comparar(k, nivel, clave, PAREJA[solo[0]], leer(fila, PAREJA[solo[0]]));
      }
      const queda = { nivel, clave, usuario: '', fecha: '' };
      Object.keys(FILA_CARGA).forEach(c => {
        const v = leer(entera || campos.has(c) || campos.has(PAREJA[c]) ? fila : prev, c);
        queda[FILA_CARGA[c]] = v === null ? '' : v;
      });
      if (Object.values(FILA_CARGA).some(c => queda[c] !== '')) mapa.set(k, queda); else mapa.delete(k);
    });
    const filas = [];
    mapa.forEach(f => filas.push(f));
    return { filas, tocadas, conflictos };
  }

  function agregarNuevo(modelo, n) {
    const linea = str(n.linea), sublinea = str(n.sublinea), rubro = str(n.rubro);
    if (!linea || !sublinea || !rubro) throw new Error('línea, sublínea y rubro son obligatorios');
    const kg = parseNum(n.kg);
    if (kg === null) throw new Error('faltan los kilos');
    const clave = claveNuevo(linea, sublinea, rubro);
    if (modelo.indice.has(clave)) throw new Error('el rubro ya existe: ' + clave);
    const nuevo = { clave, linea, sublinea, rubro, id_rubro: str(n.idRubro), mn_est: vacio(parseNum(n.mn)) ? '' : parseNum(n.mn), activo: 'si' };
    const carga = { nivel: 'rubro', clave, base: '', modo: 'kg', valor: kg, mn_manual: '' };
    const m2 = armarModelo({
      datos: modelo.entrada.datos, nuevos: modelo.entrada.nuevos.concat([nuevo]), listas: modelo.entrada.listas,
      anual: modelo.entrada.anual, me: modelo.entrada.me, carga: filasCarga(modelo).concat([carga]),
    });
    return { modelo: m2, nuevo, carga, log: { nivel: 'rubro', clave, campo: 'nuevo', anterior: null, nuevo: kg } };
  }

  // ---------- importación ----------
  /** Qué cambia si se aplica el Excel. `noAplicadas` es lo que se escribió y no se puede usar, con el motivo;
   *  `ignoradas`, las claves que no se conocen. `modo` y `valor` se aplican juntos o no se aplica ninguno. */
  /** Número de una celda del Excel: si es un número va tal cual (el % ya viene como fracción); si es un texto se lee
   *  igual que lo que se escribe en la pantalla: "1.234" son 1234 kilos y "5" o "5%" son 5 %. */
  function numExcel(v, enPct) {
    if (typeof v !== 'string') return parseNum(v);
    const n = parseEntrada(v);
    return n !== null && enPct ? n / 100 : n;
  }
  /** Por qué no se toma un texto escrito en la otra unidad ("5%" donde van kilos, "1500 kg" donde va un %); '' si no es el caso. */
  function unidadCruzada(texto, enKg, nivel) {
    if (typeof texto !== 'string') return '';
    if (enKg) return texto.includes('%') ? 'Esta celda está en kilos. Para cargar un porcentaje, cambiá el Modo.' : '';
    if (!/^[-\d.,\s]*\d\s*(kgs?|kilos?)\.?\s*$/i.test(texto)) return '';
    return 'Esta celda está en %. ' + (nivel === 'rubro' ? 'Para cargar kilos, cambiá el Modo.' : 'Los kilos se cargan por rubro.');
  }
  /** `enPorcentaje`: la celda de Valor tiene formato de %, y ahí Excel divide por 100 lo que se escribe. */
  function diffImportacion(modelo, celdas, nuevosExcel) {
    const cambios = [], ignoradas = [], noAplicadas = [];
    (celdas || []).forEach(c => {
      const nivel = str(c.nivel), clave = str(c.clave);
      const act = getCarga(modelo, nivel, clave), valorAct = vacio(act.valor) ? null : act.valor;
      let nuevaBase = baseDeTexto(modelo, c.base);
      const nuevoModo = str(c.modo).toLowerCase(), enKg = nivel === 'rubro' && nuevoModo === 'kg';
      const sinValor = str(c.valor) === '', nuevoValor = numExcel(c.valor, !enKg);
      const no = (campo, valor, motivo) => noAplicadas.push({ nivel, clave, campo, valor, motivo });
      if (nivel !== 'general') {
        const n = modelo.indice.get(clave);
        if (!n || n.nivel !== nivel) { ignoradas.push(clave); return; }
        if (n.estado === 'disc' || n.soloMe) {
          const motivo = n.estado === 'disc' ? 'El rubro está discontinuado y no lleva carga. Para relanzarlo, cargalo en la hoja Nuevos.' : 'Vende solo en el mercado externo: no lleva carga.';
          if (nuevaBase !== (act.base || '')) no('base', c.base, motivo);
          if (nuevoModo !== (act.modo || '') && !vacio(nuevoModo) && sinValor) no('modo', c.modo, motivo);
          if (!sinValor && nuevoValor !== valorAct) no('valor', c.valor, motivo);
          return;
        }
      }
      if (nuevaBase === null) no('base', c.base, 'No es una de las bases: ' + textosBases(modelo).join(', ') + '.');
      else {
        if (nivel === 'general' && nuevaBase === modelo.bases[0] && !act.base) nuevaBase = '';   // la base por defecto equivale a vacío
        if (nuevaBase !== (act.base || '')) cambios.push({ nivel, clave, campo: 'base', anterior: act.base || null, nuevo: nuevaBase || null });
      }
      const kgAfuera = nivel !== 'rubro' && nuevoModo === 'kg';
      const malModo = kgAfuera || (nuevoModo !== '' && !MODOS.includes(nuevoModo)), malValor = !sinValor && nuevoValor === null;
      if (malModo || malValor) {
        if (malModo) no('modo', c.modo, kgAfuera ? 'Los kilos se cargan solo por rubro.' : 'El modo tiene que ser % o kg.');
        if (malValor) no('valor', c.valor, unidadCruzada(c.valor, enKg, nivel) || 'No es un número.');
        else if (nuevoValor !== valorAct) no('valor', c.valor, 'Va junto con el modo, que no se pudo usar.');
        return;
      }
      const modoAct = act.modo || '';
      const textoPct = unidadCruzada(c.valor, enKg, nivel);
      if (enKg && !sinValor && (textoPct || (nuevoValor !== valorAct && c.enPorcentaje && typeof c.valor === 'number'))) {
        if (nuevoModo !== modoAct) no('modo', c.modo, 'Va junto con el valor, que no se pudo usar.');
        no('valor', textoPct ? c.valor : String(Math.round(c.valor * 1e6) / 1e4).replace('.', ',') + '%', textoPct
          || 'El modo es kg pero la celda tiene formato de porcentaje, y Excel divide por 100 lo que se escribe ahí. Cambiá el formato de la celda a Número y escribí los kilos de nuevo.');
        return;
      }
      if (nivel === 'rubro' && nuevoModo !== modoAct && !(nuevoValor === null && valorAct === null) && (nuevoModo === 'kg' || modoAct === 'kg')) {
        cambios.push({ nivel, clave, campo: 'modo', anterior: modoAct || null, nuevo: nuevoModo || null });
      }
      if (nuevoValor !== valorAct) cambios.push({ nivel, clave, campo: 'valor', anterior: valorAct, nuevo: nuevoValor });
    });
    const nuevos = [];
    const porNombreLinea = new Map();
    modelo.raiz.hijos.forEach(L => { porNombreLinea.set(L.nombre, L.clave); porNombreLinea.set(L.clave, L.clave); });
    (nuevosExcel || []).forEach(n => {
      let linea = str(n.linea);
      const sublinea = str(n.sublinea), rubro = str(n.rubro), kg = numExcel(n.kg_2027), mn = numExcel(n.mn);
      const no = motivo => noAplicadas.push({ nivel: 'rubro', clave: [linea, sublinea, rubro].filter(x => x).join('|'), campo: 'nuevo', valor: vacio(n.kg_2027) ? null : n.kg_2027, motivo });
      if (!linea || !sublinea || !rubro) { if (linea || sublinea || rubro || !vacio(n.kg_2027)) no('Faltan la línea, la sublínea o el rubro.'); return; }
      linea = porNombreLinea.get(linea) || linea;
      const clave = claveNuevo(linea, sublinea, rubro);
      const yaEsta = modelo.nodos.find(x => x.nivel === 'rubro' && x.nuevo && str(x.clave).toLocaleUpperCase('es') === clave.toLocaleUpperCase('es'));
      if (yaEsta) {
        const mismos = kg !== null && getCarga(modelo, 'rubro', yaEsta.clave).valor === kg;
        no(mismos ? 'Ya está agregado, con esos mismos kilos.' : 'Ya está agregado: para cambiar sus kilos, cargalos en su fila de la hoja principal.');
        return;
      }
      if (rubroEnBases(modelo, linea, sublinea, rubro)) { no('Ya está en las bases: cargá sus kilos en su fila.'); return; }
      if (nuevos.some(x => claveNuevo(x.linea, x.sublinea, x.rubro) === clave)) { no('Está dos veces en la hoja Nuevos: vale la primera.'); return; }
      if (unidadCruzada(n.kg_2027, true)) { no('Los kilos están escritos como porcentaje.'); return; }
      if (kg === null) { no('Faltan los kilos.'); return; }
      if (mn === null && str(n.mn) !== '') noAplicadas.push({ nivel: 'rubro', clave: [linea, sublinea, rubro].join('|'), campo: 'mnManual', valor: n.mn, motivo: 'No es un número: el rubro se agrega sin margen.' });
      nuevos.push({ linea, sublinea, rubro, idRubro: str(n.id_rubro), kg, mn });
    });
    return { cambios, nuevos, ignoradas, noAplicadas };
  }

  // ---------- Excel para trabajar offline (fórmulas de la spec v1) ----------
  // "MN $/kg ini / fin" son la historia. El efectivo es el de la pantalla: el cargado a mano o, si no hay, el último; con ese
  // sale la masa. Va después de la clave porque importar busca las columnas por posición.
  const colsExcel = ciclo => { const a = n => String(ciclo - n); return ['Nivel', 'Línea', 'Sublínea', 'Rubro', 'ID', 'Estado', a(6), a(5), a(4), a(3), a(2), a(1) + ' estimado', 'PM ' + a(1),
    '12M a cierre', 'TEA 5a', 'TEA 3a', a(1) + ' vs ' + a(2), a(1) + ' vs PM', 'Base', 'Modo', 'Valor', 'Base efectiva', 'Modo efectivo',
    'Valor efectivo', 'Origen', 'Base kg', 'KG ' + a(0), 'Var vs base', 'Var vs ' + a(1) + ' est', 'Var vs PM ' + a(1), 'Dif kg vs ' + a(1) + ' est', 'Aporte',
    'MN $/kg ini', 'MN $/kg fin', 'Var MN', 'Masa margen ' + a(0), 'clave', 'MN $/kg efectivo']; };
  const COLS = colsExcel(CICLO_NOMBRES);     // las posiciones no cambian con el ciclo; los títulos sí
  function colLetra(i) { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  const C = {}; COLS.forEach((n, i) => { C[n] = colLetra(i); });
  const NIVEL_ETIQUETA = { total: 'TOTALES', linea: 'Línea', sublinea: 'SUBLÍNEA', rubro: 'RUBRO' };

  /** El Excel es siempre de MI, aunque en pantalla se esté viendo con el ME. */
  function hojaExcel(calc, modelo) { return armarHoja(calc.conME ? calcular(modelo, { comparar: calc.kpi.comparar, excluir: calc.excluir }) : calc, modelo, false); }
  /** La misma hoja, pero con fórmulas que buscan en Datos y Carga: vive dentro del Sheet y se actualiza sola. */
  function hojaEspejo(modelo, excluir) { return armarHoja(calcular(modelo, { comparar: BASES[0], excluir }), modelo, true); }

  function armarHoja(calc, modelo, espejo) {
    const filas = [], formulas = new Map(), filaPorClave = new Map(), validaciones = [], formatos = new Map();
    // la hoja espejo busca en Carga, que guarda los nombres internos
    const verBase = b => (espejo ? b : textoBase(modelo, b));
    const LISTAS = espejo ? 'Listas!$E$2:$E$4' : 'Listas!$A$2:$A$4';
    const vkDatos = (r, col, vacioStr) => 'IFERROR(VLOOKUP($AK' + r + ',Datos!$A:$AC,' + COL_DATOS[col] + ',0),' + (vacioStr ? '""' : '0') + ')';
    const vkCarga = (nivel, claveRef, campo) => 'IFERROR(VLOOKUP("' + nivel + '|"&' + claveRef + ',Carga!$A:$G,' + COL_CARGA[campo] + ',0),"")';
    formatos.set('U2', 'pct');
    const general = getCarga(modelo, 'general', CLAVE_GENERAL);
    filas.push(['OV ' + modelo.ciclo + ' - Paso 1']);
    const f2 = new Array(COLS.length).fill('');
    f2[17] = 'Base general'; f2[18] = verBase(general.base || modelo.bases[0]); f2[19] = '% general'; f2[20] = vacio(general.valor) ? '' : general.valor; f2[36] = CLAVE_GENERAL;
    if (espejo) {
      f2[18] = ''; f2[20] = '';
      const vb = 'VLOOKUP("general|GENERAL",Carga!$A:$G,' + COL_CARGA.base + ',0)';
      formulas.set('S2', 'IFERROR(IF(' + vb + '="",Listas!$E$2,' + vb + '),Listas!$E$2)');
      formulas.set('U2', 'IFERROR(VLOOKUP("general|GENERAL",Carga!$A:$G,' + COL_CARGA.valor + ',0),"")');
    }
    filas.push(f2);
    const f3 = new Array(COLS.length).fill(''); filas.push(f3);
    // con formato de % (el de casi todos), Excel guarda 15 cuando se escribe 1500
    if (!espejo) f3[18] = 'Para cargar kilos: poné kg en Modo y dale formato Número a la celda de Valor antes de escribir.';
    const f4 = new Array(COLS.length).fill(''); f4[11] = 'Total ' + (modelo.ciclo - 1) + ' est'; f4[26] = 'Total KG ' + modelo.ciclo; f4[27] = 'Var'; f4[35] = 'Masa margen'; filas.push(f4);
    filas.push(colsExcel(modelo.ciclo));
    formulas.set('L3', 'L6'); formulas.set('AA3', 'AA6'); formulas.set('AB3', 'AB6'); formulas.set('AJ3', 'AJ6');
    validaciones.push({ ref: 'S2', col: 'S', lista: 'Listas!$A$2:$A$4' });

    // asignar filas
    let nro = 6;
    calc.filas.forEach(f => { filaPorClave.set(f.clave, nro); nro += 1; });
    const rangoHijos = {};
    modelo.nodos.forEach(n => {
      if (!filaPorClave.has(n.clave)) return;          // rubros / sublíneas solo ME: no van al Excel
      if (n.nivel === 'sublinea') {
        const rs = n.hijos.filter(h => filaPorClave.has(h.clave)).map(h => filaPorClave.get(h.clave));
        rangoHijos[n.clave] = { desde: Math.min.apply(null, rs), hasta: Math.max.apply(null, rs) };
      } else if (n.nivel === 'linea' || n.nivel === 'total') {
        rangoHijos[n.clave] = n.hijos.filter(h => filaPorClave.has(h.clave)).map(h => filaPorClave.get(h.clave));
      }
    });

    const SUMCOLS = ['G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'Z', 'AA', 'AE', 'AF', 'AJ'];
    function formulasRatio(r) {
      formulas.set('O' + r, 'IF(AND(G' + r + '>0,L' + r + '>0),(L' + r + '/G' + r + ')^(1/5)-1,"")');
      formulas.set('P' + r, 'IF(AND(I' + r + '>0,L' + r + '>0),(L' + r + '/I' + r + ')^(1/3)-1,"")');
      formulas.set('Q' + r, 'IF(K' + r + '>0,L' + r + '/K' + r + '-1,"")');
      formulas.set('R' + r, 'IF(M' + r + '>0,L' + r + '/M' + r + '-1,"")');
      formulas.set('AB' + r, 'IF(Z' + r + '>0,AA' + r + '/Z' + r + '-1,"")');
      formulas.set('AC' + r, 'IF(L' + r + '>0,AA' + r + '/L' + r + '-1,"")');
      formulas.set('AD' + r, 'IF(M' + r + '>0,AA' + r + '/M' + r + '-1,"")');
      formulas.set('AE' + r, 'AA' + r + '-L' + r);
      formulas.set('AF' + r, 'IF($AE$6<>0,AE' + r + '/$AE$6,"")');
      formulas.set('AI' + r, 'IF(AND(AG' + r + '<>"",AG' + r + '>0),AH' + r + '/AG' + r + '-1,"")');
    }

    calc.filas.forEach(f => {
      const r = filaPorClave.get(f.clave);
      const fila = new Array(COLS.length).fill('');
      fila[0] = NIVEL_ETIQUETA[f.nivel];
      fila[1] = f.nivel === 'total' ? 'TOTALES' : f.lineaLarga;
      fila[2] = f.nivel === 'linea' ? 'TOTALES' : f.sublinea;
      fila[3] = f.nivel === 'sublinea' ? 'TOTALES' : (f.nivel === 'rubro' ? f.nombre : '');
      fila[4] = f.nivel === 'rubro' ? (f.idRubro === '' ? '' : (parseNum(f.idRubro) !== null ? parseNum(f.idRubro) : f.idRubro)) : '';
      fila[5] = f.nivel === 'rubro' ? f.estado : '';
      fila[36] = f.nivel === 'total' ? CLAVE_TOTAL : f.clave;
      if (f.nivel === 'rubro') {
        [f.m.v2021, f.m.v2022, f.m.v2023, f.m.v2024, f.m.v2025, f.m.est2026, f.m.pm2026, f.m.v12m].forEach((v, i) => { fila[6 + i] = v; });
        fila[32] = vacio(f.m.mnIni) ? '' : f.m.mnIni; fila[33] = vacio(f.m.mnFin) ? '' : f.m.mnFin; fila[37] = vacio(f.mn) ? '' : f.mn;
        fila[18] = verBase(f.carga.base || ''); fila[19] = f.carga.modo || ''; fila[20] = vacio(f.carga.valor) ? '' : f.carga.valor;
        if (espejo) {
          [6, 7, 8, 9, 10, 11, 12, 13].forEach(i => { fila[i] = ''; });
          [['G', 'v2021'], ['H', 'v2022'], ['I', 'v2023'], ['J', 'v2024'], ['K', 'v2025'], ['L', 'est_2026'], ['M', 'pm_2026'], ['N', 'v12m']]
            .forEach(([col, campo]) => formulas.set(col + r, vkDatos(r, campo, false)));
          fila[32] = ''; fila[33] = '';
          formulas.set('AG' + r, vkDatos(r, 'mn_ini', true));
          const vkMn = 'VLOOKUP("rubro|"&$AK' + r + ',Carga!$A:$G,' + COL_CARGA.mn_manual + ',0)';
          const respaldo = f.nuevo ? (vacio(f.mnEst) ? '""' : String(f.mnEst))
            : 'VLOOKUP($AK' + r + ',Datos!$A:$AC,' + COL_DATOS.mn_fin + ',0)';
          const respaldoSeguro = f.nuevo ? respaldo : vkDatos(r, 'mn_fin', true);
          formulas.set('AH' + r, 'IFERROR(IF(' + vkMn + '<>"",' + vkMn + ',' + respaldo + '),' + respaldoSeguro + ')');
          fila[18] = ''; fila[19] = ''; fila[20] = ''; fila[37] = '';
          formulas.set('AL' + r, 'AH' + r);
          formulas.set('S' + r, vkCarga('rubro', '$AK' + r, 'base'));
          formulas.set('T' + r, vkCarga('rubro', '$AK' + r, 'modo'));
          formulas.set('U' + r, vkCarga('rubro', '$AK' + r, 'valor'));
        }
        const fmtValor = f.carga.modo === 'kg' ? 'kg' : 'pct';
        formatos.set('U' + r, fmtValor); formatos.set('X' + r, fmtValor);
        const rs = filaPorClave.get(f.padre ? f.padre.clave : modelo.indice.get(f.clave).padre.clave);
        const rl = filaPorClave.get(modelo.indice.get(f.clave).padre.padre.clave);
        formulas.set('V' + r, 'IF(S' + r + '<>"",S' + r + ',IF(F' + r + '="lanzamiento","' + verBase('PM 2026') + '",IF(S' + rs + '<>"",S' + rs + ',IF(S' + rl + '<>"",S' + rl + ',$S$2))))');
        formulas.set('X' + r, 'IF(U' + r + '<>"",U' + r + ',IF(U' + rs + '<>"",U' + rs + ',IF(U' + rl + '<>"",U' + rl + ',$U$2)))');
        formulas.set('W' + r, 'IF(U' + r + '<>"",IF(T' + r + '="kg","kg","%"),"%")');
        formulas.set('Y' + r, 'IF(U' + r + '<>"","propio",IF(U' + rs + '<>"","sublínea",IF(U' + rl + '<>"","línea",IF($U$2<>"","general",""))))');
        formulas.set('Z' + r, 'CHOOSE(MATCH(V' + r + ',' + LISTAS + ',0),L' + r + ',M' + r + ',K' + r + ')');
        formulas.set('AA' + r, f.estado === 'disc' ? '0' : 'IF(X' + r + '="",Z' + r + ',IF(W' + r + '="kg",X' + r + ',Z' + r + '*(1+X' + r + ')))');
        formulas.set('AJ' + r, 'IF(AL' + r + '<>"",AA' + r + '*AL' + r + ',"")');
        formulasRatio(r);
        if (f.estado !== 'disc') {
          validaciones.push({ ref: 'S' + r, col: 'S', lista: 'Listas!$A$2:$A$4' });
          validaciones.push({ ref: 'T' + r, col: 'T', lista: '"%,kg"' });
        }
      } else {
        fila[18] = verBase(f.carga.base || ''); fila[20] = vacio(f.carga.valor) ? '' : f.carga.valor;
        if (f.nivel === 'total') { fila[18] = ''; fila[20] = ''; }
        if (espejo && f.nivel !== 'total') {
          fila[18] = ''; fila[20] = '';
          formulas.set('S' + r, vkCarga(f.nivel, '$AK' + r, 'base'));
          formulas.set('U' + r, vkCarga(f.nivel, '$AK' + r, 'valor'));
        }
        const rango = rangoHijos[f.clave];
        SUMCOLS.forEach(col => {
          if (f.nivel === 'sublinea') formulas.set(col + r, 'SUM(' + col + rango.desde + ':' + col + rango.hasta + ')');
          else formulas.set(col + r, rango.map(x => col + x).join('+'));
        });
        if (f.nivel === 'sublinea') {
          formulas.set('AG' + r, 'IF(SUM(L' + rango.desde + ':L' + rango.hasta + ')>0,SUMPRODUCT(AG' + rango.desde + ':AG' + rango.hasta + ',L' + rango.desde + ':L' + rango.hasta + ')/SUM(L' + rango.desde + ':L' + rango.hasta + '),"")');
        } else {
          formulas.set('AG' + r, 'IF(L' + r + '>0,(' + rango.map(x => 'IF(AG' + x + '<>"",AG' + x + '*L' + x + ',0)').join('+') + ')/L' + r + ',"")');
        }
        // el histórico, pesado con los kilos del OV: así "Var MN" sigue siendo de la historia aunque haya márgenes a mano
        formulas.set('AH' + r, 'IF(AA' + r + '>0,' + (f.nivel === 'sublinea'
          ? 'SUMPRODUCT(AH' + rango.desde + ':AH' + rango.hasta + ',AA' + rango.desde + ':AA' + rango.hasta + ')'
          : '(' + rango.map(x => 'IF(AH' + x + '<>"",AH' + x + '*AA' + x + ',0)').join('+') + ')') + '/AA' + r + ',"")');
        formulas.set('AL' + r, 'IF(AA' + r + '>0,AJ' + r + '/AA' + r + ',"")');
        formulasRatio(r);
        if (f.nivel !== 'total') validaciones.push({ ref: 'S' + r, col: 'S', lista: 'Listas!$A$2:$A$4' });
        formatos.set('U' + r, 'pct'); formatos.set('X' + r, 'pct');
      }
      filas.push(fila);
    });
    return { filas, formulas, filaPorClave, validaciones, formatos, colClave: C.clave, cols: C, filaDatos: 6 };
  }

  // ---------- Para ADM COM ----------
  const headerAdmCom = ciclo => { const a = n => ciclo - n; return ['Linea', 'Sublinea', 'Rubro', 'ID', 'DISC', a(6), a(5), a(4), a(3), a(2), a(1) + ' estimado', 'PM ' + a(1), '12M',
    'TEA -5', 'TEA -3', a(1) + ' vs ' + a(2), a(1) + ' vs PM', 'VAR ' + a(0), 'KG ' + a(0), 'Vs PM', 'Dif kgs est', 'Aporte a kgs']; };
  /** Las salidas (ADM COM, Resultado) van siempre contra 2026 estimado, no contra la comparación en pantalla. */
  function calcExport(calc, modelo, excluir) {
    return modelo ? calcular(modelo, { comparar: BASES[0], excluir }) : calc;
  }
  /** Sale con lo que se ve: si los productos a lanzar están en No, no van. */
  function filasAdmCom(calc, modelo) {
    calc = calcExport(calc, modelo, calc.excluir);
    const out = [headerAdmCom((modelo || calc.modelo).ciclo)];
    const v = x => (x === null || x === undefined ? '' : x);
    calc.filas.forEach(f => {
      const m = f.m;
      out.push([
        f.nivel === 'total' ? 'TOTALES' : f.lineaLarga,
        f.nivel === 'linea' ? 'TOTALES' : (f.nivel === 'total' ? '' : f.sublinea),
        f.nivel === 'sublinea' ? 'TOTALES' : (f.nivel === 'rubro' ? f.nombre : ''),
        f.nivel === 'rubro' && f.idRubro !== '' ? (parseNum(f.idRubro) !== null ? parseNum(f.idRubro) : f.idRubro) : '',
        f.nivel === 'rubro' && f.estado === 'disc' ? 'disc' : '',
        m.v2021, m.v2022, m.v2023, m.v2024, m.v2025, m.est2026, m.pm2026, m.v12m,
        v(m.tea5), v(m.tea3), v(m.varVs2025), v(m.varVsPm),
        v(f.varBase), f.kg2027, v(f.varPm), f.kg2027 - m.est2026, v(f.aporte),
      ]);
    });
    return out;
  }

  /** Hoja Resultado: el OV oficial, sin los productos a lanzar (`excluir`); no depende de cómo esté el botón de quien guarda. */
  function filasResultado(calc, modelo, excluir) {
    calc = calcExport(calc, modelo, excluir);
    const cab = ['nivel', 'clave', 'linea', 'sublinea', 'rubro', 'id_rubro', 'estado', 'v2021', 'v2022', 'v2023', 'v2024', 'v2025', 'est_2026', 'pm_2026', 'v12m',
      'base_ef', 'modo_ef', 'valor_ef', 'origen', 'base_kg', 'kg_2027', 'var_base', 'var_2026_est', 'var_pm_2026', 'var_2025', 'dif_kg_vs_2026_est', 'aporte', 'mn', 'masa_2026', 'masa_2027'];
    const v = x => (x === null || x === undefined ? '' : x);
    const out = [cab];
    calc.filas.forEach(f => out.push([f.nivel, f.clave, f.nivel === 'total' ? '' : f.lineaLarga, f.sublinea || '', f.nivel === 'rubro' ? f.nombre : '', f.idRubro || '', f.estado || '',
      f.m.v2021, f.m.v2022, f.m.v2023, f.m.v2024, f.m.v2025, f.m.est2026, f.m.pm2026, f.m.v12m,
      f.baseEf, f.modoEf, v(f.valorEf), f.origen, f.baseKg, f.kg2027, v(f.varBase), v(f.varEst), v(f.varPm), v(f.var2025), f.kg2027 - f.m.est2026,
      v(f.aporte), v(f.mn), v(f.masa2026), v(f.masa2027)]));
    return out;
  }

  // ---------- comparativo con la versión anterior (2026-12-16) ----------
  /** Hoja "Anterior" (anterior.csv, archivar_version.js): la versión anterior por rubro. est_2026 = real_ytd + pm_cerrado + pm_resto. */
  const COLS_ANTERIOR = ['clave', 'linea', 'sublinea', 'rubro', 'est_2026', 'real_ytd', 'pm_cerrado', 'pm_resto', 'pm_2026', 'base_ef', 'modo_ef', 'valor_ef', 'kg_2027', 'mn'];
  const EFECTOS = ['venta', 'pm', 'nuevos', 'mkt', 'precio'];
  /** Productos a lanzar: los rubros que no estaban en la versión anterior (sin versión anterior, ninguno). */
  function clavesLanzar(modelo, anterior) {
    if (!anterior || !anterior.length) return new Set();
    const ant = new Set(anterior.map(a => str(a.clave)));
    return new Set(modelo.nodos.filter(n => n.nivel === 'rubro' && !n.soloMe && !ant.has(n.clave)).map(n => n.clave));
  }
  /** Reparte la diferencia del OV 2027 entre la versión anterior y la actual (solo MI). Por rubro, en este orden:
   *    venta  = con la carga anterior, venta real de los meses que cerraron contra el PM que tenían
   *    pm     = con la carga anterior, cambio del PM (el resto del año en el 2026 est, o el PM 12M si esa es la base)
   *    nuevos = PM 12M de los rubros que no estaban
   *    mkt    = lo que cambia por la carga (base, %, kg) con los datos actuales
   *  En margen, esos kg van al MN $/kg anterior y `precio` es el cambio del MN $/kg (o el margen de un rubro que no tenía).
   *  Los efectos suman siempre la diferencia. Devuelve Map clave -> { kg, masa, det } con los totales por nivel, o null.
   *  opts.sinNuevos: los rubros que no estaban en la versión anterior no cuentan (ni fila ni totales). */
  function comparativo(modelo, anterior, opts) {
    const sinNuevos = !!(opts && opts.sinNuevos);
    if (!anterior || !anterior.length) return null;
    const calc = calcular(modelo, {});
    const ant = new Map(anterior.map(a => [str(a.clave), a]));
    const cero = () => ({ ant: 0, act: 0, venta: 0, pm: 0, nuevos: 0, mkt: 0, precio: 0, estAnt: 0, estAct: 0 });
    const out = new Map();
    const nodo = k => { if (!out.has(k)) out.set(k, { kg: cero(), masa: cero(), det: null }); return out.get(k); };
    const sumar = (claves, kg, masa) => claves.forEach(k => { const n = nodo(k); Object.keys(kg).forEach(c => { n.kg[c] += kg[c]; n.masa[c] += masa[c]; }); });
    const num = v => parseNum(v) || 0;
    nodo(CLAVE_TOTAL);
    calc.filas.filter(f => f.nivel === 'rubro' && !f.soloMe).forEach(f => {
      const a = ant.get(f.clave), kg = cero(), masa = cero(), m = f.m, det = { esNuevo: !a };
      if (!a && sinNuevos) return;
      ant.delete(f.clave);
      kg.act = f.kg2027; masa.act = f.masa2027 || 0;
      kg.estAct = m.est2026 || 0; kg.estAnt = a ? num(a.est_2026) : 0;
      if (!a) {
        kg.nuevos = m.pm2026 || 0;
        kg.mkt = kg.act - kg.nuevos;
        masa.nuevos = kg.nuevos * (f.mn || 0); masa.mkt = kg.mkt * (f.mn || 0);
      } else {
        const base = str(a.base_ef), v = num(a.valor_ef), mn0 = parseNum(a.mn);
        kg.ant = num(a.kg_2027);
        const kgDatos = f.estado === 'disc' ? 0 : str(a.modo_ef) === 'kg' ? v : (m[CAMPO_BASE[base]] || 0) * (1 + v);
        if (base === '2026 estimado' && str(a.modo_ef) !== 'kg') {
          det.difVenta = m.realYtd - num(a.real_ytd) - num(a.pm_cerrado);
          det.difPm = m.pmResto - num(a.pm_resto);
          kg.venta = det.difVenta * (1 + v);
        }
        kg.pm = kgDatos - kg.ant - kg.venta;
        kg.mkt = kg.act - kgDatos;
        Object.assign(det, { base, modo: str(a.modo_ef), valor: parseNum(a.valor_ef), mn: mn0, ventaReal: m.realYtd - num(a.real_ytd), pmCerrado: num(a.pm_cerrado),
          pmRestoAnt: num(a.pm_resto), pmResto: m.pmResto, pm12Ant: num(a.pm_2026), pm12: m.pm2026, estAnt: num(a.est_2026), est: m.est2026 });
        masa.ant = kg.ant * (mn0 || 0);
        ['venta', 'pm', 'mkt'].forEach(c => { masa[c] = kg[c] * (mn0 || 0); });
        masa.precio = masa.act - kg.act * (mn0 || 0);
      }
      sumar([CLAVE_TOTAL, f.linea, f.linea + '|' + f.sublinea, f.clave], kg, masa);
      Object.assign(det, { baseAct: f.baseEf, modoAct: f.modoEf, valorAct: f.valorEf, mnAct: f.mn });
      nodo(f.clave).det = det;
    });
    // rubros que estaban y ya no son fila: su OV sale por PM (no tienen fila propia, pero los totales cierran)
    ant.forEach(a => {
      const kg = cero(), masa = cero();
      kg.estAnt = num(a.est_2026); kg.ant = num(a.kg_2027); kg.pm = -kg.ant; masa.ant = kg.ant * num(a.mn); masa.pm = -masa.ant;
      sumar([CLAVE_TOTAL, str(a.linea), str(a.linea) + '|' + str(a.sublinea)], kg, masa);
    });
    out.forEach(n => [n.kg, n.masa].forEach(x => { x.dif = x.act - x.ant; x.var = ratio(x.act, x.ant); }));
    // OV 2027 contra el 2026 estimado que tenía cada versión (siempre en kg)
    out.forEach(n => { n.kg.varEstAnt = ratio(n.kg.ant, n.kg.estAnt); n.kg.varEstAct = ratio(n.kg.act, n.kg.estAct); });
    return out;
  }

  return {
    BASES, MODOS, NIVELES, CLAVE_GENERAL, CLAVE_TOTAL, COLS_EXCEL: COLS, COL: C,
    parseNum, parseEntrada, fmtKg, fmtPct, fmtNum, armarModelo, calcular, aplicarCambio, filasCarga, agregarNuevo, diffImportacion,
    textoBase, textosBases, baseDeTexto, rubroEnBases, hojaExcel, hojaEspejo, filasAdmCom, filasResultado, fusionarCarga, reponerCambios, unidadCruzada, conVisto, parDe, mismoPar, claveNuevo, getCarga, claveCarga,
    METRICAS, ANIOS_SERIE, COLS_DATOS, valorMetrica, serieAnual, comparativo, clavesLanzar, COLS_ANTERIOR, EFECTOS,
  };
}));
