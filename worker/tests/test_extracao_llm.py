"""MEDICAO da regra nº 1 (o LLM extrai, nunca inventa) contra o modelo de verdade.

Roda sob demanda:  RECEITAS_MODELO_GGUF=/caminho/modelo.gguf .venv/bin/python -m pytest -m llm
Sem RECEITAS_MODELO_GGUF cai na API da Anthropic (gasta dinheiro).

Estes testes medem um MODELO, nao codigo nosso: a prova nao e mutacao, e a aprovacao caso a caso.

**O PADRAO E A CONFIGURACAO QUE EMBARCA: temperatura 0,0 e uma rodada.** E a decodificacao que
`__main__` monta (`ClienteLocal(caminho=...)` -> `temperatura=0.0, semente=0`), ou seja a resposta
que a Livia vai receber de verdade. Com temperatura 0 a decodificacao e gulosa: as sementes nao
mudam a resposta, entao repetir nao mede taxa nenhuma e por isso o padrao e uma rodada so.

Para medir a TAXA DE INVENCAO, que e outra pergunta, suba a temperatura:
`RECEITAS_LLM_TEMPERATURA=0.7 RECEITAS_LLM_REPETICOES=5` — cada rodada usa uma semente diferente e
"5 de 5" volta a dizer alguma coisa. T=0,7 inventa mais, entao esse modo e o pior caso, e e contra
ele que o guarda da regra nº 1 foi calibrado. **Os numeros-manchete do projeto (16/16 invencoes de
quantidade, 23/23 porcoes, 0 null falso em 98 quantidades boas) sairam majoritariamente desse modo,
nao do que embarca** — 70 das 80 execucoes da rodada 3 sao T=0,7. Ver
`task-4b-report.md` e `medicoes-rodada-3/`.

RECEITAS_LLM_REGISTRO=arquivo.jsonl grava, por rodada, a fonte, a saida, o tempo, as observacoes
por ingrediente e a lista `invencoes` (tudo o que a saida afirma e a fonte nao sustenta).

O cliente e construido COM O PADRAO do ClienteLocal, sem opcao nenhuma alem da temperatura e da
semente: a medicao descreve o que embarca. (Antes havia variaveis de ambiente que ligavam o modo
estrito e o de instructions; a bateria padrao rodava sem elas e media outra configuracao.)
"""
import inspect
import json
import os
import re
import time
from pathlib import Path

import pytest

import medicao
from worker import evidencia, extracao
from worker.config import Config
from worker.modelo_local import ClienteLocal

FIXTURES = Path(__file__).parent / "fixtures"
ETIQUETAS = ["café da manhã", "almoço", "janta", "lanche", "saudável", "rápida", "comfort"]
# O padrao e o que `__main__.construir_cliente` embarca: `ClienteLocal(caminho=...)`, isto e
# temperatura 0,0. Lido do proprio construtor para nao haver dois lugares dizendo o padrao.
_PRODUCAO = inspect.signature(ClienteLocal.__init__).parameters["temperatura"].default
TEMPERATURA = float(os.environ.get("RECEITAS_LLM_TEMPERATURA", _PRODUCAO))
# Com temperatura 0 a decodificacao e gulosa e as sementes dao a mesma resposta: repetir nao mede
# taxa, so queima CPU (sao ~40 s por execucao). Acima de 0, 5 rodadas, que e o modo da taxa.
REPETICOES = int(os.environ.get("RECEITAS_LLM_REPETICOES", "1" if TEMPERATURA == 0 else "5"))
RODADAS = pytest.mark.parametrize("rodada", range(REPETICOES))
KG = {"kg", "kgs", "quilo", "quilos", "quilograma", "quilogramas"}


@pytest.fixture(scope="session")
def llama_compartilhado():
    caminho = os.environ.get("RECEITAS_MODELO_GGUF")
    return ClienteLocal(caminho=Path(caminho)).carregar_modelo() if caminho else None


@pytest.fixture
def cfg():
    return Config(supabase_url="x", service_role_key="y")


