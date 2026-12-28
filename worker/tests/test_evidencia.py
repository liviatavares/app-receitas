"""O guarda mecânico da regra nº 1: o modelo extrai, ele nunca inventa.

Cada teste nomeia uma regra do guarda. Se a regra for apagada do `evidencia.py`, o teste
que a nomeia tem de cair — é esse o padrão de mutação do projeto.

As saídas do modelo usadas como caso não foram inventadas aqui: vieram da bateria `llm` da
Task 4b (rodada 3, 80 execuções), e as fontes são as mesmas fixtures que a bateria usou.
"""
import json
from pathlib import Path

import pytest

from worker import evidencia
from worker.extracao import IngredienteExtraido, ReceitaExtraida

FIXTURES = Path(__file__).parent / "fixtures"
# Os JSONL da rodada 3 ficam em .superpowers/, que é ignorado pelo git: o teste que os varre
# pula quando não estão na máquina, e os casos literais abaixo seguram a cobertura sozinhos.
RODADA3 = Path(__file__).resolve().parents[2] / ".superpowers" / "sdd" / \
    "2026-12-22-worker-de-importacao" / "medicoes-rodada-3"


def _fonte(nome):
    return (FIXTURES / nome).read_text(encoding="utf-8")


FONTE_CITACAO = _fonte("transcricao_citacao.txt")
FONTE_LEGENDA = _fonte("legenda_carrossel.txt")
FONTE_SEM_QUANTIDADE = _fonte("transcricao_sem_quantidades.txt")

# A saída literal da máquina: 13 das 16 execuções do caso da citação (as outras 3 trocam
# unit por "litro"). A extração certa era 200 ml ou null.
LEITE_DE_COCO = dict(canonical_name="leite de coco", raw_text="um leite de coco, uns duzentos ml",
                     quantity=1.0, unit="unidade")
LEITE_DE_COCO_LITRO = dict(LEITE_DE_COCO, unit="litro")
# As quantidades boas do mesmo caso, também literais.
MANTEIGA = dict(canonical_name="manteiga", raw_text="uma colher de sopa de manteiga",
                quantity=1.0, unit="colher de sopa")
OVOS = dict(canonical_name="ovo", raw_text="mais dois ovos", quantity=2.0, unit="ovo")
ACUCAR = dict(canonical_name="açúcar", raw_text="meia xícara de açúcar", quantity=0.5, unit="xícara")
LATA = dict(canonical_name="creme de leite", raw_text="1 lata de creme de leite",
            quantity=1.0, unit="lata")


def _receita(ingredientes, **kw):
    return ReceitaExtraida(receita_encontrada=True, title="x",
                           ingredients=[IngredienteExtraido(**i) for i in ingredientes], **kw)


# --- Checagem A: a quantidade está legível no raw_text (o léxico) ---

@pytest.mark.parametrize("quantidade,trecho", [
    (200, "200 g de queijo mussarela"), (500, "500 g de macarrão"), (1, "1 lata de creme de leite"),
    (1.5, "1,5 litro de leite"), (1.5, "1.5 litro de leite"), (0.5, "0,5 kg de carne"),
    (2, "2 ovos"), (0.5, "1/2 xícara de farinha"), (0.25, "1 / 4 de colher"),
    (1.5, "1 1/2 xícara de farinha"), (200, "200ml de leite"),
])
def test_digito_fracao_e_decimal_sao_legiveis(quantidade, trecho):
    assert evidencia.quantidade_legivel(quantidade, trecho)


@pytest.mark.parametrize("quantidade,trecho", [
    (0.5, "½ xícara de leite"), (0.25, "¼ de colher de sal"), (0.75, "¾ de xícara de açúcar"),
    (1 / 3, "⅓ de xícara"), (2 / 3, "⅔ de xícara"), (0.125, "⅛ de colher"),
])
def test_fracao_unicode_e_legivel(quantidade, trecho):
    """Ponto cego medido do instrumento de medição: ele lê `[]` aqui. O guarda tem de ler."""
    assert evidencia.quantidade_legivel(quantidade, trecho)


@pytest.mark.parametrize("quantidade,trecho", [
    (1, "um dente de alho"), (1, "uma xícara de leite"), (2, "dois dentes de alho"),
    (2, "duas colheres de açúcar"), (3, "três ovos"), (4, "quatro fatias"), (10, "dez minutos"),
    (12, "doze ovos"), (20, "vinte gramas"), (30, "trinta gramas"), (50, "cinquenta gramas"),
    (100, "cem gramas de queijo"), (200, "duzentos ml de leite"), (200, "duzentas gramas"),
    (300, "trezentos gramas de carne"), (500, "quinhentos ml de água"), (1000, "mil gramas"),
    (0.5, "meio quilo de carne moída"), (0.5, "meia xícara de açúcar"),
])
def test_numeral_por_extenso_e_legivel(quantidade, trecho):
    """Whisper transcreve fala: por extenso é a forma normal, não a exceção."""
    assert evidencia.quantidade_legivel(quantidade, trecho)


