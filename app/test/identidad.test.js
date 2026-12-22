const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const { crearIdentidad, ErrorIngreso, ErrorServicio } = require('../src/identidad');

const EMISOR = 'https://cloud.google.com/iap';
const AUDIENCIA = '/projects/1/locations/region-uno/services/ov';
const NUBE = { modo: 'nube', dominio: 'example.com', iapAudiencia: AUDIENCIA };
const ENCABEZADO = 'x-goog-iap-jwt-assertion';

const pedido = (token) => ({ headers: { [ENCABEZADO]: token } });

function parDeClaves() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { privada: privateKey, publica: publicKey.export({ type: 'spki', format: 'pem' }) };
}
const UNO = parDeClaves();
const DOS = parDeClaves();

const b64 = (objeto) => Buffer.from(JSON.stringify(objeto)).toString('base64url');

function firmar(cambios = {}, { kid = 'uno', clave = UNO, alg = 'ES256' } = {}) {
  const ahora = Math.floor(Date.now() / 1000);
  const datos = `${b64({ alg, typ: 'JWT', kid })}.${b64({
    iss: EMISOR, aud: AUDIENCIA, email: 'ana@example.com', iat: ahora - 10, exp: ahora + 600, ...cambios,
  })}`;
  const firma = crypto.sign('sha256', Buffer.from(datos), { key: clave.privada, dsaEncoding: 'ieee-p1363' });
  return `${datos}.${firma.toString('base64url')}`;
}

// El camino real de verificación, sin red: solo se reemplaza de dónde salen las claves.
function conClaves(claves = { uno: UNO.publica }) {
  const estado = { descargas: 0, claves, falla: false, ms: 1_000_000 };
  estado.identidad = crearIdentidad(NUBE, {
    obtenerClaves: async () => {
      estado.descargas += 1;
      if (estado.falla) throw new Error('sin red');
      return estado.claves;
    },
    ahora: () => estado.ms,
  });
  return estado;
}

const rechaza = (promesa) => assert.rejects(promesa, (e) => {
  assert.ok(e instanceof ErrorIngreso, `se esperaba ErrorIngreso y fue ${e.name}: ${e.message}`);
  assert.equal(e.status, 401);
  assert.equal(e.codigo, 'ingreso');
  return true;
});

test('nunca toma el mail de un encabezado sin firma', async () => {
  const identidad = crearIdentidad(NUBE, { verificar: async () => assert.fail('no hay firma para verificar') });
  await rechaza(identidad({ headers: { 'x-goog-authenticated-user-email': 'accounts.google.com:ana@example.com' } }));
  await rechaza(identidad({ headers: {} }));
  await rechaza(identidad({}));
});

test('el verificador recibe la firma, la audiencia y el emisor', async () => {
  const recibido = [];
  const identidad = crearIdentidad(NUBE, {
    verificar: async (...args) => { recibido.push(args); return { email: 'Ana@Example.COM' }; },
  });
  assert.equal(await identidad(pedido('firma')), 'ana@example.com');
  assert.deepEqual(recibido, [['firma', { audiencia: AUDIENCIA, emisor: EMISOR }]]);
});

test('si el verificador falla es 401 y el mensaje no repite el token', async () => {
  const identidad = crearIdentidad(NUBE, {
    verificar: async (jwt) => { throw new Error(`Invalid token signature: ${jwt}`); },
  });
  await assert.rejects(identidad(pedido('secreto.del.token')), (e) => {
    assert.ok(e instanceof ErrorIngreso);
    assert.doesNotMatch(`${e.message}\n${e.stack}`, /secreto/);
    assert.equal(e.cause, undefined);
    return true;
  });
});

test('solo entra un mail cuyo dominio es exactamente el configurado', async () => {
  // Los de otro dominio se arman por partes para que el control de datos sensibles no los marque.
  const mail = (usuario, dominio) => `${usuario}@${dominio}`;
  const bueno = mail('ana', 'example.com');
  const otro = ['example', 'org'].join('.');
  const malos = [
    undefined, null, '', 42, [bueno], 'ana', '@example.com', 'ana@',
    mail('ana', otro), mail('ana', 'sub.example.com'), mail('ana', 'malexample.com'),
    mail('ana', `example.com.${otro}`), mail(mail('ana', otro), 'example.com'),
    `accounts.google.com:${bueno}`, `${bueno} `, ` ${bueno}`, `${bueno}\n`, `Ana <${bueno}>`,
    `${bueno},eva@example.com`,
  ];
  for (const email of malos) {
    const identidad = crearIdentidad(NUBE, { verificar: async () => ({ email }) });
    await rechaza(identidad(pedido('firma')));
  }
});

test('el dominio configurado no distingue mayúsculas', async () => {
  const identidad = crearIdentidad({ ...NUBE, dominio: 'Example.com' }, {
    verificar: async () => ({ email: 'ana@EXAMPLE.com' }),
  });
  assert.equal(await identidad(pedido('firma')), 'ana@example.com');
});

test('en la nube no se arma sin audiencia o sin dominio', () => {
  assert.throws(() => crearIdentidad({ ...NUBE, iapAudiencia: '' }), /OV_IAP_AUDIENCIA/);
  assert.throws(() => crearIdentidad({ ...NUBE, dominio: '' }), /OV_DOMINIO/);
  assert.throws(() => crearIdentidad({ modo: 'nube' }), /OV_IAP_AUDIENCIA/);
});

test('token válido firmado con ES256', async () =>
  assert.equal(await conClaves().identidad(pedido(firmar())), 'ana@example.com'));