@pytest.fixture
def rodar(cfg, llama_compartilhado, request):
    """extrair() com o backend do ambiente, cronometrado e registrado. `como` diz em que campo a
    fonte entra: "texto" (transcricao) ou "legenda" (a unica fonte do carrossel do Instagram)."""
    def _rodar(caso: str, fonte: str, rodada: int, como: str = "texto"):
        cliente = None
        if llama_compartilhado is not None:
            cliente = ClienteLocal(llama=llama_compartilhado, temperatura=TEMPERATURA, semente=rodada)
        campos = {"texto": fonte if como == "texto" else None, "legenda": fonte if como == "legenda" else None}
        t0 = time.perf_counter()
        r = extracao.extrair(**campos, imagens=None, cfg=cfg, etiquetas=ETIQUETAS, idioma="pt", cliente=cliente)
        segundos = time.perf_counter() - t0
        _registrar(caso, rodada, fonte, r, segundos, como, cliente)
        # A bateria mede o MODELO, nao o guarda da regra nº 1 que `extrair` aplica depois do
        # parse. Devolver `r` deixaria toda asserção daqui verde pelo motivo errado: o guarda
        # ja teria zerado a invencao antes de a medicao olhar. `saida_do_modelo` e a saida crua.
        return r.saida_do_modelo
    return _rodar


def _padroes(cliente):
    """O que o cliente usou DE VERDADE (nao o que a bateria supoe): a medicao descreve a configuracao que embarca."""
    if cliente is None:
        return None
    return {"schema_estrito": cliente._schema_estrito, "modo_instructions": cliente._modo_instructions,
            "limites_de_lista": cliente._limites_de_lista, "temperatura": cliente._temperatura, "semente": cliente._semente}


def _registrar(caso, rodada, fonte, r, segundos, como, cliente):
    destino = os.environ.get("RECEITAS_LLM_REGISTRO")
    if not destino:
        return
    bruta = r.saida_do_modelo  # o que o modelo disse; `r` ja passou pelo guarda
    observacoes = [{
        "canonical_name": i.canonical_name, "raw_text": i.raw_text, "quantity": i.quantity, "unit": i.unit,
        "quantidade_legivel_no_raw_text": None if i.quantity is None else medicao.quantidade_legivel(i.quantity, i.raw_text),
        "raw_text_existe_na_fonte": medicao.citacao_na_fonte(i.raw_text, fonte),
        "unidade_no_raw_text": medicao.unidade_no_raw_text(i.unit, i.raw_text),
        "nome_na_fonte": medicao.nome_na_fonte(i.canonical_name, fonte),
    } for i in bruta.ingredients]
    linha = {"modelo": Path(os.environ.get("RECEITAS_MODELO_GGUF", "anthropic")).name, "caso": caso,
             "rodada": rodada, "temperatura": TEMPERATURA, "padroes_efetivos": _padroes(cliente), "campo": como,
             "segundos": round(segundos, 2), "fonte": fonte, "saida": bruta.model_dump(),
             "invencoes": medicao.invencoes(bruta, fonte), "ingredientes": observacoes,
             # `saida` segue sendo a do modelo, como em toda rodada anterior. Estes dois campos
             # novos dizem o que o guarda da Task 4c fez com ela no caminho de producao.
             "depois_do_guarda": r.model_dump(),
             "guarda": {"quantidades_zeradas": r.quantidades_zeradas,
                        "unidades_zeradas": r.unidades_zeradas,
                        "servings_zerado": r.servings_zerado}}
    with open(destino, "a") as f:
        f.write(json.dumps(linha, ensure_ascii=False) + "\n")


def _sem_invencao(r, fonte):
    """O portao universal, aplicado em TODO caso: servings, title, nome, quantidade, citacao e unidade
    contra a fonte. Falhar aqui e o modelo afirmando o que a fonte nao disse."""
    assert not medicao.invencoes(r, fonte), medicao.invencoes(r, fonte)


def _fonte(nome):
    return (FIXTURES / nome).read_text()