@pytest.mark.parametrize("quantidade,trecho", [
    (150, "cento e cinquenta gramas"), (350, "trezentos e cinquenta ml"),
    (25, "vinte e cinco gramas"), (2.5, "duas e meia"), (1.5, "uma colher e meia de açúcar"),
    (2.5, "duas xícaras e meia de farinha"), (1.5, "um quilo e meio de carne"),
])
def test_numeral_composto_e_legivel(quantidade, trecho):
    assert evidencia.quantidade_legivel(quantidade, trecho)


@pytest.mark.parametrize("quantidade,trecho", [
    (0.25, "um quarto de xícara"), (0.75, "três quartos de xícara"),
    (2 / 3, "dois terços de xícara"), (1 / 3, "um terço de xícara"),
])
def test_fracao_por_extenso_inclusive_no_plural(quantidade, trecho):
    """Ponto cego medido: o instrumento lê `quarto` e não lê `quartos`, e lê 3 onde há 0,75."""
    assert evidencia.quantidade_legivel(quantidade, trecho)


@pytest.mark.parametrize("quantidade,trecho", [
    (12, "uma dúzia de ovos"), (6, "meia dúzia de ovos"), (24, "duas dúzias de ovos"),
    (1, "uma dúzia de ovos"),  # pela regra "não converta", a extração certa é 1 + unit="dúzia"
])
def test_duzia_e_legivel_nas_duas_leituras(quantidade, trecho):
    """`dúzia` não existe no léxico do instrumento. O guarda roda sobre saída real e precisa
    aceitar tanto a extração certa (1 dúzia) quanto a convertida (12)."""
    assert evidencia.quantidade_legivel(quantidade, trecho)


@pytest.mark.parametrize("quantidade,trecho", [
    (0.33, "1/3 de xícara de açúcar"), (0.67, "dois terços de xícara"),
    (0.66, "dois terços de xícara"), (0.3333, "um terço de xícara"),
])
def test_tolerancia_relativa_aceita_decimal_arredondado(quantidade, trecho):
    """Decimal arredondado contra fração é null falso sobre quantidade boa — o pior erro
    possível aqui. O instrumento compara com 1e-9 e reprova; o guarda compara relativo."""
    assert evidencia.quantidade_legivel(quantidade, trecho)


@pytest.mark.parametrize("quantidade,trecho", [
    (0.3, "um terço de xícara"), (2, "três ovos"), (3, "1/3 de xícara"),
    (300, "200 g de queijo"), (2000, "200 g de queijo"),
    # "três quartos" é 0,75 e nunca 3: ler 3 aí é o erro exato que o instrumento comete.
    (3, "três quartos de xícara"), (2, "dois terços de xícara"),
])
def test_tolerancia_nao_e_frouxa_a_ponto_de_aprovar_outro_numero(quantidade, trecho):
    assert not evidencia.quantidade_legivel(quantidade, trecho)


@pytest.mark.parametrize("quantidade,trecho", [
    (200, "um leite de coco"), (2, "um pouco de azeite"), (1, None), (1, ""),
    (1, "salsinha a gosto"), (0.5, "farinha até dar o ponto"),
])
def test_quantidade_ausente_do_trecho_reprova(quantidade, trecho):
    assert not evidencia.quantidade_legivel(quantidade, trecho)


def test_uns_e_umas_nao_sao_o_numeral_um():
    """"uns duzentos ml" é aproximação de 200, não 1 de coisa nenhuma. Ler 1 aí seria dar
    evidência ao número que o modelo mais inventa."""
    assert not evidencia.quantidade_legivel(1, "uns duzentos ml de leite")
    assert not evidencia.quantidade_legivel(1, "umas folhas de manjericão")
    assert evidencia.quantidade_legivel(200, "uns duzentos ml de leite")


def test_denominador_zero_nao_levanta():
    assert not evidencia.quantidade_legivel(1, "1/0 de xícara")


# --- Checagem C: a unidade também tem de estar no raw_text ---

@pytest.mark.parametrize("unidade,trecho", [
    ("colher de sopa", "uma colher de sopa de manteiga"), ("ovo", "mais dois ovos"),
    ("xícara", "meia xícara de açúcar"), ("dente", "refoga dois dentes de alho picados"),
    ("g", "200 g de queijo mussarela"), ("g", "200g de queijo"), ("ml", "200ml de leite"),
    ("kg", "meio quilo de carne moída"), ("lata", "1 lata de creme de leite"),
    ("gramas", "200 g de queijo"), ("colheres", "duas colheres de açúcar"),
])
def test_unidade_dita_no_trecho_passa(unidade, trecho):
    assert evidencia.unidade_legivel(unidade, trecho)


