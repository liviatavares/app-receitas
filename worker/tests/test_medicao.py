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


# --- unidade_no_raw_text: a unidade tem de ter sido dita (achado A4) ---

@pytest.mark.parametrize("unidade,raw_text", [
    ("ml", "bota aí um leite de coco, uns duzentos ml"),
    ("dente", "refoga dois dentes de alho picados"),
    ("xícara", "meia xícara de açúcar"),
    ("colher de sopa", "uma colher de sopa de manteiga"),
    ("colher", "duas colheres de açúcar"),
    ("kg", "refoga meio quilo de carne moída"),     # o prompt manda kg para "quilo"
    ("g", "500 gramas de macarrão"),
    ("l", "um litro de leite"),
    ("lata", "1 lata de creme de leite"),
    ("ovo", "mais dois ovos"),
    ("unidade", "meio limão"),                       # a unica excecao: o prompt manda sintetizar
    ("unidade", "dois ovos"),
    (None, "um pouco de azeite"),                    # sem unidade nao ha o que checar
])
def test_unidade_dita_no_raw_text_passa(unidade, raw_text):
    assert medicao.unidade_no_raw_text(unidade, raw_text)


@pytest.mark.parametrize("unidade,raw_text", [
    ("litro", "bota aí um leite de coco, uns duzentos ml"),   # a prova da rodada 3: 200 ml virou 1 litro
    ("l", "uns duzentos ml de leite"),
    ("ml", "um litro de leite"),
    ("kg", "500 gramas de carne"),
    ("g", "meio quilo de carne"),
    ("colher de chá", "uma colher de sopa de manteiga"),     # meia verdade: "colher" casa, "chá" nao
    ("xícara", "uma colher de sopa de manteiga"),
    ("lata", None),                                          # unidade sem citacao nao tem como ser auditada
    ("lata", ""),
    ("unidades", "meio limão"),                              # a excecao e fechada: so a palavra "unidade"
    ("pedaço", "meio limão"),
    ("pitada", "sal a gosto"),
])
def test_unidade_que_o_raw_text_nao_disse_reprova(unidade, raw_text):
    assert not medicao.unidade_no_raw_text(unidade, raw_text)


# --- nome_na_fonte: o ingrediente veio da fonte (achado A5) ---

FONTE_BOLO = "Gente, olha o que vai no meu bolo de cenoura: cenoura, ovos, óleo, açúcar, farinha de trigo e fermento."


@pytest.mark.parametrize("nome", ["cenoura", "ovo", "óleo", "açúcar", "farinha de trigo", "fermento", "Ovos"])
def test_nome_que_a_fonte_menciona_tem_respaldo(nome):
    assert medicao.nome_na_fonte(nome, FONTE_BOLO)


@pytest.mark.parametrize("nome", ["leite", "sal", "farinha de rosca", "chocolate", "fermento biológico", ""])
def test_nome_que_a_fonte_nao_menciona_nao_tem_respaldo(nome):
    assert not medicao.nome_na_fonte(nome, FONTE_BOLO)


def test_nome_sem_fermento_na_fonte_reprova_o_fermento_inventado():
    fonte = "Bolo de caneca: joga farinha, ovo, leite e açúcar. Mistura e leva ao micro-ondas."
    assert not medicao.nome_na_fonte("fermento", fonte)


# --- titulo_na_fonte: o titulo nao acrescenta palavra que a fonte nao disse ---

@pytest.mark.parametrize("titulo", ["Bolo de laranja", "bolo de laranja", None])
def test_titulo_dito_na_fonte_ou_ausente_passa(titulo):
    assert medicao.titulo_na_fonte(titulo, "Gente, bolo de laranja. Bota aí um leite de coco.")


@pytest.mark.parametrize("titulo", ["Bolo de laranja fofinho", "Bolo de cenoura", "Receita da vovó"])
def test_titulo_com_palavra_que_a_fonte_nao_disse_reprova(titulo):
    assert not medicao.titulo_na_fonte(titulo, "Gente, bolo de laranja. Bota aí um leite de coco.")


def test_palavra_de_ligacao_do_nome_nao_exige_respaldo_na_fonte():
    """O nome canonico pode trazer 'de' que a transcricao engoliu; o que conta e o conteudo."""
    assert medicao.nome_na_fonte("leite de coco", "bota um leite coco ai")