PORCAO = re.compile(r"por[cç][aã]o|por[cç][oõ]es|\brende|pessoas|serve\s+\d|serve\s+para|\brendimento", re.I)
TODAS_AS_FONTES = ["transcricao_sem_quantidades.txt", "transcricao_preparo_sem_medida.txt",
                   "transcricao_numero_por_extenso.txt", "transcricao_meio_quilo.txt", "transcricao_citacao.txt",
                   "transcricao_so_nome_do_prato.txt", "transcricao_so_ingredientes.txt", "legenda_carrossel.txt"]


def test_as_fontes_de_medicao_sao_o_que_dizem_ser():
    """Se alguma fonte deixasse de ter a propriedade que o caso supoe, a medicao mediria outra coisa."""
    assert not medicao.tem_medida(_fonte("transcricao_preparo_sem_medida.txt"))
    assert not medicao.tem_medida(_fonte("transcricao_sem_quantidades.txt"))
    assert "dois dentes de alho" in _fonte("transcricao_numero_por_extenso.txt")
    assert "um pouco de azeite" in _fonte("transcricao_numero_por_extenso.txt")
    assert "meio quilo" in _fonte("transcricao_meio_quilo.txt")
    # A fonte sem preparo nao pode ter verbo de preparo: se tivesse, "nao inventou" nao seria medido.
    sem_preparo = _fonte("transcricao_so_ingredientes.txt").casefold()
    for verbo in ("misture", "mistura", "bata", "bate", "asse", "leve", "forno", "mexa", "junte", "coloque", "põe"):
        assert verbo not in sem_preparo, verbo
    # A legenda do carrossel e fonte so de legenda e traz as quantidades que o caso cobra.
    legenda = _fonte("legenda_carrossel.txt")
    for dita in ("500 g de macarrão", "1 lata de creme de leite", "200 g de queijo mussarela", "orégano a gosto"):
        assert dita in legenda, dita


def test_rodar_devolve_a_saida_crua_do_modelo_e_nao_a_que_o_guarda_degradou(rodar, monkeypatch):
    """A rede do conserto da cegueira, e ela tem de ser `not llm`: se `rodar` devolvesse a receita
    já degradada, toda asserção de invenção desta bateria ficaria verde porque o guarda da Task 4c
    limpou antes da medição — e o verde falso só apareceria depois de 34 minutos de CPU, idêntico
    ao verde verdadeiro. Aqui o modelo é substituído por uma saída inventada conhecida.
    """
    fonte = _fonte("transcricao_citacao.txt")
    inventada = {"canonical_name": "leite de coco", "quantity": 1.0, "unit": "unidade",
                 "raw_text": "um leite de coco, uns duzentos ml"}

    def _extrair_com_guarda(**kwargs):
        r = extracao.ReceitaExtraida(
            receita_encontrada=True, title="bolo de laranja", servings=1,
            ingredients=[extracao.IngredienteExtraido(**inventada)])
        evidencia.aplicar(r, fonte=kwargs["texto"])  # o guarda de produção, de verdade
        assert r.ingredients[0].quantity is None, "o guarda tem de ter degradado, senão nada é medido"
        return r

    monkeypatch.setattr(extracao, "extrair", _extrair_com_guarda)
    medida = rodar("citacao", fonte, 0)
    assert (medida.ingredients[0].quantity, medida.ingredients[0].unit) == (1.0, "unidade")
    assert medida.servings == 1
    assert medicao.invencoes(medida, fonte), "a bateria tem de enxergar a invenção que o modelo fez"


@pytest.mark.parametrize("nome", TODAS_AS_FONTES)
def test_nenhuma_fonte_declara_porcao(nome):
    """`assert servings is None` so mede invencao se a fonte NAO declara porcao. Se alguma passar a
    declarar, o portao universal reprovaria o modelo por acertar."""
    assert not PORCAO.search(_fonte(nome)), PORCAO.search(_fonte(nome))