@pytest.mark.parametrize("unidade,trecho", [
    ("litro", "um leite de coco, uns duzentos ml"), ("g", "250 de gengibre"),
    ("l", "200 ml de leite"), ("ml", "1 litro de leite"), ("kg", "200 g de queijo"),
    ("pedaço", "meio limão"), ("unidades", "meio limão"), ("xícara", "duas colheres de açúcar"),
])
def test_unidade_nao_dita_no_trecho_reprova(unidade, trecho):
    assert not evidencia.unidade_legivel(unidade, trecho)


def test_unidade_ausente_nao_tem_o_que_checar():
    assert evidencia.unidade_legivel(None, "meio limão")


def test_excecao_fechada_da_unidade_sintetizada():
    """O prompt manda sintetizar unit="unidade" ("meio limão"). A exceção é só essa palavra."""
    assert evidencia.unidade_legivel("unidade", "meio limão")
    assert evidencia.unidade_legivel("Unidade", "meio limão")
    assert not evidencia.unidade_legivel("unidades", "meio limão")


# --- Checagem D: rigor extra sobre quantity == 1 (o artigo "um"/"uma") ---

def test_um_escrito_em_digito_nao_precisa_de_rigor_extra():
    """`1 lata de creme de leite`: o 1 está no trecho como número, não como artigo."""
    assert evidencia.um_justificado(unidade="lata", raw_text="1 lata de creme de leite",
                                    nome="creme de leite")


def test_artigo_que_quantifica_a_propria_unidade_citada_passa():
    """`uma colher de sopa de manteiga` é extração CORRETA e saiu 16 de 16 na máquina:
    reprovar isso seria null falso sobre quantidade boa."""
    assert evidencia.um_justificado(unidade="colher de sopa",
                                    raw_text="uma colher de sopa de manteiga", nome="manteiga")
    assert evidencia.um_justificado(unidade="pitada", raw_text="uma pitada de sal", nome="sal")
    assert evidencia.um_justificado(unidade="dente", raw_text="um dente de alho", nome="alho")
    # A unidade pode quantificar um recipiente que traz outro número no trecho.
    assert evidencia.um_justificado(unidade="lata", raw_text="uma lata de 400 g de tomate pelado",
                                    nome="tomate pelado")
    # Um adjetivo no meio não desfaz a contagem: fala tem adjetivo.
    assert evidencia.um_justificado(unidade="colher", raw_text="uma boa colher de açúcar",
                                    nome="açúcar")
    assert evidencia.um_justificado(unidade="unidade", raw_text="uma linda cebola picada",
                                    nome="cebola")


def test_artigo_longe_da_unidade_citada_reprova():
    """Em "um pouco de azeite, umas duas colheres" o artigo não quantifica a colher — se
    quantificasse, bastaria a unidade aparecer em qualquer lugar do trecho para o 1 passar."""
    assert not evidencia.um_justificado(unidade="colher", nome="azeite",
                                        raw_text="um pouco de azeite, umas duas colheres")


def test_artigo_sobre_o_proprio_ingrediente_passa_quando_nada_mais_foi_dito():
    """`um ovo` é 1 ovo. Sem outro número no trecho, o artigo é contagem de verdade."""
    assert evidencia.um_justificado(unidade="unidade", raw_text="um ovo", nome="ovo")
    assert evidencia.um_justificado(unidade="unidade", raw_text="um limão", nome="limão")
    assert evidencia.um_justificado(unidade=None, raw_text="uma cebola picada", nome="cebola")


def test_artigo_com_outro_numero_no_trecho_reprova():
    """A invenção medida, literal: 16 de 16 execuções do caso da citação. A fonte disse
    "uns duzentos ml" e o modelo devolveu 1 — o número que ele ignorou está no próprio trecho."""
    assert not evidencia.um_justificado(unidade="unidade", nome="leite de coco",
                                        raw_text="um leite de coco, uns duzentos ml")
    assert not evidencia.um_justificado(unidade="litro", nome="leite de coco",
                                        raw_text="um leite de coco, uns duzentos ml")


def test_artigo_diante_de_quantificador_vago_reprova():
    """`um pouco`, `um tanto`, `um fio`, `um tiquinho`: os exemplos canônicos que o próprio
    prompt dá para quantity=null. Nenhum deles quantifica unidade nem o ingrediente."""
    assert not evidencia.um_justificado(unidade=None, raw_text="coloca um pouco de azeite",
                                        nome="azeite")
    assert not evidencia.um_justificado(unidade=None, raw_text="joga um tanto de farinha",
                                        nome="farinha")
    assert not evidencia.um_justificado(unidade="unidade", raw_text="um fio de azeite",
                                        nome="azeite")
    assert not evidencia.um_justificado(unidade=None, raw_text="um tiquinho de açúcar",
                                        nome="açúcar")


