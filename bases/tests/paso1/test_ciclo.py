import pytest

from ovbases.ciclo import Ciclo, mes_anterior, mes_siguiente, sumar_meses


def test_meses():
    assert mes_siguiente("202612") == "202701" and mes_anterior("202701") == "202612"
    assert sumar_meses("202611", 12) == "202711" and sumar_meses("202611", -11) == "202512"


def test_anios_del_ciclo():
    c = Ciclo(2028, "202710")
    assert c.anio_est == 2027 and c.anios_hist == [2022, 2023, 2024, 2025, 2026] and c.anio_tea_larga == 2019
    assert c.inicio_ytd == "202701"
    assert c.meses_pm[0] == "202711" and c.meses_pm[-1] == "202810" and len(c.meses_pm) == 12
    assert c.rango_12m == ("202611", "202710")
    assert c.mes_abierto == "202711"


@pytest.mark.parametrize("cierre, abierto, pm, doce", [
    ("202612", "202701", ("202701", "202712"), ("202601", "202612")),   # todavía no cerró ningún mes
    ("202701", "202702", ("202702", "202801"), ("202602", "202701")),
    ("202711", "202712", ("202712", "202811"), ("202612", "202711")),
    ("202712", None, ("202801", "202812"), ("202701", "202712")),       # enero ya es del año objetivo
])
def test_meses_de_borde(cierre, abierto, pm, doce):
    c = Ciclo(2028, cierre)
    assert c.mes_abierto == abierto and (c.meses_pm[0], c.meses_pm[-1]) == pm and c.rango_12m == doce


@pytest.mark.parametrize("anio, cierre", [
    (2028, "202611"), (2028, "202801"), (2028, "202713"), (2028, "202700"), (2028, "2027-10"), (2028, ""),
    (2028, None), (2028, 202710), ("2028", "202710"), (28, "202710"), (True, "202710"), (2028, "２０２７10"),
])
def test_rechaza_lo_que_no_cierra(anio, cierre):
    with pytest.raises(ValueError):
        Ciclo(anio, cierre)