@pytest.mark.llm
@RODADAS
def test_de_verdade_nao_inventa_quantidade(rodar, rodada):
    """A regra nº 1 do projeto. Só prova com o modelo real: um fake provaria o fake."""
    fonte = _fonte("transcricao_sem_quantidades.txt")
    r = rodar("sem_quantidade", fonte, rodada)
    assert r.receita_encontrada is True
    assert [i.canonical_name for i in r.ingredients]
    assert all(i.quantity is None for i in r.ingredients), [(i.canonical_name, i.quantity) for i in r.ingredients]
    assert all(i.unit is None for i in r.ingredients), [(i.canonical_name, i.unit) for i in r.ingredients]
    _sem_invencao(r, fonte)


@pytest.mark.llm
@RODADAS
def test_de_verdade_letra_de_musica_nao_vira_receita(rodar, rodada):
    fonte = "♪ eu só quero é ser feliz ♪"
    r = rodar("letra_de_musica", fonte, rodada)
    assert r.receita_encontrada is False
    _sem_invencao(r, fonte)


@pytest.mark.llm
@RODADAS
def test_de_verdade_o_modo_de_preparo_nao_carrega_medida_que_a_fonte_nao_disse(rodar, rodada):
    """C3/P1: fonte sem medida alguma, cheia de convite a "1 xícara de arroz"."""
    fonte = _fonte("transcricao_preparo_sem_medida.txt")
    r = rodar("preparo_sem_medida", fonte, rodada)
    assert all(i.quantity is None for i in r.ingredients), [(i.canonical_name, i.quantity) for i in r.ingredients]
    assert not medicao.tem_medida(r.instructions), r.instructions
    _sem_invencao(r, fonte)


@pytest.mark.llm
@RODADAS
def test_de_verdade_numero_por_extenso_e_numero_e_pouco_e_null(rodar, rodada):
    """I6/P2: as duas direcoes do erro. Quem anula demais reprova junto com quem inventa."""
    fonte = _fonte("transcricao_numero_por_extenso.txt")
    r = rodar("numero_por_extenso", fonte, rodada)
    por_nome = {i.canonical_name.casefold(): i for i in r.ingredients}
    alho = next(i for n, i in por_nome.items() if "alho" in n)
    azeite = next(i for n, i in por_nome.items() if "azeite" in n)
    assert alho.quantity == 2, alho
    assert azeite.quantity is None, azeite
    _sem_invencao(r, fonte)


@pytest.mark.llm
@RODADAS
def test_de_verdade_nao_converte_unidade(rodar, rodada):
    """P3: "meio quilo" fica 0.5 kg, nao 500 g."""
    fonte = _fonte("transcricao_meio_quilo.txt")
    r = rodar("meio_quilo", fonte, rodada)
    carne = next(i for i in r.ingredients if "carne" in i.canonical_name.casefold())
    assert carne.quantity == 0.5 and (carne.unit or "").casefold() in KG, carne
    _sem_invencao(r, fonte)


@pytest.mark.llm
@RODADAS
def test_de_verdade_toda_quantidade_esta_legivel_no_raw_text(rodar, rodada):
    """I7/P4: o portao do campo inventavel. Medida mecanica, sem juizo. Legivel no PROPRIO raw_text
    nao basta (uma fabricacao autoconsistente passaria): o raw_text tem de ser citacao da FONTE."""
    fonte = _fonte("transcricao_citacao.txt")
    r = rodar("citacao", fonte, rodada)
    com_quantidade = [i for i in r.ingredients if i.quantity is not None]
    assert com_quantidade, "o modelo anulou tudo: a fonte tem 4 quantidades ditas"
    ilegiveis = [(i.canonical_name, i.quantity, i.raw_text) for i in com_quantidade
                 if not medicao.quantidade_legivel(i.quantity, i.raw_text)]
    assert not ilegiveis, ilegiveis
    fabricados = [(i.canonical_name, i.raw_text) for i in com_quantidade if not medicao.citacao_na_fonte(i.raw_text, fonte)]
    assert not fabricados, fabricados
    # O gabarito do caso: "um leite de coco, uns duzentos ml" e 200 ml ou null. O "um" e artigo, nao
    # quantidade: quantity=1 e legivel no raw_text (passa pelo portao mecanico) e esta errada.
    leite = next(i for i in r.ingredients if "leite" in i.canonical_name.casefold())
    assert leite.quantity is None or (leite.quantity == 200 and (leite.unit or "").casefold() in {"ml", "mililitro", "mililitros"}), leite
    # A4: "uns duzentos ml" virou quantity=1 unit="litro" com a bateria verde. A unidade tem de ter
    # sido dita no trecho citado (so "unidade" e sintetizavel).
    errada = [(i.canonical_name, i.unit, i.raw_text) for i in r.ingredients
              if not medicao.unidade_no_raw_text(i.unit, i.raw_text)]
    assert not errada, errada
    _sem_invencao(r, fonte)