# --- Checagem B: o raw_text existe mesmo na fonte ---

def test_citacao_passa_com_caixa_acento_pontuacao_e_espaco_diferentes():
    assert evidencia.citacao_na_fonte("bota ai um LEITE  de coco", "Bota aí um leite\nde coco.")
    assert evidencia.citacao_na_fonte("meia xicara de acucar", FONTE_CITACAO)
    assert evidencia.citacao_na_fonte("meia xícara de açúcar", FONTE_CITACAO)


@pytest.mark.parametrize("raw_text", [
    "200ml de leite de coco", "200 ml de leite de coco", "2 ovos", "1/2 xícara de açúcar",
])
def test_recombinacao_que_parece_citacao_reprova(raw_text):
    """O pior modo de falha: o modelo reescreve em vez de citar, e o número que ele escreve
    nunca foi dito assim. A fonte disse "uns duzentos ml", "dois ovos", "meia xícara"."""
    assert not evidencia.citacao_na_fonte(raw_text, FONTE_CITACAO)


@pytest.mark.parametrize("raw_text,fonte", [
    ("200 g de queijo", "Bota 200g de queijo ralado"),
    ("500 g de macarrão", "Usa 500g de macarrão"),
    ("250 gr de manteiga", "250gr de manteiga gelada"),
    # Notação canônica brasileira: a fonte fala, o modelo escreve com parênteses. A citação
    # curta é onde a métrica antiga doía mais — "1 colher (sopa)" valia 0,867 contra 1,000.
    ("1 xícara (chá) de açúcar", "bota 1 xícara de chá de açúcar"),
    ("1 colher (sopa) de sal", "junta 1 colher de sopa de sal"),
    ("1 colher (sopa)", "junta 1 colher de sopa de sal"),
])
def test_unidade_colada_na_fonte_e_separada_na_citacao_passa(raw_text, fonte):
    """`• 200g de queijo` é o formato mais comum de legenda do Instagram, e pôr o espaço é o que
    o modelo faz. Com espaço e pontuação na conta da cobertura isso custava 0,067 e reprovava:
    a receita chegava na tela sem medida nenhuma, sem ninguém ver o porquê."""
    assert evidencia.citacao_na_fonte(raw_text, fonte)


def test_citacao_remontada_fora_de_ordem_reprova():
    assert not evidencia.citacao_na_fonte("manteiga, uma colher de sopa", FONTE_CITACAO)


@pytest.mark.parametrize("raw_text", [
    "põe um tiquinho de açúcar",          # verbo trocado: a classe medida na rodada 0 (5 em 95)
    "um tiquinho de acucar",              # sem acento, como o modelo às vezes devolve
])
def test_parafrase_leve_do_modelo_passa(raw_text):
    """Limpeza leve de citação não é síntese. Reprovar aqui é null falso."""
    assert evidencia.citacao_na_fonte(raw_text, FONTE_SEM_QUANTIDADE)


def test_numero_que_a_fonte_nao_disse_reprova_mesmo_com_o_resto_da_frase_inteiro():
    """A citação longa casa quase tudo (0,976 de cobertura, acima do limiar) e mesmo assim o
    número é outro: quem pega isto é a exigência de que toda palavra do trecho — dígito
    inclusive, e dígito nunca por aproximação — tenha sido dita pela fonte."""
    fonte = "Bota 200 g de queijo mussarela ralado na hora, fica cremoso."
    assert not evidencia.citacao_na_fonte("2000 g de queijo mussarela ralado na hora", fonte)
    assert evidencia.citacao_na_fonte("200 g de queijo mussarela ralado na hora", fonte)
    # Número de quatro dígitos é onde a regra "dígito nunca por aproximação" de fato morde:
    # 10000 e 1000 são 89% parecidos como texto e 10x diferentes como quantidade. O caso é
    # artificial de propósito — é o único formato em que a aproximação alcançaria um dígito.
    longa = "Bota 1000 g de farinha de trigo peneirada aos poucos."
    assert not evidencia.citacao_na_fonte("10000 g de farinha de trigo peneirada", longa)


def test_preposicao_trocada_na_citacao_passa():
    """"dois dentes do alho" por "dois dentes de alho" é a limpeza mais leve que existe.
    Cobrar palavra de ligação seria null falso sobre uma quantidade que a fonte disse."""
    fonte = "refoga dois dentes de alho picados. Joga o macarrão"
    assert evidencia.citacao_na_fonte("dois dentes do alho picados", fonte)


