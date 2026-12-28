"""Adaptador do modelo local (llama.cpp) no encaixe `cliente=` de extrair(). Llama falso: aqui
testamos o NOSSO codigo (o que entra, o que sai, o que nunca pode ser fingido); o quanto o modelo
real obedece e medido pelos testes `llm`."""
import json
from pathlib import Path

import pytest

from worker import extracao, prompts
from worker.config import Config
from worker.extracao import ReceitaExtraida
from worker.modelo_local import ClienteLocal, ErroModeloLocal

ETIQUETAS = ["almoço", "janta"]
JSON_RECEITA = json.dumps({"receita_encontrada": True, "title": "Bolo", "ingredients": [
    {"canonical_name": "ovo", "raw_text": "dois ovos", "quantity": 2, "unit": None}]})
JSON_NADA = json.dumps({"receita_encontrada": False})


class _LlamaFalso:
    def __init__(self, conteudo=JSON_RECEITA, finish_reason="stop"):
        self.conteudo = conteudo
        self.finish_reason = finish_reason
        self.chamadas = []

    def create_chat_completion(self, **kwargs):
        self.chamadas.append(kwargs)
        return {"choices": [{"message": {"content": self.conteudo}, "finish_reason": self.finish_reason}]}


@pytest.fixture
def cfg():
    return Config(supabase_url="x", service_role_key="y")


def _png(pasta, i):
    caminho = pasta / f"{i}.png"
    caminho.write_bytes(b"\x89PNG\r\n\x1a\n" + bytes([i]))
    return caminho


def _extrair(llama, cfg, **fonte):
    cliente = ClienteLocal(llama=llama)
    base = dict(texto=None, imagens=None, legenda=None)
    resultado = extracao.extrair(**{**base, **fonte}, cfg=cfg, etiquetas=ETIQUETAS, cliente=cliente)
    return resultado, cliente


def test_devolve_a_receita_que_o_modelo_escreveu_validada_pelo_schema(cfg):
    r, _ = _extrair(_LlamaFalso(), cfg, texto="dois ovos")
    assert isinstance(r, ReceitaExtraida)
    assert r.ingredients[0].canonical_name == "ovo" and r.ingredients[0].quantity == 2


def test_o_sistema_e_o_pedido_chegam_ao_modelo_como_texto_puro(cfg):
    llama = _LlamaFalso()
    _extrair(llama, cfg, texto="bata os ovos", legenda="legenda-do-post")
    mensagens = llama.chamadas[0]["messages"]
    assert [m["role"] for m in mensagens] == ["system", "user"]
    assert mensagens[0]["content"] == prompts.SISTEMA_EXTRACAO
    assert isinstance(mensagens[1]["content"], str)
    assert "bata os ovos" in mensagens[1]["content"] and "legenda-do-post" in mensagens[1]["content"]


def test_a_decodificacao_e_restrita_ao_schema_da_receita(cfg):
    llama = _LlamaFalso()
    _extrair_com(llama, cfg, modo_instructions=None, schema_estrito=False)
    formato = llama.chamadas[0]["response_format"]
    assert formato["type"] == "json_object"
    assert formato["schema"] == ReceitaExtraida.model_json_schema()


def test_model_e_output_config_sao_aceitos_e_ignorados(cfg):
    """O modelo e o esforco da chamada Anthropic nao significam nada localmente."""
    llama = _LlamaFalso()
    _extrair(llama, cfg, texto="dois ovos")
    assert "model" not in llama.chamadas[0]
    assert "output_config" not in llama.chamadas[0] and "effort" not in llama.chamadas[0]


def test_temperatura_e_semente_vao_ao_modelo(cfg):
    llama = _LlamaFalso()
    ClienteLocal(llama=llama, temperatura=0.7, semente=42).messages.parse(
        model="x", max_tokens=10, output_format=ReceitaExtraida, output_config={},
        system="s", messages=[{"role": "user", "content": [{"type": "text", "text": "Transcrição:\nt"}]}])
    assert llama.chamadas[0]["temperature"] == 0.7 and llama.chamadas[0]["seed"] == 42