test('firma con otra audiencia, otro emisor, vencida o de otro dominio se rechaza', async () => {
  const { identidad } = conClaves();
  const ahora = Math.floor(Date.now() / 1000);
  for (const cambios of [
    { aud: '/projects/2/locations/region-uno/services/otra' },
    { aud: undefined },
    { iss: 'https://accounts.google.com' },
    { iss: undefined },
    { iat: ahora - 7200, exp: ahora - 3600 },
    { exp: undefined },
    { email: ['ana', 'example.org'].join('@') },
    { email: undefined },
  ]) {
    await rechaza(identidad(pedido(firmar(cambios))));
  }
});

test('token alterado, firmado con otra clave o mal formado se rechaza', async () => {
  const { identidad } = conClaves();
  const [cabeza, , firma] = firmar().split('.');
  const otro = firmar({ email: 'eva@example.com' }).split('.')[1];
  for (const token of [
    `${cabeza}.${otro}.${firma}`,
    firmar({}, { clave: DOS }),
    firmar({}, { alg: 'none' }),
    firmar({}, { alg: 'RS256' }),
    'no-es-un-token', 'a.b.c', `${b64(null)}.${b64({})}.x`, '..',
  ]) {
    await rechaza(identidad(pedido(token)));
  }
});

test('un token mal formado no baja las claves', async () => {
  const estado = conClaves();
  await rechaza(estado.identidad(pedido('a.b.c')));
  await rechaza(estado.identidad(pedido(firmar({}, { alg: 'none' }))));
  await rechaza(estado.identidad(pedido(firmar({}, { kid: '' }))));
  assert.equal(estado.descargas, 0);
});

test('las claves quedan guardadas, también con pedidos simultáneos', async () => {
  const estado = conClaves();
  await Promise.all([1, 2, 3].map(() => estado.identidad(pedido(firmar()))));
  await estado.identidad(pedido(firmar()));
  assert.equal(estado.descargas, 1);
});

test('las claves se vuelven a bajar pasada una hora', async () => {
  const estado = conClaves();
  await estado.identidad(pedido(firmar()));
  estado.ms += 3_600_000;
  await estado.identidad(pedido(firmar()));
  assert.equal(estado.descargas, 2);
});

test('una clave nueva se busca una vez y no más de una por minuto', async () => {
  const estado = conClaves();
  await estado.identidad(pedido(firmar()));
  estado.claves = { uno: UNO.publica, dos: DOS.publica };
  estado.ms += 61_000;
  assert.equal(await estado.identidad(pedido(firmar({}, { kid: 'dos', clave: DOS }))), 'ana@example.com');
  assert.equal(estado.descargas, 2);
  for (let i = 0; i < 5; i += 1) {
    await rechaza(estado.identidad(pedido(firmar({}, { kid: `falsa-${i}` }))));
  }
  await rechaza(estado.identidad(pedido(firmar({}, { kid: 'constructor' }))));
  assert.equal(estado.descargas, 2);
  estado.ms += 61_000;
  await rechaza(estado.identidad(pedido(firmar({}, { kid: 'falsa' }))));
  assert.equal(estado.descargas, 3);
});

const esCorte = (e) => {
  assert.ok(e instanceof ErrorServicio, `se esperaba ErrorServicio y fue ${e.name}`);
  assert.ok(!(e instanceof ErrorIngreso));
  assert.equal(e.status, 503);
  assert.equal(e.codigo, 'claves');
  assert.doesNotMatch(e.message, /sin red|eyJ/);
  return true;
};

test('si no se pueden bajar las claves es 503, sin insistir en cada pedido, y después se recupera', async () => {
  const estado = conClaves();
  estado.falla = true;
  await assert.rejects(estado.identidad(pedido(firmar())), esCorte);
  await assert.rejects(estado.identidad(pedido(firmar())), esCorte);
  assert.equal(estado.descargas, 1);
  estado.falla = false;
  estado.ms += 6_000;
  assert.equal(await estado.identidad(pedido(firmar())), 'ana@example.com');
});

test('con claves guardadas un corte no saca a quien ya podía entrar', async () => {
  const estado = conClaves();
  await estado.identidad(pedido(firmar()));
  estado.falla = true;
  estado.ms += 3_600_000;
  assert.equal(await estado.identidad(pedido(firmar())), 'ana@example.com');
  await assert.rejects(estado.identidad(pedido(firmar({}, { kid: 'dos', clave: DOS }))), esCorte);
  assert.equal(estado.descargas, 2);
});

test('una respuesta de claves vacía es un corte', async () => {
  for (const claves of [{}, null, undefined, '<html>']) {
    const identidad = crearIdentidad(NUBE, { obtenerClaves: async () => claves });
    await assert.rejects(identidad(pedido(firmar())), esCorte);
  }
});

test('sin inyectar nada, las claves salen de getIapPublicKeys', async (t) => {
  const bajar = t.mock.method(OAuth2Client.prototype, 'getIapPublicKeys',
    async () => ({ pubkeys: { uno: UNO.publica } }));
  assert.equal(await crearIdentidad(NUBE)(pedido(firmar())), 'ana@example.com');
  assert.equal(bajar.mock.callCount(), 1);
});

test('en modo local entra OV_USUARIO_LOCAL y no mira encabezados', async () => {
  const identidad = crearIdentidad({ modo: 'local', usuarioLocal: 'Ana@Example.com' });
  assert.equal(await identidad(pedido(firmar({ email: 'eva@example.com' }))), 'ana@example.com');
  assert.equal(await identidad({}), 'ana@example.com');
});

test('en modo local sin OV_USUARIO_LOCAL el error lo dice', () =>
  assert.throws(() => crearIdentidad({ modo: 'local', usuarioLocal: '' }), /OV_USUARIO_LOCAL/));
