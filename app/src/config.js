// Configuración del servidor, leída de las variables de entorno.

// En este orden se informan las que faltan.
const VARIABLES_NUBE = [
  'OV_CICLO', 'OV_PROYECTO_JOBS', 'OV_PROYECTO_DATOS', 'OV_DATASET', 'OV_REGION',
  'OV_DOMINIO', 'OV_IAP_AUDIENCIA', 'OV_ADMIN_INICIAL', 'OV_JOB_BASES',
];

function cargarConfig(env) {
  const modo = env.OV_MODO || 'nube';
  if (modo !== 'local' && modo !== 'nube') {
    throw new Error(`OV_MODO tiene que ser "local" o "nube", no "${modo}"`);
  }
  // El modo local no valida quién entra: nunca puede quedar publicado.
  if (modo === 'local' && (env.K_SERVICE || env.CLOUD_RUN_JOB)) {
    throw new Error('No se puede activar el modo local en Cloud Run');
  }

  const obligatorias = modo === 'nube' ? VARIABLES_NUBE : ['OV_CICLO'];
  const faltan = obligatorias.filter((nombre) => !env[nombre]);
  if (faltan.length) throw new Error(`Faltan variables de entorno: ${faltan.join(', ')}`);

  if (!/^\d{4}$/.test(env.OV_CICLO)) {
    throw new Error(`OV_CICLO tiene que ser un año de cuatro cifras, no "${env.OV_CICLO}"`);
  }
  const puerto = Number(env.PORT || 8080);
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
    throw new Error(`PORT tiene que ser un número de puerto, no "${env.PORT}"`);
  }

  return {
    modo,
    ciclo: Number(env.OV_CICLO),
    proyectoJobs: env.OV_PROYECTO_JOBS || '',
    proyectoDatos: env.OV_PROYECTO_DATOS || '',
    dataset: env.OV_DATASET || 'objetivo_ventas',
    region: env.OV_REGION || '',
    dominio: env.OV_DOMINIO || '',
    iapAudiencia: env.OV_IAP_AUDIENCIA || '',
    adminInicial: env.OV_ADMIN_INICIAL || '',
    jobBases: env.OV_JOB_BASES || '',
    // Quién entra en modo local; en la nube el mail sale solo de la firma de IAP.
    usuarioLocal: modo === 'local' ? env.OV_USUARIO_LOCAL || '' : '',
    puerto,
  };
}

module.exports = { cargarConfig };
