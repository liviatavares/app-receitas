from pathlib import Path
from types import SimpleNamespace

import pytest

from worker import extracao, prompts
from worker.config import Config
from worker.extracao import IngredienteExtraido, ReceitaExtraida

FIXTURES = Path(__file__).parent / "fixtures"
ETIQUETAS = ["café da manhã", "almoço", "janta", "lanche", "saudável", "rápida", "comfort"]


class _Mensagens:
    def __init__(self, resposta):
        self._resposta = resposta
        self.chamadas = 0
        self.ultimo_pedido = None

    def parse(self, **kwargs):
        self.chamadas += 1
        self.ultimo_pedido = kwargs
        return SimpleNamespace(parsed_output=self._resposta)


class _Cliente:
    def __init__(self, resposta):
        self.messages = _Mensagens(resposta)

    @property
    def chamadas(self):
        return self.messages.chamadas

    @property
    def ultimo_pedido(self):
        return self.messages.ultimo_pedido


@pytest.fixture
def fake_cliente():
    return _Cliente


@pytest.fixture
def cfg():
    return Config(supabase_url="x", service_role_key="y")


def _vazia(**kw):
    return ReceitaExtraida(receita_encontrada=True, title="x", ingredients=[], tags=[], **kw)


def criar_png(pasta, i):
    caminho = pasta / f"{i:02d}.png"
    caminho.write_bytes(b"\x89PNG\r\n\x1a\n" + bytes([i]))
    return caminho


def _blocos(c):
    return c.ultimo_pedido["messages"][0]["content"]