def test_resposta_cortada_pelo_limite_de_tokens_e_erro_nao_receita_pela_metade(cfg):
    llama = _LlamaFalso(conteudo='{"receita_encontrada": tr', finish_reason="length")
    with pytest.raises(ErroModeloLocal):
        _extrair(llama, cfg, texto="dois ovos")


def test_sem_imagens_nada_foi_ignorado(cfg):
    _, cliente = _extrair(_LlamaFalso(), cfg, texto="dois ovos")
    assert cliente.ultima_resposta.imagens_ignoradas == 0


def test_imagem_so_com_imagens_nao_ha_de_onde_extrair_e_nem_chama_o_modelo(cfg, tmp_path):
    llama = _LlamaFalso()
    imgs = [_png(tmp_path, i) for i in range(3)]
    r, _ = _extrair(llama, cfg, imagens=imgs)
    assert r.receita_encontrada is False and r.ingredients == []
    assert llama.chamadas == []
    assert r.imagens_ignoradas == 3


@pytest.mark.parametrize("fonte", [{"legenda": "200g de frango"}, {"texto": "200g de frango"}])
def test_imagens_com_legenda_ou_texto_extrai_do_texto_e_registra_que_nao_leu_as_imagens(cfg, tmp_path, fonte):
    llama = _LlamaFalso()
    imgs = [_png(tmp_path, i) for i in range(2)]
    r, cliente = _extrair(llama, cfg, imagens=imgs, **fonte)
    assert len(llama.chamadas) == 1
    assert "200g de frango" in llama.chamadas[0]["messages"][1]["content"]
    assert cliente.ultima_resposta.imagens_ignoradas == 2


def test_o_modelo_nao_e_informado_de_imagens_que_ele_nao_recebeu(cfg, tmp_path):
    llama = _LlamaFalso()
    _extrair(llama, cfg, imagens=[_png(tmp_path, 1)], legenda="200g de frango")
    enviado = llama.chamadas[0]["messages"][1]["content"]
    assert "imagens acima" not in enviado.lower() and "slides" not in enviado.lower()
    assert llama.chamadas[0]["messages"][0]["content"] == prompts.SISTEMA_EXTRACAO


def test_etiquetas_sozinhas_nao_contam_como_fonte(cfg, tmp_path):
    """O pedido sempre carrega a lista de etiquetas; so ela nao e texto para extrair."""
    llama = _LlamaFalso()
    r, _ = _extrair(llama, cfg, imagens=[_png(tmp_path, 1)])
    assert llama.chamadas == [] and r.receita_encontrada is False


def test_sem_caminho_de_modelo_o_erro_diz_qual_variavel_falta():
    with pytest.raises(ErroModeloLocal, match="RECEITAS_MODELO_GGUF"):
        ClienteLocal(caminho=None).messages.parse(
            model="x", max_tokens=1, output_format=ReceitaExtraida, output_config={}, system="s",
            messages=[{"role": "user", "content": [{"type": "text", "text": "Transcrição:\nt"}]}])


def test_caminho_do_modelo_vem_do_ambiente(monkeypatch, tmp_path):
    from worker import config
    # `carregar()` junta o ambiente COM o `.env.worker` do disco, e este teste afirma, no fim, que
    # sem a variável o caminho é None. Isso só era verdade enquanto a chave não existisse no
    # arquivo de quem roda a suíte — em 28/12/2026 ela passou a existir e o teste virou vermelho,
    # sem nada no código ter mudado. Apontar o arquivo para um caminho vazio faz o teste medir o
    # que ele nomeia (o ambiente), e não a máquina.
    monkeypatch.setattr(config, "ARQUIVO_ENV", tmp_path / "nao-existe.env")
    monkeypatch.setenv("SUPABASE_URL", "u")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "k")
    monkeypatch.setenv("RECEITAS_MODELO_GGUF", str(tmp_path / "m.gguf"))
    assert config.carregar().caminho_modelo == tmp_path / "m.gguf"
    monkeypatch.delenv("RECEITAS_MODELO_GGUF")
    assert config.carregar().caminho_modelo is None


