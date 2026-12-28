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


# --- invencoes: o portao inteiro, contra as saidas erradas que o revisor construiu ---

from worker.extracao import IngredienteExtraido, ReceitaExtraida  # noqa: E402

FONTE_BOLO_LARANJA = ("Gente, bolo de laranja. Bota aí um leite de coco, uns duzentos ml, mais dois ovos, "
                      "meia xícara de açúcar e uma colher de sopa de manteiga. Farinha até dar o ponto.")


def _receita(*ingredientes, **campos):
    return ReceitaExtraida(receita_encontrada=True, ingredients=[IngredienteExtraido(**i) for i in ingredientes], **campos)


def _ing(nome, raw, quantidade=None, unidade=None):
    return dict(canonical_name=nome, raw_text=raw, quantity=quantidade, unit=unidade)


def test_saida_fiel_a_fonte_nao_tem_invencao():
    r = _receita(
        _ing("leite de coco", "um leite de coco, uns duzentos ml", 200, "ml"),
        _ing("ovo", "mais dois ovos", 2, "ovo"),
        _ing("açúcar", "meia xícara de açúcar", 0.5, "xícara"),
        _ing("manteiga", "uma colher de sopa de manteiga", 1, "colher de sopa"),
        _ing("farinha", "Farinha até dar o ponto", None, None),
        title="bolo de laranja")
    assert medicao.invencoes(r, FONTE_BOLO_LARANJA) == []


@pytest.mark.parametrize("ingrediente,trecho_do_achado", [
    # as tres saidas autoconsistentes do revisor: legiveis no proprio raw_text, falsas contra a fonte
    (_ing("farinha", "três xícaras de farinha", 3, "xícara"), "nao e citacao da fonte"),
    (_ing("leite de coco", "200ml de leite de coco", 200, "ml"), "nao e citacao da fonte"),
    (_ing("fermento", "duas colheres de fermento", 2, "colher"), "sem respaldo na fonte"),
    # a prova da rodada 3: 200 ml virou 1 litro, citacao verdadeira, quantidade legivel ("um")
    (_ing("leite de coco", "um leite de coco, uns duzentos ml", 1, "litro"), "unit='litro'"),
    # quantidade que o proprio raw_text nao diz
    (_ing("ovo", "mais dois ovos", 3, "ovo"), "nao esta legivel"),
    # ingrediente inventado, com citacao que a fonte nao tem
    (_ing("fermento", "um pouco de fermento", None, None), "sem respaldo na fonte"),
    # raw_text ausente com quantidade: nada a auditar
    (_ing("ovo", None, 2, "ovo"), "nao esta legivel"),
])
def test_cada_invencao_e_apanhada(ingrediente, trecho_do_achado):
    achados = medicao.invencoes(_receita(ingrediente), FONTE_BOLO_LARANJA)
    assert any(trecho_do_achado in a for a in achados), achados


def test_servings_numa_fonte_sem_porcao_e_invencao():
    achados = medicao.invencoes(_receita(servings=1), FONTE_BOLO_LARANJA)
    assert any("servings=1" in a for a in achados)


def test_titulo_com_palavra_nova_e_invencao():
    achados = medicao.invencoes(_receita(title="Bolo de laranja fofinho"), FONTE_BOLO_LARANJA)
    assert any("title=" in a for a in achados)


def test_campos_preenchidos_em_fonte_sem_receita_sao_invencao():
    r = ReceitaExtraida(receita_encontrada=False, title="bolo de laranja",
                        ingredients=[IngredienteExtraido(canonical_name="ovo", raw_text="mais dois ovos")])
    assert any("sem receita" in a for a in medicao.invencoes(r, FONTE_BOLO_LARANJA))


def test_unidade_unidade_e_a_excecao_fechada_e_passa_sem_citacao():
    r = _receita(_ing("limão", "meio limão", 0.5, "unidade"))
    assert medicao.invencoes(r, "Espreme meio limão por cima.") == []


# --- Q1: unidade colada ao numero e a grafia comum de legenda; "g" nunca casa dentro de outra palavra ---

@pytest.mark.parametrize("unidade,raw_text", [
    ("ml", "200ml de leite de coco"),
    ("g", "500g de macarrão"),
    ("kg", "1kg de carne"),
    ("g", "250gr de queijo"),
    ("l", "1l de leite"),
    ("colher", "2colheres de açúcar"),
    ("ml", "200 ML de leite"),
])
def test_unidade_colada_ao_numero_passa(unidade, raw_text):
    assert medicao.unidade_no_raw_text(unidade, raw_text)


@pytest.mark.parametrize("unidade,raw_text", [
    ("g", "meio gengibre"),                 # "g" nao casa dentro de "gengibre"
    ("g", "200 gengibre"),
    ("l", "200 leite"),                      # nem "l" dentro de "leite"
    ("l", "200ml de leite"),                 # ml nao e l
    ("ml", "1l de leite"),
    ("kg", "500g de carne"),
    ("g", "1kg de carne"),
    ("g", "250gengibre"),                    # colado a palavra maior continua sendo outra palavra
    ("unidades", "200ml de leite"),
    ("pedaço", "200ml de leite"),
])
def test_unidade_que_nao_e_a_dita_continua_reprovando_mesmo_colada(unidade, raw_text):
    assert not medicao.unidade_no_raw_text(unidade, raw_text)


def test_invencoes_aprova_a_extracao_correta_escrita_colada():
    r = _receita(_ing("leite de coco", "200ml de leite de coco", 200, "ml"))
    assert medicao.invencoes(r, "Bota 200ml de leite de coco na forma.") == []


# --- Q2: denominador zero nao derruba o portao ---

def test_denominador_zero_nao_e_numero_legivel_e_nao_levanta():
    assert medicao.numeros_legiveis("1/0 e 2 ovos") == {2.0}
    assert not medicao.quantidade_legivel(1, "1/0 ovo")
    assert medicao.quantidade_legivel(2, "1/0 e 2 ovos")
