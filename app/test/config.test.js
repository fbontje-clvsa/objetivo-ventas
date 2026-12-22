const test = require('node:test');
const assert = require('node:assert/strict');
const { cargarConfig } = require('../src/config');

const NUBE = {
  OV_CICLO: '2028',
  OV_PROYECTO_JOBS: 'proyecto-jobs',
  OV_PROYECTO_DATOS: 'proyecto-datos',
  OV_DATASET: 'ventas',
  OV_REGION: 'region-uno',
  OV_DOMINIO: 'example.com',
  OV_IAP_AUDIENCIA: 'audiencia',
  OV_ADMIN_INICIAL: 'ana@example.com',
  OV_JOB_BASES: 'job-bases',
};

test('en Cloud Run no se puede activar el modo local', () => {
  for (const marca of ['K_SERVICE', 'CLOUD_RUN_JOB']) {
    assert.throws(() => cargarConfig({ OV_MODO: 'local', [marca]: 'ov', OV_CICLO: '2028' }), /modo local/i);
  }
});

test('en la nube faltan variables: las nombra todas', () =>
  assert.throws(() => cargarConfig({ OV_MODO: 'nube', OV_CICLO: '2028' }), /OV_DATASET.*OV_IAP_AUDIENCIA/s));

test('las variables faltantes salen siempre en el mismo orden', () =>
  assert.throws(() => cargarConfig({}), {
    message: 'Faltan variables de entorno: OV_CICLO, OV_PROYECTO_JOBS, OV_PROYECTO_DATOS, OV_DATASET, '
      + 'OV_REGION, OV_DOMINIO, OV_IAP_AUDIENCIA, OV_ADMIN_INICIAL, OV_JOB_BASES',
  }));

test('sin OV_MODO el modo es nube', () => assert.equal(cargarConfig(NUBE).modo, 'nube'));

test('configuración completa de la nube', () =>
  assert.deepEqual(cargarConfig({ ...NUBE, PORT: '9000' }), {
    modo: 'nube',
    ciclo: 2028,
    proyectoJobs: 'proyecto-jobs',
    proyectoDatos: 'proyecto-datos',
    dataset: 'ventas',
    region: 'region-uno',
    dominio: 'example.com',
    iapAudiencia: 'audiencia',
    adminInicial: 'ana@example.com',
    jobBases: 'job-bases',
    usuarioLocal: '',
    puerto: 9000,
  }));

test('valores por defecto', () => {
  const c = cargarConfig({ OV_MODO: 'local', OV_CICLO: '2028' });
  assert.equal(c.dataset, 'objetivo_ventas');
  assert.equal(c.puerto, 8080);
});

test('OV_MODO solo admite local o nube', () => {
  for (const modo of ['Local', 'prueba', 'nube ']) {
    assert.throws(() => cargarConfig({ ...NUBE, OV_MODO: modo }), /OV_MODO/);
  }
});

test('OV_CICLO es obligatorio y es un año de cuatro cifras', () => {
  assert.throws(() => cargarConfig({ OV_MODO: 'local' }), /OV_CICLO/);
  for (const ciclo of ['28', '20280', 'abcd', '2028.5']) {
    assert.throws(() => cargarConfig({ OV_MODO: 'local', OV_CICLO: ciclo }), /OV_CICLO/);
  }
});

test('PORT tiene que ser un número de puerto', () =>
  assert.throws(() => cargarConfig({ OV_MODO: 'local', OV_CICLO: '2028', PORT: 'x' }), /PORT/));

test('OV_USUARIO_LOCAL solo se toma en modo local', () => {
  const env = { OV_USUARIO_LOCAL: 'ana@example.com' };
  assert.equal(cargarConfig({ ...env, OV_MODO: 'local', OV_CICLO: '2028' }).usuarioLocal, 'ana@example.com');
  assert.equal(cargarConfig({ ...NUBE, ...env }).usuarioLocal, '');
  assert.equal(cargarConfig({ OV_MODO: 'local', OV_CICLO: '2028' }).usuarioLocal, '');
});
