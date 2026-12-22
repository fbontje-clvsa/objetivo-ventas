"""El ciclo: año del objetivo y último mes cerrado. De acá salen todos los años y meses."""

import re
from dataclasses import dataclass


def sumar_meses(periodo: str, n: int) -> str:
    total = int(periodo[:4]) * 12 + int(periodo[4:]) - 1 + n
    return f"{total // 12}{total % 12 + 1:02d}"


def mes_siguiente(periodo: str) -> str:
    return sumar_meses(periodo, 1)


def mes_anterior(periodo: str) -> str:
    return sumar_meses(periodo, -1)


@dataclass(frozen=True)
class Ciclo:
    """`per_cierre` va de diciembre de anio-2 (todavía no cerró ningún mes del año en
    curso) a diciembre de anio-1 (año completo)."""

    anio: int
    per_cierre: str

    def __post_init__(self):
        if type(self.anio) is not int or not 2000 <= self.anio <= 2999:
            raise ValueError(f"El ciclo tiene que ser un año de cuatro cifras, no {self.anio!r}")
        if not isinstance(self.per_cierre, str) or not re.fullmatch(r"[0-9]{4}(0[1-9]|1[0-2])", self.per_cierre):
            raise ValueError(f"El cierre tiene que ser AAAAMM, no {self.per_cierre!r}")
        desde, hasta = f"{self.anio - 2}12", f"{self.anio - 1}12"
        if not desde <= self.per_cierre <= hasta:
            raise ValueError(f"Para el ciclo {self.anio} el cierre va de {desde} a {hasta}, no {self.per_cierre}")

    @property
    def anio_est(self) -> int:
        """El año en curso, que se estima."""
        return self.anio - 1

    @property
    def anios_hist(self) -> list[int]:
        """Los cinco años cerrados, del más viejo al más nuevo."""
        return list(range(self.anio - 6, self.anio - 1))

    @property
    def anio_tea_larga(self) -> int:
        """Base de la tasa anual de 8 años."""
        return self.anio_est - 8

    @property
    def inicio_ytd(self) -> str:
        return f"{self.anio_est}01"

    @property
    def meses_pm(self) -> list[str]:
        """Los 12 meses que siguen al cierre (PM 12M)."""
        return [sumar_meses(self.per_cierre, n) for n in range(1, 13)]

    @property
    def rango_12m(self) -> tuple[str, str]:
        """Primero y último de los 12 meses cerrados."""
        return sumar_meses(self.per_cierre, -11), self.per_cierre

    @property
    def mes_abierto(self) -> str | None:
        """El mes en curso. Con el año completo no hay: enero ya es del año objetivo."""
        sig = mes_siguiente(self.per_cierre)
        return sig if sig[:4] == str(self.anio_est) else None
