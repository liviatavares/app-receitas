"""Cada período em sua própria linha.

O modo de preparo nasce da transcrição num parágrafo só, e os passos da receita já vêm separados
por ponto final. Ela estava entrando em cada receita e dando enter para os passos aparecerem — a
lista numerada da tela é desenhada por linha.
"""
import pytest

from passos import em_linhas


def test_cada_periodo_vira_uma_linha():
    assert em_linhas("Bata os ovos. Junte a farinha. Leve ao forno.") == (
        "Bata os ovos.\nJunte a farinha.\nLeve ao forno."
    )


def test_texto_que_ja_tem_linhas_fica_como_esta():
    """Quem já separou — o modelo, ou ela à mão — manda. Dividir de novo mexeria no trabalho dela."""
    original = "1. Bata os ovos.\n2. Junte a farinha."
    assert em_linhas(original) == original


def test_um_periodo_so_continua_um_periodo_so():
    assert em_linhas("Mistura tudo e assa.") == "Mistura tudo e assa."


@pytest.mark.parametrize("texto", [
    "Junte 2 col. de açúcar e misture.",
    "Use 3 cols. de leite na massa.",
    "Deixe aprox. 20 minutos descansando.",
    "Asse por 40 min. e tire do forno.",
    "Espere 30 seg. antes de desenformar.",
    "Bata 1 un. de ovo na tigela.",
    "Ponha 200 g. de queijo por cima.",
    "Meça 150 ml. de leite morno.",
])
def test_abreviacao_nao_termina_periodo(texto):
    """`col.`, `min.`, `g.` e companhia têm ponto e não acabam frase: quebrar ali parte o passo."""
    assert em_linhas(texto) == texto


def test_decimal_com_ponto_nao_quebra():
    assert em_linhas("Use 1.5 xícara de leite e bata.") == "Use 1.5 xícara de leite e bata."


def test_reticencias_nao_viram_tres_linhas():
    assert em_linhas("Mistura... até ficar liso.") == "Mistura... até ficar liso."


def test_pergunta_e_exclamacao_tambem_terminam_periodo():
    assert em_linhas("Está liso? Então pare. Pronto!") == "Está liso?\nEntão pare.\nPronto!"


def test_espaco_sobrando_some_e_o_texto_nao_ganha_linha_vazia():
    assert em_linhas("Bata os ovos.   Junte a farinha.  ") == "Bata os ovos.\nJunte a farinha."


def test_vazio_e_nulo_passam_intactos():
    assert em_linhas("") == ""
    assert em_linhas(None) is None


def test_ponto_antes_de_minuscula_nao_quebra():
    """Sem maiúscula depois, provavelmente não é fim de frase (sigla, nome, erro de transcrição)."""
    assert em_linhas("Põe no forno a 180 graus.depois espera.") == "Põe no forno a 180 graus.depois espera."