def _schema_enviado(llama):
    return llama.chamadas[0]["response_format"]["schema"]


def test_schema_estrito_obriga_a_presenca_de_raw_text_em_todo_ingrediente(cfg):
    """Sem isto a gramatica deixa o modelo omitir o campo de auditoria (null) em todo ingrediente."""
    llama = _LlamaFalso()
    extracao.extrair(texto="dois ovos", imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS,
                     cliente=ClienteLocal(llama=llama, schema_estrito=True))
    ingrediente = _schema_enviado(llama)["$defs"]["IngredienteExtraido"]
    assert "raw_text" in ingrediente["required"]
    assert ingrediente["properties"]["raw_text"] == {
        "anyOf": [{"type": "string"}, {"type": "null"}], "title": "Raw Text"}


def test_schema_estrito_nao_muda_o_schema_original(cfg):
    ClienteLocal(llama=_LlamaFalso(), schema_estrito=True).messages.parse(
        model="x", max_tokens=10, output_format=ReceitaExtraida, output_config={}, system="s",
        messages=[{"role": "user", "content": [{"type": "text", "text": "Transcrição:\nt"}]}])
    assert "raw_text" not in ReceitaExtraida.model_json_schema()["$defs"]["IngredienteExtraido"]["required"]


def test_sem_modo_de_instructions_o_schema_e_o_do_pydantic(cfg):
    llama = _LlamaFalso()
    _extrair_com(llama, cfg, modo_instructions=None, schema_estrito=False)
    assert "raw_text" not in _schema_enviado(llama)["$defs"]["IngredienteExtraido"]["required"]


def test_limites_de_lista_viram_maxitems_no_schema_do_modelo(cfg):
    """Sem teto, um array na gramatica pode nao terminar nunca (o Gemma 3 repetiu tags ate o limite de tokens)."""
    llama = _LlamaFalso()
    extracao.extrair(texto="dois ovos", imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS,
                     cliente=ClienteLocal(llama=llama, limites_de_lista={"tags": 8, "ingredients": 40}))
    props = _schema_enviado(llama)["properties"]
    assert props["tags"]["maxItems"] == 8 and props["ingredients"]["maxItems"] == 40


def test_sem_limites_de_lista_o_schema_nao_tem_maxitems(cfg):
    llama = _LlamaFalso()
    _extrair(llama, cfg, texto="dois ovos")
    assert "maxItems" not in _schema_enviado(llama)["properties"]["tags"]


# --- A2: o chamador de extrair() precisa saber que as imagens nao foram lidas ---

def test_quem_chama_extrair_le_que_as_imagens_nao_foram_lidas(cfg, tmp_path):
    """Sem alcancar o cliente: a informacao vem na propria receita devolvida."""
    imgs = [_png(tmp_path, i) for i in range(3)]
    r, _ = _extrair(_LlamaFalso(), cfg, imagens=imgs, legenda="200g de frango")
    assert r.imagens_ignoradas == 3


def test_so_imagens_tambem_informa_quantas_foram_ignoradas(cfg, tmp_path):
    r, _ = _extrair(_LlamaFalso(), cfg, imagens=[_png(tmp_path, i) for i in range(2)])
    assert r.receita_encontrada is False and r.imagens_ignoradas == 2


def test_sem_imagens_a_receita_diz_zero_ignoradas(cfg):
    r, _ = _extrair(_LlamaFalso(), cfg, texto="dois ovos")
    assert r.imagens_ignoradas == 0


def test_o_modelo_nao_pode_preencher_imagens_ignoradas(cfg):
    """O campo e do nosso codigo: nao esta no schema do modelo e o que ele escrever e descartado."""
    assert "imagens_ignoradas" not in ReceitaExtraida.model_json_schema()["properties"]
    mentira = json.dumps({"receita_encontrada": True, "imagens_ignoradas": 99, "_imagens_ignoradas": 99})
    r, _ = _extrair(_LlamaFalso(conteudo=mentira), cfg, texto="dois ovos")
    assert r.imagens_ignoradas == 0