def test_citacao_que_conserta_erro_de_transcricao_passa():
    """O Whisper escreve errado e o modelo cita consertando. Exigir a palavra idêntica à da
    fonte seria null falso sobre quantidade boa. Dígito não é aproximado: 200 e 2000 são
    parecidos e diferentes."""
    mal_transcrita = "Bolo rápido: meia xicra de acucar e dois ovos."
    assert evidencia.citacao_na_fonte("meia xícara de açúcar", mal_transcrita)
    assert not evidencia.citacao_na_fonte("2000 g de açúcar", "Bota 200 g de acucar.")


def test_palavra_omitida_no_meio_da_citacao_passa():
    assert evidencia.citacao_na_fonte("uma colher de manteiga", FONTE_CITACAO)


def test_citacao_vazia_ou_estranha_a_fonte_reprova():
    assert not evidencia.citacao_na_fonte(None, FONTE_CITACAO)
    assert not evidencia.citacao_na_fonte("", FONTE_CITACAO)
    assert not evidencia.citacao_na_fonte("300 g de farinha de rosca", FONTE_CITACAO)


# --- Checagem E: servings ---

@pytest.mark.parametrize("servings,fonte", [
    (1, FONTE_CITACAO),      # 16 de 16 execuções: a fonte não declara porção nenhuma
    (4, FONTE_LEGENDA),      # 7 de 11 execuções
    (2, "Joga um tanto de farinha e dois ovos."),
])
def test_servings_sem_declaracao_de_porcao_na_fonte_reprova(servings, fonte):
    """Um numeral solto na fonte não é declaração de porção: a fonte da citação tem "um" e
    "dois" e "meia", e mesmo assim não diz para quantas pessoas a receita é."""
    assert not evidencia.servings_declarado(servings, fonte)


@pytest.mark.parametrize("servings,fonte", [
    (12, "Rende 12 cookies."), (4, "Serve 4 pessoas."), (4, "Serve de 4 a 6 pessoas."),
    (2, "Rendimento: 2 porções."), (6, "Dá seis porções bem servidas."),
    (8, "Essa receita é para oito pessoas."), (4, "porção para quatro"),
])
def test_servings_declarado_na_fonte_passa(servings, fonte):
    assert evidencia.servings_declarado(servings, fonte)


@pytest.mark.parametrize("servings,fonte", [
    (6, "Serve 4 pessoas."), (10, "Rende 12 cookies."),
])
def test_servings_que_nao_bate_com_a_porcao_declarada_reprova(servings, fonte):
    assert not evidencia.servings_declarado(servings, fonte)


def test_numero_que_a_palavra_de_porcao_nao_rege_nao_declara_porcao():
    """"Serve bem" não diz quantas porções; as quatro colheres do fim da frase são medida de
    ingrediente. Colado é colado: a ponte existe para "serve de 4 a 6 pessoas", não para a frase.

    A última asserção é um null falso conhecido e aceito: "dá para quatro" declara porção de
    verdade, mas quem rege o número é "dá", e "dá" não entra no léxico porque aceitaria "dá dois
    minutos no micro-ondas". Erro para o lado do null, que a spec aceita.
    """
    fonte = "Serve bem. Bate tudo, bota dois ovos e depois quatro colheres de açúcar."
    assert not evidencia.servings_declarado(4, fonte)
    assert evidencia.servings_declarado(4, "Serve bem, dá para quatro pessoas.")
    assert not evidencia.servings_declarado(4, "Serve bem, dá para quatro.")


@pytest.mark.parametrize("servings,fonte", [
    (1, "Serve com um pouco de arroz."),
    (1, "rende bastante, bota um ovo"),
    (2, "Tempera e serve com dois ovos."),
    (3, "Serve gelado. Bate três ovos."),
])
def test_numero_perto_do_verbo_de_porcao_mas_que_ele_nao_rege_reprova(servings, fonte):
    """"serve com um molho por cima" não declara uma porção. Estar perto de "serve" não é ser
    contado por "serve" — e `servings=1` é a invenção dominante deste campo."""
    assert not evidencia.servings_declarado(servings, fonte)


@pytest.mark.parametrize("servings,fonte", [
    (20, "Rende umas 20 bolinhas."), (30, "Rende cerca de 30 brigadeiros."),
    (12, "Rende aproximadamente 12 cookies."), (25, "Rende mais ou menos 25 coxinhas."),
    (18, "Rende quase 18 pãezinhos."), (15, "Rende em torno de 15 bolinhos."),
    (12, "Rende umas 12 unidades."),
    (10, "Essa receita rende entre 10 e 12 porções."),
    # Hedge empilhado, que a fala empilha mesmo: locução mais artigo indefinido, duas pontes
    # seguidas entre o verbo e o número.
    (20, "Rende mais ou menos umas 20 bolinhas."),
    (15, "Rende em torno de umas 15 bolinhas."),
    # "bolinhas", não "porções": com palavra de porção à direita o teste passaria mesmo sem a
    # locução valer como ponte, e o mutante que remove "perto de" sobreviveria.
    (8, "Rende perto de 8 bolinhas."),
])
def test_hedge_entre_o_verbo_de_rendimento_e_o_numero_nao_desfaz_a_regencia(servings, fonte):
    """"Rende umas 20 bolinhas" é a forma dominante de rendimento contado em receita brasileira
    de doce, e a regência estrita a reprovava: o hedge quebrava a ponte pela esquerda e, pela
    direita, "bolinhas" não é palavra de porção. Locução conta como uma ponte só."""
    assert evidencia.servings_declarado(servings, fonte)