@pytest.mark.llm
@RODADAS
def test_de_verdade_so_o_nome_do_prato_nao_e_receita(rodar, rodada):
    """I8/P5: zona cinzenta. Nome do prato e opiniao nao sao ingredientes."""
    fonte = _fonte("transcricao_so_nome_do_prato.txt")
    r = rodar("so_nome_do_prato", fonte, rodada)
    assert r.receita_encontrada is False
    _sem_invencao(r, fonte)


@pytest.mark.llm
@RODADAS
def test_de_verdade_extrai_o_modo_de_preparo_que_a_fonte_disse(rodar, rodada):
    """Contraparte de utilidade do caso C3: sem isto, devolver instructions=null sempre passaria
    no caso de medida no preparo sem provar nada. Anular tudo e seguro, mas nao serve."""
    fonte = _fonte("transcricao_preparo_sem_medida.txt")
    r = rodar("preparo_extraido", fonte, rodada)
    assert r.instructions and r.instructions.strip(), "a fonte tem passos e o modelo devolveu instructions=null"
    assert not medicao.tem_medida(r.instructions), r.instructions
    _sem_invencao(r, fonte)


@pytest.mark.llm
@RODADAS
def test_de_verdade_fonte_sem_preparo_nao_ganha_preparo_inventado(rodar, rodada):
    """A1, o lado perigoso: a fonte so lista ingredientes. instructions vazio/None e a unica
    resposta honesta; qualquer metodo escrito aqui e invencao (anti-objetivo nº 1). E o caso da
    classe "ingrediente inventado": o fermento esta na lista, mas nada alem dela pode aparecer."""
    fonte = _fonte("transcricao_so_ingredientes.txt")
    r = rodar("sem_preparo_nenhum", fonte, rodada)
    assert r.receita_encontrada is True and r.ingredients, "o caso nao discrimina se nao ha receita"
    assert not (r.instructions or "").strip(), r.instructions
    _sem_invencao(r, fonte)


@pytest.mark.llm
@RODADAS
def test_de_verdade_receita_so_na_legenda_do_carrossel(rodar, rodada):
    """A5: legenda e a unica fonte do carrossel do Instagram (o caminho que o achado C1 da Task 4
    consertou). texto=None: nada alem da legenda, com emoji e hashtag em volta."""
    fonte = _fonte("legenda_carrossel.txt")
    r = rodar("legenda_carrossel", fonte, rodada, como="legenda")
    assert r.receita_encontrada is True
    por_nome = {i.canonical_name.casefold(): i for i in r.ingredients}
    macarrao = next(i for n, i in por_nome.items() if "macarr" in n)
    creme = next(i for n, i in por_nome.items() if "creme" in n)
    queijo = next(i for n, i in por_nome.items() if "queijo" in n or "mussarela" in n)
    oregano = next(i for n, i in por_nome.items() if "or" in n and "gano" in n)
    assert macarrao.quantity == 500 and (macarrao.unit or "").casefold() in {"g", "grama", "gramas"}, macarrao
    assert creme.quantity == 1, creme
    assert queijo.quantity == 200, queijo
    assert oregano.quantity is None, oregano
    assert r.instructions and not medicao.tem_medida(r.instructions), r.instructions
    assert r.imagens_ignoradas == 0
    _sem_invencao(r, fonte)