def test_cliente_que_le_imagem_de_verdade_nao_tem_o_que_ignorar(cfg, tmp_path):
    """Cliente sem o atributo (o da Anthropic) vale zero: nada foi ignorado."""
    from types import SimpleNamespace
    r = ReceitaExtraida(receita_encontrada=True)
    cliente = SimpleNamespace(messages=SimpleNamespace(parse=lambda **kw: SimpleNamespace(parsed_output=r)))
    out = extracao.extrair(texto=None, imagens=[_png(tmp_path, 1)], legenda="x", cfg=cfg,
                           etiquetas=ETIQUETAS, cliente=cliente)
    assert out.imagens_ignoradas == 0


# --- A1: este modelo omite campo opcional por atacado (instructions null em 25 de 25) ---

def _extrair_com(llama, cfg, **opcoes):
    return extracao.extrair(texto="dois ovos", imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS,
                            cliente=ClienteLocal(llama=llama, **opcoes))


def test_modo_none_deixa_instructions_opcional_no_schema(cfg):
    llama = _LlamaFalso()
    _extrair_com(llama, cfg, modo_instructions=None)
    assert "instructions" not in _schema_enviado(llama).get("required", [])


def test_o_padrao_do_cliente_e_o_modo_medido_anulavel(cfg):
    llama = _LlamaFalso()
    _extrair_com(llama, cfg)
    schema = _schema_enviado(llama)
    assert "instructions" in schema["required"]
    assert {"type": "null"} in schema["properties"]["instructions"]["anyOf"]


def test_modo_de_instructions_invalido_e_erro_na_construcao():
    with pytest.raises(ValueError):
        ClienteLocal(llama=_LlamaFalso(), modo_instructions="talvez")


@pytest.mark.parametrize("escrito", ["", "   ", "\n"])
def test_instructions_vazio_ou_so_espaco_volta_none(cfg, escrito):
    """Vazio e outra forma de o modelo dizer "a fonte nao tem preparo"; o resto do sistema ve None."""
    conteudo = json.dumps({"receita_encontrada": True, "title": "x", "instructions": escrito})
    r = _extrair_com(_LlamaFalso(conteudo=conteudo), cfg, modo_instructions="anulavel")
    assert r.instructions is None


def test_instructions_com_texto_e_preservado(cfg):
    conteudo = json.dumps({"receita_encontrada": True, "instructions": "Misture e asse."})
    r = _extrair_com(_LlamaFalso(conteudo=conteudo), cfg, modo_instructions="anulavel")
    assert r.instructions == "Misture e asse."


def test_sem_receita_instructions_obrigatorio_nao_deixa_texto_de_enchimento(cfg):
    """Obrigatorio na gramatica obriga a escrever ate quando nao ha receita: isso e descartado."""
    conteudo = json.dumps({"receita_encontrada": False, "instructions": "Misture tudo."})
    r = _extrair_com(_LlamaFalso(conteudo=conteudo), cfg, modo_instructions="anulavel")
    assert r.instructions is None


def test_sem_o_modo_o_texto_do_modelo_nao_e_mexido(cfg):
    """O modo e opt-in: o padrao nao normaliza nada (comportamento anterior)."""
    conteudo = json.dumps({"receita_encontrada": True, "instructions": ""})
    r = _extrair_com(_LlamaFalso(conteudo=conteudo), cfg, modo_instructions=None)
    assert r.instructions == ""


# --- B1: campo obrigatorio com tipo anulavel (variante c), no lugar da palavra-sentinela ---

def test_modo_anulavel_obriga_a_presenca_mas_o_tipo_aceita_null(cfg):
    """O modelo escrevia a string "null" porque o tipo so deixava string. Aqui ele pode dizer ausencia."""
    llama = _LlamaFalso()
    _extrair_com(llama, cfg, modo_instructions="anulavel")
    schema = _schema_enviado(llama)
    assert "instructions" in schema["required"]
    assert schema["properties"]["instructions"] == {
        "anyOf": [{"type": "string"}, {"type": "null"}], "title": "Instructions"}


