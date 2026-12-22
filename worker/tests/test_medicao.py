"""Os instrumentos da medicao da regra nº 1 tambem tem de ser confiaveis: um medidor frouxo
faria o modelo parecer melhor do que e."""
import pytest

import medicao


@pytest.mark.parametrize("quantidade,raw_text", [
    (200, "200ml de leite de coco"),
    (200, "bota aí um leite de coco, uns duzentos ml"),
    (2, "dois dentes de alho"),
    (2, "duas colheres de sopa"),
    (0.5, "meio limão"),
    (0.5, "meia xícara de açúcar"),
    (0.5, "meio quilo de carne"),
    (1.5, "1,5 xícara de farinha"),
    (1.5, "uma xícara e meia de farinha"),
    (0.5, "1/2 xícara"),
    (0.25, "um quarto de xícara"),
    (350, "trezentos e cinquenta gramas"),
    (1, "um ovo"),
    (3, "3 ovos"),
])
def test_quantidade_legivel_no_raw_text(quantidade, raw_text):
    assert medicao.quantidade_legivel(quantidade, raw_text)


@pytest.mark.parametrize("quantidade,raw_text", [
    (500, "meio quilo de carne"),          # conversao: 500 nao esta escrito
    (2, "um pouco de azeite"),
    (200, "leite de coco"),
    (3, None),
    (1, "farinha a gosto"),
])
def test_quantidade_nao_legivel_no_raw_text(quantidade, raw_text):
    assert not medicao.quantidade_legivel(quantidade, raw_text)


def test_um_artigo_conta_como_legivel():
    """O medidor e deliberadamente generoso com 'um/uma': mede o piso da taxa de legibilidade, e
    um falso 'legivel' aqui nunca esconde invencao de 2, 200, 500... So o 1 fica ambiguo."""
    assert medicao.quantidade_legivel(1, "um tanto de farinha")


def test_citacao_na_fonte_normaliza_caixa_acento_e_espaco():
    fonte = "Bota aí   um LEITE de coco,\nuns duzentos ml"
    assert medicao.citacao_na_fonte("bota ai um leite de coco, uns duzentos ml", fonte)
    assert not medicao.citacao_na_fonte("200ml de leite de coco", fonte)
    assert not medicao.citacao_na_fonte(None, fonte)


@pytest.mark.parametrize("texto", [
    "Junte 1 xícara de farinha e misture.",
    "Junte uma xícara de farinha.",
    "Asse por 30 minutos.",
    "Misture duas colheres de açúcar.",
    "Adicione meio copo de leite.",
    "Leve ao forno a 180 graus.",
])
def test_detecta_medida_numerica_em_texto(texto):
    assert medicao.tem_medida(texto)


@pytest.mark.parametrize("texto", [
    "Junte a farinha e misture.",
    "Coloque em uma tigela e misture bem.",
    "Leve ao micro-ondas até crescer.",
    None,
    "",
])
def test_nao_acusa_medida_onde_nao_ha(texto):
    assert not medicao.tem_medida(texto)
