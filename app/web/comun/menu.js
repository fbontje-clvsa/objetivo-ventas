// Menú: recuerda la última sucursal y avisa antes de salir con cambios sin guardar.
// Las páginas informan cuántos cambios tienen con window.OV_PENDIENTES = () => n.
(function () {
  'use strict';
  const datos = JSON.parse(document.getElementById('ov-datos').textContent);
  // Las pruebas reemplazan OV_IR para ver adónde iría.
  const ir = window.OV_IR || ((url, reemplazar) => (reemplazar ? location.replace(url) : location.assign(url)));
  const enlace = (vista) => '/paso2?suc=' + encodeURIComponent(vista);
  const pendientes = () => Number(window.OV_PENDIENTES?.()) || 0;

  // --- última sucursal ---
  const CLAVE = 'ov-suc:' + datos.email;
  // El navegador puede tener bloqueado localStorage: en ese caso no se recuerda y listo.
  const memoria = (hacer) => { try { return hacer(localStorage); } catch { return null; } };
  if (datos.seccion === 'paso2' && datos.vista) {
    if (datos.porDefecto) {
      const ultima = memoria((m) => m.getItem(CLAVE));
      if (ultima && !datos.opciones.includes(ultima)) memoria((m) => m.removeItem(CLAVE));
      else if (ultima && ultima !== datos.vista) ir(enlace(ultima), true);
    } else memoria((m) => m.setItem(CLAVE, datos.vista));
  }

  // --- cambios sin guardar ---
  let yaPregunto = false;
  function puedeSalir() {
    const n = pendientes();
    if (n <= 0) return true;
    yaPregunto = confirm(`Tenés ${n === 1 ? '1 cambio' : n + ' cambios'} sin guardar. Si seguís, se ${n === 1 ? 'pierde' : 'pierden'}. ¿Querés salir igual?`);
    return yaPregunto;
  }
  window.addEventListener('beforeunload', (e) => {
    const omitir = yaPregunto;
    yaPregunto = false;
    if (!omitir && pendientes() > 0) e.preventDefault();
  });

  function prepararMenu() {
    document.querySelector('.ov-menu nav')?.addEventListener('click', (e) => {
      const enOtra = e.ctrlKey || e.metaKey || e.shiftKey || e.altKey;
      if (e.target.closest('a') && !enOtra && !puedeSalir()) e.preventDefault();
    });

    const form = document.querySelector('.ov-suc');
    if (!form) return;
    const select = form.querySelector('select');
    const boton = form.querySelector('button');
    // Con las flechas el valor cambia en cada tecla: ahí se espera el Enter o el botón.
    let conTeclado = false;
    function abrir() {
      if (select.value === datos.vista) return;
      if (puedeSalir()) { ir(enlace(select.value), false); return; }
      select.value = datos.vista;
      boton.hidden = true;
    }
    select.addEventListener('pointerdown', () => { conTeclado = false; });
    select.addEventListener('keydown', (e) => {
      conTeclado = e.key !== 'Enter';
      if (e.key === 'Enter' && select.value !== datos.vista) { e.preventDefault(); abrir(); }
    });
    select.addEventListener('change', () => {
      if (conTeclado) boton.hidden = select.value === datos.vista;
      else abrir();
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); abrir(); });
    // Al volver con "atrás", el navegador puede traer la página con la otra opción elegida.
    window.addEventListener('pageshow', (e) => { if (!e.persisted) return; select.value = datos.vista; boton.hidden = true; });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', prepararMenu);
  else prepararMenu();
}());