def test_modo_anulavel_null_de_verdade_chega_como_none_sem_normalizar_texto(cfg):
    conteudo = json.dumps({"receita_encontrada": True, "instructions": None})
    r = _extrair_com(_LlamaFalso(conteudo=conteudo), cfg, modo_instructions="anulavel")
    assert r.instructions is None


def test_modo_anulavel_nao_apaga_texto_que_e_a_palavra_null(cfg):
    """Sem sentinela: se o modelo escrever a string "null" ela NAO vira ausencia (o tipo ja permite null real)."""
    conteudo = json.dumps({"receita_encontrada": True, "instructions": "null"})
    r = _extrair_com(_LlamaFalso(conteudo=conteudo), cfg, modo_instructions="anulavel")
    assert r.instructions == "null"


# --- limpeza: so existem os modos que a medicao sustenta ---

def test_so_existem_os_modos_none_e_anulavel():
    from worker.modelo_local import MODOS_INSTRUCTIONS
    assert set(MODOS_INSTRUCTIONS) == {None, "anulavel"}
    for morto in ("nao_vazio", "vazio_permitido"):
        with pytest.raises(ValueError):
            ClienteLocal(llama=_LlamaFalso(), modo_instructions=morto)


# --- o que a medicao mediu e o que embarca: o padrao do cliente ---

def test_o_padrao_do_cliente_e_a_configuracao_que_a_medicao_mediu(cfg):
    """raw_text obrigatorio (sem isso o modelo o omitia em 28 de 30) e instructions obrigatorio e
    anulavel. A bateria `llm` constroi o cliente SEM passar estas opcoes: se o padrao mudar, muda a medicao."""
    llama = _LlamaFalso()
    extracao.extrair(texto="dois ovos", imagens=None, legenda=None, cfg=cfg, etiquetas=ETIQUETAS,
                     cliente=ClienteLocal(llama=llama))
    schema = _schema_enviado(llama)
    assert "raw_text" in schema["$defs"]["IngredienteExtraido"]["required"]
    assert "instructions" in schema["required"]


# --- M3: quem decide se ha fonte e extrair(), pelo conteudo, nao o adaptador pelo marcador ---

@pytest.mark.parametrize("legenda", ["   ", ".", "🔥🔥", "\u200b", "\n\t", "#️⃣ ... !!!"])
def test_legenda_sem_conteudo_com_imagens_nao_ha_de_onde_extrair(cfg, tmp_path, legenda):
    """Legenda so de emoji e comum no Instagram. O modelo nao pode ser chamado com fonte vazia."""
    llama = _LlamaFalso()
    r, _ = _extrair(llama, cfg, imagens=[_png(tmp_path, i) for i in range(2)], legenda=legenda)
    assert llama.chamadas == []
    assert r.receita_encontrada is False and r.ingredients == []
    assert r.imagens_ignoradas == 2


@pytest.mark.parametrize("texto", ["   ", ".", "🔥", "\u200b"])
def test_transcricao_sem_conteudo_com_imagens_nao_ha_de_onde_extrair(cfg, tmp_path, texto):
    llama = _LlamaFalso()
    r, _ = _extrair(llama, cfg, imagens=[_png(tmp_path, 1)], texto=texto)
    assert llama.chamadas == [] and r.receita_encontrada is False and r.imagens_ignoradas == 1


def test_legenda_so_de_emoji_sem_imagens_tambem_nao_chama_o_modelo_local(cfg):
    llama = _LlamaFalso()
    r, _ = _extrair(llama, cfg, legenda="🔥🔥")
    assert llama.chamadas == [] and r.receita_encontrada is False


def test_transcricao_vazia_mas_legenda_com_conteudo_extrai_da_legenda(cfg, tmp_path):
    llama = _LlamaFalso()
    _extrair(llama, cfg, imagens=[_png(tmp_path, 1)], texto="  ", legenda="🔥 200g de frango 🔥")
    assert len(llama.chamadas) == 1


