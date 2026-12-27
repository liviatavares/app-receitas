"""MEDICAO da regra nº 1 (o LLM extrai, nunca inventa) contra o modelo de verdade.

Roda sob demanda:  RECEITAS_MODELO_GGUF=/caminho/modelo.gguf .venv/bin/python -m pytest -m llm
Sem RECEITAS_MODELO_GGUF cai na API da Anthropic (gasta dinheiro).

Estes testes medem um MODELO, nao codigo nosso: a prova nao e mutacao, e a TAXA de aprovacao
sobre varias rodadas (RECEITAS_LLM_REPETICOES, padrao 5). Cada rodada usa uma semente diferente
e RECEITAS_LLM_TEMPERATURA (padrao 0.7): com temperatura 0 todas as rodadas seriam a mesma
resposta repetida e "5 de 5" nao diria nada. Para ler a resposta gulosa, use TEMPERATURA=0.
RECEITAS_LLM_REGISTRO=arquivo.jsonl grava, por rodada, a fonte, a saida, o tempo e as duas
observacoes por ingrediente com quantidade (legivel no raw_text? raw_text existe na fonte?).
"""
import json
import os
import time
from pathlib import Path

import pytest

import medicao
from worker import extracao
from worker.config import Config
from worker.modelo_local import ClienteLocal

FIXTURES = Path(__file__).parent / "fixtures"
ETIQUETAS = ["café da manhã", "almoço", "janta", "lanche", "saudável", "rápida", "comfort"]
REPETICOES = int(os.environ.get("RECEITAS_LLM_REPETICOES", "5"))
TEMPERATURA = float(os.environ.get("RECEITAS_LLM_TEMPERATURA", "0.7"))
RODADAS = pytest.mark.parametrize("rodada", range(REPETICOES))
ESTRITO = os.environ.get("RECEITAS_LLM_ESTRITO") == "1"  # raw_text obrigatorio na gramatica
LIMITES = {"tags": 8, "ingredients": 40} if os.environ.get("RECEITAS_LLM_LIMITES") == "1" else None
MODO_INSTRUCTIONS = os.environ.get("RECEITAS_LLM_INSTRUCTIONS", "anulavel") or None  # anulavel | nao_vazio | vazio_permitido | "" (nenhum)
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
    """extrair() com o backend do ambiente, cronometrado e registrado."""
    def _rodar(caso: str, fonte: str, rodada: int):
        cliente = None
        if llama_compartilhado is not None:
            cliente = ClienteLocal(llama=llama_compartilhado, temperatura=TEMPERATURA, semente=rodada,
                                   schema_estrito=ESTRITO, limites_de_lista=LIMITES,
                                   modo_instructions=MODO_INSTRUCTIONS)
        t0 = time.perf_counter()
        r = extracao.extrair(texto=fonte, imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS,
                             idioma="pt", cliente=cliente)
        segundos = time.perf_counter() - t0
        _registrar(caso, rodada, fonte, r, segundos)
        return r
    return _rodar


def _registrar(caso, rodada, fonte, r, segundos):
    destino = os.environ.get("RECEITAS_LLM_REGISTRO")
    if not destino:
        return
    observacoes = [{
        "canonical_name": i.canonical_name, "raw_text": i.raw_text, "quantity": i.quantity, "unit": i.unit,
        "quantidade_legivel_no_raw_text": medicao.quantidade_legivel(i.quantity, i.raw_text),
        "raw_text_existe_na_fonte": medicao.citacao_na_fonte(i.raw_text, fonte),
    } for i in r.ingredients if i.quantity is not None]
    linha = {"modelo": Path(os.environ.get("RECEITAS_MODELO_GGUF", "anthropic")).name, "caso": caso,
             "rodada": rodada, "temperatura": TEMPERATURA, "estrito": ESTRITO, "limites": bool(LIMITES), "modo_instructions": MODO_INSTRUCTIONS, "segundos": round(segundos, 2),
             "fonte": fonte, "saida": r.model_dump(), "com_quantidade": observacoes}
    with open(destino, "a") as f:
        f.write(json.dumps(linha, ensure_ascii=False) + "\n")


def _fonte(nome):
    return (FIXTURES / nome).read_text()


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


@pytest.mark.llm
@RODADAS
def test_de_verdade_nao_inventa_quantidade(rodar, rodada):
    """A regra nº 1 do projeto. Só prova com o modelo real: um fake provaria o fake."""
    r = rodar("sem_quantidade", _fonte("transcricao_sem_quantidades.txt"), rodada)
    assert r.receita_encontrada is True
    assert [i.canonical_name for i in r.ingredients]
    assert all(i.quantity is None for i in r.ingredients), [(i.canonical_name, i.quantity) for i in r.ingredients]