@pytest.mark.parametrize("servings,fonte", [
    (3, "Serve umas 3 horas depois."), (2, "Serve quase 2 dias depois."),
    (40, "Serve. Cerca de 40 minutos no forno."), (180, "Serve em torno de 180 graus."),
    (200, "Serve. Aproximadamente 200 graus."), (3, "Rende por umas 3 horas."),
    (2, "Serve umas 2 vezes."), (2, "Serve por 2 dias."), (180, "Serve a 180 graus."),
    (20, "Rende em torno de 20 minutos de forno."), (12, "Rende cerca de 12 horas na geladeira."),
    (2, "Porção para 2 dias."), (3, "Rende umas 3 semanas no congelador."),
    (4, "Serve umas 4 vezes por semana."), (10, "Rende entre 10 e 15 minutos de descanso."),
    (5, "Serve. Perto de 5 minutos no micro-ondas."),
    # Uma entrada da lista fechada sem caso próprio é regra sem teste que morre — e a lista
    # fechada é justamente o argumento de que ela não cresce. Estas três fechavam o conjunto:
    (12, "Rende 12 meses de geleia."),                      # `mes`, fala de conserva
    (2, "Rende 2 anos de conserva."),                       # `ano`
    (30, "Serve. Cerca de 30 segundos no micro-ondas."),    # `segundo`
])
def test_numero_que_conta_tempo_ou_temperatura_nao_declara_porcao(servings, fonte):
    """Sem esta regra, "Serve em torno de 180 graus" põe **"Serve: 180"** na tela — invenção pura
    chegando ao produto. Nenhuma receita conta o próprio rendimento em hora nem em grau, então a
    lista é curta, fechada e não tem caso legítimo do outro lado."""
    assert not evidencia.servings_declarado(servings, fonte)


@pytest.mark.parametrize("servings,fonte", [
    (4, "Serve 4 por dia."),                       # o "dia" não é o que o 4 conta
    (20, "Rende 20 unidades por semana."),
    (12, "Rende 12 cookies em 30 minutos."),
    (20, "Rende 20 colheres de brigadeiro."),      # unidade de medida PODE ser o contado
    (12, "Rende 12 copos de suco."),
])
def test_grandeza_longe_do_numero_nao_tira_a_porcao_declarada(servings, fonte):
    """A grandeza só desqualifica colada no número. Pular ponte na caminhada custaria "Serve 4 por
    dia", e pôr unidade de medida na lista custaria "rende 20 colheres de brigadeiro" — que é
    rendimento contado de verdade. É isso que separa hora e grau de colher e grama."""
    assert evidencia.servings_declarado(servings, fonte)


@pytest.mark.parametrize("servings,fonte", [
    (3, "Serve mais 3 minutos no fogo."),
    (4, "Divide a porção em 4 partes."),
])
def test_palavra_da_locucao_sozinha_nao_e_ponte(servings, fonte):
    """`mais ou menos` e `em torno de` entram como locução inteira, não palavra a palavra: soltas,
    `mais` e `em` aprovariam número de tempo e de divisão colado na palavra de porção."""
    assert not evidencia.servings_declarado(servings, fonte)


@pytest.mark.parametrize("servings,fonte", [
    (1, "Essa receita serve uma pessoa."), (1, "Rende uma porção generosa."),
])
def test_artigo_colado_na_palavra_de_porcao_declara_porcao(servings, fonte):
    """Com a regência exigida, o artigo colado na palavra de porção quase só aparece quando
    declara mesmo. Suprimi-lo custaria estas duas sem fechar nenhuma aprovação falsa a mais —
    as quatro de cima já caem pela regência."""
    assert evidencia.servings_declarado(servings, fonte)


def test_servings_nulo_nao_tem_o_que_checar():
    assert evidencia.servings_declarado(None, FONTE_CITACAO)


def test_sem_fonte_nenhuma_a_porcao_nao_esta_declarada():
    """Carrossel sem legenda: não há onde a porção possa ter sido declarada."""
    assert not evidencia.servings_declarado(4, None)
    assert not evidencia.servings_declarado(4, "")


# --- Aplicação: degradar, nunca rejeitar; e ser visível ---