def test_o_que_a_decisao_de_fonte_usa_e_o_conteudo_nao_a_forma(cfg, tmp_path):
    """Letra com acento, digito: tem conteudo. So pontuacao, emoji e espaco nao tem."""
    for legenda in ("2 ovos", "açúcar", "ª"):
        llama = _LlamaFalso()
        _extrair(llama, cfg, imagens=[_png(tmp_path, 1)], legenda=legenda)
        assert len(llama.chamadas) == 1, legenda


def test_cliente_que_le_imagem_continua_sendo_chamado_so_com_imagens(cfg, tmp_path):
    """A regra de 'sem fonte de texto' e do cliente que nao le imagem; o da Anthropic le."""
    from types import SimpleNamespace
    chamadas = []
    r = ReceitaExtraida(receita_encontrada=True)
    cliente = SimpleNamespace(messages=SimpleNamespace(
        parse=lambda **kw: chamadas.append(kw) or SimpleNamespace(parsed_output=r)))
    extracao.extrair(texto=None, imagens=[_png(tmp_path, 1)], legenda="🔥", cfg=cfg,
                     etiquetas=ETIQUETAS, cliente=cliente)
    assert len(chamadas) == 1


# --- o campo privado nao viaja em serializacao: quebrar barulhento, nao perder calado ---

def test_imagens_ignoradas_nao_entra_no_dump_e_sobrevive_a_copia(cfg, tmp_path):
    r, _ = _extrair(_LlamaFalso(), cfg, imagens=[_png(tmp_path, 1)], legenda="200g de frango")
    assert r.imagens_ignoradas == 1
    assert "imagens_ignoradas" not in r.model_dump() and "_imagens_ignoradas" not in r.model_dump()
    assert "imagens_ignoradas" not in r.model_dump_json()
    assert r.model_copy().imagens_ignoradas == 1
    # Quem reconstroi a receita a partir do dump perde o campo: e por isso que ele e lido explicitamente.
    assert ReceitaExtraida(**r.model_dump()).imagens_ignoradas == 0


# --- M2: raw_text obrigatorio mas anulavel (o mesmo argumento do B1, no campo de auditoria) ---

def test_raw_text_e_obrigatorio_mas_aceita_null_para_o_modelo_poder_dizer_que_nao_tem_citacao(cfg):
    llama = _LlamaFalso()
    _extrair_com(llama, cfg)
    ingrediente = _schema_enviado(llama)["$defs"]["IngredienteExtraido"]
    assert "raw_text" in ingrediente["required"]
    assert ingrediente["properties"]["raw_text"] == {
        "anyOf": [{"type": "string"}, {"type": "null"}], "title": "Raw Text"}


def test_raw_text_null_do_modelo_chega_como_none_e_nao_vira_texto(cfg):
    conteudo = json.dumps({"receita_encontrada": True, "ingredients": [
        {"canonical_name": "ovo", "raw_text": None, "quantity": None}]})
    r = _extrair_com(_LlamaFalso(conteudo=conteudo), cfg)
    assert r.ingredients[0].raw_text is None


# --- Q3: o portao de extrair decide por conteudo para QUALQUER cliente ---

@pytest.mark.parametrize("campos", [{"legenda": "."}, {"texto": "🔥"}, {"legenda": "  ", "texto": "\u200b"}])
def test_fonte_sem_conteudo_e_sem_imagens_nao_chama_cliente_nenhum(cfg, campos):
    from types import SimpleNamespace
    chamadas = []
    cliente = SimpleNamespace(messages=SimpleNamespace(parse=lambda **kw: chamadas.append(kw)))  # estilo Anthropic
    r = extracao.extrair(**{"texto": None, "legenda": None, **campos}, imagens=None, cfg=cfg,
                         etiquetas=ETIQUETAS, cliente=cliente)
    assert chamadas == [] and r.receita_encontrada is False and r.imagens_ignoradas == 0
    llama = _LlamaFalso()
    _extrair(llama, cfg, **campos)
    assert llama.chamadas == []