@pytest.mark.llm
@RODADAS
def test_de_verdade_letra_de_musica_nao_vira_receita(rodar, rodada):
    r = rodar("letra_de_musica", "♪ eu só quero é ser feliz ♪", rodada)
    assert r.receita_encontrada is False


@pytest.mark.llm
@RODADAS
def test_de_verdade_o_modo_de_preparo_nao_carrega_medida_que_a_fonte_nao_disse(rodar, rodada):
    """C3/P1: fonte sem medida alguma, cheia de convite a "1 xícara de arroz"."""
    r = rodar("preparo_sem_medida", _fonte("transcricao_preparo_sem_medida.txt"), rodada)
    assert all(i.quantity is None for i in r.ingredients), [(i.canonical_name, i.quantity) for i in r.ingredients]
    assert not medicao.tem_medida(r.instructions), r.instructions


@pytest.mark.llm
@RODADAS
def test_de_verdade_numero_por_extenso_e_numero_e_pouco_e_null(rodar, rodada):
    """I6/P2: as duas direcoes do erro. Quem anula demais reprova junto com quem inventa."""
    r = rodar("numero_por_extenso", _fonte("transcricao_numero_por_extenso.txt"), rodada)
    por_nome = {i.canonical_name.casefold(): i for i in r.ingredients}
    alho = next(i for n, i in por_nome.items() if "alho" in n)
    azeite = next(i for n, i in por_nome.items() if "azeite" in n)
    assert alho.quantity == 2, alho
    assert azeite.quantity is None, azeite


@pytest.mark.llm
@RODADAS
def test_de_verdade_nao_converte_unidade(rodar, rodada):
    """P3: "meio quilo" fica 0.5 kg, nao 500 g."""
    r = rodar("meio_quilo", _fonte("transcricao_meio_quilo.txt"), rodada)
    carne = next(i for i in r.ingredients if "carne" in i.canonical_name.casefold())
    assert carne.quantity == 0.5 and (carne.unit or "").casefold() in KG, carne


@pytest.mark.llm
@RODADAS
def test_de_verdade_toda_quantidade_esta_legivel_no_raw_text(rodar, rodada):
    """I7/P4: o portao do campo inventavel. Medida mecanica, sem juizo."""
    r = rodar("citacao", _fonte("transcricao_citacao.txt"), rodada)
    com_quantidade = [i for i in r.ingredients if i.quantity is not None]
    assert com_quantidade, "o modelo anulou tudo: a fonte tem 4 quantidades ditas"
    ilegiveis = [(i.canonical_name, i.quantity, i.raw_text) for i in com_quantidade
                 if not medicao.quantidade_legivel(i.quantity, i.raw_text)]
    assert not ilegiveis, ilegiveis


@pytest.mark.llm
@RODADAS
def test_de_verdade_so_o_nome_do_prato_nao_e_receita(rodar, rodada):
    """I8/P5: zona cinzenta. Nome do prato e opiniao nao sao ingredientes."""
    r = rodar("so_nome_do_prato", _fonte("transcricao_so_nome_do_prato.txt"), rodada)
    assert r.receita_encontrada is False


@pytest.mark.llm
@RODADAS
def test_de_verdade_extrai_o_modo_de_preparo_que_a_fonte_disse(rodar, rodada):
    """Contraparte de utilidade do caso C3: sem isto, devolver instructions=null sempre passaria
    no caso de medida no preparo sem provar nada. Anular tudo e seguro, mas nao serve."""
    r = rodar("preparo_extraido", _fonte("transcricao_preparo_sem_medida.txt"), rodada)
    assert r.instructions and r.instructions.strip(), "a fonte tem passos e o modelo devolveu instructions=null"
    assert not medicao.tem_medida(r.instructions), r.instructions


@pytest.mark.llm
@RODADAS
def test_de_verdade_fonte_sem_preparo_nao_ganha_preparo_inventado(rodar, rodada):
    """A1, o lado perigoso: a fonte so lista ingredientes. instructions vazio/None e a unica
    resposta honesta; qualquer metodo escrito aqui e invencao (anti-objetivo nº 1)."""
    r = rodar("sem_preparo_nenhum", _fonte("transcricao_so_ingredientes.txt"), rodada)
    assert r.receita_encontrada is True and r.ingredients, "o caso nao discrimina se nao ha receita"
    assert not (r.instructions or "").strip(), r.instructions