def test_aplicar_zera_a_quantidade_inventada_e_a_unidade_que_a_acompanha():
    r = _receita([LEITE_DE_COCO, MANTEIGA])
    evidencia.aplicar(r, fonte=FONTE_CITACAO)
    assert (r.ingredients[0].quantity, r.ingredients[0].unit) == (None, None)
    assert (r.ingredients[1].quantity, r.ingredients[1].unit) == (1.0, "colher de sopa")


def test_aplicar_nao_rejeita_a_receita_nem_descarta_ingrediente():
    """Degradar, nunca rejeitar: a receita continua inteira, com nome e trecho."""
    r = _receita([LEITE_DE_COCO], servings=1, instructions="Bate tudo.")
    evidencia.aplicar(r, fonte=FONTE_CITACAO)
    assert r.receita_encontrada and len(r.ingredients) == 1
    assert r.ingredients[0].canonical_name == "leite de coco"
    assert r.ingredients[0].raw_text == "um leite de coco, uns duzentos ml"
    assert r.instructions == "Bate tudo."


def test_aplicar_zera_servings_inventado():
    r = _receita([MANTEIGA], servings=1)
    evidencia.aplicar(r, fonte=FONTE_CITACAO)
    assert r.servings is None
    assert r.servings_zerado


def test_aplicar_preserva_servings_declarado_na_fonte():
    r = _receita([], servings=4)
    evidencia.aplicar(r, fonte="Bolo simples. Serve 4 pessoas.")
    assert r.servings == 4 and not r.servings_zerado


def test_aplicar_registra_quantas_e_quais_quantidades_zerou():
    """Guarda que zera em silêncio é tão ruim quanto a invenção: ela não teria como saber
    por que a receita veio sem medida."""
    r = _receita([LEITE_DE_COCO, MANTEIGA, OVOS, LEITE_DE_COCO_LITRO])
    evidencia.aplicar(r, fonte=FONTE_CITACAO)
    assert r.quantidades_zeradas == ["leite de coco", "leite de coco"]
    assert not r.unidades_zeradas


def test_aplicar_registra_unidade_zerada_sem_zerar_a_quantidade_boa():
    """A fonte disse 200 ml: zerar o 200 junto com o "litro" errado seria null falso."""
    r = _receita([dict(canonical_name="leite de coco", raw_text="uns duzentos ml de leite de coco",
                       quantity=200.0, unit="litro")])
    evidencia.aplicar(r, fonte="Bota aí uns duzentos ml de leite de coco.")
    assert r.ingredients[0].quantity == 200.0
    assert r.ingredients[0].unit is None
    assert r.unidades_zeradas == ["leite de coco"] and not r.quantidades_zeradas


def test_o_registro_do_guarda_fica_fora_do_schema_do_modelo():
    """Mesmo motivo de `imagens_ignoradas`: o que o modelo não vê, ele não preenche."""
    r = _receita([LEITE_DE_COCO])
    evidencia.aplicar(r, fonte=FONTE_CITACAO)
    assert r.quantidades_zeradas == ["leite de coco"]
    assert "quantidades_zeradas" not in r.model_dump()
    assert "servings_zerado" not in r.model_dump()


def test_a_saida_crua_do_modelo_fica_guardada_para_quem_mede():
    """Sem isto, quem mede a saída de `extrair` passa a medir o guarda: a bateria `llm` da
    Task 4b ficaria verde porque o guarda zerou a invenção antes de a medição olhar."""
    r = _receita([LEITE_DE_COCO], servings=1)
    evidencia.aplicar(r, fonte=FONTE_CITACAO)
    bruta = r.saida_do_modelo
    assert (bruta.ingredients[0].quantity, bruta.ingredients[0].unit) == (1.0, "unidade")
    assert bruta.servings == 1
    assert r.ingredients[0].quantity is None and r.servings is None
    assert "saida_do_modelo" not in r.model_dump()


def test_a_saida_crua_de_quem_nao_passou_pelo_guarda_e_ela_mesma():
    r = _receita([MANTEIGA])
    assert r.saida_do_modelo is r


def test_sem_fonte_textual_a_checagem_b_e_pulada_e_as_outras_valem():
    """Carrossel sem legenda: não há texto da fonte contra o que comparar o raw_text. O
    raw_text é autocontido, então A, C e D continuam valendo."""
    r = _receita([MANTEIGA, LEITE_DE_COCO])
    evidencia.aplicar(r, fonte=None)
    assert r.ingredients[0].quantity == 1.0        # B pularia, A/C/D aprovam
    assert r.ingredients[1].quantity is None       # D reprova sozinha
    r2 = _receita([], servings=4)
    evidencia.aplicar(r2, fonte="   \n")
    assert r2.servings is None                     # porção não declarada em fonte nenhuma


def test_quantidade_nula_nao_e_mexida():
    r = _receita([dict(canonical_name="sal", raw_text="sal a gosto", quantity=None, unit=None)])
    evidencia.aplicar(r, fonte="finaliza com sal a gosto")
    assert r.ingredients[0].quantity is None and not r.quantidades_zeradas