def test_so_aceita_etiquetas_que_existem(fake_cliente, cfg):
    c = fake_cliente(ReceitaExtraida(receita_encontrada=True, title="Omelete",
                                     ingredients=[], tags=["café da manhã", "inventada"]))
    r = extracao.extrair(texto="dois ovos", imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    assert r.tags == ["café da manhã"]


def test_manda_a_lista_fechada_de_etiquetas_no_pedido(fake_cliente, cfg):
    c = fake_cliente(_vazia())
    extracao.extrair(texto="dois ovos", imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    texto = _blocos(c)[-1]["text"]
    assert all(e in texto for e in ETIQUETAS)


def test_conjunto_fechado_vazio_descarta_tudo(fake_cliente, cfg):
    """Caso de borda deliberado: etiquetas=[] explicito descarta toda etiqueta do modelo."""
    c = fake_cliente(ReceitaExtraida(receita_encontrada=True, tags=["almoço"]))
    r = extracao.extrair(texto="dois ovos", imagens=None, legenda=None, cfg=cfg, etiquetas=[], cliente=c)
    assert r.tags == []


def test_etiquetas_e_obrigatoria(fake_cliente, cfg):
    """Sem default: quem chama sem passar o conjunto fechado leva TypeError, nao receitas sem etiqueta."""
    c = fake_cliente(_vazia())
    with pytest.raises(TypeError):
        extracao.extrair(texto="dois ovos", imagens=None, legenda=None, cfg=cfg, cliente=c)


def test_o_idioma_detectado_chega_ao_pedido(fake_cliente, cfg):
    c = fake_cliente(_vazia())
    extracao.extrair(texto="Mezcla los huevos", imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS, idioma="es", cliente=c)
    assert "Idioma detectado da fonte: es" in _blocos(c)[-1]["text"]


SECOES_DO_PROMPT = [
    "REGRA Nº 1: NUNCA INVENTE",
    "INGREDIENTES.",
    "MODO DE PREPARO (instructions):",
    "QUANDO NÃO HÁ RECEITA:",
    "IDIOMA:",
    "ETIQUETAS (tags):",
    "LEGENDA:",
    "IMAGENS:",
]

REGRAS_DO_PROMPT = {
    "contra-exemplo concreto de estimativa": '"1 xícara"',
    "lista enumerada de acréscimos proibidos": "nenhum passo, técnica, tempo ou temperatura",
    "número também proibido no modo de preparo": "Nem número:",
    "o modo de preparo não carrega a medida nulada": 'nunca "junte 1 xícara de farinha"',
    "número por extenso é número dito": '"dois dentes de alho" → quantity=2, unit="dente"',
    "meio é 0.5": '"meio limão" → quantity=0.5',
    "o que não é número é null": '"a gosto", "o quanto baste" — é quantity=null, sem exceção',
    "não converter unidade": "Não converta",
    "meio quilo fica em kg": 'quantity=0.5, unit="kg", não 500 g',
    "raw_text é citação": "raw_text é citação, não resumo",
    "canonical_name sempre em português": "canonical_name vai SEMPRE em português do Brasil",
    "exemplo de nome traduzido": '"potato" vira canonical_name="batata"',
    "a citação não é traduzida": "O raw_text daquele ingrediente continua sendo a citação da fonte",
    "quantidade tem de estar legível no raw_text": "Toda quantidade que você preencher tem de estar legível",
    "sem trecho a citar não há ingrediente": "Se não houver trecho a citar, não há ingrediente",
    "limiar positivo de receita": "true só quando a fonte dá, no mínimo, os ingredientes de um prato",
    "na dúvida, false": "Na dúvida entre false e uma receita que você teria de completar, escolha false",
    "regra nº 1 repetida no fim": "Antes de responder: todo campo preenchido tem de estar na fonte. Na dúvida, null.",
    "faixa de porção": "faixa como \"4 a 6\" → escolha o menor",
    "título e preparo saem no idioma da fonte": "modo de preparo e raw_text saem como a fonte os diz",
    "a receita pode nascer incompleta": "A receita pode nascer incompleta",
}


@pytest.mark.parametrize("secao", SECOES_DO_PROMPT)
def test_o_prompt_tem_cada_secao(secao):
    assert secao in prompts.SISTEMA_EXTRACAO


@pytest.mark.parametrize("regra", REGRAS_DO_PROMPT)
def test_o_prompt_carrega_cada_regra(regra):
    assert REGRAS_DO_PROMPT[regra] in prompts.SISTEMA_EXTRACAO


def test_o_prompt_e_identico_ao_golden_file():
    """Nao e para impedir mudanca no prompt: e para que TODA mudanca apareca como diff revisavel
    em tests/fixtures/sistema_extracao.txt. Mexeu no prompt? Atualizar a fixture faz parte do
    trabalho, nao e um obstaculo. A prova de verdade e o par de testes `llm`."""
    assert prompts.SISTEMA_EXTRACAO == (FIXTURES / "sistema_extracao.txt").read_text()


def test_texto_e_legenda_vao_no_pedido(fake_cliente, cfg):
    c = fake_cliente(_vazia())
    extracao.extrair(texto="bata os ovos", imagens=None, legenda="legenda-do-post", cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    texto = _blocos(c)[-1]["text"]
    assert "bata os ovos" in texto and "legenda-do-post" in texto


def test_carrossel_vira_blocos_de_imagem_antes_do_texto(fake_cliente, cfg, tmp_path):
    imgs = [criar_png(tmp_path, i) for i in range(3)]
    c = fake_cliente(_vazia())
    extracao.extrair(texto=None, imagens=imgs, legenda="bolo", cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    blocos = _blocos(c)
    assert [b["type"] for b in blocos] == ["image", "image", "image", "text"]
    assert blocos[0]["source"]["type"] == "base64" and blocos[0]["source"]["media_type"] == "image/png"


def test_carrossel_respeita_o_teto_de_imagens(fake_cliente, cfg, tmp_path):
    cfg.max_imagens = 8
    imgs = [criar_png(tmp_path, i) for i in range(20)]
    c = fake_cliente(_vazia())
    extracao.extrair(texto=None, imagens=imgs, legenda=None, cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    assert sum(1 for b in _blocos(c) if b["type"] == "image") == 8


def test_usa_o_modelo_e_o_esforco_da_spec(fake_cliente, cfg):
    c = fake_cliente(_vazia())
    extracao.extrair(texto="dois ovos", imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    p = c.ultimo_pedido
    assert p["model"] == "claude-opus-5-5"
    assert p["output_config"] == {"effort": "medium"}
    assert p["output_format"] is ReceitaExtraida
    assert p["system"] == prompts.SISTEMA_EXTRACAO
    assert [m["role"] for m in p["messages"]] == ["user"]
    for proibido in ("temperature", "top_p", "top_k", "thinking"):
        assert proibido not in p


def test_nada_de_nada_nao_chama_a_api(fake_cliente, cfg):
    c = fake_cliente(None)
    r = extracao.extrair(texto=None, imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    assert r.receita_encontrada is False and c.chamadas == 0


def test_so_legenda_chama_a_api_com_a_legenda_como_unica_fonte(fake_cliente, cfg):
    """Reel so de musica com a receita na legenda: o curto-circuito nao pode engolir isso."""
    c = fake_cliente(_vazia())
    extracao.extrair(texto=None, imagens=None, legenda="200g de frango", cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    assert c.chamadas == 1
    legenda_enviada = _blocos(c)[-1]["text"]
    assert "200g de frango" in legenda_enviada


def test_texto_em_branco_e_sem_imagem_nao_chama_a_api(fake_cliente, cfg):
    c = fake_cliente(None)
    r = extracao.extrair(texto="   ", imagens=[], legenda=None, cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    assert r.receita_encontrada is False and c.chamadas == 0


def test_devolve_o_que_o_modelo_extraiu(fake_cliente, cfg):
    # A fonte diz o que a extração afirma: é o caso em que o guarda da regra nº 1 não mexe em
    # nada, e é assim que este teste mede repasse em vez de medir o guarda.
    ing = IngredienteExtraido(canonical_name="leite de coco", raw_text="200ml de leite de coco",
                              quantity=200, unit="ml")
    c = fake_cliente(ReceitaExtraida(receita_encontrada=True, title="Bolo", ingredients=[ing]))
    r = extracao.extrair(texto="Bota 200ml de leite de coco", imagens=None, legenda=None, cfg=cfg,
                         etiquetas=ETIQUETAS, cliente=c)
    assert r.ingredients[0].raw_text == "200ml de leite de coco" and r.ingredients[0].quantity == 200
    assert not r.quantidades_zeradas and not r.unidades_zeradas


def test_extrair_aplica_o_guarda_da_regra_1_sobre_a_saida_do_modelo(fake_cliente, cfg):
    """A invenção literal da rodada 3: a fonte diz "uns duzentos ml" e o modelo devolve 1."""
    ing = IngredienteExtraido(canonical_name="leite de coco", quantity=1.0, unit="unidade",
                              raw_text="um leite de coco, uns duzentos ml")
    c = fake_cliente(ReceitaExtraida(receita_encontrada=True, title="Bolo", servings=1,
                                     ingredients=[ing]))
    r = extracao.extrair(texto="Bota aí um leite de coco, uns duzentos ml.", imagens=None,
                         legenda=None, cfg=cfg, etiquetas=ETIQUETAS, cliente=c)
    assert r.ingredients[0].quantity is None and r.ingredients[0].unit is None
    assert r.servings is None and r.servings_zerado
    assert r.quantidades_zeradas == ["leite de coco"]
    # Degrada, nunca rejeita: a receita continua de pé, com nome, trecho e preparo.
    assert r.receita_encontrada and r.ingredients[0].raw_text == "um leite de coco, uns duzentos ml"


def test_o_guarda_le_a_legenda_tambem_como_fonte(fake_cliente, cfg):
    """A receita pode vir só da legenda (carrossel): citação de lá é citação da fonte."""
    ing = IngredienteExtraido(canonical_name="macarrão", raw_text="500 g de macarrão",
                              quantity=500, unit="g")
    c = fake_cliente(ReceitaExtraida(receita_encontrada=True, title="Bolo", ingredients=[ing]))
    r = extracao.extrair(texto=None, imagens=None, legenda="• 500 g de macarrão", cfg=cfg,
                         etiquetas=ETIQUETAS, cliente=c)
    assert r.ingredients[0].quantity == 500 and not r.quantidades_zeradas
