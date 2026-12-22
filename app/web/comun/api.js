// google.script.run para la app nueva: las páginas llaman igual que en Apps Script y acá
// se convierte en un pedido a /api/<método>.
(function () {
  'use strict';
  const datos = JSON.parse(document.getElementById('ov-datos')?.textContent || '{}');
  const lecturas = new Set(datos.lecturas || []);
  const ESPERAS = [1000, 3000, 8000]; // entre un intento y el siguiente
  const REINTENTAR = [502, 503, 504];

  function fallo(mensaje, codigo) {
    const error = new Error(mensaje);
    error.codigo = codigo;
    return error;
  }

  // El aviso queda en la página, que no se recarga: lo que no se guardó sigue ahí.
  function avisoSesion(mostrar) {
    const previo = document.querySelector('.ov-sesion');
    if (!mostrar) { if (previo) previo.remove(); return; }
    if (previo) return;
    const caja = document.createElement('div');
    caja.className = 'ov-sesion';
    caja.setAttribute('role', 'alert');
    const enlace = document.createElement('a');
    enlace.href = '/ingreso';
    enlace.target = '_blank';
    enlace.rel = 'noopener';
    enlace.textContent = 'Volver a entrar (se abre en otra pestaña)';
    caja.append('Tu sesión venció. Lo que no guardaste sigue en esta página. ', enlace);
    document.body.append(caja);
  }

  // Qué pasó con un intento: {valor}, {error} o {reintentar: true}.
  async function intentar(metodo, cuerpo) {
    let r;
    let json = null;
    try {
      r = await fetch('/api/' + encodeURIComponent(metodo), {
        method: 'POST',
        redirect: 'manual', // el ingreso vencido redirige a otro sitio
        headers: { 'Content-Type': 'application/json', 'X-OV': '1', 'X-Requested-With': 'XMLHttpRequest' },
        body: cuerpo,
      });
      if (/json/i.test(r.headers.get('content-type') || '')) json = await r.json();
    } catch {
      return { reintentar: true }; // se cortó, antes o en medio de la respuesta
    }
    if (REINTENTAR.includes(r.status)) return { reintentar: true, texto: json && json.codigo === 'servicio' ? json.error : '' };
    if (r.type === 'opaqueredirect' || r.status === 401 || (!json && r.status < 500 && r.status !== 413 && r.status !== 429)) {
      avisoSesion(true);
      return { error: fallo('Tu sesión venció. Volvé a entrar en otra pestaña y después intentá de nuevo acá: lo que no guardaste sigue en esta página.', 'ingreso') };
    }
    avisoSesion(false);
    if (r.ok) return { valor: json.resultado };
    return { error: json ? fallo(json.error, json.codigo) : fallo(`El servidor no pudo responder (${r.status}). Probá de nuevo en un rato.`, 'interno') };
  }

  async function llamar(metodo, args) {
    // Se arma una sola vez: todos los intentos mandan lo mismo, con el mismo identificador,
    // y así un guardado que ya había entrado no se repite. JSON pasa undefined a null.
    const cuerpo = JSON.stringify({ args, id: crypto.randomUUID() });
    for (let vuelta = 0; ; vuelta += 1) {
      const salida = await intentar(metodo, cuerpo);
      if (!salida.reintentar) return salida;
      if (vuelta >= ESPERAS.length) {
        return { error: fallo(lecturas.has(metodo)
          ? salida.texto || 'No pudimos comunicarnos con el servidor. Revisá la conexión y probá de nuevo.'
          : 'No pudimos comunicarnos con el servidor. No sabemos si se guardó: revisá la conexión y volvé a guardar.', 'red') };
      }
      await new Promise((listo) => { setTimeout(listo, ESPERAS[vuelta]); });
    }
  }

  // Cada with… devuelve una cadena nueva: guardar una y reusarla no mezcla manejadores.
  function cadena(opciones) {
    const con = (cambio) => cadena({ ...opciones, ...cambio });
    const propios = {
      withSuccessHandler: (exito) => con({ exito }),
      withFailureHandler: (falla) => con({ falla }),
      withUserObject: (objeto) => con({ objeto }),
    };
    return new Proxy(Object.freeze({}), {
      get(_, nombre) {
        if (typeof nombre !== 'string' || nombre === 'then') return undefined;
        if (Object.hasOwn(propios, nombre)) return propios[nombre];
        return (...args) => {
          const { exito, falla, objeto } = opciones;
          llamar(nombre, args).catch((error) => ({ error })).then((salida) => {
            // Afuera de la promesa: si el manejador falla, se ve en la consola y no llama al otro.
            setTimeout(() => {
              if (!salida.error) { if (exito) exito(salida.valor, objeto); return; }
              if (falla) falla(salida.error, objeto);
              else console.error(`${nombre}: ${salida.error.message}`);
            });
          });
        };
      },
    });
  }

  window.google = { script: { run: cadena({}) } };
}());