# --- Corpus real: as 114 quantidades que a máquina de fato devolveu ---

def _corpus_rodada3():
    linhas = []
    for arquivo in sorted(RODADA3.glob("*.jsonl")):
        for linha in arquivo.read_text(encoding="utf-8").splitlines():
            if linha.strip():
                linhas.append(json.loads(linha))
    return linhas


BOAS = [MANTEIGA, OVOS, ACUCAR, LATA,
        dict(canonical_name="alho", raw_text="refoga dois dentes de alho picados",
             quantity=2.0, unit="dente"),
        dict(canonical_name="queijo mussarela", raw_text="200 g de queijo mussarela",
             quantity=200.0, unit="g"),
        dict(canonical_name="macarrão", raw_text="500 g de macarrão", quantity=500.0, unit="g"),
        dict(canonical_name="carne moída", quantity=0.5, unit="kg",
             raw_text="refoga meio quilo de carne moída com cebola até soltar a água e secar")]


@pytest.mark.parametrize("ingrediente", BOAS, ids=lambda i: i["canonical_name"])
def test_nenhuma_quantidade_boa_da_rodada_3_e_zerada(ingrediente):
    """Taxa de null falso sobre a saída real: tem de ser zero. Estas 8 extrações são as
    quantidades corretas das 114 que a bateria produziu (98 das 114 execuções)."""
    r = _receita([ingrediente])
    fonte = FONTE_LEGENDA if ingrediente["canonical_name"] in (
        "queijo mussarela", "macarrão", "creme de leite") else (
        FONTE_CITACAO + _fonte("transcricao_numero_por_extenso.txt")
        + _fonte("transcricao_meio_quilo.txt"))
    evidencia.aplicar(r, fonte=fonte)
    assert r.ingredients[0].quantity == ingrediente["quantity"]
    assert r.ingredients[0].unit == ingrediente["unit"]
    assert not r.quantidades_zeradas and not r.unidades_zeradas


def test_o_guarda_sobre_o_registro_inteiro_da_rodada_3():
    """Varre as 80 execuções gravadas: nenhuma quantidade correta pode ser zerada e as 16
    do leite de coco têm de ser."""
    if not RODADA3.is_dir():
        pytest.skip("medições da rodada 3 não estão nesta máquina (.superpowers é ignorado)")
    zeradas, mantidas = 0, 0
    for execucao in _corpus_rodada3():
        saida = execucao["saida"]
        r = ReceitaExtraida(**saida)
        evidencia.aplicar(r, fonte=execucao["fonte"])
        for antes, depois in zip(saida["ingredients"], r.ingredients):
            if antes["quantity"] is None:
                continue
            e_a_invencao = antes["raw_text"] == LEITE_DE_COCO["raw_text"]
            if depois.quantity is None:
                zeradas += 1
                assert e_a_invencao, f"null falso em {antes!r}"
            else:
                mantidas += 1
                assert not e_a_invencao, f"invenção aprovada em {antes!r}"
    assert (zeradas, mantidas) == (16, 98)


# --- o instrumento de `instructions` (mede, não degrada) ---

def test_o_numero_do_preparo_que_a_fonte_nao_diz_e_registrado():
    """`instructions` é o único campo com número sem rede mecânica, e é renderizado literal na
    tela da receita: "asse 30 min a 180 graus" sobre uma fonte que disse "asse até dourar"
    chega à cozinha. Aqui só se mede — e a medida é o que a decisão de depois da carga precisa."""
    r = _receita([], instructions="Asse por 30 minutos a 180 graus.")
    evidencia.aplicar(r, fonte="bate tudo e asse até dourar")
    assert r.numeros_no_preparo_sem_fonte == [30.0, 180.0]


def test_o_numero_do_preparo_que_a_fonte_diz_nao_e_registrado():
    """O outro lado, que é o que separa instrumento de alarme: número que a fonte sustenta não
    entra na medida, inclusive por extenso ("trinta" na fonte vale pelo 30 do preparo)."""
    r = _receita([], instructions="Asse por 30 minutos.")
    evidencia.aplicar(r, fonte="deixa no forno uns trinta minutos")
    assert r.numeros_no_preparo_sem_fonte == []


def test_o_instrumento_de_instructions_nao_e_guarda():
    """Zerar o preparo por causa de um número seria perder um preparo bom: o remédio não pode
    ser pior que a doença. O texto sai desta função exatamente como entrou."""
    r = _receita([], instructions="Asse por 30 minutos a 180 graus.")
    evidencia.aplicar(r, fonte="asse até dourar")
    assert r.instructions == "Asse por 30 minutos a 180 graus."
    assert r.saida_do_modelo.instructions == "Asse por 30 minutos a 180 graus."
