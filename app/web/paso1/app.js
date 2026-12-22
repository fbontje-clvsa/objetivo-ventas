/* Paso 1 - interfaz. Usa window.OV (calculo.js) y google.script.run, que acá es web/comun/api.js.
   Los nombres con año (est2026, kg2027, "PM 2026") son posiciones y no cambian con el ciclo; todo lo que se ve sale
   de T, los textos del ciclo que manda el servidor, y de las listas de las bases (bases_texto, est_texto, pm12_texto). */
(function () {
  'use strict';
  const OV = window.OV;
  const T = JSON.parse(document.getElementById('ov-datos').textContent).textos;
  const DOS = anio => anio.slice(2);
  const $ = sel => document.querySelector(sel);
  const el = (tag, attrs, children) => {
    const e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(k => {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(c => { if (c !== null && c !== undefined) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  };
  /** Rótulo + control. A un campo lo nombra su <label>; a un grupo de botones, su aria-label. */
  let nroCtl = 0;
  function ctl(rotulo, control) {
    const campo = /^(INPUT|SELECT)$/.test(control.tagName);
    if (campo && !control.id) control.id = 'ctl-' + (nroCtl += 1);
    if (campo) { if (!control.dataset.foco) control.dataset.foco = 'ctl|' + rotulo; } else control.setAttribute('aria-label', rotulo);
    if (!campo && !control.getAttribute('role')) control.setAttribute('role', 'group');
    return el('div', { class: 'ctl' }, [el(campo ? 'label' : 'span', { class: 'rotulo', for: campo ? control.id : null, text: rotulo }), control]);
  }
  const ICO_ATTR = 'width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  const ICO_MARGEN = '<svg ' + ICO_ATTR + '><circle cx="12" cy="12" r="10"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 18V6"/></svg>';
  const ICO_IMPORTAR = '<svg ' + ICO_ATTR + '><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>';
  const ICO_EXPORTAR = '<svg ' + ICO_ATTR + '><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/></svg>';
  const ICO_ALERTA ='<svg ' + ICO_ATTR + '><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs, text) => {
    const e = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach(k => e.setAttribute(k, attrs[k]));
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const COLORES = { v2025: '#9AA3B5', est2026: '#6F8FD1', pm2026: '#FFC20E', kg2027: '#123C8C', masa2026: '#6F8FD1', masa2027: '#0E9A78' };

  const estado = {
    modelo: null, calc: null, comparar: '2026 estimado', usuario: '', cambios: [],
    filtroLinea: '', filtroSubl: '', filtroRubro: '', busqueda: '', verDisc: false, colapsadas: new Set(), lineaGraf: null, sublGraf: null, guardando: false, listas: {},
    // aviso = { titulo, texto } o { conflictos }; apartados = filas que el servidor no aceptó, con lo que se escribió
    aviso: null, apartados: [], guardada: new Map(),
    // enviando = los cambios del guardado en curso (los nuevos van a `cambios`); inciertos = lo que pudo haber entrado sin que lo sepamos
    enviando: [], inciertos: new Map(),
    metrica: 'kilos', grafico: 0,
    // mercado externo: solo para ver (pedido del gerente 2026-10-28); arranca siempre apagado
    conME: false,
    // verGraficos = vista "Gráficos" (página propia con todos los gráficos); si no, vista "Tabla" (2026-10-27)
    verGraficos: leerPref('vistaGraficos', false), verMargen: leerPref('verMargen', true),
    anchos: leerAnchos(),
    // vista "Comparativo": qué cambió contra la versión anterior y por qué (pedido 2026-12-16); arranca apagada
    verComp: false, anterior: [], comp: null, compMasa: false,
    // botón Productos a lanzar Sí / No, el mismo para las tres vistas (pedido 2026-12-16): arranca en No,
    // no cuentan en el OV hasta que se lancen. No toca la carga.
    sinLanzar: true, lanzar: new Set(),
    compOcultas: leerLista('compOcultas', ['estAnt', 'estAct']),
  };
  // ancho de las columnas de jerarquía (px); el usuario las arrastra y quedan guardadas en el navegador
  const ANCHO_MIN = 60, ANCHO_MAX = 480;
  function leerAnchos() {
    const def = { c1: 118, c2: 112, c3: 190 };
    try { const g = JSON.parse(localStorage.getItem('ov-paso1-anchos') || '{}'); Object.keys(def).forEach(k => { if (+g[k] > 0) def[k] = +g[k]; }); } catch (e) { /* queda el default */ }
    return def;
  }
  function guardarAnchos() {
    try { localStorage.setItem('ov-paso1-anchos', JSON.stringify(estado.anchos)); } catch (e) { /* sin almacenamiento: queda solo en la sesión */ }
  }
  function leerPref(nombre, porDefecto) {
    try { const v = localStorage.getItem('ov-paso1-' + nombre); return v === null ? porDefecto : v === '1'; } catch (e) { return porDefecto; }
  }
  function guardarPref(nombre, valor) {
    try { localStorage.setItem('ov-paso1-' + nombre, valor ? '1' : '0'); } catch (e) { /* sin almacenamiento: queda solo en la sesión */ }
  }
  function leerLista(nombre, porDefecto) {
    try { const v = JSON.parse(localStorage.getItem('ov-paso1-' + nombre)); return Array.isArray(v) ? v : porDefecto; } catch (e) { return porDefecto; }
  }
  function guardarLista(nombre, lista) {
    try { localStorage.setItem('ov-paso1-' + nombre, JSON.stringify(lista)); } catch (e) { /* sin almacenamiento: queda solo en la sesión */ }
  }

  // ---------- servidor ----------
  function servidor(metodo, arg) {
    return new Promise((ok, fallo) => {
      const r = google.script.run.withSuccessHandler(ok).withFailureHandler(e => fallo(e instanceof Error ? e : new Error(String(e && e.message || e))));
      r[metodo](arg);
    });
  }
  function toast(msg, err) {
    const t = el('div', { class: 'toast' + (err ? ' err' : ''), role: err ? 'alert' : 'status', text: msg });
    document.body.appendChild(t);
    setTimeout(() => t.remove(), err ? 6000 : 2800);
  }

  // ---------- init ----------
  async function cargarEstado() {
    const e = await servidor('getEstado');
    estado.usuario = e.usuario || '';
    estado.soloLectura = e.puedeEditar === false;     // ve todo, no carga (pedido 2026-11-02)
    estado.modelo = OV.armarModelo(e);
    estado.guardada = estado.modelo.carga;
    estado.apartados.forEach(a => { estado.modelo = conCambios(estado.modelo, a.cambios) || estado.modelo; });
    reponerCambios();
    estado.listas = estado.modelo.listas || {};
    estado.anterior = e.anterior || [];
    if (!estado.anterior.length) estado.verComp = false;
    estado.lanzar = OV.clavesLanzar(estado.modelo, estado.anterior);
    if (!estado.modelo.bases.includes(estado.comparar)) estado.comparar = estado.modelo.bases[0];
  }
  async function init() {
    try {
      await cargarEstado();
      render();
    } catch (err) {
      $('#app').replaceChildren(el('div', { class: 'cargando', role: 'alert' }, [
        el('p', { text: 'No se pudieron cargar los datos: ' + err.message }),
        el('button', { class: 'btn', text: 'Volver a intentar', onclick: () => {
          $('#app').replaceChildren(el('div', { class: 'cargando', role: 'status', text: 'Cargando datos…' })); init(); } }),
      ]));
    }
  }

  function recalcular() {
    estado.calc = OV.calcular(estado.modelo, { comparar: estado.comparar, conME: estado.conME, excluir: estado.sinLanzar ? estado.lanzar : null });
    estado.comp = estado.verComp ? OV.comparativo(estado.modelo, estado.anterior, { sinNuevos: estado.sinLanzar }) : null;
  }
  /** Lo que no entró en el cálculo no existe (ni en filtros ni en gráficos): solo ME con ME apagado, productos a lanzar en No. */
  const visible = n => estado.calc.porClave.has(n.clave);

  // ---------- render raíz ----------
  function render() {
    recalcular();
    const app = $('#app');
    app.innerHTML = '';
    // cabecera + KPIs quedan fijos arriba; la grilla mide su alto con --enc-h
    const enc = el('div', { class: 'encabezado', id: 'encabezado' }, [renderCabecera(), renderKpis()]);
    app.appendChild(enc);
    app.appendChild(renderAvisos());
    const medir = (e, nombre) => { if (e && window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty(nombre, e.offsetHeight + 'px')).observe(e); };
    medir(enc, '--enc-h'); medir($('.ov-menu'), '--menu-h');
    app.appendChild(renderGraficos());
    app.appendChild(renderFiltros());
    app.appendChild(renderGrilla());
    modoPagina();
    actualizarEstadoGuardado();
  }
  /** Vista Tabla: todo entra en una pantalla (la grilla toma el alto que sobra y scrollea adentro).
   *  Vista Gráficos: página propia que se baja; filtros y grilla quedan ocultos. */
  function modoPagina() {
    document.body.classList.toggle('con-me', !!estado.calc.conME);
    document.body.classList.toggle('pantalla', !estado.verGraficos);
    document.body.classList.toggle('vista-graficos', !!estado.verGraficos);
  }
  function cambiarVista(graficos, comp) {
    if (estado.verGraficos === graficos && estado.verComp === !!comp) return;
    // cada vista recuerda su plegado; el Comparativo arranca por línea
    if (estado.verComp !== !!comp) {
      const otro = estado.plegadoOtro || (comp ? plegadoHasta('linea') : new Set());
      estado.plegadoOtro = estado.colapsadas; estado.colapsadas = otro;
    }
    estado.verComp = !!comp;
    if (comp && estado.conME) estado.conME = false;                   // el comparativo es solo mercado interno
    estado.verGraficos = graficos; if (!comp) guardarPref('vistaGraficos', graficos);
    renderParcial(); window.scrollTo(0, 0);
  }
  /** Celdas ya confirmadas: su texto no se vuelve a tomar ni se conserva. */
  const confirmadas = new WeakSet();
  /** Por celda, lo que se veía al empezar a escribir: { texto, visto }. Pasa a la celda nueva al redibujar con algo a medio
   *  escribir: el texto se toma en la unidad que se estaba viendo, aunque otra persona haya cambiado la fila. */
  const origen = new WeakMap();
  let redibujando = false;
  const sinConfirmar = x => origen.has(x) && !confirmadas.has(x) && x.value !== origen.get(x).texto;
  /** Redibujar reemplaza los controles: el foco vuelve al que lo tenía, así se puede seguir con el teclado. En una celda
   *  vuelve también lo que se estaba escribiendo, con el cursor donde estaba. */
  function conFoco(dibujar) {
    const firma = e => e.dataset.foco || e.id || [e.tagName, e.getAttribute('aria-label') || (e.tagName === 'BUTTON' ? e.textContent : '')].join('|');
    const a = document.activeElement, previa = a && a.closest('#app') ? firma(a) : '';
    const texto = previa && sinConfirmar(a) ? a.value : null, valor = a && a.value;
    const cursor = previa && a.dataset.campo ? [a.selectionStart, a.selectionEnd, a.selectionDirection] : null;
    // al sacar del documento la celda con el foco, el navegador avisa como si se hubiera salido de ella
    const anidado = redibujando;
    redibujando = true;
    try { dibujar(); } finally { redibujando = anidado; }
    if (!previa || a.isConnected) return;
    const e = enfocar(x => firma(x) === previa);
    if (texto !== null && !(e && e.dataset.campo)) toast('La celda donde estabas escribiendo ya no está. Habías escrito: ' + texto, true);
    if (!e || !e.dataset.campo) return;
    if (texto !== null) {
      const antes = origen.get(a), ahora = origen.get(e);
      e.value = texto;
      origen.set(e, antes);
      if (!mismoVisto(antes.visto, ahora.visto)) toast('Otra persona cambió esta celda: ahora tiene ' + textoVisto(ahora.visto) + '. Lo que estás escribiendo se toma como ' +
        ('mnManual' in antes.visto ? 'margen' : antes.visto.modo === 'kg' ? 'kilos' : '%') + '.', true);
    }
    if (cursor && e.value === valor) e.setSelectionRange(...cursor); else e.select();
    if (texto !== null) actualizarEstadoGuardado();
  }
  const mismoVisto = (a, b) => ('mnManual' in a ? a.mnManual === b.mnManual : OV.mismoPar(a, b));
  const textoVisto = v => ('mnManual' in v ? (v.mnManual === null ? 'sin margen a mano' : fmtCampo('mnManual', v.mnManual)) : textoPar(v));
  function enfocar(cual) {
    const e = [...document.querySelectorAll('#app button, #app input, #app select, #app [tabindex]')].find(cual);
    if (e) e.focus({ preventScroll: true });
    return e;
  }
  function renderParcial() { conFoco(redibujar); }
  function redibujar() {
    recalcular();
    $('#cab').replaceWith(renderCabecera());
    dibujarAvisos();
    $('#kpis').replaceWith(renderKpis());
    $('#graficos').replaceWith(renderGraficos());
    $('#filtros').replaceWith(renderFiltros());
    reemplazarTabla();
    actualizarEstadoGuardado();
    modoPagina();
  }

  // ---------- cabecera ----------
  function renderCabecera() {
    const general = OV.getCarga(estado.modelo, 'general', OV.CLAVE_GENERAL);
    const baseGral = general.base || estado.modelo.bases[0];
    const selBase = el('select', { onchange: ev => cambiar('general', OV.CLAVE_GENERAL, 'base', OV.baseDeTexto(estado.modelo, ev.target.value)) }, opcionesBase());
    selBase.value = OV.textoBase(estado.modelo, baseGral);
    const info = estado.listas;
    return el('div', { class: 'cab', id: 'cab' }, [
      el('div', { class: 'marca' }, [
        window.OV_LOGO ? el('img', { src: window.OV_LOGO, alt: 'La Virginia', class: 'logo' }) : null,
        el('h1', {}, [el('small', {}, [`Objetivo de ventas ${T.ciclo} · Paso 1`, popover('pop-datos', el('span', { class: 'pill-datos', tabindex: '0',
          text: 'A ' + fmtPeriodo(info.per_cierre) }), [
          el('div', { class: 'pop-fila' }, [el('b', { text: 'Cierre de ventas' }), fmtPeriodo(info.per_cierre)]),
          el('div', { class: 'pop-fila' }, [el('b', { text: 'Margen hasta' }), fmtPeriodo(info.mes_mn_fin)]),
          el('div', { class: 'pop-nota', text: 'Extraído: ventas ' + fmtFecha(info.fecha_ventas) + ' · PM ' + fmtFecha(info.fecha_metas) + ' · margen ' + fmtFecha(info.fecha_margen) }),
        ])]), 'Definición Total Empresa']),
      ]),
      estado.soloLectura ? el('div', { class: 'ctl' }, [el('span', { class: 'rotulo', text: 'Base general' }), el('span', { class: 'valor-fijo', text: etiquetaBase(baseGral) })])
        : ctl('Base general', selBase),
      estado.modelo.hayMe && !estado.verComp ? ctl('Mercado', el('div', { class: 'seg seg-me' }, [
        el('button', { class: estado.conME ? '' : 'on', 'aria-pressed': String(!estado.conME), text: 'Interno',
          title: 'Solo mercado interno: sobre esto se define el objetivo', onclick: () => cambiarMercado(false) }),
        el('button', { class: estado.conME ? 'on' : '', 'aria-pressed': String(estado.conME), text: 'Int + Ext',
          title: `Suma el mercado externo (canal 50) para ver la venta total. Los % se siguen aplicando sobre MI; el ME ${T.ciclo} es su ${T.a1} estimado. Venta $ y margen: solo MI.`,
          onclick: () => cambiarMercado(true) }),
      ])) : null,
      selectorLanzar(),
      ctl('Vista', el('div', { class: 'seg', role: 'tablist' }, [
        el('button', { class: estado.verGraficos || estado.verComp ? '' : 'on', role: 'tab', 'aria-selected': String(!estado.verGraficos && !estado.verComp), text: 'Tabla', onclick: () => cambiarVista(false) }),
        el('button', { class: estado.verGraficos ? 'on' : '', role: 'tab', 'aria-selected': String(!!estado.verGraficos), text: 'Gráficos', onclick: () => cambiarVista(true) }),
        estado.anterior.length ? el('button', { class: estado.verComp ? 'on' : '', role: 'tab', 'aria-selected': String(estado.verComp), text: 'Comparativo',
          title: 'Qué cambió contra la versión anterior (' + nombreAnterior() + ') y por qué: venta, PM, productos a lanzar o definición de Mkt', onclick: () => cambiarVista(false, true) }) : null,
      ])),
      // ya no se carga desde la cabecera; si quedó uno guardado (p. ej. por importar un Excel), se ve y se puede quitar
      general.valor !== null && general.valor !== undefined && estado.soloLectura
        ? el('span', { class: 'chip', text: '% general ' + OV.fmtPct(general.valor) })
        : general.valor !== null && general.valor !== undefined
        ? el('button', { class: 'chip', title: 'Se aplica a todo rubro sin valor propio, de sublínea ni de línea',
            text: '% general ' + OV.fmtPct(general.valor) + ' · quitar', onclick: () => cambiar('general', OV.CLAVE_GENERAL, 'valor', null) })
        : null,
      estado.soloLectura ? el('div', { class: 'acciones' }, [
        el('span', { class: 'chip-lectura', text: 'Solo lectura' }),
        el('span', { class: 'estado-guardado', text: 'podés ver y exportar, pero no cargar' }),
        el('div', { class: 'grupo-ico' }, [
          el('button', { class: 'btn-tog', type: 'button', 'aria-label': 'Exportar Excel', 'data-tip': 'Exportar Excel', html: ICO_EXPORTAR, onclick: exportarExcel }),
        ]),
      ]) : el('div', { class: 'acciones' }, [
        el('span', { class: 'estado-guardado', id: 'estado-guardado', role: 'status' }),
        el('button', { class: 'btn', text: '+ Rubro', onclick: abrirAltaRubro }),
        el('div', { class: 'grupo-ico' }, [
          el('button', { class: 'btn-tog', type: 'button', 'aria-label': 'Importar Excel', 'data-tip': 'Importar Excel', html: ICO_IMPORTAR, onclick: abrirImportar }),
          el('button', { class: 'btn-tog', type: 'button', 'aria-label': 'Exportar Excel', 'data-tip': 'Exportar Excel', html: ICO_EXPORTAR, onclick: exportarExcel }),
        ]),
        el('button', { class: 'btn', text: 'Para OP COM', onclick: exportarAdmCom }),
        el('button', { class: 'btn primario', id: 'btn-guardar', text: 'Guardar', onclick: guardar }),
      ]),
    ]);
  }
  /** Productos a lanzar Sí / No: con No salen sus filas y sus kg de totales, % y exportaciones, en las tres vistas. */
  function selectorLanzar() {
    if (!estado.lanzar.size) return null;
    return ctl('Productos a lanzar', el('div', { class: 'seg si-no' }, [[false, 'Sí'], [true, 'No']].map(([v, t]) =>
      el('button', { class: estado.sinLanzar === v ? 'on' : '', 'aria-pressed': String(estado.sinLanzar === v), text: t,
        title: v ? 'El OV sin los productos que todavía no se lanzaron' : 'Suma al OV los productos a lanzar, con su PM 12M', onclick: () => cambiarLanzar(v) }))))
  }
  function cambiarLanzar(sin) {
    if (estado.sinLanzar === sin) return;
    estado.sinLanzar = sin; recalcular();
    // un filtro o drill sobre un producto a lanzar sube al nivel que sigue existiendo
    ['filtroRubro', 'filtroSubl', 'filtroLinea', 'sublGraf', 'lineaGraf'].forEach(k => { if (estado[k] && !estado.calc.porClave.has(estado[k])) estado[k] = k.endsWith('Graf') ? null : ''; });
    renderParcial();
  }
  const sinLanzarTxt = () => (estado.sinLanzar && estado.lanzar.size ? ' sin productos a lanzar' : '');
  function cambiarMercado(conME) {
    if (estado.conME === conME) return;
    estado.conME = conME;
    // un filtro o drill sobre algo que solo existe en ME no sobrevive al apagarlo
    const n = c => c && estado.modelo.indice.get(c);
    if (!conME) {
      if ((n(estado.filtroRubro) || {}).soloMe) estado.filtroRubro = '';
      if ((n(estado.filtroSubl) || {}).soloMe) { estado.filtroSubl = ''; estado.filtroRubro = ''; }
      if ((n(estado.filtroLinea) || {}).soloMe) fijarLinea('');
      if ((n(estado.sublGraf) || {}).soloMe) estado.sublGraf = null;
      if ((n(estado.lineaGraf) || {}).soloMe) { estado.lineaGraf = null; estado.sublGraf = null; }
    }
    renderParcial();
  }
  /** Disparador + globo que se abre al pasar el mouse o al enfocarlo con teclado. */
  function popover(clase, disparador, cuerpo) {
    const globo = el('div', { class: 'pop-cuerpo', role: 'tooltip' }, cuerpo);
    // si no entra abajo, se abre hacia arriba
    const ubicar = () => { const r = p.getBoundingClientRect(); p.classList.toggle('arriba', r.bottom + globo.offsetHeight + 12 > window.innerHeight && r.top > globo.offsetHeight + 12); };
    const p = el('div', { class: 'pop ' + clase, onmouseenter: ubicar, onfocusin: ubicar }, [disparador, globo]);
    return p;
  }
  function actualizarEstadoGuardado() {
    const s = $('#estado-guardado'), b = $('#btn-guardar');
    if (!s) return;
    const n = estado.cambios.length, total = pendientes(), escribiendo = sinConfirmar(document.activeElement);
    const texto = total ? total + (total === 1 ? ' cambio sin guardar' : ' cambios sin guardar') : 'Todo guardado';
    if (s.textContent !== texto) s.textContent = texto;
    s.className = 'estado-guardado' + (total ? ' pend' : '');
    b.disabled = !(n || escribiendo) || estado.guardando;      // al tocarlo, la celda se confirma antes del clic
    b.textContent = estado.guardando ? 'Guardando…' : (n ? 'Guardar (' + n + ')' : 'Guardar');
  }
  function pendientes() { return estado.enviando.length + estado.cambios.length + estado.apartados.reduce((t, a) => t + a.cambios.length, 0); }
  /** La base "PM 2026" (así queda guardada) es el PM de los próximos 12 meses: se muestra "PM 12M". */
  function etiquetaBase(b) { return b === 'PM 2026' ? 'PM 12M' : OV.textoBase(estado.modelo, b); }
  /** El valor de cada opción es el texto con los años del ciclo, el mismo del Excel: el nombre interno no sale del código. */
  function opcionesBase() { return estado.modelo.bases.map(b => el('option', { value: OV.textoBase(estado.modelo, b), text: etiquetaBase(b) })); }
  /** "Real ene–oct + PM nov–dic": lo arman las bases según el cierre y si entró el mes en curso. */
  function textoEst2026() { return estado.listas.est_texto || 'Real de los meses cerrados + PM del resto del año'; }
  function textoPM12() { return 'PM de los próximos 12 meses (último PM)' + (estado.listas.pm12_texto ? ': ' + estado.listas.pm12_texto : ''); }
  function fmtPeriodo(p) { if (!p || p.length !== 6) return p || ''; const m = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']; return m[+p.slice(4) - 1] + ' ' + p.slice(0, 4); }
  /** '2026-10-06T15:53:26' -> '6 oct 15:53' (si no tiene esa forma, se muestra tal cual). */
  function fmtFecha(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s || '');
    if (!m) return s || '—';
    return +m[3] + ' ' + fmtPeriodo(m[1] + m[2]).split(' ')[0] + (m[4] ? ' ' + m[4] + ':' + m[5] : '');
  }
  const NO_ENTENDIDO =Symbol('no entendido');
  /** Texto de un input -> número, o NO_ENTENDIDO si hay texto y no se interpreta (nunca se borra por un typo). */
  function numDesdeInput(texto) {
    if (texto === null || texto === undefined || String(texto).trim() === '') return null;
    const n = OV.parseEntrada(texto);
    return n === null ? NO_ENTENDIDO : n;
  }
  function pctEntrada(v) { return v === null || v === undefined || v === '' ? '' : String(Math.round(v * 10000) / 100).replace('.', ','); }
  function pctSalida(s) { const n = numDesdeInput(s); return n === null || n === NO_ENTENDIDO ? n : n / 100; }

  // ---------- cambios ----------
  /** `visto`: lo que mostraba la celda (modo y valor juntos). El cambio se arma sobre eso y no sobre lo que haya hoy. */
  function cambiar(nivel, clave, campo, valor, visto) {
    if (estado.soloLectura) { toast('Solo lectura: no podés cargar cambios', true); trasCambio(); return; }
    if (valor === NO_ENTENDIDO) { toast('No entendí el número; se mantiene el valor anterior', true); trasCambio(); return; }
    try {
      const r = OV.aplicarCambio(visto ? OV.conVisto(estado.modelo, nivel, clave, visto) : estado.modelo, { nivel, clave, campo, valor });
      if (r.log.anterior === r.log.nuevo) { trasCambio(); return; }
      reincorporar(apartado(nivel, clave));        // lo está corrigiendo: vuelve a contar para guardar
      estado.modelo = r.modelo;
      estado.cambios.push(r.log);
      trasCambio();
    } catch (err) { toast(legible(err.message), true); trasCambio(); }
  }

  /** Al salir de una celda con un clic, el cambio llega con el botón del mouse todavía apretado: si se redibujara ahí, lo que
   *  se está tocando (otra celda, Guardar) desaparecería antes del clic. Se redibuja recién al soltar. */
  let apretado = false, porDibujar = false;
  document.addEventListener('pointerdown', () => { apretado = true; }, true);
  // al elegir en una lista desplegable puede no llegar el aviso de que se soltó
  document.addEventListener('change', ev => { if (ev.target.tagName === 'SELECT') apretado = false; }, true);
  ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => setTimeout(() => {
    apretado = false;
    if (porDibujar) { porDibujar = false; renderParcial(); }
  }), true));
  function trasCambio() {
    if (!apretado) { renderParcial(); return; }
    porDibujar = true;
    recalcular(); actualizarEstadoGuardado();
  }

  // ---------- KPIs ----------
  /** Tarjeta: el borde izquierdo usa el color de esa serie en los gráficos (2027, 2026 est, PM, masa). */
  function kpi(label, valor, sub, color, title) {
    return el('div', { class: 'kpi', style: color ? 'border-left-color:' + color : null, title: title || null },
      [el('div', { class: 'l', text: label }), el('div', { class: 'v', text: valor }), el('div', { class: 's' }, [].concat(sub || ''))]);
  }
  /** "vs 2027: +0,1 % · +1.500 kg" = cuánto le saca 2027 a este total; la variación va en verde o rojo. */
  function vs2027(k, ref) {
    if (!(ref > 0)) return '';
    const dif = k.kg2027 - ref, v = k.kg2027 / ref - 1;
    return el('div', { class: 'vs' }, [`vs ${T.ciclo} `, el('b', { class: v < 0 ? 'neg' : 'pos', text: signo(v, OV.fmtPct) + ' · ' + signo(dif, OV.fmtKg) + ' kg' })]);
  }
  function renderKpis() {
    if (estado.comp) return renderKpisComp();
    const k = estado.calc.kpi;
    const plata = v => (v === null || v === undefined ? '—' : '$ ' + OV.fmtNum(v / 1e6, 1) + ' M');
    const difMasa = k.masa2027 !== null && k.masa2026 !== null ? k.masa2027 - k.masa2026 : null;
    // orden pedido por el gerente 2026-10-16: 2027, 2026 est y PM (cada una con cuánto le saca 2027), margen
    return el('div', { class: 'kpis', id: 'kpis' }, [
      kpi((k.conME ? `KG ${T.ciclo} · MI + ME` : `KG ${T.ciclo} objetivo`) + sinLanzarTxt(), OV.fmtKg(k.kg2027),
        k.conME ? el('div', { class: 'vs' }, ['MI ', el('b', { text: OV.fmtKg(k.kg2027 - k.me2027) }), ' · ME ', el('b', { text: OV.fmtKg(k.me2027) })]) : '',
        COLORES.kg2027, k.conME ? `Objetivo de MI (con la carga) + ME ${T.ciclo} = ME ${T.a1} estimado, sin variación` : null),
      kpi(`KG ${T.a1} estimado`, OV.fmtKg(k.est2026), vs2027(k, k.est2026), COLORES.est2026, textoEst2026()),
      kpi('PM 12M', OV.fmtKg(k.pm2026), vs2027(k, k.pm2026), COLORES.pm2026, textoPM12()),
      // mismo formato que las otras: valor arriba y renglón "vs" abajo
      kpi(k.conME ? `Margen neto ${T.ciclo} · solo MI` : `Margen neto ${T.ciclo}`, plata(k.masa2027),
        k.varMasa === null || difMasa === null ? '' : el('div', { class: 'vs' }, [`vs ${T.a1} `, el('b', { class: k.varMasa < 0 ? 'neg' : 'pos',
          text: signo(k.varMasa, OV.fmtPct) + ' · ' + (difMasa > 0 ? '+' : '') + plata(difMasa) })]),
        COLORES.masa2027, `Masa de margen ${T.ciclo} vs ${T.a1} estimado` + (k.conME ? ' · solo mercado interno' : '') + (k.sinMargen.length ? ' · ' + k.sinMargen.length + ' rubros sin margen no suman' : '')),
    ]);
  }
  function signo(n, f) { return (n > 0 ? '+' : '') + f(n); }

  // ---------- gráficos: carrusel con selector de métrica ----------
  /** Qué muestran los gráficos: líneas del total; tocando una, sus sublíneas; tocando una sublínea, sus rubros
   *  (pedido del gerente 2026-10-28). Los rubros sin venta ni objetivo (discontinuados) no se dibujan. */
  function nodosGraf() {
    const c = estado.calc;
    const filas = nodo => nodo.hijos.filter(visible).map(h => c.porClave.get(h.clave)).filter(Boolean);
    const S = estado.sublGraf && estado.modelo.indice.get(estado.sublGraf);
    if (S && visible(S)) {
      const conAlgo = f => ['v2025', 'est2026', 'pm2026'].some(k => f.m[k]) || f.kg2027;
      return { titulo: S.nombre, filas: filas(S).filter(conAlgo), nivel: 'rubro', clave: S.clave };
    }
    const L = estado.lineaGraf && estado.modelo.indice.get(estado.lineaGraf);
    if (L && visible(L)) return { titulo: L.nombre, filas: filas(L), nivel: 'sublinea', clave: L.clave };
    return { titulo: 'por línea', filas: filas(estado.modelo.raiz), nivel: 'linea', clave: OV.CLAVE_TOTAL };
  }
  function abrev(s, n) { s = s || ''; return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  /** Etiqueta del eje X centrada y horizontal, en hasta dos renglones partidos por la palabra que mejor balancea
   *  (inclinada se cortaba: el primer nombre se salía por la izquierda). `max` = caracteres por renglón. */
  function etiquetaEjeX(svg, txt, cx, y, max, clase) {
    const pal = String(txt || '').split(' ');
    let lineas = [pal.join(' ')];
    if (lineas[0].length > max && pal.length > 1) {
      let mejor = 1;
      for (let k = 1; k < pal.length; k++) {
        const a = pal.slice(0, k).join(' ').length, b = pal.slice(k).join(' ').length;
        if (Math.max(a, b) < Math.max(pal.slice(0, mejor).join(' ').length, pal.slice(mejor).join(' ').length)) mejor = k;
      }
      lineas = [pal.slice(0, mejor).join(' '), pal.slice(mejor).join(' ')];
      // si en dos renglones no entra, se reparte en tres (columnas angostas con todas las líneas)
      if (Math.max(...lineas.map(l => l.length)) > max && pal.length > 2) {
        lineas = [];
        pal.forEach(p => {
          const u = lineas.length - 1;
          if (u >= 0 && (lineas[u] + ' ' + p).length <= max) lineas[u] += ' ' + p; else lineas.push(p);
        });
        if (lineas.length > 3) lineas = [lineas[0], lineas[1], lineas.slice(2).join(' ')];
      }
    }
    const t = svgEl('text', { x: cx, y, 'text-anchor': 'middle', class: 'etq' + (clase ? ' ' + clase : '') });
    t.appendChild(svgEl('title', {}, txt));
    lineas.forEach((l, k) => t.appendChild(svgEl('tspan', { x: cx, dy: k ? 12 : 0 }, abrev(l, max))));
    svg.appendChild(t);
  }
  function get(o, k) { return k.split('.').reduce((a, p) => (a === null || a === undefined ? null : a[p]), o); }
  function etiquetaMetrica() { const m = OV.METRICAS.find(x => x.id === estado.metrica); return m ? m.etiqueta : ''; }
  function esPesos() { return estado.metrica === 'valor' || estado.metrica === 'margen'; }
  function fmtMet(v) { return esPesos() ? '$ ' + OV.fmtNum(v / 1e6, 1) + ' M' : OV.fmtKg(v); }
  function fmtEje(v) {
    if (esPesos()) return OV.fmtNum(v / 1e6, Math.abs(v) >= 1e7 ? 0 : 1) + ' M';
    if (Math.abs(v) >= 1e6) return OV.fmtNum(v / 1e6, 1) + ' M';
    if (Math.abs(v) >= 1e3) return OV.fmtNum(v / 1e3, 0) + ' k';
    return OV.fmtNum(v, 0);
  }
  const vm = (f, campo) => OV.valorMetrica(f, estado.metrica, campo);
  const GRAFICOS = [
    // cascada 2027 vs comparación por línea (pedido del gerente 2026-10-27, como el dashboard de largo plazo)
    { titulo: () => `Composición de la diferencia ${T.ciclo} vs ` + etiquetaBase(estado.comparar) + ' · ' + nodosGraf().titulo,
      sub: () => { const t = estado.calc.porClave.get(nodosGraf().clave), a = vm(t, 'cmpKg'), b = vm(t, 'kg2027');
        return unidadCascada() + ' · diferencia ' + signo(b - a, fmtCascada) + (a > 0 ? ' (' + signo(b / a - 1, OV.fmtPct) + ')' : '') + notaMe(); },
      cuerpo: () => cascadaSvg() },
    { titulo: () => 'Serie anual · ' + (estado.lineaGraf ? nodosGraf().titulo : 'total empresa'),
      sub: () => `${T.a6}–${T.a2} real · ${T.a1} estimado · ${T.ciclo} según el OV de hoy` + notaMe(),
      cuerpo: () => serieAnualSvg(nodosGraf().clave) },
    { titulo: () => etiquetaMetrica() + ' ' + nodosGraf().titulo, sub: () => `${T.a2} · ${T.a1} est · PM 12M · ${T.ciclo}` + notaMe(),
      cuerpo: () => { const g = nodosGraf(); return barrasAgrupadas(g.filas, [
        { v: f => vm(f, 'v2025'), c: COLORES.v2025, n: T.a2 }, { v: f => vm(f, 'est2026'), c: COLORES.est2026, n: `${T.a1} est` },
        { v: f => vm(f, 'pm2026'), c: COLORES.pm2026, n: 'PM 12M' }, { v: f => vm(f, 'kg2027'), c: COLORES.kg2027, n: T.ciclo }], g.nivel); } },
    { titulo: () => `Variación ${T.ciclo} vs ` + etiquetaBase(estado.comparar) + ' · ' + etiquetaMetrica(), sub: () => nodosGraf().titulo + notaMe(),
      cuerpo: () => { const g = nodosGraf(); return barrasH(g.filas, f => { const b = vm(f, 'cmpKg'); return b > 0 ? vm(f, 'kg2027') / b - 1 : null; }, true, g.nivel); } },
    { titulo: () => 'Aporte a la diferencia total · ' + etiquetaMetrica(),
      sub: () => { const t = estado.calc.porClave.get(OV.CLAVE_TOTAL); return fmtMet(vm(t, 'kg2027') - vm(t, 'cmpKg')) + ' vs ' + etiquetaBase(estado.comparar) + notaMe(); },
      cuerpo: () => { const g = nodosGraf(); return barrasH(g.filas, f => vm(f, 'kg2027') - vm(f, 'cmpKg'), false, g.nivel); } },
  ];
  /** Con ME prendido, aclara qué incluye la métrica (venta $ y margen del canal 50 no se suman: están en dólares). */
  function notaMe() {
    if (!estado.calc.conME) return '';
    return esPesos() ? ' · solo mercado interno' : ' · interno + externo';
  }
  /** Botón de solo ícono que prende/apaga una parte de la vista; el globo dice qué hace el próximo clic. */
  function toggleVista(icono, on, que, onclick) {
    const tip = (on ? 'Ocultar ' : 'Mostrar ') + que;
    return el('button', { class: 'btn-tog', type: 'button', 'data-foco': 'ver ' + que, 'aria-pressed': String(!!on), 'aria-label': tip, 'data-tip': tip, html: icono, onclick });
  }
  /** Vista Gráficos: barra de controles (métrica, comparar contra, volver) y un gráfico por vez a todo el ancho, que
   *  se pasa con las flechas (o ← → del teclado). Tocar una línea en un gráfico abre sus sublíneas. */
  function moverGrafico(d) { estado.grafico = (estado.grafico + d + GRAFICOS.length) % GRAFICOS.length; dibujarGrafico(); }
  document.addEventListener('keydown', ev => {
    if (!estado.verGraficos || ev.altKey || ev.ctrlKey || ev.metaKey || /^(INPUT|SELECT|TEXTAREA)$/.test((ev.target || {}).tagName || '')) return;
    if (ev.key === 'ArrowLeft') moverGrafico(-1); else if (ev.key === 'ArrowRight') moverGrafico(1);
  });
  function dibujarGrafico() { conFoco(() => $('#graficos').replaceWith(renderGraficos())); }
  function renderGraficos() {
    if (!estado.verGraficos) return el('div', { class: 'oculto', id: 'graficos' });
    if (!(estado.grafico >= 0 && estado.grafico < GRAFICOS.length)) estado.grafico = 0;
    const selMet = el('div', { class: 'seg' }, OV.METRICAS.map(m => el('button', { class: m.id === estado.metrica ? 'on' : '', text: m.etiqueta,
      onclick: () => { estado.metrica = m.id; renderParcial(); } })));
    const selCmp = el('div', { class: 'seg' }, estado.modelo.bases.map(b => el('button', {
      class: b === estado.comparar ? 'on' : '', text: etiquetaBase(b), onclick: () => { estado.comparar = b; renderParcial(); } })));
    const g = nodosGraf();
    const volver = g.nivel === 'linea' ? null : el('div', { class: 'migas' }, [
      el('button', { class: 'chip', text: '← total empresa', onclick: () => { estado.lineaGraf = null; estado.sublGraf = null; fijarLinea(''); renderParcial(); } }),
      g.nivel === 'rubro' ? el('button', { class: 'chip', text: '← ' + estado.modelo.indice.get(estado.lineaGraf).nombre,
        onclick: () => { estado.sublGraf = null; fijarLinea(estado.lineaGraf); renderParcial(); } }) : null,
    ]);
    const ayuda = g.nivel === 'linea' ? 'Tocá una línea para ver sus sublíneas'
      : g.nivel === 'sublinea' ? 'Sublíneas de ' + g.titulo + ' · tocá una para ver sus rubros' : 'Rubros de ' + g.titulo;
    return el('div', { class: 'pagina-graf', id: 'graficos' }, [
      el('div', { class: 'graf-controles' }, [
        ctl('Métrica', selMet),
        ctl(`Comparar ${T.ciclo} contra`, selCmp),
        volver,
        el('span', { class: 'muted graf-ayuda', text: ayuda }),
        el('div', { class: 'carrusel-nav' }, [
          el('span', { class: 'muted', text: (estado.grafico + 1) + ' / ' + GRAFICOS.length }),
          el('div', { class: 'puntos' }, GRAFICOS.map((x, i) => el('button', { class: i === estado.grafico ? 'on' : '', title: x.titulo(),
            'aria-label': 'Gráfico ' + (i + 1) + ': ' + x.titulo(), onclick: () => { estado.grafico = i; dibujarGrafico(); } }))),
        ]),
      ]),
      el('div', { class: 'carrusel-cuerpo' }, [
        el('button', { class: 'flecha', text: '‹', title: 'Anterior (←)', 'aria-label': 'Gráfico anterior', onclick: () => moverGrafico(-1) }),
        (() => { const g = GRAFICOS[estado.grafico], cuerpo = g.cuerpo();
          return el('div', { class: 'graf grande' }, [el('h3', {}, [el('span', { text: g.titulo() }), el('span', { class: 'sub', text: g.sub() })]), cuerpo.svg, cuerpo.leyenda]); })(),
        el('button', { class: 'flecha', text: '›', title: 'Siguiente (→)', 'aria-label': 'Gráfico siguiente', onclick: () => moverGrafico(1) }),
      ]),
    ]);
  }
  // ---------- cascada (waterfall) ----------
  function unidadCascada() { return esPesos() ? '$ en millones' : (estado.metrica === 'ucos' ? 'UCOs en miles' : 'Kilos en miles'); }
  function fmtCascada(v) { return OV.fmtNum(esPesos() ? v / 1e6 : v / 1e3, 0); }
  /** Pasos de la cascada: subas de mayor a menor, "Resto neto" (los que mueven menos del 1 % del movimiento total,
   *  o más allá de los 12 más grandes) y bajas de menor a mayor, como en el dashboard de largo plazo. */
  function pasosCascada(filas) {
    const items = filas.map(f => ({ f, nombre: f.nombre, v: vm(f, 'kg2027') - vm(f, 'cmpKg') }));
    // todas las filas (también las que no cambian); solo si son más de 20 (rubros) se agrupa el resto
    const grandes = items.slice().sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 20);
    const chicos = items.filter(d => !grandes.includes(d) && d.v !== 0);
    const resto = chicos.reduce((a, d) => a + d.v, 0);
    return [
      ...grandes.filter(d => d.v > 0).sort((a, b) => b.v - a.v),
      ...grandes.filter(d => d.v === 0),
      ...(chicos.length && Math.abs(resto) > 0 ? [{ nombre: 'Resto neto', v: resto, resto: true }] : []),
      ...grandes.filter(d => d.v < 0).sort((a, b) => b.v - a.v),
    ];
  }
  function cascadaSvg() {
    const g = nodosGraf(), tot = estado.calc.porClave.get(g.clave);
    const ini = vm(tot, 'cmpKg'), fin = vm(tot, 'kg2027'), pasos = pasosCascada(g.filas);
    const W = 1200, H = 380, mL = 16, mR = 16, mT = 34, mB = 46;
    const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'cascada' });
    // niveles acumulados para el eje; si todo está lejos del cero, el eje se trunca (como en el dashboard)
    let nivel = ini; const niveles = [ini, fin];
    pasos.forEach(p => { p.desde = nivel; nivel += p.v; p.hasta = nivel; niveles.push(nivel); });
    const hi = Math.max(...niveles), lo = Math.min(...niveles), rango = Math.max(hi - lo, Math.abs(hi) * 0.02, 1);
    const base = lo > 0 ? Math.max(0, lo - rango * 1.6) : Math.min(0, lo);
    const y = v => mT + (H - mT - mB) * (1 - (v - base) / (hi + rango * 0.08 - base));
    if (base > 0) svg.appendChild(svgEl('text', { x: W - mR, y: 14, 'text-anchor': 'end', class: 'etq' }, 'Eje truncado'));
    svg.appendChild(svgEl('line', { x1: mL, x2: W - mR, y1: y(base), y2: y(base), class: 'eje' }));
    const cols = pasos.length + 2, ancho = (W - mL - mR) / cols, barra = ancho * 0.48;
    const xDe = i => mL + i * ancho + (ancho - barra) / 2;
    const etiquetaX = (txt, i, cursiva) => etiquetaEjeX(svg, txt, xDe(i) + barra / 2, H - mB + 16, Math.max(8, Math.floor(ancho / 6.2)), cursiva ? 'cursiva' : '');
    const total = (v, i, rotulo) => {
      const r = svgEl('rect', { x: xDe(i), y: y(v), width: barra, height: Math.max(1, y(base) - y(v)), fill: COLORES.kg2027, rx: 1 });
      r.appendChild(svgEl('title', {}, rotulo + ': ' + fmtMet(v)));
      svg.appendChild(r);
      svg.appendChild(svgEl('text', { x: xDe(i) + barra / 2, y: y(v) - 7, 'text-anchor': 'middle', class: 'cas-total' }, fmtCascada(v)));
      etiquetaX(rotulo, i);
    };
    total(ini, 0, estado.comparar === '2026 estimado' ? `${T.a1} est` : etiquetaBase(estado.comparar));
    pasos.forEach((p, k) => {
      const i = k + 1, sube = p.v >= 0, cero = p.v === 0, top = Math.max(p.desde, p.hasta), bot = Math.min(p.desde, p.hasta);
      // conector punteado desde el nivel anterior
      svg.appendChild(svgEl('line', { x1: xDe(i) - (ancho - barra), x2: xDe(i), y1: y(p.desde), y2: y(p.desde), class: 'cas-con' }));
      const r = svgEl('rect', { x: xDe(i), y: y(top), width: barra, height: Math.max(1.5, y(bot) - y(top)), fill: cero ? '#B8BEC8' : sube ? '#A9DBB4' : '#F2938A', class: p.resto ? '' : 'barra' });
      r.appendChild(svgEl('title', {}, p.nombre + ': ' + signo(p.v, fmtMet) + (p.resto ? ' (suma de los que mueven poco)' : '')));
      tocable(r, p.f, g.nivel);
      svg.appendChild(r);
      svg.appendChild(svgEl('text', { x: xDe(i) + barra / 2, y: y(top) - 7, 'text-anchor': 'middle', class: 'cas-paso ' + (cero ? 'cero' : sube ? 'sube' : 'baja') },
        cero ? '0' : (sube ? '+' : '−') + fmtCascada(Math.abs(p.v))));
      etiquetaX(p.nombre, i, p.resto);
    });
    const i = cols - 1;
    svg.appendChild(svgEl('line', { x1: xDe(i) - (ancho - barra), x2: xDe(i), y1: y(fin), y2: y(fin), class: 'cas-con' }));
    total(fin, i, `${T.ciclo} OV`);
    const leyenda = el('div', { class: 'leyenda' }, [
      el('span', {}, [el('i', { style: 'background:#A9DBB4' }), 'Suma']), el('span', {}, [el('i', { style: 'background:#F2938A' }), 'Resta']),
      el('span', {}, [el('i', { style: 'background:' + COLORES.kg2027 }), 'Total']),
    ]);
    return { svg, leyenda };
  }
  /** Una barra que se puede tocar, también con el teclado. `sinTab`: las otras barras de la misma fila. */
  function tocable(barra, f, nivel, sinTab) {
    const h = f && clickFila(f, nivel);
    if (!h) return;
    barra.addEventListener('click', h);
    if (sinTab) return;
    barra.setAttribute('tabindex', '0'); barra.setAttribute('role', 'button'); barra.setAttribute('aria-label', 'Abrir ' + f.nombre);
    barra.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); h(); } });
  }
  function clickFila(f, nivel) {
    if (nivel === 'linea') return () => { estado.lineaGraf = f.clave; estado.sublGraf = null; fijarLinea(f.clave); renderParcial(); };
    if (nivel === 'sublinea') return () => { estado.sublGraf = f.clave; fijarLinea(f.linea); estado.filtroSubl = f.clave; renderParcial(); };
    return null;
  }
  function ejeY(svg, max, mL, mR, mT, mB, W, H) {
    const y = v => mT + (H - mT - mB) * (1 - v / max);
    for (let i = 0; i <= 4; i++) {
      const v = max * i / 4, yy = y(v);
      svg.appendChild(svgEl('line', { x1: mL, x2: W - mR, y1: yy, y2: yy, class: 'eje' }));
      svg.appendChild(svgEl('text', { x: mL - 6, y: yy + 3, 'text-anchor': 'end', class: 'etq' }, fmtEje(v)));
    }
    return y;
  }
  function serieAnualSvg(clave) {
    const serie = OV.serieAnual(estado.calc, clave, estado.metrica);
    const W = 1200, H = 300, mL = 70, mR = 20, mT = 26, mB = 30;
    const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H });
    let max = Math.max(1, ...serie.map(s => Math.max(s.valor || 0, s.pm || 0)));
    const y = ejeY(svg, max, mL, mR, mT, mB, W, H);
    const n = serie.length, ancho = (W - mL - mR) / n, barra = ancho * 0.55;
    const color = { real: COLORES.est2026, est: COLORES.kg2027, ov: COLORES.masa2027 };
    serie.forEach((s, i) => {
      const x = mL + i * ancho + (ancho - barra) / 2, v = Math.max(0, s.valor || 0);
      const r = svgEl('rect', { x, y: y(v), width: barra, height: Math.max(0, y(0) - y(v)), fill: color[s.tipo], class: 'barra', rx: 2 });
      if (s.tipo !== 'real') r.setAttribute('stroke', '#0C2C69'), r.setAttribute('stroke-dasharray', s.tipo === 'est' ? '4 3' : '0');
      r.appendChild(svgEl('title', {}, s.anio + (s.tipo === 'est' ? ' estimado' : s.tipo === 'ov' ? ' OV' : '') + ': ' + fmtMet(s.valor) + (s.pm ? ' · PM ' + fmtMet(s.pm) : '')));
      svg.appendChild(r);
      svg.appendChild(svgEl('text', { x: x + barra / 2, y: y(v) - 6, 'text-anchor': 'middle', class: 'etq' }, fmtEje(s.valor || 0)));
      if (s.pm) {
        svg.appendChild(svgEl('line', { x1: x - 6, x2: x + barra + 6, y1: y(s.pm), y2: y(s.pm), stroke: COLORES.pm2026, 'stroke-width': 3 }));
        svg.appendChild(svgEl('text', { x: x + barra + 10, y: y(s.pm) + 4, 'text-anchor': 'start', class: 'etq valor' }, 'PM ' + fmtEje(s.pm)));
      }
      svg.appendChild(svgEl('text', { x: x + barra / 2, y: H - mB + 16, 'text-anchor': 'middle', class: 'etq', 'font-weight': s.tipo === 'real' ? '400' : '700' },
        String(s.anio) + (s.tipo === 'est' ? ' est' : s.tipo === 'ov' ? ' OV' : '')));
    });
    const leyenda = el('div', { class: 'leyenda' }, [
      el('span', {}, [el('i', { style: 'background:' + COLORES.est2026 }), 'Real']),
      el('span', {}, [el('i', { style: 'background:' + COLORES.kg2027 + ';border:1px dashed #0C2C69' }), `${T.a1} estimado`]),
      el('span', {}, [el('i', { style: 'background:' + COLORES.masa2027 }), `${T.ciclo} según el OV`]),
      el('span', {}, [el('i', { style: 'background:' + COLORES.pm2026 + ';height:3px;vertical-align:2px' }), 'PM 12M']),
    ]);
    return { svg, leyenda };
  }
  function barrasAgrupadas(filas, series, nivel) {
    const W = 1200, H = 330, mL = 70, mR = 12, mT = 46, mB = 56;
    const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H });
    const n = filas.length || 1, anchoGrupo = (W - mL - mR) / n, anchoBarra = Math.max(2, (anchoGrupo - 8) / series.length);
    let max = 0;
    filas.forEach(f => series.forEach(s => { const v = s.v(f) || 0; if (v > max) max = v; }));
    if (max <= 0) max = 1;
    const y = ejeY(svg, max, mL, mR, mT, mB, W, H);
    filas.forEach((f, i) => {
      const x0 = mL + i * anchoGrupo + 4;
      series.forEach((s, j) => {
        const v = s.v(f) || 0;
        const r = svgEl('rect', { x: x0 + j * anchoBarra, y: y(Math.max(v, 0)), width: anchoBarra - 1, height: Math.max(0, y(0) - y(Math.max(v, 0))), fill: s.c, class: 'barra' });
        r.appendChild(svgEl('title', {}, f.nombre + ' · ' + s.n + ': ' + fmtMet(v)));
        tocable(r, f, nivel, j > 0);
        svg.appendChild(r);
        // etiqueta de valor, vertical, apoyada arriba de la barra
        const cx = x0 + j * anchoBarra + (anchoBarra - 1) / 2, cy = y(Math.max(v, 0)) - 3;
        svg.appendChild(svgEl('text', { x: cx, y: cy, transform: 'rotate(-90 ' + cx + ' ' + cy + ')', 'text-anchor': 'start',
          'dominant-baseline': 'middle', class: 'etq valor' }, fmtEje(v)));
      });
      const cx = x0 + (anchoGrupo - 8) / 2;
      etiquetaEjeX(svg, f.nombre, cx, H - mB + 16, Math.max(8, Math.floor((anchoGrupo - 8) / 6)));
    });
    const leyenda = el('div', { class: 'leyenda' }, series.map(s => el('span', {}, [el('i', { style: 'background:' + s.c }), s.n])));
    return { svg, leyenda };
  }
  function barrasH(filas, valorDe, esPct, nivel) {
    const W = 1200, H = 300, mL = 230, mR = 110, mT = 6, mB = 6;
    const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H });
    const datos = filas.map(f => { const v = valorDe(f); return { f, v: v === null || v === undefined || !isFinite(v) ? 0 : v }; }).sort((a, b) => b.v - a.v);
    const n = datos.length || 1, alto = (H - mT - mB) / n;
    const maxAbs = Math.max(1e-9, ...datos.map(d => Math.abs(d.v)));
    const x = v => mL + (W - mL - mR) / 2 * (1 + v / maxAbs);
    svg.appendChild(svgEl('line', { x1: x(0), x2: x(0), y1: mT, y2: H - mB, class: 'cero' }));
    datos.forEach((d, i) => {
      const y0 = mT + i * alto;
      const r = svgEl('rect', { x: Math.min(x(0), x(d.v)), y: y0 + 2, width: Math.abs(x(d.v) - x(0)), height: Math.max(1, alto - 4), fill: d.v >= 0 ? '#1E824C' : '#C0392B', class: 'barra' });
      r.appendChild(svgEl('title', {}, d.f.nombre + ': ' + (esPct ? OV.fmtPct(d.v) : fmtMet(d.v))));
      tocable(r, d.f, nivel);
      svg.appendChild(r);
      svg.appendChild(svgEl('text', { x: mL - 8, y: y0 + alto / 2 + 4, 'text-anchor': 'end', class: 'etq' }, abrev(d.f.nombre, 32)));
      const etq = esPct ? OV.fmtPct(d.v) : (d.v > 0 ? '+' : '') + fmtMet(d.v);
      svg.appendChild(svgEl('text', { x: d.v >= 0 ? x(d.v) + 5 : x(d.v) - 5, y: y0 + alto / 2 + 4, 'text-anchor': d.v >= 0 ? 'start' : 'end', class: 'etq' }, etq));
    });
    return { svg, leyenda: el('div', { class: 'leyenda' }) };
  }

  // ---------- filtros ----------
  // ---------- filtros en cascada: Línea > Sublínea > Rubro ----------
  function fijarLinea(clave) { estado.filtroLinea = clave; estado.filtroSubl = ''; estado.filtroRubro = ''; }
  function sublineasVisibles() {
    const lineas = estado.filtroLinea ? estado.modelo.raiz.hijos.filter(L => L.clave === estado.filtroLinea) : estado.modelo.raiz.hijos.filter(visible);
    return [].concat(...lineas.map(L => L.hijos)).filter(visible);
  }
  function rubrosVisibles() {
    const subls = estado.filtroSubl ? sublineasVisibles().filter(S => S.clave === estado.filtroSubl) : sublineasVisibles();
    return [].concat(...subls.map(S => S.hijos)).filter(r => visible(r) && (estado.verDisc || !ocultoPorDisc(estado.calc.porClave.get(r.clave))));
  }
  /** "Ver: Línea | Sublínea | Rubro" pliega o despliega toda la grilla de un clic (pedido del gerente 2026-10-27).
   *  Queda marcado el nivel que coincide con lo que se ve; si se plegó a mano algo suelto, ninguno. */
  function nivelActual() {
    const lineas = estado.modelo.raiz.hijos, subls = [].concat(...lineas.map(L => L.hijos)), c = estado.colapsadas;
    if (c.size === 0) return 'rubro';
    if (lineas.every(L => c.has(L.clave))) return 'linea';
    if (!lineas.some(L => c.has(L.clave)) && subls.every(S => c.has(S.clave))) return 'sublinea';
    return '';
  }
  /** Qué queda plegado al ver hasta `nivel`. En 'linea' se pliegan también las sublíneas: al abrir una línea se ven
   *  sus sublíneas, y los rubros recién al abrir cada sublínea (pedido 2026-12-16). */
  function plegadoHasta(nivel) {
    const lineas = estado.modelo.raiz.hijos, subls = [].concat(...lineas.map(L => L.hijos.map(S => S.clave)));
    return new Set(nivel === 'linea' ? lineas.map(L => L.clave).concat(subls) : nivel === 'sublinea' ? subls : []);
  }
  function verNivel(nivel) {
    estado.colapsadas = plegadoHasta(nivel);
    reemplazarFiltrosYTabla();
  }
  function selectorNivel() {
    const act = nivelActual();
    return ctl('Ver', el('div', { class: 'seg' },
      [['linea', 'Línea'], ['sublinea', 'Sublínea'], ['rubro', 'Rubro']].map(([n, t]) => el('button', {
        class: act === n ? 'on' : '', 'aria-pressed': String(act === n), text: t, title: 'Mostrar la tabla hasta nivel ' + t.toLowerCase(),
        onclick: () => verNivel(n) }))));
  }
  function renderFiltros() {
    const todasLineas = !estado.filtroLinea;
    const sel = el('select', { onchange: ev => { fijarLinea(ev.target.value); renderParcial(); } },
      [el('option', { value: '', text: 'Todas las líneas' })].concat(estado.modelo.raiz.hijos.filter(visible).map(L => el('option', { value: L.clave, text: L.nombre }))));
    sel.value = estado.filtroLinea;
    const selSubl = el('select', { onchange: ev => {
      const S = estado.modelo.indice.get(ev.target.value);
      estado.filtroSubl = ev.target.value; estado.filtroRubro = '';
      if (S && !estado.filtroLinea) estado.filtroLinea = S.padre.clave;      // elegir sublínea fija su línea
      reemplazarFiltrosYTabla();
    } }, [el('option', { value: '', text: 'Todas las sublíneas' })].concat(sublineasVisibles().map(S =>
      el('option', { value: S.clave, text: todasLineas ? S.lineaLarga + ' › ' + S.nombre : S.nombre }))));
    selSubl.value = estado.filtroSubl;
    const selRubro = el('select', { onchange: ev => {
      const R = estado.modelo.indice.get(ev.target.value);
      estado.filtroRubro = ev.target.value;
      if (R) { estado.filtroSubl = R.padre.clave; estado.filtroLinea = R.padre.padre.clave; }   // y su sublínea y línea
      reemplazarFiltrosYTabla();
    } }, [el('option', { value: '', text: 'Todos los rubros' })].concat(rubrosVisibles().map(R =>
      el('option', { value: R.clave, text: estado.filtroSubl ? R.nombre : R.sublinea + ' › ' + R.nombre }))));
    selRubro.value = estado.filtroRubro;
    const limpiar = (estado.filtroLinea || estado.filtroSubl || estado.filtroRubro)
      ? el('button', { class: 'chip', text: 'Quitar filtros', onclick: () => { estado.lineaGraf = null; estado.sublGraf = null; fijarLinea(''); renderParcial(); } }) : null;
    const chk = el('input', { type: 'checkbox', 'data-foco': 'discontinuados', onchange: ev => { estado.verDisc = ev.target.checked; reemplazarFiltrosYTabla(); } });
    chk.checked = estado.verDisc;
    const sin = estado.calc.kpi.sinMargen, sd = estado.calc.kpi.sinDatos, sr = estado.calc.kpi.sinRatio;
    const avisos = [
      sin.length && { t: sin.length + (sin.length === 1 ? ' rubro tiene' : ' rubros tienen') + ' kilos pero no margen: no suman a la masa de margen.', l: sin },
      sd.length && { t: sd.length + (sd.length === 1 ? ' carga apunta' : ' cargas apuntan') + ' a rubros que ya no están en los datos: no se cuentan.', l: sd.map(x => NIVEL[x.nivel] + ': ' + x.clave) },
      sr.length && { t: sr.length + (sr.length === 1 ? ' rubro' : ' rubros') + ' sin historia de UCOs/venta: cuentan 0 en esas métricas.', l: sr },
    ].filter(Boolean);
    const alertas = avisos.length && !estado.comp ? popover('pop-alertas',
      el('button', { class: 'btn-alerta', type: 'button', 'aria-label': avisos.length + ' avisos sobre los datos',
        html: ICO_ALERTA + '<span class="badge">' + avisos.length + '</span>' }),
      [el('div', { class: 'pop-titulo', text: 'Avisos sobre los datos' })].concat(avisos.map(a => el('div', { class: 'pop-aviso' }, [
        el('div', { text: a.t }), el('ul', { class: 'pop-lista' }, a.l.map(x => el('li', { text: legible(x) })))])))) : null;
    return el('div', { class: 'filtros', id: 'filtros' }, [
      ctl('Línea', sel),
      ctl('Sublínea', selSubl),
      ctl('Rubro', selRubro),
      limpiar,
      el('label', { style: 'display:flex;gap:6px;align-items:center;height:30px' }, [chk, 'Mostrar discontinuados']),
      selectorNivel(),
      estado.comp ? selectorColumnasComp() : null,
      estado.comp ? selectorMedidaComp() : el('div', { class: 'vista', role: 'group', 'aria-label': 'Qué se ve' }, [
        toggleVista(ICO_MARGEN, estado.verMargen, 'margen (MN $/kg y masas)', () => {
          estado.verMargen = !estado.verMargen; guardarPref('verMargen', estado.verMargen); reemplazarFiltrosYTabla(); }),
      ]),
      alertas,
    ]);
  }

  // ---------- comparativo con la versión anterior ----------
  const EFECTO = {
    venta: { t: 'Venta', title: () => 'Venta real de ' + mesesCerrados() + ' contra el PM que tenía la versión anterior' },
    pm: { t: 'PM', title: () => `Cambio del PM: el resto de ${T.a1} en los rubros sobre ${T.a1} estimado, o el PM 12M en los que van sobre PM` },
    nuevos: { t: 'Productos a lanzar', title: () => 'PM 12M de los rubros que no estaban en la versión anterior' },
    mkt: { t: 'Cambio de definición', title: () => 'Cambios de base, % o kg cargados en la app después de la versión anterior' },
    precio: { t: 'Margen $/kg', title: () => 'Cambio del margen por kg, y margen de los rubros que antes no tenían' },
  };
  /** La definición ya está cerrada: la columna de "cambio de definición" aparece solo si alguien la toca de nuevo. */
  const hayCambioDef = () => [...estado.comp.values()].some(n => n.det && Math.abs(n.kg.mkt) >= 0.5);
  const efectosVisibles = () => OV.EFECTOS.filter(e => (e === 'precio' ? estado.compMasa : e === 'mkt' ? hayCambioDef() : e === 'nuevos' ? !estado.sinLanzar : true));
  /** Qué definió Mkt para el rubro: % contra qué base, PM 12M o kg fijos (pedido 2026-12-16). */
  function definicion(f) {
    if (f.estado === 'disc') return 'Discontinuado';
    const v = f.valorEf, base = f.baseEf === '2026 estimado' ? `${T.a1} est` : etiquetaBase(f.baseEf);
    if (v === null || v === undefined) return f.kg2027 ? 'Sin definir (queda ' + base + ')' : '';
    if (f.modoEf === 'kg') return OV.fmtKg(v) + ' kg fijos';
    if (v === 0) return f.baseEf === '2026 estimado' ? `Igual al ${T.a1} est` : base;
    return signo(v, OV.fmtPct) + ' vs ' + base;
  }
  /** Definición de una línea o sublínea: la de sus rubros si es una sola; si no, cuántos van con cada criterio. */
  function definicionGrupo(rubros) {
    const defs = rubros.filter(f => f.estado !== 'disc' && definicion(f)), textos = new Set(defs.map(definicion));
    if (textos.size <= 1) return defs.length ? definicion(defs[0]) : '';
    const n = { kg: 0 };
    defs.forEach(f => { const k = f.modoEf === 'kg' ? 'kg' : f.baseEf; n[k] = (n[k] || 0) + 1; });
    return Object.keys(n).filter(k => n[k]).sort((a, b) => n[b] - n[a])
      .map((k, i) => n[k] + (i ? '' : n[k] === 1 ? ' rubro' : ' rubros') + (k === 'kg' ? ' en kg fijos' : k === '2026 estimado' ? ` vs ${T.a1} est` : k === 'PM 2026' ? ' en PM 12M' : ' vs ' + etiquetaBase(k))).join(' · ');
  }
  function detalleDefinicion(f) {
    if (f.nivel !== 'rubro' || f.estado === 'disc') return '';
    return 'Definido ' + ({ propio: 'en el rubro', sublinea: 'para toda la sublínea', linea: 'para toda la línea', general: 'como criterio general' }[f.origen] || 'sin valor cargado') +
      ` · ${T.a1} est ` + OV.fmtKg(f.m.est2026) + ' · PM 12M ' + OV.fmtKg(f.m.pm2026) + ` · KG ${T.ciclo} ` + OV.fmtKg(f.kg2027);
  }
  /** Meses de 2026 que todavía van con PM: "dic" o "nov–dic". */
  function mesesConPm() {
    const p = String(estado.listas.per_cierre || ''), m = +p.slice(4);
    if (p.length !== 6 || !(m >= 1 && m < 12)) return `el resto de ${T.a1}`;
    const mes = i => fmtPeriodo(p.slice(0, 4) + String(i).padStart(2, '0')).split(' ')[0];
    return m === 11 ? mes(12) : mes(m + 1) + '–' + mes(12);
  }
  function nombreAnterior() { return String(estado.listas.anterior_nombre || 'versión anterior'); }
  /** Meses que cerraron desde la versión anterior: "nov" o "nov–dic". */
  function mesesCerrados() {
    const a = String(estado.listas.anterior_per_cierre || ''), b = String(estado.listas.per_cierre || '');
    if (a.length !== 6 || b.length !== 6 || b <= a) return 'los meses cerrados';
    const ini = +a.slice(4) === 12 ? (+a.slice(0, 4) + 1) + '01' : a.slice(0, 4) + String(+a.slice(4) + 1).padStart(2, '0');
    const corto = p => fmtPeriodo(p).split(' ')[0];
    return ini === b ? corto(b) : corto(ini) + '–' + corto(b);
  }
  const casiCero = v => Math.abs(v) < (estado.compMasa ? 5e4 : 0.5);
  function fmtComp(v) { return estado.compMasa ? '$ ' + OV.fmtNum(v / 1e6, 1) + ' M' : OV.fmtKg(v); }
  function fmtDif(v) { return casiCero(v) ? '0' : signo(v, estado.compMasa ? x => OV.fmtNum(x / 1e6, 1) : OV.fmtKg); }
  const medida = n => (estado.compMasa ? n.masa : n.kg);
  /** Tarjetas: anterior + cada efecto = actual, para el total o lo que esté filtrado. */
  function renderKpisComp() {
    const clave = estado.filtroRubro || estado.filtroSubl || estado.filtroLinea || OV.CLAVE_TOTAL;
    const n = estado.comp.get(clave), x = n ? medida(n) : null;
    if (!x) return el('div', { class: 'kpis', id: 'kpis' });
    const que = estado.compMasa ? `Margen neto ${T.ciclo}` : `KG ${T.ciclo}`;
    const vsEst = v => (estado.compMasa || v === null ? null : el('div', { class: 'est', text: signo(v, OV.fmtPct) + ` vs ${T.a1} est` }));
    const ef = e => kpiComp(EFECTO[e].t, el('span', { class: casiCero(x[e]) ? 'muted' : x[e] < 0 ? 'neg' : 'pos', text: fmtDif(x[e]) + (estado.compMasa && !casiCero(x[e]) ? ' M' : '') }),
      x.ant > 0 && !casiCero(x[e]) ? signo(x[e] / x.ant, v => OV.fmtPct(v, 2)) + ' del OV anterior'.replace('OV', estado.compMasa ? 'margen' : 'OV') : 'sin efecto', EFECTO[e].title());
    return el('div', { class: 'kpis comp', id: 'kpis' }, [
      kpi(que + ' anterior', fmtComp(x.ant), el('div', { class: 's' }, [nombreAnterior(), vsEst(n.kg.varEstAnt)]), COLORES.v2025),
    ].concat(efectosVisibles().map(ef), [
      kpi(que + ' actual' + sinLanzarTxt(), fmtComp(x.act), el('div', { class: 'vs' }, ['vs anterior ', el('b', { class: x.dif < 0 ? 'neg' : 'pos',
        text: fmtDif(x.dif) + (estado.compMasa ? ' M' : ' kg') + (x.var === null ? '' : ' · ' + signo(x.var, OV.fmtPct)) }), vsEst(n.kg.varEstAct)]), COLORES.kg2027),
    ]));
  }
  function kpiComp(label, valor, sub, title) {
    return el('div', { class: 'kpi efecto', title }, [el('div', { class: 'l', text: label }), el('div', { class: 'v' }, [valor]), el('div', { class: 's', text: sub })]);
  }
  function selectorMedidaComp() {
    return ctl('Medida', el('div', { class: 'seg' }, [[false, 'Kilos'], [true, 'Margen $']].map(([v, t]) =>
      el('button', { class: estado.compMasa === v ? 'on' : '', 'aria-pressed': String(estado.compMasa === v), text: t,
        onclick: () => { estado.compMasa = v; reemplazarFiltrosYTabla(); } }))));
  }
  /** Motivo en una frase: el efecto que más pesa en la diferencia del rubro. */
  function motivo(f, n) {
    if (f.nivel !== 'rubro' || !n || !n.det) return '';
    const x = medida(n), d = n.det;
    if (d.esNuevo) return 'Producto a lanzar';
    const e = efectosVisibles().reduce((a, b) => (Math.abs(x[b]) > Math.abs(x[a]) ? b : a));
    if (casiCero(x[e])) return 'Sin cambio';
    if (f.estado === 'disc') return 'Sale: sin venta ni PM';
    if (e === 'venta') return 'Vendió ' + (x.venta < 0 ? 'menos' : 'más') + ' que el PM en ' + mesesCerrados();
    if (e === 'pm') return (x.pm < 0 ? 'Bajó' : 'Subió') + ' el PM ' + (d.base === 'PM 2026' ? '12M' : 'de ' + mesesConPm());
    if (e === 'mkt') return 'Cambió la definición';
    return d.mn === null ? 'Antes no tenía margen' : (x.precio < 0 ? 'Bajó' : 'Subió') + ' el margen por kg';
  }
  /** Cuenta detrás de cada celda (al pasar el mouse), siempre en kg de base. */
  function detalleEfecto(e, f, n) {
    const d = n && n.det;
    if (f.nivel !== 'rubro' || !d) return '';
    const kg = OV.fmtKg;
    // "= +803 kg · con el +2,0 % definido: +819 kg"
    const cuenta = dif => ' = ' + signo(dif, kg) + ' kg' + (d.valor ? ' · con el ' + signo(d.valor, OV.fmtPct) + ' definido: ' + signo(dif * (1 + d.valor), kg) + ' kg' : '');
    const carga = (b, m, v) => (m === 'kg' ? kg(v || 0) + ' kg fijos' : etiquetaBase(b) + ' ' + signo(v || 0, OV.fmtPct));
    if (d.esNuevo) return e === 'nuevos' ? 'PM 12M: ' + kg(f.m.pm2026) + ' kg' : '';
    if (e === 'mkt') return 'Antes: ' + carga(d.base, d.modo, d.valor) + ' · Ahora: ' + carga(d.baseAct, d.modoAct, d.valorAct);
    if (e === 'precio') return 'MN $/kg: ' + (d.mn === null ? 'sin margen' : OV.fmtNum(d.mn, 0)) + ' → ' + (d.mnAct === null ? 'sin margen' : OV.fmtNum(d.mnAct, 0));
    if (d.modo === 'kg') return e === 'venta' || e === 'pm' ? 'Cargado en kg fijos: los datos no lo mueven' : '';
    if (e === 'venta' && d.base === '2026 estimado') return 'Venta real de ' + mesesCerrados() + ' ' + kg(d.ventaReal) + ' vs PM ' + kg(d.pmCerrado) + cuenta(d.difVenta);
    if (e === 'pm') return d.base === '2026 estimado' ? 'PM de ' + mesesConPm() + ` ${T.a1}: ` + kg(d.pmRestoAnt) + ' → ' + kg(d.pmResto) + cuenta(d.difPm) : d.base === 'PM 2026' ? 'PM 12M: ' + kg(d.pm12Ant) + ' → ' + kg(d.pm12) + cuenta(d.pm12 - d.pm12Ant) : '';
    return '';
  }
  /** Columnas del Comparativo (las de jerarquía van fijas). Las ocultas se recuerdan en el navegador. */
  function colsComp() {
    const num = v => (estado.compMasa ? OV.fmtNum(v / 1e6, 1) : OV.fmtKg(v));
    const color = v => (casiCero(v) ? 'muted' : v < 0 ? 'neg' : 'pos');
    const que = estado.compMasa ? 'Margen' : `OV ${T.ciclo}`;
    const varEst = (v, kg, est) => ({ class: v === null ? 'muted' : v < 0 ? 'neg' : 'pos', text: v === null ? '' : signo(v, OV.fmtPct),
      title: v === null ? `Sin ${T.a1} estimado` : `OV ${T.ciclo} ` + OV.fmtKg(kg) + ` vs ${T.a1} est ` + OV.fmtKg(est) + ' = ' + signo(kg - est, OV.fmtKg) + ' kg' });
    const rubros = estado.calc.filas.filter(f => f.nivel === 'rubro' && !f.soloMe && estado.comp.has(f.clave));
    const rubrosDe = f => rubros.filter(x => f.nivel === 'total' || (f.nivel === 'linea' ? x.linea === f.clave : x.linea + '|' + x.sublinea === f.clave));
    return [
      { k: 'def', t: 'Definición Mkt', cls: 'izq def', title: `Qué se definió para cada rubro: un % contra el ${T.a1} estimado, el PM 12M o kilos fijos`,
        td: f => ({ class: 'izq def', text: f.nivel === 'rubro' ? definicion(f) : definicionGrupo(rubrosDe(f)), title: detalleDefinicion(f) }) },
      { k: 'estAnt', t: `${T.a1} est\nanterior`, nom: `${T.a1} estimado anterior (kg)`, title: `${T.a1} estimado de la versión anterior, en kg`, td: (f, n) => ({ text: OV.fmtKg(n.kg.estAnt) }) },
      { k: 'estAct', t: `${T.a1} est\nactual`, nom: `${T.a1} estimado actual (kg)`, title: `${T.a1} estimado de ahora, en kg: ` + textoEst2026(), td: (f, n) => ({ text: OV.fmtKg(n.kg.estAct) }) },
      { k: 'ant', t: que + '\nanterior', title: nombreAnterior(), td: (f, n, x) => ({ text: num(x.ant) }) },
    ].concat(efectosVisibles().map(e => ({ k: e, t: EFECTO[e].t, cls: 'efecto', title: EFECTO[e].title(),
      td: (f, n, x) => ({ class: color(x[e]), text: fmtDif(x[e]), title: detalleEfecto(e, f, n) }) })), [
      { k: 'act', t: que + '\nactual', td: (f, n, x) => ({ class: 'kg', text: num(x.act) }) },
      { k: 'dif', t: 'Diferencia', title: 'Actual menos anterior', td: (f, n, x) => ({ class: 'dif ' + color(x.dif), text: fmtDif(x.dif) }) },
      { k: 'difPct', t: 'Dif %', title: 'Diferencia contra la versión anterior', td: (f, n, x) => ({ class: x.var === null ? 'muted' : color(x.dif), text: x.var === null ? '' : signo(x.var, OV.fmtPct) }) },
      { k: 'varAnt', t: `Var vs ${T.a1} est\nanterior`, cls: 'var', title: `OV ${T.ciclo} anterior contra el ${T.a1} estimado que tenía esa versión, en kg`, td: (f, n) => varEst(n.kg.varEstAnt, n.kg.ant, n.kg.estAnt) },
      { k: 'varAct', t: `Var vs ${T.a1} est\nactual`, cls: 'var', title: `OV ${T.ciclo} actual contra el ${T.a1} estimado de ahora, en kg`, td: (f, n) => varEst(n.kg.varEstAct, n.kg.act, n.kg.estAct) },
      { k: 'motivo', t: 'Motivo principal', cls: 'izq', td: (f, n) => ({ class: 'izq', text: motivo(f, n) }) },
    ]);
  }
  /** Botón "Columnas": tildes para mostrar u ocultar. Solo redibuja la tabla, así el desplegable queda abierto. */
  function selectorColumnasComp() {
    const cols = colsComp(), boton = el('button', { class: 'btn-columnas', type: 'button', 'aria-haspopup': 'true' });
    const rotulo = () => { const n = cols.filter(c => estado.compOcultas.includes(c.k)).length; boton.textContent = 'Columnas' + (n ? ' (' + n + (n === 1 ? ' oculta)' : ' ocultas)') : ''); };
    const tildes = [];
    const fijar = ocultas => { estado.compOcultas = ocultas; guardarLista('compOcultas', ocultas); rotulo(); tildes.forEach(t => { t.chk.checked = !ocultas.includes(t.k); }); reemplazarTabla(); };
    const filas = cols.map(c => {
      const chk = el('input', { type: 'checkbox', onchange: ev => fijar(ev.target.checked ? estado.compOcultas.filter(k => k !== c.k) : estado.compOcultas.concat([c.k])) });
      chk.checked = !estado.compOcultas.includes(c.k); tildes.push({ k: c.k, chk });
      return el('label', { class: 'col-item' }, [chk, c.nom || c.t.replace('\n', ' ')]);
    });
    rotulo();
    return ctl('Mostrar', popover('pop-columnas', boton,
      [el('div', { class: 'pop-titulo', text: 'Columnas que se ven' })].concat(filas, [el('button', { class: 'chip', type: 'button', text: 'Mostrar todas', onclick: () => fijar([]) })])));
  }
  function renderComparativo() {
    const cols = colsComp().filter(c => !estado.compOcultas.includes(c.k));
    const fijo = (t, c) => el('th', { class: 'izq fijo ' + c }, [t, manijaAncho(c)]);
    const thead = el('thead', {}, [el('tr', {}, [fijo('Línea', 'c1'), fijo('Sublínea', 'c2'), fijo('Rubro', 'c3')]
      .concat(cols.map(c => el('th', { class: c.cls || '', title: c.title || '', text: c.t }))))]);
    const tbody = el('tbody');
    filasVisibles(estado.calc).forEach(f => {
      const n = estado.comp.get(f.clave);
      if (!n) return;
      const x = medida(n);
      tbody.appendChild(el('tr', { class: f.nivel + (f.estado === 'disc' ? ' disc' : ''), 'data-clave': f.clave },
        ['linea', 'sublinea', 'rubro'].map((jer, i) => celdaJer(f, jer, 'c' + (i + 1))).concat(cols.map(c => el('td', c.td(f, n, x))))));
    });
    const tabla = el('table', { class: 'grilla comparativo' }, [thead, tbody]);
    aplicarAnchos(tabla);
    return el('div', { class: 'tabla-wrap', id: 'tabla' }, [tabla]);
  }

  // ---------- grilla ----------
  const COLS = [
    { t: 'Línea', izq: true, k: 'jer', jer: 'linea', fijo: 'c1' }, { t: 'Sublínea', izq: true, k: 'jer', jer: 'sublinea', fijo: 'c2' },
    { t: 'Rubro', izq: true, k: 'jer', jer: 'rubro', fijo: 'c3' },
    // sem: semáforo de la venta 2018-2026 est (rojo el menor con datos, verde el mayor)
    { t: T.a9, k: 'm.v2018', f: 'kg', sem: true, title: `Venta ${T.a9} (base de la TEA de 8 años)` },
    { t: T.a6, k: 'm.v2021', f: 'kg', sem: true }, { t: T.a5, k: 'm.v2022', f: 'kg', sem: true }, { t: T.a4, k: 'm.v2023', f: 'kg', sem: true },
    { t: T.a3, k: 'm.v2024', f: 'kg', sem: true }, { t: T.a2, k: 'm.v2025', f: 'kg', sem: true },
    { t: `${T.a1} est`, k: 'm.est2026', f: 'kg', sem: true, title: () => textoEst2026() },
    // PM pintada entera: marca el corte entre la venta y lo que viene. Es el PM de los próximos 12 meses (último PM)
    { t: 'PM 12M', k: 'm.pm2026', f: 'kg', cls: 'pm', title: 'PM de los próximos 12 meses (último PM)' },
    { t: 'TEA 8a', k: 'm.tea8', f: 'pct', title: `Crecimiento anual compuesto ${T.a9} → ${T.a1} estimado` },
    { t: 'TEA 5a', k: 'm.tea5', f: 'pct' }, { t: 'TEA 3a', k: 'm.tea3', f: 'pct' }, { t: `${DOS(T.a1)} vs ${DOS(T.a2)}`, k: 'm.varVs2025', f: 'pct' }, { t: `${DOS(T.a1)} vs PM`, k: 'm.varVsPm', f: 'pct' },
    { t: `Mg ${DOS(T.a1)} vs ${DOS(T.a2)}`, k: 'varMasa2625', f: 'pct', grupo: 'margen',
      title: `Margen neto ${T.a1} est vs ${T.a2}, con el MN $/kg actual en los dos años (no hay margen real ${T.a2}): mide el mix` },
    // carga y resultado al final (pedido del usuario 2026-10-07): se lee entrada -> resultado
    { t: 'Base', edit: 'base' }, { t: 'Modo', edit: 'modo' }, { t: 'Valor', edit: 'valor' },
    // resultado y variaciones fijas contra 2026 est y PM (pedido del gerente 2026-10-16: sin base kg ni "comparar contra")
    { t: 'Origen', k: 'origen', f: 'origen' }, { t: `KG ${T.ciclo}`, k: 'kg2027', f: 'kg', cls: 'kg' },
    { t: `Dif kg vs ${T.a1}`, k: 'difEst', f: 'kgs', title: `KG ${T.ciclo} menos ${T.a1} estimado` },
    { t: `Var vs ${T.a1}`, k: 'varEst', f: 'pct', title: `KG ${T.ciclo} vs ${T.a1} estimado` }, { t: 'Var vs PM', k: 'varPm', f: 'pct', title: `KG ${T.ciclo} vs PM 12M` },
    { t: 'Aporte', k: 'aporteEst', f: 'pct', title: `Parte de la diferencia total vs ${T.a1} estimado que explica esta fila` },
    // margen al final, con las mismas comparativas que kg (pedido del gerente 2026-10-08)
    { t: 'MN $/kg', k: 'mn', f: 'num', edit: 'mnManual', grupo: 'margen' }, { t: `Masa ${T.a1}`, k: 'masa2026', f: 'kg', grupo: 'margen' },
    { t: `Masa ${T.ciclo}`, k: 'masa2027', f: 'kg', grupo: 'margen' },
    { t: `Dif masa vs ${T.a1}`, k: 'difMasaEst', f: 'kgs', grupo: 'margen', title: `Masa ${T.ciclo} menos masa ${T.a1} estimado ($), con el mismo MN $/kg` },
    { t: `Masa vs ${T.a1}`, k: 'varMasaEst', f: 'pct', grupo: 'margen', title: `Masa ${T.ciclo} vs masa ${T.a1} estimado, con el mismo MN $/kg` },
    { t: 'Masa vs PM', k: 'varMasaPm', f: 'pct', grupo: 'margen', title: `Masa ${T.ciclo} vs masa PM 12M, con el mismo MN $/kg` },
    { t: 'Aporte masa', k: 'aporteMasaEst', f: 'pct', grupo: 'margen', title: `Parte de la diferencia total de masa vs ${T.a1} estimado que explica esta fila` },
  ];
  function colsVisibles() { return COLS.filter(c => c.grupo !== 'margen' || estado.verMargen); }
  /** Redibuja la grilla conservando su scroll: la grilla tiene scroll propio y un nodo nuevo nace en 0,0
   *  (al elegir kg o una base abajo de todo, volvía al principio). */
  function reemplazarFiltrosYTabla() { conFoco(dibujarFiltrosYTabla); }
  function dibujarFiltrosYTabla() {
    if (estado.comp) $('#kpis').replaceWith(renderKpisComp());        // las tarjetas siguen al filtro
    $('#filtros').replaceWith(renderFiltros());
    reemplazarTabla();
  }
  function reemplazarTabla() {
    const vieja = $('#tabla');
    const top = vieja ? vieja.scrollTop : 0, left = vieja ? vieja.scrollLeft : 0;
    const nueva = renderGrilla();
    if (vieja) vieja.replaceWith(nueva);
    nueva.scrollTop = top; nueva.scrollLeft = left;
  }
  /** Discontinuado en MI (o rubro solo ME) sin nada de ME en 2026 / 2027 (con ME apagado: todo disc). */
  function ocultoPorDisc(f) { return !!f && (f.estado === 'disc' || !!f.soloMe) && !(f.me2027 || f.m.est2026); }
  function renderGrilla() {
    if (estado.comp) return renderComparativo();
    const c = estado.calc;
    const thead = el('thead', {}, [el('tr', {}, colsVisibles().map(col => el('th', { class: (col.izq ? 'izq ' : '') + (col.fijo ? 'fijo ' + col.fijo + ' ' : '') + (col.edit && col.edit !== 'mnManual' ? 'edit ' : '') + (col.cls === 'pm' ? 'pm' : ''), title: (typeof col.title === 'function' ? col.title() : col.title) || '' },
      [col.t, col.fijo ? manijaAncho(col.fijo) : null])))]);
    const tbody = el('tbody');
    filasVisibles(c).forEach(f => tbody.appendChild(filaGrilla(f)));
    const tabla = el('table', { class: 'grilla' }, [thead, tbody]);
    aplicarAnchos(tabla);
    return el('div', { class: 'tabla-wrap', id: 'tabla' }, [tabla]);
  }
  /** Filas que pasan los filtros y el plegado (las comparten la Tabla y el Comparativo). */
  function filasVisibles(c) {
    const out = [];
    const busq = estado.busqueda.trim().toLowerCase();
    let lineaAct = null, sublAct = null;
    c.filas.forEach(f => {
      if (f.nivel === 'linea') lineaAct = f; if (f.nivel === 'sublinea') sublAct = f;
      if (estado.filtroLinea && f.nivel !== 'total' && f.linea !== estado.filtroLinea) return;
      // sublínea / rubro elegidos: se ve su rama (línea, sublínea, rubro) y nada más; el plegado no la oculta
      const filtroFino = !!(estado.filtroSubl || estado.filtroRubro);
      if (estado.filtroSubl && (f.nivel === 'sublinea' || f.nivel === 'rubro') && (f.nivel === 'sublinea' ? f.clave : sublAct.clave) !== estado.filtroSubl) return;
      if (estado.filtroRubro && f.nivel === 'rubro' && f.clave !== estado.filtroRubro) return;
      // sublínea / línea solo ME sin nada en 2026 / 2027: como los discontinuados
      if (f.soloMe && f.nivel !== 'rubro' && !estado.verDisc && ocultoPorDisc(f) && f.clave !== estado.filtroSubl) return;
      if (f.nivel === 'rubro') {
        // en el comparativo, un discontinuado que antes tenía OV se muestra: explica parte de la diferencia
        const salio = estado.comp && ((estado.comp.get(f.clave) || { kg: {} }).kg.dif || 0) !== 0;
        if (!estado.verDisc && ocultoPorDisc(f) && !salio && f.clave !== estado.filtroRubro) return;
        if (busq && !(f.nombre.toLowerCase().includes(busq) || f.rubro.toLowerCase().includes(busq))) return;
        if (!busq && !filtroFino && (estado.colapsadas.has(lineaAct.clave) || estado.colapsadas.has(sublAct.clave))) return;
      }
      if (f.nivel === 'sublinea' && !busq && !filtroFino && estado.colapsadas.has(lineaAct.clave)) return;
      out.push(f);
    });
    return out;
  }
  function aplicarAnchos(tabla) {
    Object.keys(estado.anchos).forEach(k => tabla.style.setProperty('--w' + k.slice(1), estado.anchos[k] + 'px'));
  }
  function fijarAncho(c, px, min) {
    estado.anchos[c] = Math.round(Math.min(ANCHO_MAX, Math.max(min || ANCHO_MIN, px)));
    const t = document.querySelector('table.grilla'); if (t) aplicarAnchos(t);
  }
  /** Ancho que necesita el texto más largo de la columna (sin cortarlo en renglones);
   *  con porPalabra, el de la palabra más larga: más angosto que eso se partirían palabras. */
  function anchoAlTexto(c, porPalabra) {
    const ctx = document.createElement('canvas').getContext('2d');
    let max = ANCHO_MIN;
    document.querySelectorAll('table.grilla .' + c).forEach(celda => {
      const cs = getComputedStyle(celda);
      ctx.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      const plegar = celda.querySelector('.plegar') ? 14 : 0;
      const texto = celda.tagName === 'TH' ? celda.firstChild.textContent : celda.textContent.replace(/^[▸▾]/, '');
      // se puede partir en espacios y después de "-" y "/" (ver PARTIBLE)
      const ancho = porPalabra ? Math.max(0, ...texto.split(/[\s​]+|(?<=-)/).map(p => ctx.measureText(p).width)) : ctx.measureText(texto.replace(/​/g, '')).width;
      max = Math.max(max, ancho + plegar + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 4);
    });
    return max;
  }
  /** Borde arrastrable del encabezado: arrastrar cambia el ancho, doble clic lo ajusta al texto, flechas de a 10 px. */
  function manijaAncho(c) {
    const m = el('span', { class: 'redim', tabindex: '0', role: 'separator', 'aria-orientation': 'vertical',
      'aria-label': 'Ancho de la columna', title: 'Arrastrá para cambiar el ancho · doble clic: ajustar al texto' });
    m.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      const x0 = ev.clientX, w0 = estado.anchos[c], min = Math.min(w0, anchoAlTexto(c, true));
      m.setPointerCapture(ev.pointerId); document.body.classList.add('redimensionando');
      const mover = e => fijarAncho(c, w0 + e.clientX - x0, min);
      const soltar = () => { m.removeEventListener('pointermove', mover); m.removeEventListener('pointerup', soltar); m.removeEventListener('pointercancel', soltar);
        document.body.classList.remove('redimensionando'); guardarAnchos(); };
      m.addEventListener('pointermove', mover); m.addEventListener('pointerup', soltar); m.addEventListener('pointercancel', soltar);
    });
    m.addEventListener('dblclick', () => { fijarAncho(c, anchoAlTexto(c)); guardarAnchos(); });
    m.addEventListener('keydown', ev => {
      const d = ev.key === 'ArrowRight' ? 10 : ev.key === 'ArrowLeft' ? -10 : 0;
      if (d) { ev.preventDefault(); fijarAncho(c, estado.anchos[c] + d, Math.min(estado.anchos[c], anchoAlTexto(c, true))); guardarAnchos(); }
      else if (ev.key === 'Enter') { fijarAncho(c, anchoAlTexto(c)); guardarAnchos(); }
    });
    m.addEventListener('click', ev => ev.stopPropagation());
    return m;
  }
  /** Semáforo de la fila: el menor y el mayor de las columnas sem, contando solo años con venta (≠ 0).
   *  Con menos de dos años con datos, o todos iguales, no se marca nada. */
  function semaforo(f) {
    const vals = COLS.filter(c => c.sem).map(c => get(f, c.k)).filter(v => v !== null && v !== undefined && v !== 0);
    if (vals.length < 2) return null;
    const min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    return min === max ? null : { min, max };
  }
  /** Celda de jerarquía (línea, sublínea o rubro) con su plegado; la usan la Tabla y el Comparativo. */
  function contenidoJer(td, f, jer) {
    const propia = (jer === 'linea' && (f.nivel === 'linea' || f.nivel === 'total')) || (jer === 'sublinea' && f.nivel === 'sublinea') || (jer === 'rubro' && f.nivel === 'rubro');
    if (propia) {
      if (f.nivel === 'linea' || f.nivel === 'sublinea') {
        const col2 = estado.colapsadas.has(f.clave);
        td.appendChild(el('button', { class: 'plegar', type: 'button', text: col2 ? '▸' : '▾', 'aria-expanded': String(!col2), 'data-foco': 'plegar|' + f.nivel + '|' + f.clave,
          'aria-label': f.nombre + ': ' + (f.nivel === 'linea' ? 'sublíneas' : 'rubros'),
          onclick: () => { if (col2) estado.colapsadas.delete(f.clave); else estado.colapsadas.add(f.clave); reemplazarFiltrosYTabla(); } }));
      }
      // PARTIBLE: espacio invisible después de "/" para que un nombre largo pueda pasar de renglón ahí
      td.appendChild(document.createTextNode(f.nivel === 'total' ? 'TOTAL' : f.nombre.replace(/\//g, '/​')));
      td.classList.add('nombre');
      if (f.nivel !== 'total' && apartado(f.nivel, f.clave)) td.appendChild(el('span', { class: 'marca-no', text: 'sin guardar' }));
      td.title = f.nivel === 'rubro'
        ? f.nombre + (f.idRubro ? ' · ID ' + f.idRubro : '') + ' · ' + (f.soloMe ? 'vende solo en mercado externo' : f.estado)
        : (f.nivel === 'total' ? 'TOTAL' : f.nombre);
    } else if (jer === 'linea' && f.nivel !== 'total') { td.textContent = ''; td.classList.add('muted'); }
  }
  function celdaJer(f, jer, c) {
    const td = el('td', { class: 'izq fijo ' + c });
    contenidoJer(td, f, jer);
    return td;
  }
  function filaGrilla(f) {
    const tr = el('tr', { class: f.nivel + (f.estado === 'disc' ? ' disc' : '') + (f.nuevo ? ' nuevo' : '') + (f.soloMe ? ' solo-me' : '') +
      (f.nivel !== 'total' && apartado(f.nivel, f.clave) ? ' no-guardado' : ''), 'data-clave': f.clave });
    const sem = semaforo(f);
    colsVisibles().forEach(col => {
      if (col.edit) { tr.appendChild(celdaEdit(f, col.edit)); return; }
      const td = el('td', { class: (col.izq ? 'izq ' : '') + (col.cls || '') + (col.fijo ? ' fijo ' + col.fijo : '') + (col.k === 'estado' ? ' estado' : '') });
      if (col.sem && sem) {
        const v = get(f, col.k);
        if (v === sem.min) { td.classList.add('sem-min'); td.title = `Menor venta ${T.a9}–${T.a1}`; }
        else if (v === sem.max) { td.classList.add('sem-max'); td.title = `Mayor venta ${T.a9}–${T.a1}`; }
      }
      if (col.k === 'jer') {
        contenidoJer(td, f, col.jer);
      } else if (col.k === 'estado') td.textContent = f.nivel === 'rubro' ? f.estado : '';
      else if (col.k === 'idRubro') td.textContent = f.idRubro || '';
      else {
        const v = get(f, col.k);
        if (col.f === 'origen') { if (f.nivel === 'rubro' && f.origen) td.appendChild(el('span', { class: 'origen ' + f.origen, text: f.origen })); }
        else if (col.f === 'pct') { td.textContent = OV.fmtPct(v); if (v !== null && v !== undefined) td.classList.add(v < 0 ? 'neg' : 'pos'); }
        else if (col.f === 'kgs') { td.textContent = v === null || v === undefined ? '' : signo(v, OV.fmtKg); td.classList.add(v < 0 ? 'neg' : 'pos'); }
        else if (col.f === 'num') td.textContent = v === null || v === undefined ? '' : OV.fmtNum(v, 0);
        else td.textContent = v === null || v === undefined ? '' : OV.fmtKg(v);
      }
      tr.appendChild(td);
    });
    return tr;
  }
  function celdaEdit(f, campo) {
    const td = el('td', { class: 'edit' });
    const editable = f.nivel !== 'total' && f.estado !== 'disc' && !f.soloMe;
    const nivelCarga = f.nivel;
    if (!editable) { if (campo === 'mnManual' && f.mn !== null) td.textContent = OV.fmtNum(f.mn, 0); return td; }
    const carga = f.carga;
    if (estado.soloLectura) return celdaLectura(td, f, campo, carga);
    const nombrar = que => ({ 'aria-label': que + ' de ' + f.nombre, 'data-foco': campo + '|' + f.nivel + '|' + f.clave });
    // Las listas cambian la fila como está hoy: puede haber un valor recién confirmado que todavía no se redibujó.
    if (campo === 'base') {
      const s = el('select', Object.assign(nombrar('Base'), { class: carga.base ? 'propio' : '',
        onchange: ev => cambiar(nivelCarga, f.clave, 'base', OV.baseDeTexto(estado.modelo, ev.target.value)) }),
        [el('option', { value: '', text: f.nivel === 'rubro' ? '(' + etiquetaBase(f.baseEf) + ')' : '(hereda)' })].concat(opcionesBase()));
      s.value = OV.textoBase(estado.modelo, carga.base);
      td.appendChild(s);
    } else if (campo === 'modo') {
      if (f.nivel !== 'rubro') { td.textContent = '%'; td.classList.add('muted'); return td; }
      const s = el('select', Object.assign(nombrar('Modo'), { class: carga.modo ? 'propio' : '', onchange: ev => cambiar(nivelCarga, f.clave, 'modo', ev.target.value) }),
        estado.modelo.modos.map(m => el('option', { value: m, text: m })));
      s.value = carga.modo || '%';
      td.appendChild(s);
    } else if (campo === 'valor') {
      const esKg = f.nivel === 'rubro' && carga.modo === 'kg';
      const propio = carga.valor !== null && carga.valor !== undefined;
      const inp = el('input', Object.assign(nombrar('Valor'), { class: propio ? 'propio' : '', placeholder: f.nivel === 'rubro' && !esKg && f.valorEf !== null ? pctEntrada(f.valorEf) : (esKg ? 'kg' : '%'),
        value: propio ? (esKg ? String(carga.valor).replace('.', ',') : pctEntrada(carga.valor)) : '' }));
      inp.title = esKg ? `Kilos ${T.ciclo}` : 'Porcentaje sobre la base (5 = 5 %)';
      confirmarConTeclado(inp, campo, OV.parDe(carga), (v, visto) => {
        const enKg = visto.modo === 'kg', cruzada = OV.unidadCruzada(v, enKg, f.nivel);
        if (cruzada) { toast(cruzada, true); trasCambio(); return; }
        cambiar(nivelCarga, f.clave, 'valor', enKg ? numDesdeInput(v) : pctSalida(v), visto);
      });
      td.appendChild(inp);
    } else if (campo === 'mnManual') {
      if (f.nivel !== 'rubro') { td.textContent = f.mn === null ? '' : OV.fmtNum(f.mn, 0); td.classList.remove('edit'); td.classList.add('num'); return td; }
      const propio = carga.mnManual !== null && carga.mnManual !== undefined;
      const inp = el('input', Object.assign(nombrar('Margen $/kg'), { class: propio ? 'propio' : '', placeholder: f.mn === null ? 'sin margen' : OV.fmtNum(f.mn, 0),
        value: propio ? String(carga.mnManual).replace('.', ',') : '' }));
      inp.title = 'Margen $/kg (vacío = el del último mes)';
      confirmarConTeclado(inp, campo, { mnManual: propio ? carga.mnManual : null }, (v, visto) => cambiar(nivelCarga, f.clave, 'mnManual', numDesdeInput(v), visto));
      td.appendChild(inp);
    }
    return td;
  }
  /** Solo lectura: lo cargado como texto (propio en negrita, heredado en gris). */
  function celdaLectura(td, f, campo, carga) {
    const propio = v => v !== null && v !== undefined && v !== '';
    td.classList.add('lectura');
    if (campo === 'base') { td.textContent = etiquetaBase(carga.base || f.baseEf || ''); if (!carga.base) td.classList.add('muted'); }
    else if (campo === 'modo') { td.textContent = f.nivel === 'rubro' ? (carga.modo || '%') : '%'; if (!carga.modo) td.classList.add('muted'); }
    else if (campo === 'valor') {
      const esKg = f.nivel === 'rubro' && carga.modo === 'kg';
      const v = propio(carga.valor) ? carga.valor : (f.nivel === 'rubro' && !esKg ? f.valorEf : null);
      td.textContent = v === null || v === undefined ? '' : esKg ? OV.fmtNum(v, 0) : OV.fmtPct(v);
      td.classList.add('num'); if (!propio(carga.valor)) td.classList.add('muted');
    } else if (campo === 'mnManual') {
      const v = propio(carga.mnManual) ? carga.mnManual : f.mn;
      td.textContent = v === null || v === undefined ? '' : OV.fmtNum(v, 0);
      td.classList.add('num'); if (!propio(carga.mnManual)) td.classList.add('muted');
    }
    return td;
  }
  /** Enter confirma y salta a la misma columna de la fila de abajo (Shift+Enter, a la de arriba), como en Excel; Tab, a la
   *  celda de al lado. Confirmar redibuja la grilla: el destino se busca de nuevo, y cada campo confirma una sola vez. */
  function confirmarConTeclado(inp, campo, visto, confirmar) {
    origen.set(inp, { texto: inp.defaultValue, visto });
    const cambio = () => sinConfirmar(inp);
    const aplicar = () => { if (!redibujando && cambio()) { confirmadas.add(inp); confirmar(inp.value, origen.get(inp).visto); } };
    inp.dataset.campo = campo;
    // Al cambiar de ventana o pestaña el navegador también manda change y blur, pero la celda sigue siendo la activa: ahí
    // todavía se está escribiendo. Un texto que repuso conFoco no dispara change, y lo toma el blur.
    inp.addEventListener('change', () => { if (document.activeElement !== inp) aplicar(); });
    inp.addEventListener('blur', () => {
      if (document.activeElement === inp || redibujando || confirmadas.has(inp)) return;
      if (cambio()) aplicar();
      else if (inp.value !== inp.defaultValue) trasCambio();      // dejó su texto como estaba: se muestra lo que hay hoy
    });
    inp.addEventListener('input', actualizarEstadoGuardado);
    inp.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' && !(ev.key === 'Tab' && cambio())) return;
      const celdas = [...document.querySelectorAll(ev.key === 'Enter' ? '#tabla input[data-campo="' + campo + '"]' : '#tabla [data-foco]')].map(x => x.dataset.foco);
      const destino = celdas[celdas.indexOf(inp.dataset.foco) + (ev.shiftKey ? -1 : 1)];
      if (destino === undefined && ev.key === 'Tab') return;
      ev.preventDefault();
      aplicar();
      const nuevo = destino !== undefined && enfocar(x => x.dataset.foco === destino);
      if (nuevo && nuevo.select) nuevo.select();
    });
  }

  // ---------- guardar ----------
  const deFila = x => OV.claveCarga(x.nivel, x.clave);
  function apartado(nivel, clave) { return estado.apartados.find(a => a.nivel === nivel && a.clave === clave); }
  /** El modelo con esos cambios puestos, o null si alguno ya no se puede cargar. */
  function conCambios(modelo, cambios) {
    try { return OV.reponerCambios(modelo, cambios); } catch (e) { return null; }
  }
  /** Lo que no se pudo guardar vuelve a contar entre los cambios por guardar. */
  function reincorporar(a) {
    if (!a) return;
    estado.apartados = estado.apartados.filter(x => x !== a);
    estado.cambios = estado.cambios.concat(a.cambios);
  }
  function reintentar(a) {
    const m = conCambios(estado.modelo, a.cambios);
    if (m) { estado.modelo = m; reincorporar(a); } else toast(a.donde + ' sigue sin poder cargarse en las bases de hoy', true);
    renderParcial();
  }
  function descartar(a) {
    const carga = new Map(estado.modelo.carga), k = deFila(a);
    if (estado.guardada.has(k)) carga.set(k, estado.guardada.get(k)); else carga.delete(k);
    estado.modelo = Object.assign({}, estado.modelo, { carga });
    estado.apartados = estado.apartados.filter(x => x !== a);
    renderParcial();
  }
  /** Aparta una fila que hoy no se puede guardar, con lo que se escribió. */
  function apartar(cambios, motivo) {
    estado.apartados.push({ nivel: cambios[0].nivel, clave: cambios[0].clave, donde: legible(nombreClave(cambios[0].nivel, cambios[0].clave)), cambios, motivo });
  }
  function porFila(cambios) {
    const filas = new Map();
    cambios.forEach(c => filas.set(deFila(c), (filas.get(deFila(c)) || []).concat(c)));
    return [...filas.values()];
  }
  /** Pone lo que falta guardar sobre un modelo recién leído. Lo "anterior" y lo "visto" no se tocan: es lo que vio quien cargó, y si
   *  otra persona lo cambió en el medio el servidor lo informa. Lo que ya no tiene dónde ir se aparta, no se pierde. */
  function reponerCambios() {
    porFila(estado.cambios).forEach(cs => {
      const m = conCambios(estado.modelo, cs);
      if (m) { estado.modelo = m; return; }
      apartar(cs, 'Cambiaron las bases y ya no se puede cargar ahí.');
      estado.cambios = estado.cambios.filter(c => !cs.includes(c));
    });
  }
  /** Manda lo que hay hasta ahora. Se puede seguir cargando: lo que se cambie mientras tanto queda para el próximo. */
  async function guardar() {
    if (!estado.cambios.length || estado.guardando) return;
    const enviados = estado.cambios, enviada = estado.modelo.carga;
    const pedido = { cambios: enviados, carga: OV.filasCarga(estado.modelo) };
    estado.guardando = true; estado.enviando = enviados; estado.cambios = [];
    actualizarEstadoGuardado();
    let res = null, error = null;
    try { res = await servidor('guardar', pedido); } catch (err) { error = err; }
    estado.enviando = [];
    if (error) {
      estado.cambios = enviados.concat(estado.cambios);
      if (error.incierto) recordarIncierto(enviados, enviada);
      noSeGuardo(error);
    } else {
      estado.aviso = null;
      if (await releer('Se guardó', enviados, enviada)) toast('Guardado');
      avisarConflictos(res, enviados);
      estado.inciertos.clear();
    }
    estado.guardando = false;
    renderParcial();
  }
  /** Si ese guardado había entrado, al repetirlo esos valores aparecen como de otro: son propios. */
  function recordarIncierto(cambios, carga) {
    porFila(cambios).forEach(([c]) => Object.entries(carga.get(deFila(c)) || { base: '', modo: '', valor: null, mnManual: null }).forEach(([campo, v]) => {
      const k = deFila(c) + '|' + campo;
      estado.inciertos.set(k, (estado.inciertos.get(k) || new Set()).add(v === '' ? null : v));
    }));
  }
  /** Nada de lo escrito se pierde. Si el servidor dice qué filas no sirven, se apartan y el resto se puede guardar. */
  function noSeGuardo(err) {
    const malas = new Set((err.claves || []).map(deFila)), deMalas = estado.cambios.filter(c => malas.has(deFila(c)));
    if (!deMalas.length) { estado.aviso = { titulo: err.incierto ? 'Guardado sin confirmar' : 'No se pudo guardar', texto: err.message }; return; }
    estado.aviso = null;
    estado.cambios = estado.cambios.filter(c => !malas.has(deFila(c)));
    porFila(deMalas).forEach(cs => apartar(cs, legible(err.message)));
  }
  /** Trae lo que hayan guardado otros mientras tanto. Lo de recién (`cambios`, con su `carga`) ya está guardado aunque
   *  esto falle: se anota como guardado solo eso, no lo apartado ni lo que se siguió cargando. */
  async function releer(hecho, cambios, carga) {
    try { await cargarEstado(); return true; } catch (err) {
      estado.guardada = new Map(estado.guardada);
      cambios.map(deFila).forEach(k => { if (carga.has(k)) estado.guardada.set(k, carga.get(k)); else estado.guardada.delete(k); });
      estado.aviso = { titulo: hecho + ', pero no pudimos traer lo último', texto: err.message + ' Recargá la página para ver los datos al día.' };
      return false;
    }
  }
  function exigirGuardado(accion) {
    if (estado.guardando) { toast('Esperá a que termine de guardar', true); return false; }
    if (estado.cambios.length) { toast('Guardá primero los ' + estado.cambios.length + ' cambio(s) pendientes antes de ' + accion, true); return false; }
    if (estado.apartados.length) { toast('Antes de ' + accion + ', corregí o descartá lo que no se pudo guardar', true); return false; }
    return true;
  }

  // ---------- avisos que se quedan ----------
  const CAMPO = { base: 'Base', modo: 'Modo', valor: 'Valor', mnManual: 'Margen $/kg', nuevo: 'Rubro nuevo' };
  const NIVEL = { linea: 'Línea', sublinea: 'Sublínea', rubro: 'Rubro' };
  const legible = t => String(t).replace(/NUEVO\|/g, '').replace(/\|/g, ' › ');
  /** Un valor cargado como se lee; el % o los kg los dice el modo. */
  function fmtCampo(campo, v, modo, base) {
    if (v === null || v === undefined || v === '') return '—';
    if (campo === 'base') return base ? base(v) : etiquetaBase(v);
    if (campo === 'nuevo' || (campo === 'valor' && modo === 'kg')) return OV.fmtNum(v, Number.isInteger(v) ? 0 : 1) + ' kg';
    if (campo === 'valor') return pctEntrada(v) + ' %';
    return campo === 'mnManual' ? String(v).replace('.', ',') : String(v);
  }
  function textoPar(p) { return p.valor === null ? 'sin valor' : fmtCampo('valor', p.valor, p.modo); }
  /** Lo que otra persona guardó mientras la página estaba abierta y ahora quedó distinto. Si quedó igual no hay nada que
   *  avisar: pasa también al repetir un guardado que ya había entrado. Modo y valor van en un solo renglón, con su unidad. */
  function avisarConflictos(res, enviados) {
    const nulo = v => (v === '' || v === undefined ? null : v);
    const quien = c => (c.usuario === estado.usuario ? 'vos, en otra ventana' : c.usuario || 'otra persona');        // de lo que se borró no queda quién fue
    const filas = [];
    porFila((res && res.conflictos) || []).forEach(cs => {
      // `enviada`: la clave como la mandó la página, si el rubro cambió de nombre en el medio
      const enviada = deFila({ nivel: cs[0].nivel, clave: cs[0].enviada || cs[0].clave });
      const queda = estado.guardada.get(deFila(cs[0])) || {}, donde = nombreClave(cs[0].nivel, cs[0].clave);     // lo guardado, no lo que se siguió cargando
      const propio = (c, campo, v) => (!c.usuario || c.usuario === estado.usuario) && (estado.inciertos.get(enviada + '|' + campo) || new Set()).has(nulo(v));
      const delPar = cs.filter(c => c.campo === 'modo' || c.campo === 'valor');
      if (delPar.length) {
        // lo que no vino como conflicto estaba como se veía
        const primero = enviados.find(c => deFila(c) === enviada && c.visto);
        const habia = Object.assign({}, primero ? primero.visto : OV.parDe(queda));
        delPar.forEach(c => { habia[c.campo] = c.enHoja; });
        const quedo = OV.parDe(queda), cambioUnidad = habia.valor !== null && quedo.valor !== null && (habia.modo === 'kg') !== (quedo.modo === 'kg');
        const eraMio = ['modo', 'valor'].every(x => propio(delPar[0], x, habia[x]));
        if (textoPar(habia) !== textoPar(quedo) && !eraMio) {
          filas.push([donde, 'Valor' + (cambioUnidad ? (habia.modo === 'kg' ? ': pasó de kilos a %' : ': pasó de % a kilos') : ''), textoPar(habia), quien(delPar[0]), textoPar(quedo)]);
        }
      }
      cs.filter(c => !delPar.includes(c) && nulo(queda[c.campo]) !== c.enHoja && !propio(c, c.campo, c.enHoja)).forEach(c =>
        filas.push([donde, CAMPO[c.campo] || c.campo, fmtCampo(c.campo, c.enHoja), quien(c), fmtCampo(c.campo, nulo(queda[c.campo]))]));
    });
    if (filas.length) estado.aviso = Object.assign({}, estado.aviso, { conflictos: filas });
  }
  function tablaDe(titulos, filas) {
    return el('table', {}, [el('thead', {}, [el('tr', {}, titulos.map(t => el('th', { text: t })))]),
      el('tbody', {}, filas.map(f => el('tr', {}, f.map(x => el('td', {}, [x])))))]);
  }
  function dibujarAvisos() {
    // si dice lo mismo no se toca: un lector de pantalla lo leería de nuevo con cada cambio
    const nuevo = renderAvisos(), actual = $('#avisos');
    if (nuevo.outerHTML !== actual.outerHTML) actual.replaceWith(nuevo);
  }
  function renderAvisos() {
    const a = estado.aviso, cajas = [];
    const cerrar = () => { estado.aviso = null; renderParcial(); };
    if (a && a.texto) cajas.push(el('div', { class: 'aviso', role: 'alert' }, [el('b', { text: a.titulo }), el('p', { text: a.texto })]));
    if (a && a.conflictos) cajas.push(el('div', { class: 'aviso', role: 'alert' }, [
      el('b', { text: 'Otra persona había cambiado lo mismo mientras tenías la página abierta' }),
      el('p', { text: 'Quedó lo último que se guardó, que es lo tuyo. Si no corresponde, corregilo y volvé a guardar.' }),
      tablaDe(['Dónde', 'Dato', 'Tenía', 'Lo guardó', 'Quedó'], a.conflictos)]));
    if (cajas.length) cajas[cajas.length - 1].appendChild(el('button', { class: 'btn', type: 'button', text: 'Cerrar aviso', onclick: cerrar }));
    if (estado.apartados.length) {
      const n = estado.apartados.length, rubros = estado.apartados.every(x => x.nivel === 'rubro');
      const escrito = x => {
        const par = x.cambios.filter(c => c.queda).pop();
        return x.cambios.filter(c => !c.queda).map(c => CAMPO[c.campo] + ': ' + fmtCampo(c.campo, c.nuevo)).concat(par ? 'Valor: ' + textoPar(par.queda) + (par.queda.valor === null && par.queda.modo === 'kg' ? ' (kg)' : '') : []).join(' · ');
      };
      const buscar = k => estado.apartados.find(x => deFila(x) === k);
      cajas.push(el('div', { class: 'aviso', role: 'alert' }, [
        el('b', { text: (n === 1 ? 'No se pudo guardar 1 ' : 'No se pudieron guardar ' + n + ' ') + (rubros ? 'rubro' : 'fila') + (n === 1 ? '' : 's') }),
        ...[...new Set(estado.apartados.map(x => x.motivo))].map(x => el('p', { text: 'Motivo: ' + x })),
        el('p', { text: 'Lo que escribiste sigue acá.' + (estado.cambios.length ? ' El resto se guarda con el botón Guardar.' : '') }),
        tablaDe(['Dónde', 'Lo que escribiste', ''], estado.apartados.map(x => { const k = deFila(x); return [x.donde,
          escrito(x),
          el('span', { class: 'botones' }, [
            el('button', { class: 'btn', type: 'button', text: 'Volver a intentar', 'data-foco': 'reintentar|' + k, onclick: () => reintentar(buscar(k)) }),
            el('button', { class: 'btn', type: 'button', text: 'Descartar', 'data-foco': 'descartar|' + k, onclick: () => descartar(buscar(k)) }),
          ])]; })),
      ]));
    }
    return el('div', { class: cajas.length ? 'avisos' : 'oculto', id: 'avisos' }, cajas);
  }

  // ---------- modal ----------
  /** Escape y el fondo lo cierran, salvo mientras se guarda; al cerrar, el foco vuelve a donde estaba. */
  function modal(titulo, cuerpo, botones) {
    const antes = document.activeElement && document.activeElement.dataset ? document.activeElement : null;
    const fondo = el('div', { class: 'modal-fondo', onclick: ev => { if (ev.target === fondo) cerrar(); } });
    const pie = el('div', { class: 'pie' });
    const m = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'modal-titulo', tabindex: '-1' }, [el('h2', { id: 'modal-titulo', text: titulo }), cuerpo, pie]);
    const enfocables = () => [...m.querySelectorAll('button, input, select')].filter(x => !x.disabled && !x.closest('.oculto'));
    m.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); cerrar(); return; }
      if (ev.key !== 'Tab') return;
      const e = enfocables(), i = e.indexOf(document.activeElement), borde = ev.shiftKey ? 0 : e.length - 1;
      if (!e.length) ev.preventDefault();             // mientras trabaja no hay adónde ir: el foco se queda
      else if (i < 0 || i === borde) { ev.preventDefault(); e[ev.shiftKey ? e.length - 1 : 0].focus(); }
    });
    fondo.appendChild(m);
    function cerrar() {
      if (m.getAttribute('aria-busy') === 'true') return;
      fondo.remove();
      if (antes && antes.isConnected) antes.focus();
      else if (antes) enfocar(x => x.tagName === antes.tagName && (x.getAttribute('aria-label') || x.textContent) === (antes.getAttribute('aria-label') || antes.textContent));
    }
    /** Corre algo que tarda con los botones apagados, para que no se mande dos veces. Un botón apagado pierde el foco: lo
     *  toma la ventana, y al terminar vuelve. */
    async function ocupado(hacer) {
      if (m.getAttribute('aria-busy') === 'true') return;
      const foco = document.activeElement;
      m.setAttribute('aria-busy', 'true');
      m.focus();
      const apagados = [...m.querySelectorAll('button')].filter(b => !b.disabled);
      apagados.forEach(b => { b.disabled = true; });
      try { await hacer(); } finally { m.removeAttribute('aria-busy'); apagados.forEach(b => { b.disabled = false; });
        if (document.activeElement === m || !m.contains(document.activeElement)) (enfocables().find(x => x === foco) || enfocables()[0] || m).focus();
      }
    }
    botones({ cerrar, ocupado }).forEach(b => { if (b) pie.appendChild(b); });
    document.body.appendChild(fondo);
    (m.querySelector('input') || m).focus();
    return { cerrar, m };
  }

  // ---------- alta de rubro ----------
  const igual = (a, b) => String(a).trim().normalize('NFC').toLocaleUpperCase('es') === String(b).trim().normalize('NFC').toLocaleUpperCase('es');
  function buscarNuevo(linea, sublinea, rubro) {
    return estado.modelo.nodos.find(n => n.nivel === 'rubro' && n.nuevo && igual(n.rubro, rubro) && igual(n.sublinea, sublinea) && (igual(n.linea, linea) || igual(n.lineaLarga, linea)));
  }
  /** Que se vea lo recién agregado: prende "a lanzar" si hace falta, abre su línea y saca el filtro que lo tapa. */
  function mostrarRubro(n) {
    if (estado.lanzar.has(n.clave)) estado.sinLanzar = false;
    const S = n.padre, L = S.padre;
    estado.colapsadas = new Set([...estado.colapsadas].filter(k => k !== L.clave && k !== S.clave));
    if ((estado.filtroLinea && estado.filtroLinea !== L.clave) || (estado.filtroSubl && estado.filtroSubl !== S.clave) || estado.filtroRubro) fijarLinea('');
  }
  function abrirAltaRubro() {
    if (!exigirGuardado('agregar un rubro')) return;
    const lineas = estado.modelo.raiz.hijos.map(L => L.nombre);
    const dlL = el('datalist', { id: 'dl-lineas' }, lineas.map(x => el('option', { value: x })));
    const dlS = el('datalist', { id: 'dl-subl' });
    const campo = (label, id, extra) => ctl(label, el('input', Object.assign({ id, autocomplete: 'off' }, extra || {})));
    const buscarLinea = nombre => estado.modelo.raiz.hijos.find(x => igual(x.nombre, nombre) || igual(x.clave, nombre));
    const cuerpo = el('div', {}, [
      el('p', { class: 'muted', text: 'Un rubro nuevo no tiene historia: se carga directo en kilos. Línea y sublínea pueden ser existentes o nuevas.' }),
      el('div', { class: 'campos' }, [
        campo('Línea', 'n-linea', { list: 'dl-lineas', oninput: ev => llenarSubl(ev.target.value) }),
        campo('Sublínea', 'n-subl', { list: 'dl-subl' }),
        campo('Rubro', 'n-rubro', {}),
        campo('ID SAP (opcional)', 'n-id', {}),
        campo(`Kilos ${T.ciclo}`, 'n-kg', { inputmode: 'decimal' }),
        campo('Margen $/kg (opcional)', 'n-mn', { inputmode: 'decimal' }),
      ]),
      el('div', { class: 'error', id: 'n-error', role: 'alert' }), dlL, dlS,
    ]);
    function llenarSubl(nombreLinea) {
      const L = buscarLinea(nombreLinea);
      dlS.replaceChildren(...(L ? L.hijos.map(S => el('option', { value: S.nombre })) : []));
    }
    const numero = (sel, que) => { const n = numDesdeInput($(sel).value); if (n === NO_ENTENDIDO) throw new Error('No entendí el número de ' + que); return n; };
    let duda = false;      // un intento anterior puede haber entrado: antes de repetirlo se mira
    async function agregar({ cerrar }) {
      const linea = $('#n-linea').value.trim(), L = buscarLinea(linea), S = L && L.hijos.find(x => igual(x.nombre, $('#n-subl').value));
      const sublinea = S ? S.sublinea : $('#n-subl').value.trim(), rubro = $('#n-rubro').value.trim();
      const kg = numero('#n-kg', 'los kilos'), mn = numero('#n-mn', 'el margen');
      if (!linea || !sublinea || !rubro) throw new Error('La línea, la sublínea y el rubro son obligatorios');
      if (OV.rubroEnBases(estado.modelo, L ? L.clave : linea, sublinea, rubro)) throw new Error(rubro + ' ya está en las bases: no hace falta agregarlo, cargá su objetivo en su fila.');
      if (duda) { await cargarEstado(); renderParcial(); }
      const previo = buscarNuevo(L ? L.clave : linea, sublinea, rubro);
      const yaEntro = duda && previo && OV.getCarga(estado.modelo, 'rubro', previo.clave).valor === kg;
      if (previo && !yaEntro) throw new Error(rubro + ' ya está agregado: cargá sus kilos en su fila.');
      if (!yaEntro) {
        const r = OV.agregarNuevo(estado.modelo, { linea: L ? L.clave : linea, sublinea, rubro, idRubro: $('#n-id').value, kg, mn });
        try { await servidor('agregarRubro', { nuevo: r.nuevo, carga: [r.carga], cambios: [r.log] }); } catch (err) { duda = duda || !!err.incierto; throw err; }
        // el servidor puede haberlo puesto en la línea de hoy: se busca en lo que quedó guardado
        if (!await releer('Se agregó el rubro', [r.log], r.modelo.carga)) estado.modelo = r.modelo;
      }
      const n = buscarNuevo(L ? L.clave : linea, sublinea, rubro) || estado.modelo.nodos.find(x => x.nuevo && x.nivel === 'rubro' && igual(x.rubro, rubro));
      if (n) mostrarRubro(n);
      renderParcial(); toast('Rubro agregado: ' + rubro);
      return cerrar;
    }
    modal('Agregar rubro', cuerpo, md => [
      el('button', { class: 'btn', text: 'Cancelar', onclick: md.cerrar }),
      el('button', { class: 'btn primario', text: 'Agregar', onclick: async () => {
        let cerrar = null;
        $('#n-error').textContent = '';
        await md.ocupado(async () => { try { cerrar = await agregar(md); } catch (err) { $('#n-error').textContent = legible(err.message); } });
        if (cerrar) cerrar();
      } }),
    ]);
  }

  // ---------- Excel ----------
  let xlsx = null;
  /** La librería la sirve la propia app y se pide recién al usarla. */
  function conXlsx() {
    if (window.XLSX) return Promise.resolve();
    xlsx = xlsx || new Promise((ok, mal) => {
      const s = el('script', { src: '/paso1/xlsx.js', onload: ok, onerror: () => { xlsx = null; s.remove(); mal(new Error('no se pudo cargar lo necesario para trabajar con Excel. Revisá la conexión y probá de nuevo.')); } });
      document.head.appendChild(s);
    });
    return xlsx;
  }
  function descargar(wb, nombre) {
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = el('a', { href: URL.createObjectURL(blob), download: nombre });
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function armarWorkbook() {
    const h = OV.hojaExcel(estado.calc, estado.modelo);
    const ws = XLSX.utils.aoa_to_sheet(h.filas);
    h.formulas.forEach((f, ref) => { ws[ref] = Object.assign(ws[ref] || {}, { t: 'n', f }); delete ws[ref].v; });
    const rango = XLSX.utils.decode_range(ws['!ref']);
    rango.e.c = Math.max(rango.e.c, OV.COLS_EXCEL.length - 1); ws['!ref'] = XLSX.utils.encode_range(rango);
    ws['!cols'] = OV.COLS_EXCEL.map((c, i) => ({ wch: i === 3 ? 34 : (i < 3 ? 14 : 11), hidden: i === 36 }));
    ws['!freeze'] = { xSplit: 4, ySplit: 5 };
    const pctCols = ['O', 'P', 'Q', 'R', 'AB', 'AC', 'AD', 'AF', 'AI'], kgCols = ['G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'Z', 'AA', 'AE', 'AG', 'AH', 'AJ', 'AL'];
    for (let r = 6; r <= rango.e.r + 1; r++) {
      pctCols.forEach(c => { const ref = c + r; if (ws[ref]) ws[ref].z = '0.0%'; });
      kgCols.forEach(c => { const ref = c + r; if (ws[ref]) ws[ref].z = '#,##0'; });
    }
    h.formatos.forEach((f, ref) => { if (!ws[ref]) ws[ref] = { t: 's', v: '' }; ws[ref].z = f === 'kg' ? '#,##0' : '0.0%'; });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `OV ${T.ciclo}`);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Bases', 'Modos']].concat(OV.textosBases(estado.modelo).map((b, i) => [b, estado.modelo.modos[i] || '']))), 'Listas');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['linea', 'sublinea', 'rubro', 'id_rubro', 'kg_' + T.ciclo, 'mn']]), 'Nuevos');
    return wb;
  }
  async function exportar(armar, nombre, mensaje) {
    try { await conXlsx(); descargar(armar(), nombre); toast(mensaje); } catch (err) { toast('No se pudo exportar: ' + err.message, true); }
  }
  function exportarExcel() {
    return exportar(armarWorkbook, `OV ${T.ciclo} Paso 1.xlsx`, 'Excel exportado' + sinLanzarTxt() + '. En Base y Modo hay que escribir el texto exacto de la hoja Listas.');
  }
  function exportarAdmCom() {
    if (!exigirGuardado('exportar para OP COM')) return;
    exportar(() => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(OV.filasAdmCom(estado.calc, estado.modelo)), 'Para OpCom');
      return wb;
    }, `OV ${T.ciclo} Para OpCom.xlsx`, 'Excel para OP COM exportado' + sinLanzarTxt());
  }
  function abrirImportar() {
    if (!exigirGuardado('importar')) return;
    const previo = $('#archivo-excel');
    if (previo) previo.remove();
    const inp = el('input', { type: 'file', accept: '.xlsx', id: 'archivo-excel', class: 'oculto', 'aria-label': 'Excel para importar' });
    inp.addEventListener('change', () => { if (inp.files[0]) leerExcel(inp.files[0]); });
    document.body.appendChild(inp);
    inp.click();
  }
  function leerExcel(archivo) {
    const mal = err => { estado.aviso = { titulo: 'No se pudo leer el Excel', texto: err.message }; renderParcial(); };
    const fr = new FileReader();
    fr.onerror = () => mal(new Error('El navegador no pudo abrir el archivo.'));
    fr.onload = async () => {
      try {
        await conXlsx();
        const wb = XLSX.read(new Uint8Array(fr.result), { type: 'array', cellNF: true });
        if (!exigirGuardado('importar')) return;       // se pudo cargar algo mientras se leía
        const d = diffDesdeWorkbook(wb);
        if (estado.aviso) { estado.aviso = null; renderParcial(); }
        mostrarDiff(d);
      } catch (err) { mal(err); }
    };
    fr.readAsArrayBuffer(archivo);
  }
  function diffDesdeWorkbook(wb) {
    const hoja = `OV ${T.ciclo}`, otra = wb.SheetNames.find(n => /^OV \d{4}$/.test(n));
    const deOtro = anio => new Error(`Este archivo es del OV ${anio} y acá se está armando el ${T.ciclo}. Exportá el Excel desde esta página y cargá ahí los cambios.`);
    const ws = wb.Sheets[hoja];
    if (!ws && otra) throw deOtro(otra.slice(3));
    if (!ws) throw new Error(`El archivo no tiene la hoja "${hoja}". Exportá el Excel desde esta página y cargá ahí los cambios.`);
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    const titulo = /^OV (\d{4})/.exec(String((aoa[0] || [])[0]));
    if (titulo && titulo[1] !== T.ciclo) throw deOtro(titulo[1]);
    const C = { base: 18, modo: 19, valor: 20, clave: 36 };
    if (Object.values(C).some(c => (aoa[4] || [])[c] !== OV.COLS_EXCEL[c])) throw new Error('Cambiaron las columnas o las primeras filas de la hoja, y se podría leer un número en lugar de otro. Exportá el Excel de nuevo y cargá ahí los cambios, sin agregar ni sacar columnas.');
    const NIV = { 'Línea': 'linea', 'SUBLÍNEA': 'sublinea', RUBRO: 'rubro' };
    const celda = (f, nivel) => ({ nivel, clave: f[C.clave], base: f[C.base], modo: nivel === 'general' ? '' : f[C.modo], valor: f[C.valor] });
    const enPorcentaje = i => { const x = ws[XLSX.utils.encode_cell({ r: i, c: C.valor })]; return !!x && /%/.test(String(x.z)); };
    const celdas = aoa.map((f, i) => (i > 4 && NIV[f[0]] && f[C.clave] ? Object.assign(celda(f, NIV[f[0]]), { enPorcentaje: enPorcentaje(i) }) : null)).filter(Boolean);
    if (aoa[1] && aoa[1][C.clave] === OV.CLAVE_GENERAL) celdas.unshift(celda(aoa[1], 'general'));
    const nuevosWs = wb.Sheets['Nuevos'];
    const nuevos = nuevosWs ? XLSX.utils.sheet_to_json(nuevosWs, { defval: '' }).map(n => Object.assign({}, n, { kg_2027: n['kg_' + T.ciclo] })) : [];
    return OV.diffImportacion(estado.modelo, celdas, nuevos);
  }
  function nombreClave(nivel, clave) {
    if (nivel === 'general') return 'General';
    const n = estado.modelo.indice.get(clave);
    return n ? (nivel === 'rubro' ? n.lineaLarga + ' › ' + n.sublinea + ' › ' + n.nombre : (nivel === 'sublinea' ? n.lineaLarga + ' › ' + n.nombre : n.nombre)) : clave;
  }
  function mostrarDiff(d) {
    if (!d.cambios.length && !d.nuevos.length && !d.noAplicadas.length) { toast('El Excel no trae cambios respecto a lo guardado' + (d.ignoradas.length ? ' (' + d.ignoradas.length + ' claves desconocidas)' : '')); return; }
    const cuerpo = el('div'), textoBase = b => OV.textoBase(estado.modelo, b);
    const deNuevo = n => OV.claveNuevo(n.linea, n.sublinea, n.rubro);
    const dibujar = error => {
      const modoDe = (c, cual) => { const m = d.cambios.find(x => x.campo === 'modo' && deFila(x) === deFila(c)); return m ? m[cual] : OV.getCarga(estado.modelo, c.nivel, c.clave).modo; };
      const filas = d.cambios.map(c => [nombreClave(c.nivel, c.clave), CAMPO[c.campo], fmtCampo(c.campo, c.anterior, modoDe(c, 'anterior'), textoBase), fmtCampo(c.campo, c.nuevo, modoDe(c, 'nuevo'), textoBase)])
        .concat(d.nuevos.map(n => [n.linea + ' › ' + n.sublinea + ' › ' + n.rubro, 'nuevo', '—', OV.fmtKg(n.kg) + ' kg']));
      const escrito = x => (x.campo === 'valor' && typeof x.valor === 'number' ? fmtCampo('valor', x.valor, OV.getCarga(estado.modelo, x.nivel, x.clave).modo) : x.valor === null || x.valor === '' ? '—' : String(x.valor));
      cuerpo.replaceChildren(...[
        error ? el('p', { class: 'error', role: 'alert', text: error }) : null,
        el('p', { class: 'muted', text: d.cambios.length + ' cambio(s) y ' + d.nuevos.length + ' rubro(s) nuevo(s).' + (d.ignoradas.length ? ' Se ignoran ' + d.ignoradas.length + ' fila(s) con clave desconocida.' : '') }),
        filas.length ? tablaDe(['Dónde', 'Campo', 'Antes', 'Después'], filas) : null,
        d.noAplicadas.length ? el('h3', { text: 'No se aplica' }) : null,
        d.noAplicadas.length ? tablaDe(['Dónde', 'Campo', 'En el Excel', 'Por qué'], d.noAplicadas.map(x => [legible(nombreClave(x.nivel, x.clave)), CAMPO[x.campo], escrito(x), x.motivo])) : null,
      ].filter(Boolean));
      aplicar.classList.toggle('oculto', !filas.length);
    };
    async function importar(cerrar) {
      if (!exigirGuardado('importar')) return null;
      let m = estado.modelo; const logs = [], nuevosOut = [];
      let res = null;
      try {
        d.cambios.forEach(c => { const r = OV.aplicarCambio(m, { nivel: c.nivel, clave: c.clave, campo: c.campo, valor: c.nuevo }); m = r.modelo; logs.push(r.log); });
        d.nuevos.forEach(n => { const r = OV.agregarNuevo(m, n); m = r.modelo; nuevosOut.push(r.nuevo); logs.push(r.log); });
        res = await servidor('importar', { cambios: logs, nuevos: nuevosOut, carga: OV.filasCarga(m) });
      } catch (err) {
        // lo que el servidor no acepta pasa a "No se aplica" y se puede importar el resto
        const malas = new Set((err.claves || []).map(deFila)), motivo = 'No se puede cargar en las bases de hoy: ver el aviso de arriba.';
        const pasa = (x, k, campo, valor) => { if (!malas.has(deFila(k))) return true; d.noAplicadas.push({ nivel: k.nivel, clave: k.clave, campo, valor, motivo }); return false; };
        d.cambios = d.cambios.filter(c => pasa(c, c, c.campo, c.campo === 'base' && c.nuevo ? textoBase(c.nuevo) : c.nuevo));
        d.nuevos = d.nuevos.filter(n => pasa(n, { nivel: 'rubro', clave: deNuevo(n) }, 'nuevo', n.kg));
        dibujar((err.incierto ? '' : 'No se pudo importar: ') + legible(err.message));
        return null;
      }
      if (!await releer('Se importó', logs, m.carga)) estado.modelo = m;
      nuevosOut.forEach(x => { const n = buscarNuevo(x.linea, x.sublinea, x.rubro); if (n) mostrarRubro(n); });
      avisarConflictos(res, logs); renderParcial();
      toast('Importado: ' + logs.length + ' cambio(s)' + (res.nuevosOmitidos ? '. ' + res.nuevosOmitidos + ' rubro(s) ya los había agregado otra persona: se tomaron los kilos del Excel' : ''));
      return cerrar;
    }
    const aplicar = el('button', { class: 'btn primario', text: 'Aplicar e importar' });
    dibujar();
    modal('Importar desde Excel', cuerpo, md => {
      aplicar.addEventListener('click', async () => {
        let cerrar = null;
        await md.ocupado(async () => { cerrar = await importar(md.cerrar); });
        if (cerrar) cerrar();
      });
      return [el('button', { class: 'btn', text: 'Cancelar', onclick: md.cerrar }), aplicar];
    });
  }

  // el menú avisa antes de salir si hay algo sin guardar
  window.OV_PENDIENTES = () => pendientes() + (sinConfirmar(document.activeElement) ? 1 : 0);
  window.APP = { init, estado, renderParcial, cambiar, guardar };
  document.addEventListener('DOMContentLoaded', init);
}());
