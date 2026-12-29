"""O instrumento que conta os defeitos de `canonical_name` tem de DISCRIMINAR.

Medir "leite morno" como defeito e facil; o que decide se o numero vale alguma coisa e nao
marcar "leite de coco", "tomate cereja" e "queijo mussarela", que tem exatamente a mesma forma
(substantivo + palavra) e sao nomes legitimos. Sem este teste, um instrumento que marcasse tudo
daria "100% de defeito" nos dois modelos e nao diria nada.

A lista de palavras e FECHADA de proposito: o instrumento so enxerga o que esta nela, e a medicao
tem de dizer isso. Por isso a bateria tambem imprime os nomes distintos de cada rodada.
"""
import pytest

from tests import medicao_nomes as mn

# Os defeitos REAIS da base da Livia, um por classe, com o que cada um tem de ser chamado.
DEFEITOS = [
    ("leite morno", "estado"),            # estado de preparo: a regra do prompt existe e foi desobedecida
    ("manteiga derretida", "estado"),
    ("batata cozida", "estado"),
    ("queijo ralado", "estado"),
    ("temperos", "categoria"),            # categoria, de "Temperos a gosto"
    ("especiarias", "categoria"),
    ("papel manteiga", "nao_alimento"),   # nao e comida
    ("papel alumínio", "nao_alimento"),
    ("óleo ou manteiga", "disjuncao"),    # duas coisas num nome so
    ("requeijão light", "variante"),      # versao do mesmo produto: 1 ingrediente virou 3
    ("requeijão cremoso", "variante"),
    ("leite desnatado", "variante"),
    ("fermento biológico seco", "variante"),
    ("", "vazio"),
    ("   ", "vazio"),
]

# Os nomes BONS, que tem a mesma forma dos defeitos e nao podem ser marcados. Esta e a metade
# que prova que o instrumento mede o que diz medir.
BONS = [
    "leite de coco", "leite em pó", "creme de leite", "leite",
    "tomate cereja", "tomate", "batata inglesa", "batata",
    "queijo mussarela", "queijo parmesão", "requeijão",
    "fermento biológico", "fermento químico", "farinha de trigo", "amido de milho",
    "açúcar mascavo", "cebola roxa", "azeite de oliva", "grão de bico", "pimenta do reino",
    # Composto com hifen e UMA palavra. Sem isto, "farinha de grao-de-bico" — nome legitimo que o
    # modelo local devolveu de verdade — e marcado como nome_longo so por causa dos hifens.
    "farinha de grão-de-bico", "grão-de-bico", "couve-flor", "erva-doce",
]


@pytest.mark.parametrize("nome,classe", DEFEITOS)
def test_marca_o_defeito_pela_classe_certa(nome, classe):
    assert classe in mn.classificar(nome), (nome, mn.classificar(nome))


@pytest.mark.parametrize("nome", BONS)
def test_nao_marca_nome_legitimo_da_mesma_forma(nome):
    assert mn.classificar(nome) == [], (nome, mn.classificar(nome))


def test_titulo_ausente_e_defeito_e_titulo_que_e_o_proprio_link_tambem():
    assert mn.defeito_de_titulo(None, "https://instagram.com/p/X") == "titulo_ausente"
    assert mn.defeito_de_titulo("", "https://instagram.com/p/X") == "titulo_ausente"
    assert mn.defeito_de_titulo("https://instagram.com/p/X", "https://instagram.com/p/X") == "titulo_e_o_link"
    assert mn.defeito_de_titulo("Travesseiro de batata", "https://instagram.com/p/X") is None
