// Los años que se ven en pantalla, según el ciclo. Los nombres internos (v2025, h23…) no
// cambian con el ciclo: son posiciones. v2025 es a2, v2024 a3, v2023 a4, v2022 a5, v2021 a6
// y v2018 a9, que es la base de la tasa anual del Paso 1.
function textosCiclo(ciclo) {
  if (!/^\d{4}$/.test(String(ciclo))) throw new Error(`El ciclo tiene que ser un año de cuatro cifras, no "${ciclo}"`);
  const hace = (n) => String(Number(ciclo) - n);
  return {
    ciclo: String(ciclo),
    a1: hace(1), // el año en curso, para armar "2027 estimado" o "PM 2027"
    est: `${hace(1)} est`,
    a2: hace(2),
    a3: hace(3),
    a4: hace(4),
    a5: hace(5),
    a6: hace(6),
    a9: hace(9),
  };
}

module.exports = { textosCiclo };
