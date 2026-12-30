"""O laço: o circuito de uma linha da fila, as tentativas, a limpeza e o comando.

O que é falso aqui são só as três etapas que não cabem num teste: o `yt-dlp`, o Whisper e o
modelo de 4B. Tudo o mais é de verdade — o banco é o Postgres local, e a extração chamada é
a `extracao.extrair`, com um cliente de LLM falso no lugar do modelo, de modo que o filtro de
etiquetas, o guarda da evidência e a contagem de imagens não lidas rodam como em produção.

Dois fakes precisam poder falhar, e é por isso que não são mocks vazios:
- `baixar` escreve arquivo DE VERDADE sob `cfg.dir_trabalho`. Sem isso, "o diretório está
  vazio" não distingue "o `finally` apagou" de "nunca houve nada ali", e os dois testes de
  artefato passariam com o `try/finally` inteiro deletado.
- `cfg` destes testes vem da fixture, com `dir_trabalho=tmp_path`. Uma constante de módulo
  apontaria para `~/.cache` e o teste olharia o diretório errado.
"""
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace

import pydantic
import pytest

from conftest import linha_de, linha_recipes, nomes_dos_ingredientes
from worker import config, db, extracao, gravacao, midia, pipeline, transcricao
from worker.config import Config
from worker.extracao import IngredienteExtraido, ReceitaExtraida

URL = "https://www.tiktok.com/@c/video/1"
OUTRA_URL = "https://www.tiktok.com/@c/video/2"
# A fonte do caminho feliz. O guarda da evidência compara o `raw_text` com ela, então os
# valores da receita falsa abaixo têm de estar escritos aqui — como numa transcrição real.
FONTE = "bate os ovos e põe 200 g de queijo ralado. leva à frigideira até dourar."
LEGENDA = "omelete rápida de queijo"
ETIQUETAS_DO_SEED = ["almoço", "café da manhã", "comfort", "janta", "lanche", "rápida", "saudável"]


# --- os valores que os fakes devolvem ---

def resultado(texto=FONTE, idioma="pt", probabilidade=0.99):
    return transcricao.Resultado(texto, idioma, probabilidade)


@dataclass
class _Video:
    legenda: str | None = LEGENDA


@dataclass
class _Slideshow:
    quantidade: int
    legenda: str | None = LEGENDA


def video_de(*, legenda=LEGENDA):
    return _Video(legenda)


def slideshow_de(quantidade, *, legenda=LEGENDA):
    return _Slideshow(quantidade, legenda)


def receita_padrao():
    return ReceitaExtraida(
        receita_encontrada=True,
        title="Omelete de queijo",
        instructions="Bata os ovos e leve à frigideira.",
        ingredients=[
            IngredienteExtraido(canonical_name="ovos"),
            IngredienteExtraido(canonical_name="queijo", quantity=200, unit="g",
                                raw_text="200 g de queijo"),
        ],
        tags=["almoço"],
    )


def erro_de_schema():
    """Um `ValidationError` de verdade, do mesmo jeito que o adaptador local o levanta:
    `servings: int | None` contra uma resposta "4 a 6" (achado M12 da revisão da Task 4)."""
    try:
        ReceitaExtraida.model_validate({"receita_encontrada": True, "servings": "4 a 6"})
    except pydantic.ValidationError as e:
        return e
    raise AssertionError("o schema aceitou '4 a 6' — este teste perdeu o sentido")


def erro_de_cobranca():
    """O 400 de saldo insuficiente, como a API o devolve. Duck-typing do `status_code`
    para não depender da hierarquia de exceções do SDK."""
    erro = RuntimeError("Your credit balance is too low to access the Anthropic API")
    erro.status_code = 400
    return erro


# --- os fakes ---

class _ClienteFalso:
    """A superfície que `extracao.extrair` usa de um cliente: `messages.parse`."""

    def __init__(self, resposta, *, le_imagens=True):
        self._resposta = resposta
        self.le_imagens = le_imagens
        self.chamadas = 0
        self.pedido = None
        self.messages = self

    def parse(self, **kwargs):
        self.chamadas += 1
        self.pedido = kwargs
        imagens = sum(1 for b in kwargs["messages"][0]["content"] if b["type"] == "image")
        # O adaptador local conta as imagens que jogou fora; o cliente da Anthropic as lê.
        return SimpleNamespace(parsed_output=self._resposta.model_copy(deep=True),
                               imagens_ignoradas=0 if self.le_imagens else imagens)


class EtapasFalsas:
    """As três etapas caras e o registro do que chegou em cada uma.

    `midia`, `transcricao` e `extracao` guardam o que devolver — ou a exceção a levantar.
    """

    def __init__(self):
        self.midia = video_de()
        self.transcricao = resultado()
        self.extracao = receita_padrao()
        self.le_imagens = True
        self.baixou = False
        self.transcreveu = False
        self.extraiu = False
        self.extraiu_com_imagens = 0
        self.texto_enviado = None
        self.legenda_enviada = None
        self.idioma_enviado = None
        self.etiquetas_enviadas = None
        self.artefatos = []
        self.artefatos_existiam = False
        self.cliente = None

    # -- yt-dlp
    def baixar(self, url, destino, cfg):
        self.baixou = True
        if isinstance(self.midia, BaseException):
            raise self.midia
        if isinstance(self.midia, _Slideshow):
            self.artefatos = [destino / f"{i}.jpg" for i in range(self.midia.quantidade)]
            for caminho in self.artefatos:
                caminho.write_bytes(b"\xff\xd8arquivo de verdade")
            self.artefatos_existiam = all(c.exists() for c in self.artefatos)
            return midia.Slideshow(list(self.artefatos), self.midia.legenda)
        audio = destino / "audio.wav"
        audio.write_bytes(b"RIFFarquivo de verdade")
        self.artefatos = [audio]
        self.artefatos_existiam = audio.exists()
        return midia.Video(audio, self.midia.legenda, 42.0)

    # -- Whisper
    def transcrever(self, caminho_audio):
        self.transcreveu = True
        if isinstance(self.transcricao, BaseException):
            raise self.transcricao
        return self.transcricao

    # -- o LLM (a extração de verdade, com o modelo falso)
    def extrair(self, **kwargs):
        self.extraiu = True
        self.texto_enviado = kwargs["texto"]
        self.legenda_enviada = kwargs["legenda"]
        self.idioma_enviado = kwargs["idioma"]
        self.etiquetas_enviadas = list(kwargs["etiquetas"])
        self.extraiu_com_imagens = len(kwargs["imagens"] or [])
        if isinstance(self.extracao, BaseException):
            raise self.extracao
        self.cliente = _ClienteFalso(self.extracao, le_imagens=self.le_imagens)
        return extracao.extrair(**{**kwargs, "cliente": self.cliente})

    @property
    def chamou_llm(self):
        """O modelo em si, não a etapa: `extrair` pode ser chamada e devolver vazio sem
        chegar ao modelo (carrossel sem legenda com modelo só de texto)."""
        return self.cliente is not None and self.cliente.chamadas > 0


@pytest.fixture
def cfg(tmp_path):
    """`dir_trabalho` é o `tmp_path` do teste: é o que faz a asserção de artefato olhar o
    diretório onde o worker de fato escreve."""
    return Config(supabase_url="http://127.0.0.1:54321", service_role_key="irrelevante",
                  dir_trabalho=tmp_path)


@pytest.fixture
def etapas_falsas(monkeypatch):
    """Substitui as etapas padrão do módulo: assim nenhum teste alcança a rede por esquecer
    de passar o fake."""
    etapas = EtapasFalsas()
    monkeypatch.setattr(pipeline, "ETAPAS_PADRAO", pipeline.Etapas(
        baixar=etapas.baixar, transcrever=etapas.transcrever, extrair=etapas.extrair))
    return etapas


# --- o circuito de uma linha ---

def test_circuito_completo_de_um_video(cli, fila, cfg, etapas_falsas):
    fila(URL)
    processadas, falhadas = pipeline.drenar_uma_vez(cli, cfg)
    assert (processadas, falhadas) == (1, 0)
    assert linha_de(cli, _id_da_fila(cli, URL))["status"] == "done"
    r = linha_recipes(cli, URL)
    assert r["title"] == "Omelete de queijo" and r["status"] == "complete"
    assert r["raw_transcript"] == FONTE and r["caption"] == LEGENDA
    assert nomes_dos_ingredientes(cli, r["id"]) == ["ovos", "queijo"]


def test_slideshow_vai_pelo_ramo_das_imagens(cli, fila, cfg, etapas_falsas):
    """Carrossel não tem áudio: transcrever um slideshow é pedir ao Whisper um arquivo que
    não existe."""
    etapas_falsas.midia = slideshow_de(3)
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    assert etapas_falsas.transcreveu is False
    assert etapas_falsas.extraiu_com_imagens == 3


def test_transcricao_inutil_sem_legenda_nao_chama_o_llm(cli, fila, cfg, etapas_falsas):
    etapas_falsas.transcricao = resultado(texto="♪♪♪", idioma="pt")
    etapas_falsas.midia = video_de(legenda=None)
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    assert etapas_falsas.extraiu is False and etapas_falsas.chamou_llm is False
    r = linha_recipes(cli, URL)
    assert r["status"] == "incomplete" and r["source_url"] == URL
    assert linha_de(cli, _id_da_fila(cli, URL))["status"] == "done"


def test_transcricao_inutil_guarda_a_transcricao_para_ela_ver(cli, fila, cfg, etapas_falsas):
    """A tela só oferece colar a legenda depois de mostrar o que saiu do áudio. Jogar a
    transcrição ruim fora deixaria a dona sem saber por que a receita veio vazia."""
    etapas_falsas.transcricao = resultado(texto="♪♪♪", idioma="pt")
    etapas_falsas.midia = video_de(legenda=None)
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    assert linha_recipes(cli, URL)["raw_transcript"] == "♪♪♪"


def test_transcricao_inutil_com_legenda_extrai_da_legenda(cli, fila, cfg, etapas_falsas):
    """Vídeo em espanhol ou só com música ainda pode trazer a receita escrita na legenda.
    Descartar a legenda junto com o áudio joga fora a única fonte que restou (spec 5.3)."""
    etapas_falsas.transcricao = resultado(texto="♪♪♪", idioma="pt")
    etapas_falsas.midia = video_de(legenda="200g de frango, 1 xicara de arroz")
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    assert etapas_falsas.chamou_llm is True
    assert etapas_falsas.texto_enviado is None          # a transcrição ruim não vai junto
    assert "200g de frango" in etapas_falsas.legenda_enviada


def test_audio_estrangeiro_nao_vira_portugues_plausivel(cli, fila, cfg, etapas_falsas):
    """`transcricao.util` reprova o que não é português; o laço tem de obedecer, senão a
    receita nasce traduzida por chute."""
    etapas_falsas.transcricao = resultado(texto="pon media taza de arroz", idioma="es")
    etapas_falsas.midia = video_de(legenda="200g de frango")
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    assert etapas_falsas.texto_enviado is None


# --- as tentativas ---

def test_falha_permanente_cria_a_receita_para_ela_colar(cli, fila, cfg, etapas_falsas):
    etapas_falsas.midia = midia.FalhaDownload("perfil privado", permanente=True)
    fila(URL)
    # A contagem é a única resposta que uma passada avulsa dá: com ela quebrada, 88 links
    # todos falhados imprimiriam "88 processada(s), 0 falhada(s)".
    assert pipeline.drenar_uma_vez(cli, cfg) == (0, 1)
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "failed" and linha["error"] == "perfil privado"
    assert linha["attempts"] == 0          # falha permanente não gasta tentativa
    assert linha_recipes(cli, URL)["status"] == "failed"


def test_falha_transitoria_volta_para_a_fila_ate_o_teto(cli, fila, cfg, etapas_falsas):
    etapas_falsas.midia = midia.FalhaDownload("timeout", permanente=False)
    fila(URL)
    for _ in range(3):
        pipeline.drenar_uma_vez(cli, cfg)
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["attempts"] == 3 and linha["status"] == "failed"


def test_falha_transitoria_gasta_uma_tentativa_por_passada(cli, fila, cfg, etapas_falsas):
    """Uma passada toca cada linha no máximo uma vez. Sem isso a linha devolvida para
    `pending` seria reivindicada de novo na mesma passada e as três tentativas iriam embora
    num `drenar_uma_vez` só."""
    etapas_falsas.midia = midia.FalhaDownload("timeout", permanente=False)
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["attempts"] == 1 and linha["status"] == "pending"


def test_teto_esgotado_tambem_cria_a_receita_para_ela_colar(cli, fila, cfg, etapas_falsas):
    """Linha que morreu de tanto tentar precisa da mesma porta de saída da que morreu de
    uma vez: a receita existe para a dona colar a transcrição à mão."""
    etapas_falsas.midia = midia.FalhaDownload("timeout", permanente=False)
    fila(URL)
    for _ in range(3):
        pipeline.drenar_uma_vez(cli, cfg)
    assert linha_recipes(cli, URL)["status"] == "failed"


def test_erro_de_schema_fecha_na_primeira_passada(cli, fila, cfg, etapas_falsas):
    """`servings: int | None` contra "4 a 6" dá o mesmo erro toda vez: tentar de novo é
    jogar fora download e CPU (achado M12)."""
    etapas_falsas.extracao = erro_de_schema()
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "failed" and linha["attempts"] == 0


def test_erro_de_runtime_volta_para_a_fila(cli, fila, cfg, etapas_falsas):
    """O outro lado da classificação: rede, I/O e runtime do modelo melhoram na segunda."""
    etapas_falsas.extracao = RuntimeError("extração falhou")
    fila(URL)
    # Conta como FALHADA, não como processada: 88 links caindo por rede fora imprimiriam
    # "88 processada(s), 0 falhada(s)" — o número que diz que deu tudo certo quando nada deu.
    assert pipeline.drenar_uma_vez(cli, cfg) == (0, 1)
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "pending" and linha["attempts"] == 1


def test_erro_de_cobranca_nao_gasta_as_tres_tentativas(cli, fila, cfg, etapas_falsas):
    """Saldo insuficiente e credencial inválida nunca melhoram na segunda tentativa; cair no
    ramo transitório custaria três downloads e três transcrições por link."""
    etapas_falsas.extracao = erro_de_cobranca()
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "failed" and linha["attempts"] == 0


def test_falha_ao_gravar_devolve_a_linha_em_vez_de_prende_la(cli, fila, cfg, etapas_falsas,
                                                            monkeypatch):
    """Explosão no meio da gravação não pode deixar a linha `processing`: esse estado não é
    reivindicável e a tela só devolve para `pending` o que está `failed` — a linha ficaria
    presa para sempre. A reextração é idempotente, então voltar para a fila é seguro."""
    monkeypatch.setattr(gravacao, "gravar",
                        lambda *a, **k: (_ for _ in ()).throw(RuntimeError("banco caiu")))
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "pending" and linha["attempts"] == 1


# --- os artefatos ---

def test_artefatos_sao_apagados_no_fim(cli, fila, cfg, etapas_falsas, tmp_path):
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    assert etapas_falsas.artefatos_existiam is True   # havia o que apagar
    assert [c for c in etapas_falsas.artefatos if c.exists()] == []
    assert list(tmp_path.iterdir()) == []


def test_artefatos_sao_apagados_tambem_quando_falha(cli, fila, cfg, etapas_falsas, tmp_path):
    etapas_falsas.extracao = RuntimeError("extração falhou")
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    assert etapas_falsas.artefatos_existiam is True
    assert [c for c in etapas_falsas.artefatos if c.exists()] == []
    assert list(tmp_path.iterdir()) == []


# --- linha presa em `processing` ---

def _plantar_processando(cli, url, *, attempts=2):
    """Uma linha como a passada que morreu no meio a deixou."""
    return cli.table("import_queue").insert(
        {"url": url, "source": "tiktok", "status": "processing", "attempts": attempts}
    ).execute().data[0]["id"]


def test_varredura_devolve_a_linha_presa_em_processing(cli, cfg, etapas_falsas):
    """`processing` é pior que `failed`: a tela mostra "processando" sem erro e sem botão
    (`retentar` é `.eq("status","failed")`), então ninguém move essa linha nunca mais. Com um
    worker só, toda linha em `processing` é de uma passada que já morreu."""
    item_id = _plantar_processando(cli, URL, attempts=2)
    assert pipeline.drenar_uma_vez(cli, cfg) == (1, 0)
    linha = linha_de(cli, item_id)
    assert linha["status"] == "done"
    assert linha["attempts"] == 2          # a tentativa aconteceu; a varredura não a zera


def test_varredura_devolve_a_receita_colada_presa_em_processing(cli, cfg, etapas_falsas):
    from conftest import AGORA, _iso
    rid = cli.table("recipes").insert({
        "source_url": URL, "title": "Receita", "status": "processing",
        "raw_transcript": "bate os ovos", "transcript_pasted_at": _iso(AGORA),
    }).execute().data[0]["id"]
    pipeline.drenar_uma_vez(cli, cfg)
    from conftest import recipe
    assert recipe(cli, rid)["status"] != "processing"


def test_varredura_nao_mexe_em_receita_sem_transcricao_colada(cli, cfg, etapas_falsas):
    """Receita `processing` sem transcrição colada não é desta fila. Voltá-la para `pending`
    diria "na fila de extração" sem haver fila nenhuma esperando por ela."""
    rid = cli.table("recipes").insert(
        {"source_url": URL, "title": "Receita", "status": "processing"}
    ).execute().data[0]["id"]
    pipeline.drenar_uma_vez(cli, cfg)
    from conftest import recipe
    assert recipe(cli, rid)["status"] == "processing"


def test_mkdir_que_falha_nao_prende_a_linha(cli, fila, tmp_path, etapas_falsas):
    """Disco cheio, ou `dir_trabalho` não gravável sob systemd, levanta no `mkdir` — depois
    de a linha já estar `processing`. Fora do `try`, isso abortava a passada e prendia a
    linha; cada execução seguinte prenderia mais uma."""
    arquivo = tmp_path / "isto-e-um-arquivo"
    arquivo.write_text("não sou diretório")
    cfg_ruim = Config(supabase_url="x", service_role_key="y", dir_trabalho=arquivo)
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg_ruim)
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "pending" and linha["attempts"] == 1


def test_ctrl_c_devolve_a_linha_sem_gastar_tentativa(cli, fila, cfg, etapas_falsas):
    """Ela vai interromper uma passada de horas pelo menos uma vez. A linha volta para a
    fila na hora — não na varredura da passada seguinte — e a interrupção não é tentativa."""
    etapas_falsas.midia = KeyboardInterrupt()
    fila(URL)
    with pytest.raises(KeyboardInterrupt):
        pipeline.drenar_uma_vez(cli, cfg)
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "pending" and linha["attempts"] == 0


def test_falha_na_propria_escrita_de_fechamento_e_consertada_na_passada_seguinte(
        cli, fila, cfg, etapas_falsas, monkeypatch):
    """A quarta porta: se `db.falhar` for quem explode, nem o `except` de `processar_link`
    fecha a linha. Nenhum teste de gravação pega isso, porque a gravação não está nesse
    caminho. Duas coisas têm de valer: a passada **não morre** (a segunda linha é processada
    mesmo assim) e a varredura da passada seguinte conserta as presas."""
    etapas_falsas.midia = midia.FalhaDownload("perfil privado", permanente=True)
    falhar_de_verdade = db.falhar
    monkeypatch.setattr(db, "falhar",
                        lambda *a, **k: (_ for _ in ()).throw(RuntimeError("banco caiu")))
    fila(URL, criada_em="2026-01-01")
    fila(OUTRA_URL, criada_em="2026-01-02")
    assert pipeline.drenar_uma_vez(cli, cfg) == (0, 2)   # as DUAS linhas foram tentadas
    assert linha_de(cli, _id_da_fila(cli, URL))["status"] == "processing"
    assert linha_de(cli, _id_da_fila(cli, OUTRA_URL))["status"] == "processing"
    # NUNCA `monkeypatch.undo()` aqui: a fixture `etapas_falsas` usa a MESMA instância de
    # monkeypatch, então `undo()` devolveria as etapas de verdade e a segunda passada rodaria
    # o yt-dlp contra o TikTok (acontecido, e é como este comentário nasceu).
    monkeypatch.setattr(db, "falhar", falhar_de_verdade)
    pipeline.drenar_uma_vez(cli, cfg)
    assert linha_de(cli, _id_da_fila(cli, URL))["status"] == "failed"


def test_linha_envenenada_nao_entope_a_fila(cli, fila, cfg, etapas_falsas, monkeypatch,
                                           caplog):
    """Um erro não previsto que só UMA linha dispara não pode matar a passada: a varredura a
    devolveria para `pending`, a reivindicação a pegaria de novo por ser a mais antiga, e ela
    mataria toda passada futura no mesmo ponto — as outras 87 nunca mais processadas. Por isso
    ela é marcada `failed` (devolvê-la para `pending` repetiria o erro para sempre) e a
    passada segue."""
    processar_de_verdade = pipeline.processar_link
    envenenada = []

    def processar(cli_, item, cfg_, **kw):
        # Qualquer erro que escape de `processar_link` — na prática, a escrita de fechamento
        # ou um defeito nosso disparado por aquela linha. Aqui injetado direto, para o teste
        # falar da regra do laço e não de qual escrita por dentro explodiu.
        if not envenenada:
            envenenada.append(item.id)
            raise RuntimeError("defeito que só esta linha dispara")
        return processar_de_verdade(cli_, item, cfg_, **kw)

    monkeypatch.setattr(pipeline, "processar_link", processar)
    fila(URL, criada_em="2026-01-01")
    fila(OUTRA_URL, criada_em="2026-01-02")
    with caplog.at_level(logging.DEBUG, logger="worker"):
        assert pipeline.drenar_uma_vez(cli, cfg) == (1, 1)
    assert linha_de(cli, envenenada[0])["status"] == "failed"
    assert linha_de(cli, _id_da_fila(cli, OUTRA_URL))["status"] == "done"
    # Nível ERROR e traceback: é o que separa "defeito de programação" de "mais uma receita
    # falhada". Em `debug` isto não apareceria nem no terminal nem no journalctl.
    assert _erros_com_traceback(caplog)


def test_linha_envenenada_na_fila_das_coladas_nao_entope(cli, receita_curada, cfg,
                                                        etapas_falsas, monkeypatch, caplog):
    """O mesmo guarda da fila dos links, na fila das coladas — e aqui o laço é pior: esta fila
    não tem `vistos`, então uma receita que voltasse a ser reivindicável repetiria para sempre.

    O traceback faz parte da regra: é o que faz um defeito de programação aparecer no terminal
    e no `journalctl` em vez de virar em silêncio "mais uma receita falhada"."""
    from conftest import AGORA, recipe
    primeira = receita_curada(source_url=URL, status="pending", raw_transcript="bate os ovos",
                              transcript_pasted_at=AGORA)
    segunda = receita_curada(source_url=OUTRA_URL, status="pending",
                             raw_transcript="bate os ovos", transcript_pasted_at=AGORA)
    real = pipeline.processar_transcricao_colada
    envenenada = []

    def processar(cli_, receita, cfg_, **kw):
        if not envenenada:
            envenenada.append(receita["id"])
            raise RuntimeError("defeito que só esta receita dispara")
        return real(cli_, receita, cfg_, **kw)

    monkeypatch.setattr(pipeline, "processar_transcricao_colada", processar)
    with caplog.at_level(logging.DEBUG, logger="worker"):
        assert pipeline.drenar_uma_vez(cli, cfg) == (1, 1)
    outra = segunda if envenenada[0] == primeira else primeira
    assert recipe(cli, envenenada[0])["status"] == "failed"
    assert recipe(cli, outra)["status"] == "complete"
    assert _erros_com_traceback(caplog), "o erro não previsto tem de sair como ERROR com traceback"


def test_a_passada_nao_toca_a_mesma_receita_colada_duas_vezes(cli, receita_curada, cfg,
                                                              etapas_falsas, monkeypatch):
    """Regra 1 do módulo na fila das coladas: uma passada toca cada receita no máximo uma vez.

    A regra existe para as duas filas e até agora só a dos links a cumpria estruturalmente. O
    que segurava esta era um invariante de OUTRO módulo — nenhum desfecho de `gravacao` devolve
    a receita a um estado reivindicável —, e invariante de outro módulo não é proteção: é uma
    aposta. Com `vistos` o laço fica incapaz de tocar a mesma receita duas vezes, aconteça o que
    acontecer com o status.

    **O teto de três existe para este teste poder MORRER.** O defeito que a regra impede é
    laço infinito, e laço infinito não falha: trava — e teste que trava não aparece como
    vermelho (foi o que me custou o erro do S3). O fake devolve a receita a `pending` três
    vezes e então para, então sem `vistos` o teste falha em `tocadas == [rid]` com a lista
    cheia, rápido e legível, em vez de pendurar a suíte."""
    from conftest import AGORA
    real = pipeline.processar_transcricao_colada
    tocadas = []

    def processar(cli_, receita, cfg_, **kw):
        tocadas.append(receita["id"])
        estado = real(cli_, receita, cfg_, **kw)
        if len(tocadas) <= 3:
            # Simula o ramo `pending` futuro em `gravacao._recalcular_status`, que é a mudança
            # inocente que hoje faria a passada girar para sempre numa receita só.
            cli.table("recipes").update({"status": "pending"}).eq("id", receita["id"]).execute()
        return estado

    monkeypatch.setattr(pipeline, "processar_transcricao_colada", processar)
    rid = receita_curada(status="pending", raw_transcript="bate os ovos",
                         transcript_pasted_at=AGORA)
    assert pipeline.drenar_uma_vez(cli, cfg) == (1, 0)
    assert tocadas == [rid], "a passada reivindicou a mesma receita colada mais de uma vez"


# --- a segunda fila, e a fila vazia ---

def test_transcricao_colada_e_extraida_sem_baixar_nada(cli, receita_curada, cfg, etapas_falsas):
    from conftest import AGORA
    receita_curada(status="pending", raw_transcript="bate os ovos", transcript_pasted_at=AGORA)
    processadas, falhadas = pipeline.drenar_uma_vez(cli, cfg)
    assert (processadas, falhadas) == (1, 0)
    assert etapas_falsas.baixou is False and etapas_falsas.chamou_llm is True
    assert etapas_falsas.texto_enviado == "bate os ovos"


@pytest.mark.parametrize("etapa_que_falha", ["extracao", "gravacao"])
def test_transcricao_colada_que_falha_sai_de_processing(cli, receita_curada, cfg, etapas_falsas,
                                                        monkeypatch, etapa_que_falha):
    """Receita presa em `processing` não é reivindicável de novo: ela nunca mais seria
    processada e a tela mostraria um estado que não anda. Vale para as duas pontas — a
    extração e a gravação."""
    from conftest import AGORA
    receita_curada(status="pending", raw_transcript="bate os ovos", transcript_pasted_at=AGORA)
    if etapa_que_falha == "extracao":
        etapas_falsas.extracao = RuntimeError("extração falhou")
    else:
        monkeypatch.setattr(gravacao, "gravar",
                            lambda *a, **k: (_ for _ in ()).throw(RuntimeError("banco caiu")))
    pipeline.drenar_uma_vez(cli, cfg)
    assert linha_recipes(cli, "https://tiktok.com/@c/video/1")["status"] != "processing"


def test_colar_de_novo_durante_a_extracao_nao_perde_o_texto(cli, receita_curada, cfg,
                                                           etapas_falsas, monkeypatch):
    """A costura que nenhuma revisão por tarefa via: o app é o SEGUNDO escritor desta linha.

    `colarTranscricao` escreve `status: "pending"` sem guarda, e a escrita de fechamento
    recalculava `status` sempre. Colando durante a extração daquela receita, o worker terminava
    o texto velho e sobrescrevia o `pending` dela: o texto novo ficava salvo, o status virava
    `complete`/`incomplete`, e **nenhuma passada pegava aquilo nunca mais**. A tela não mostra
    `raw_transcript`, então ela veria a receita magra de antes e concluiria que colar não
    adiantou. Este teste é o caminho inteiro, contra o Postgres: a passada da colagem e a
    seguinte."""
    from conftest import AGORA, recipe
    rid = receita_curada(status="pending", raw_transcript="texto velho",
                         transcript_pasted_at=AGORA)
    real = etapas_falsas.extrair

    def extrair_e_ela_cola(**kw):
        if "NOVO" not in (kw["texto"] or ""):
            # o UPDATE de `colarTranscricao`, no meio da extração
            cli.table("recipes").update({"raw_transcript": "texto NOVO", "status": "pending"}) \
                .eq("id", rid).execute()
        return real(**kw)

    monkeypatch.setattr(pipeline, "ETAPAS_PADRAO", pipeline.Etapas(
        baixar=etapas_falsas.baixar, transcrever=etapas_falsas.transcrever,
        extrair=extrair_e_ela_cola))
    assert pipeline.drenar_uma_vez(cli, cfg) == (1, 0)
    assert recipe(cli, rid)["status"] == "pending", "a passada engoliu o pedido dela"
    # e a passada SEGUINTE extrai o texto que ela colou — que é o que ela pediu ao colar
    assert pipeline.drenar_uma_vez(cli, cfg) == (1, 0)
    assert etapas_falsas.texto_enviado == "texto NOVO"
    assert recipe(cli, rid)["status"] == "complete"


def test_a_falha_da_colada_numa_receita_com_ingrediente_so_aparece_no_log(cli, receita_curada,
                                                                         cfg, etapas_falsas,
                                                                         caplog):
    """O irmão do segundo escritor, e é outro bicho: aqui ninguém sobrescreve intenção de
    ninguém. `registrar_falha` marca `failed` só quando não há ingrediente a perder de vista
    (ruling 17), então numa receita que já tem ingrediente o status volta a refleti-los e a tela
    não diz nada — a de importar não mostra receita, a da receita não mostra erro. Guardar o
    motivo em tela precisa de coluna nova em `recipes`, que é decisão de produto. O que dá para
    garantir hoje é que o journal conte a história inteira, e é isto que este teste trava."""
    from conftest import AGORA, recipe
    rid = receita_curada(status="pending", ingredientes=[("frango", {"quantity": 1})],
                         instructions="Assa.", raw_transcript="bate os ovos",
                         transcript_pasted_at=AGORA)
    etapas_falsas.extracao = RuntimeError("extração falhou")
    with caplog.at_level(logging.WARNING, logger="worker"):
        assert pipeline.drenar_uma_vez(cli, cfg) == (0, 1)   # a passada conta como falhada
    assert recipe(cli, rid)["status"] == "complete"          # e a tela não vai dizer nada
    assert "a transcrição colada não virou receita" in caplog.text
    assert "a tela não mostra nada" in caplog.text


def test_ctrl_c_na_transcricao_colada_devolve_a_receita(cli, receita_curada, cfg,
                                                        etapas_falsas):
    """O `Ctrl-C` tem de devolver a linha nas DUAS filas. Sem isto a receita fica "sendo
    extraída" na tela até a varredura da passada seguinte — e é a fila em que ela acabou de
    agir, logo a que ela está olhando."""
    from conftest import AGORA, recipe
    rid = receita_curada(status="pending", raw_transcript="bate os ovos",
                         transcript_pasted_at=AGORA)
    etapas_falsas.extracao = KeyboardInterrupt()
    with pytest.raises(KeyboardInterrupt):
        pipeline.drenar_uma_vez(cli, cfg)
    linha = recipe(cli, rid)
    assert linha["status"] == "pending"
    assert linha["transcript_pasted_at"] is not None   # ainda reivindicável na próxima passada


def test_fila_vazia_nao_faz_nada_e_nao_quebra(cli, cfg):
    assert pipeline.drenar_uma_vez(cli, cfg) == (0, 0)


def test_as_duas_filas_sao_drenadas_na_mesma_passada(cli, fila, receita_curada, cfg, etapas_falsas):
    from conftest import AGORA
    fila(URL)
    receita_curada(source_url="https://www.tiktok.com/@c/video/9", status="pending",
                   raw_transcript="bate os ovos", transcript_pasted_at=AGORA)
    assert pipeline.drenar_uma_vez(cli, cfg) == (2, 0)


# --- os dois argumentos de `extrair` que o plano não montava ---

def test_etiquetas_vem_do_banco_e_sao_lidas_uma_vez_por_passada(cli, fila, cfg, etapas_falsas,
                                                                monkeypatch):
    """O conjunto é fechado e mora no banco: lista vazia ou fixa no código descartaria 100%
    das etiquetas (a dona filtra por "almoço" e não acha nada). E são 7 linhas que não mudam
    durante a passada — consultar por item é desperdício."""
    leituras = []
    real = pipeline.etiquetas_do_banco
    monkeypatch.setattr(pipeline, "etiquetas_do_banco",
                        lambda c: leituras.append(1) or real(c))
    fila(URL)
    fila("https://www.tiktok.com/@c/video/2")
    pipeline.drenar_uma_vez(cli, cfg)
    assert sorted(etapas_falsas.etiquetas_enviadas) == ETIQUETAS_DO_SEED
    assert len(leituras) == 1


def test_etiqueta_extraida_chega_na_receita(cli, fila, cfg, etapas_falsas):
    """A outra ponta do conjunto fechado: sem a leitura, `extrair` filtraria "almoço" fora
    e `recipe_tags` nasceria vazia."""
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    from conftest import etiquetas_de
    assert etiquetas_de(cli, linha_recipes(cli, URL)["id"]) == ["almoço"]


def test_idioma_detectado_chega_na_extracao(cli, fila, cfg, etapas_falsas):
    """Entra no pedido como "extraia nesse idioma, sem traduzir". `None` aqui é perder a
    instrução quando o Whisper já sabia a resposta."""
    etapas_falsas.transcricao = resultado(texto=FONTE, idioma="pt")
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    assert etapas_falsas.idioma_enviado == "pt"


# --- o que o guarda zerou, e o que o modelo dissera ---

FONTE_INVENTADA = "põe um leite de coco, uns duzentos ml, e mistura bem."


def receita_inventada():
    """As invenções medidas na Task 4b, contra `FONTE_INVENTADA`, uma por tipo de registro
    do guarda: a unidade que a fonte não diz ("litro"), o ingrediente inteiro que não está
    na fonte (o frango, que perde quantidade e unidade) e a porção que saiu do nada."""
    return ReceitaExtraida(
        receita_encontrada=True, title="Leite de coco", servings=4,
        instructions="Mistura tudo.",
        ingredients=[
            IngredienteExtraido(canonical_name="leite de coco", quantity=1,
                                unit="litro", raw_text="um leite de coco"),
            IngredienteExtraido(canonical_name="frango", quantity=500, unit="g",
                                raw_text="500 g de frango"),
        ],
        tags=[],
    )


def test_log_registra_o_que_o_guarda_zerou(cli, fila, cfg, etapas_falsas, caplog):
    """O limiar do guarda foi calibrado contra fonte sintética; este log é o único
    instrumento que vai dar a taxa real de null falso quando a fila de verdade rodar."""
    etapas_falsas.extracao = receita_inventada()
    etapas_falsas.transcricao = resultado(texto=FONTE_INVENTADA)
    fila(URL)
    with caplog.at_level(logging.INFO, logger="worker"):
        pipeline.drenar_uma_vez(cli, cfg)
    assert URL in caplog.text
    assert "quantidades zeradas: frango" in caplog.text
    assert "unidades zeradas: leite de coco" in caplog.text
    assert "porção zerada: sim" in caplog.text


def test_log_registra_numero_do_preparo_que_a_fonte_nao_diz(cli, fila, cfg, etapas_falsas,
                                                           caplog):
    """O instrumento que faltava: `instructions` é o único campo com número que não passa por
    checagem nenhuma e é o mais visível da tela (renderizado literal em `receita/[id]`). Sem
    esta linha não existe o dado para decidir se um dia vale um guarda ali — e com ela a
    decisão fica para depois da primeira carga, com medida na mão em vez de palpite."""
    receita = receita_inventada()
    receita.instructions = "Asse por 30 minutos a 180 graus."
    etapas_falsas.extracao = receita
    etapas_falsas.transcricao = resultado(texto=FONTE_INVENTADA)   # não diz 30 nem 180
    fila(URL)
    with caplog.at_level(logging.INFO, logger="worker"):
        pipeline.drenar_uma_vez(cli, cfg)
    assert "o modo de preparo traz número que a fonte não diz: 30, 180" in caplog.text
    # instrumento, não guarda: o texto foi gravado como veio
    assert linha_recipes(cli, URL)["instructions"] == "Asse por 30 minutos a 180 graus."


def test_log_traz_o_que_o_modelo_dissera_antes_do_guarda(cli, fila, cfg, etapas_falsas, caplog):
    """Medir a receita degradada achando que se mede o modelo foi o defeito que a Task 4c
    pegou: depois do guarda a quantidade é `None` e não explica null nenhum."""
    etapas_falsas.extracao = receita_inventada()
    etapas_falsas.transcricao = resultado(texto=FONTE_INVENTADA)
    fila(URL)
    with caplog.at_level(logging.INFO, logger="worker"):
        pipeline.drenar_uma_vez(cli, cfg)
    assert "unit=litro" in caplog.text          # a receita degradada diria unit=None
    assert "quantity=500.0" in caplog.text
    assert "servings=4" in caplog.text


def test_quantidade_zerada_nao_impede_complete(cli, fila, cfg, etapas_falsas):
    """Guarda funcionando é o caminho feliz: `complete` quer um ingrediente e um modo de
    preparo, não quantidade em toda linha (ruling F1 da Task 5)."""
    etapas_falsas.extracao = receita_inventada()
    etapas_falsas.transcricao = resultado(texto=FONTE_INVENTADA)
    fila(URL)
    pipeline.drenar_uma_vez(cli, cfg)
    r = linha_recipes(cli, URL)
    assert r["status"] == "complete" and r["servings"] is None
    from conftest import ingrediente
    assert ingrediente(cli, r["id"], "frango")["quantity"] is None


def test_imagens_nao_lidas_aparecem_no_log(cli, fila, cfg, etapas_falsas, caplog):
    """Carrossel lido por modelo só de texto vem magro, e ela precisa saber por quê."""
    etapas_falsas.midia = slideshow_de(3, legenda="200g de frango, 1 xicara de arroz")
    etapas_falsas.le_imagens = False
    fila(URL)
    with caplog.at_level(logging.INFO, logger="worker"):
        pipeline.drenar_uma_vez(cli, cfg)
    assert "imagens não lidas: 3" in caplog.text
    assert "3 imagens chegaram e o modelo não as leu" in caplog.text


# --- o comando ---

@pytest.fixture
def gguf_falso(tmp_path, monkeypatch):
    """Um `.gguf` que existe no disco e cujo carregamento é neutralizado.

    O carregamento de verdade é testado em
    `test_comando_recusa_gguf_corrompido_sem_tocar_na_fila`, com um peso inválido de verdade;
    aqui ele só não pode acontecer, porque estes testes falam de outra coisa."""
    from worker import modelo_local
    caminho = tmp_path / "modelo.gguf"
    caminho.write_bytes(b"gguf")
    monkeypatch.setattr(modelo_local.ClienteLocal, "carregar_modelo", lambda self: "modelo")
    return caminho


def test_comando_recusa_gguf_corrompido_sem_tocar_na_fila(cli, fila, cfg, tmp_path,
                                                          monkeypatch, capsys):
    """`verificar_backend` só vê que o arquivo EXISTE, e o `ClienteLocal` carrega
    preguiçosamente. Um `.gguf` truncado passava pela checagem e só explodia depois do
    primeiro download e da primeira transcrição — com um erro que `e_permanente` não
    reconhece, logo transitório, logo três tentativas por link. Aqui o peso inválido é de
    verdade: o llama.cpp o recusa com `ValueError` em ~2 s, sem abortar o processo."""
    from worker import __main__ as comando
    gguf = tmp_path / "truncado.gguf"
    gguf.write_bytes(b"GGUF" + b"\x00" * 64)
    chamadas = []
    monkeypatch.setattr(config, "carregar", lambda: _com_modelo(cfg, gguf))
    monkeypatch.setattr(pipeline, "drenar_uma_vez", lambda *a, **k: chamadas.append(1) or (0, 0))
    fila(URL)
    assert comando.principal([]) == 2
    assert chamadas == []
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "pending" and linha["attempts"] == 0
    assert "não carregou" in capsys.readouterr().err


def test_comando_recusa_dir_de_trabalho_impossivel_sem_tocar_na_fila(cli, fila, gguf_falso,
                                                                    tmp_path, monkeypatch,
                                                                    capsys):
    """Poder escrever em `dir_trabalho` é condição da passada inteira, não propriedade de um
    link. Como falha por link ela era transitória (`OSError` não casa com nada em
    `e_permanente`), então cada link gastava as três tentativas: medido, a fila inteira
    terminava `failed` em três passadas — pouco mais de um minuto em `--watch` — com as 88
    receitas criadas e nenhum download jamais tentado."""
    from worker import __main__ as comando
    arquivo = tmp_path / "isto-e-um-arquivo"
    arquivo.write_text("não sou diretório")
    chamadas = []
    cfg_ruim = Config(supabase_url="x", service_role_key="y", dir_trabalho=arquivo,
                      caminho_modelo=gguf_falso)
    monkeypatch.setattr(config, "carregar", lambda: cfg_ruim)
    monkeypatch.setattr(pipeline, "drenar_uma_vez", lambda *a, **k: chamadas.append(1) or (0, 0))
    fila(URL)
    assert comando.principal([]) == 2
    assert chamadas == []
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "pending" and linha["attempts"] == 0
    assert "diretório de trabalho" in capsys.readouterr().err


@pytest.mark.skipif(os.geteuid() == 0, reason="root escreve em diretório sem permissão")
def test_comando_recusa_dir_de_trabalho_sem_permissao(cfg, gguf_falso, tmp_path, monkeypatch,
                                                      capsys):
    """`mkdir(exist_ok=True)` passa liso num diretório que já existe e não é gravável — por
    isso a checagem escreve um arquivo sonda em vez de só criar o diretório."""
    from worker import __main__ as comando
    sem_permissao = tmp_path / "trancado"
    sem_permissao.mkdir()
    sem_permissao.chmod(0o500)
    try:
        chamadas = []
        monkeypatch.setattr(config, "carregar", lambda: Config(
            supabase_url="x", service_role_key="y", dir_trabalho=sem_permissao,
            caminho_modelo=gguf_falso))
        monkeypatch.setattr(pipeline, "drenar_uma_vez",
                            lambda *a, **k: chamadas.append(1) or (0, 0))
        assert comando.principal([]) == 2
        assert chamadas == []
        assert "diretório de trabalho" in capsys.readouterr().err
    finally:
        sem_permissao.chmod(0o700)   # senão o tmp_path não é apagável


def test_comando_cria_o_dir_de_trabalho_quando_ele_ainda_nao_existe(cfg, gguf_falso, tmp_path,
                                                                    monkeypatch):
    """O outro lado: na primeira execução o diretório não existe, e isso não é erro."""
    from worker import __main__ as comando
    novo = tmp_path / "ainda-nao-existe" / "trabalho"
    monkeypatch.setattr(config, "carregar", lambda: Config(
        supabase_url="x", service_role_key="y", dir_trabalho=novo, caminho_modelo=gguf_falso))
    monkeypatch.setattr(db, "cliente", lambda cfg: "cliente-falso")
    monkeypatch.setattr(pipeline, "drenar_uma_vez", lambda *a, **k: (0, 0))
    assert comando.principal([]) == 0
    assert novo.is_dir()
    assert list(novo.iterdir()) == []   # a sonda foi apagada


@pytest.mark.skipif(os.geteuid() == 0, reason="root escreve em diretório sem permissão")
def test_comando_em_watch_reconfere_o_dir_a_cada_passada(cfg, gguf_falso, tmp_path, monkeypatch,
                                                         caplog):
    """Conferir só na partida não basta: sob `--watch` o diretório pode deixar de ser gravável
    DEPOIS — disco enchendo, permissão mudada — e aí volta o defeito inteiro (`OSError` por
    link, transitório, fila inteira em `failed`). A segunda passada tem de ser recusada antes
    de reivindicar qualquer coisa, **e o worker continua de pé**: a condição é externa e das
    mais recuperáveis (um `chmod` desfeito), e o serviço morrer calado é o modo de falha que
    esta branch combate em todo lugar.

    O `dormir` conta, como em `test_comando_em_watch_repete_e_espera_o_intervalo`, e isso é o
    teste e não enfeite: com um `dormir` idempotente (`lambda s: trabalho.chmod(0o500)`) a
    ausência da checagem não produz condição de saída nenhuma, e o laço gira para sempre — o
    teste TRAVA em vez de falhar, que é prova nenhuma. Aqui a segunda espera é a única saída, e
    a contagem de passadas sai por asserção em milissegundos."""
    from worker import __main__ as comando
    trabalho = tmp_path / "trabalho"
    trabalho.mkdir()
    passadas, esperas = [], []

    def dormir(s):
        esperas.append(s)
        if len(esperas) == 1:
            trabalho.chmod(0o500)   # entre a primeira e a segunda passada
        else:
            raise KeyboardInterrupt   # a prova está feita; é assim que se sai do --watch
    try:
        monkeypatch.setattr(config, "carregar", lambda: Config(
            supabase_url="x", service_role_key="y", dir_trabalho=trabalho,
            caminho_modelo=gguf_falso))
        monkeypatch.setattr(db, "cliente", lambda cfg: "cliente-falso")
        monkeypatch.setattr(pipeline, "drenar_uma_vez",
                            lambda *a, **k: passadas.append(1) or (0, 0))
        with caplog.at_level(logging.INFO, logger="worker"):
            assert comando.principal(["--watch"], dormir=dormir) == 0
        assert len(passadas) == 1   # a segunda passada não drenou nada
        erros = [r for r in caplog.records if r.levelno == logging.ERROR]
        assert len(erros) == 1 and "diretório de trabalho" in erros[0].getMessage()
    finally:
        trabalho.chmod(0o700)


@pytest.mark.skipif(os.geteuid() == 0, reason="root escreve em diretório sem permissão")
def test_o_recuo_entre_passadas_recusadas_dobra_e_tem_teto(cfg, gguf_falso, tmp_path, monkeypatch):
    """Intervalo fixo seria PIOR que a saída 2 que isto substituiu: um `ERROR` a cada 30 s é
    mais ruidoso que o laço de reinício de 60 s que o `RestartPreventExitStatus=2` existe para
    evitar — o conserto importaria, dobrado, o problema que a linha do systemd resolvia. Com o
    recuo, uma noite inteira de diretório fora cabe num punhado de linhas no journal; com o
    teto, a passada volta sozinha minutos depois de ela consertar a permissão."""
    from worker import __main__ as comando
    trabalho = tmp_path / "trabalho"
    trabalho.mkdir()
    esperas = []

    def dormir(s):
        esperas.append(s)
        trabalho.chmod(0o500)        # e nunca mais volta: toda passada seguinte é recusada
        if len(esperas) == 8:
            raise KeyboardInterrupt
    try:
        monkeypatch.setattr(config, "carregar", lambda: Config(
            supabase_url="x", service_role_key="y", dir_trabalho=trabalho,
            caminho_modelo=gguf_falso))
        monkeypatch.setattr(db, "cliente", lambda cfg: "cliente-falso")
        monkeypatch.setattr(pipeline, "drenar_uma_vez", lambda *a, **k: (0, 0))
        assert comando.principal(["--watch"], dormir=dormir) == 0
        # a primeira espera é a do intervalo normal (a passada 1 rodou); daí em diante, recusa
        i, teto = cfg.intervalo_s, comando.TETO_DO_RECUO_S
        assert esperas == [i, 2 * i, 4 * i, 8 * i, 16 * i, teto, teto, teto]
    finally:
        trabalho.chmod(0o700)


@pytest.mark.skipif(os.geteuid() == 0, reason="root escreve em diretório sem permissão")
def test_o_dir_que_volta_a_ser_gravavel_volta_a_drenar_no_intervalo_normal(
        cfg, gguf_falso, tmp_path, monkeypatch):
    """O outro lado do recuo: sem zerar a contagem, um diretório que some uma noite deixaria o
    worker esperando 10 min entre passadas para sempre depois de consertado — e ela não tem
    como saber que precisa reiniciar o serviço."""
    from worker import __main__ as comando
    trabalho = tmp_path / "trabalho"
    trabalho.mkdir()
    passadas, esperas = [], []

    def dormir(s):
        esperas.append(s)
        # quebra, conserta, quebra de novo: a segunda recusa tem de recomeçar o recuo do
        # primeiro degrau, e é só na QUARTA espera que a contagem zerada aparece.
        trabalho.chmod(0o500 if len(esperas) % 2 else 0o700)
        if len(esperas) == 4:
            raise KeyboardInterrupt
    try:
        monkeypatch.setattr(config, "carregar", lambda: Config(
            supabase_url="x", service_role_key="y", dir_trabalho=trabalho,
            caminho_modelo=gguf_falso))
        monkeypatch.setattr(db, "cliente", lambda cfg: "cliente-falso")
        monkeypatch.setattr(pipeline, "drenar_uma_vez",
                            lambda *a, **k: passadas.append(1) or (0, 0))
        assert comando.principal(["--watch"], dormir=dormir) == 0
        i = cfg.intervalo_s
        assert len(passadas) == 2               # a de antes e a de depois da recusa
        # intervalo, recuo, intervalo normal de novo, e o recuo recomeçado do primeiro degrau
        assert esperas == [i, 2 * i, i, 2 * i]
    finally:
        trabalho.chmod(0o700)


def test_comando_carrega_o_modelo_antes_de_tocar_na_fila(cfg, gguf_falso, monkeypatch):
    """A ordem importa: carregar depois da reivindicação já teria custado download e
    transcrição."""
    from worker import __main__ as comando
    ordem = []
    monkeypatch.setattr(config, "carregar", lambda: _com_modelo(cfg, gguf_falso))
    monkeypatch.setattr(comando, "carregar_backend", lambda c: ordem.append("carregou"))
    monkeypatch.setattr(db, "cliente", lambda cfg: ordem.append("banco") or "cliente-falso")
    monkeypatch.setattr(pipeline, "drenar_uma_vez",
                        lambda *a, **k: ordem.append("drenou") or (0, 0))
    comando.principal([])
    assert ordem == ["carregou", "banco", "drenou"]

def test_comando_sem_modelo_nao_encosta_na_fila(cli, fila, cfg, monkeypatch, capsys):
    """Sem `RECEITAS_MODELO_GGUF` o worker cairia na API paga, sem saldo, depois de baixar e
    transcrever cada vídeo: a fila inteira viraria `failed` depois de horas de trabalho."""
    from worker import __main__ as comando
    chamadas = []
    monkeypatch.setattr(config, "carregar", lambda: cfg)
    monkeypatch.setattr(pipeline, "drenar_uma_vez", lambda *a, **k: chamadas.append(1) or (0, 0))
    fila(URL)
    assert comando.principal([]) != 0
    assert chamadas == []
    linha = linha_de(cli, _id_da_fila(cli, URL))
    assert linha["status"] == "pending" and linha["attempts"] == 0
    assert "RECEITAS_MODELO_GGUF" in capsys.readouterr().err


def test_comando_reclama_do_gguf_que_nao_esta_no_disco(cfg, monkeypatch, capsys):
    """Variável definida não é arquivo existente: caminho errado no `.env.worker` daria o
    mesmo desastre silencioso."""
    from worker import __main__ as comando
    monkeypatch.setattr(config, "carregar",
                        lambda: _com_modelo(cfg, Path("/nao/existe/modelo.gguf")))
    assert comando.principal([]) != 0
    assert "modelo.gguf" in capsys.readouterr().err


def test_comando_com_modelo_no_disco_drena_a_fila(cfg, gguf_falso, monkeypatch, capsys):
    gguf = gguf_falso
    from worker import __main__ as comando
    chamadas = []
    monkeypatch.setattr(config, "carregar", lambda: _com_modelo(cfg, gguf))
    monkeypatch.setattr(db, "cliente", lambda cfg: "cliente-falso")
    monkeypatch.setattr(pipeline, "drenar_uma_vez", lambda *a, **k: chamadas.append(k) or (1, 0))
    assert comando.principal([]) == 0
    assert len(chamadas) == 1
    # A passada avulsa responde alguma coisa: com a fila vazia o log fica mudo.
    assert "1 processada(s)" in capsys.readouterr().out


def test_comando_usa_o_modelo_local_e_nao_a_api(cfg, gguf_falso, monkeypatch):
    """O cliente que chega em `extrair` é o do `.gguf`. Deixar `cliente=None` faria
    `extrair` montar o cliente da Anthropic por padrão — o silêncio que leva à API paga."""
    from worker import modelo_local
    from worker import __main__ as comando
    gguf = gguf_falso
    chamadas = []
    monkeypatch.setattr(config, "carregar", lambda: _com_modelo(cfg, gguf))
    monkeypatch.setattr(db, "cliente", lambda cfg: "cliente-falso")
    monkeypatch.setattr(pipeline, "drenar_uma_vez", lambda *a, **k: chamadas.append(k) or (1, 0))
    comando.principal([])
    assert isinstance(chamadas[0]["cliente"], modelo_local.ClienteLocal)


def test_comando_nao_afoga_o_log_em_linhas_de_http(cfg, gguf_falso, monkeypatch):
    """O supabase-py registra uma linha INFO por requisição HTTP, dezenas por receita. Sem
    calar o httpx, o log do guarda — o instrumento que vai dar a taxa de null falso — some
    no meio delas."""
    from worker import __main__ as comando
    monkeypatch.setattr(config, "carregar", lambda: _com_modelo(cfg, gguf_falso))
    monkeypatch.setattr(db, "cliente", lambda cfg: "cliente-falso")
    monkeypatch.setattr(pipeline, "drenar_uma_vez", lambda *a, **k: (0, 0))
    logging.getLogger("httpx").setLevel(logging.NOTSET)
    comando.principal([])
    assert logging.getLogger("httpx").level == logging.WARNING


def test_comando_em_watch_repete_e_espera_o_intervalo(cfg, gguf_falso, monkeypatch):
    gguf = gguf_falso
    from worker import __main__ as comando
    passadas, esperas = [], []

    def dormir(s):
        esperas.append(s)
        if len(esperas) == 2:
            raise KeyboardInterrupt
    monkeypatch.setattr(config, "carregar", lambda: _com_modelo(cfg, gguf))
    monkeypatch.setattr(db, "cliente", lambda cfg: "cliente-falso")
    monkeypatch.setattr(pipeline, "drenar_uma_vez", lambda *a, **k: passadas.append(1) or (0, 0))
    assert comando.principal(["--watch"], dormir=dormir) == 0
    assert len(passadas) == 2 and esperas == [cfg.intervalo_s, cfg.intervalo_s]


# --- ajudantes ---

def _erros_com_traceback(caplog):
    """Registros de nível ERROR com `exc_info`. `log.exception` produz isto; `log.debug`, não."""
    return [r for r in caplog.records if r.levelno == logging.ERROR and r.exc_info]


def _id_da_fila(cli, url):
    return cli.table("import_queue").select("id").eq("url", url).single().execute().data["id"]


def _com_modelo(cfg, caminho):
    return Config(supabase_url=cfg.supabase_url, service_role_key=cfg.service_role_key,
                  dir_trabalho=cfg.dir_trabalho, caminho_modelo=caminho)


def test_a_unidade_do_systemd_drena_e_sai():
    """O serviço não fica de pé para sempre: uma passada drena as duas filas até esvaziarem, e
    sair é o que devolve os ~5 GB e os quatro núcleos que a extração ocupa. Com `--watch` na
    linha de `ExecStart`, o worker segurava a máquina dela o dia inteiro (30/12/2026).

    `Restart=on-failure` é o par disto: sair com 0 não pode religar o serviço.
    """
    unidade = (Path(__file__).resolve().parents[1] / "receitas-worker.service.example").read_text()
    exec_start = [l for l in unidade.splitlines() if l.startswith("ExecStart=")]
    assert len(exec_start) == 1
    assert "-m worker" in exec_start[0]
    assert "--watch" not in exec_start[0]
    assert "Restart=on-failure" in unidade


def test_audio_descartado_nao_manda_o_idioma_dele_ao_modelo():
    """Áudio de música em espanhol num vídeo brasileiro: a transcrição é descartada por `util`,
    mas o idioma DELA ia ao pedido assim mesmo. O prompt pede a extração no idioma da fonte, e o
    modo de preparo saía em espanhol a partir de uma legenda em português.

    Descartado o áudio, a fonte que resta é a legenda — e o idioma dela o modelo vê sozinho."""
    item = midia.Video(caminho_audio=Path("/tmp/nao-existe.m4a"),
                       legenda="Mousse de chocolate: bata tudo", duracao_s=30.0)
    etapas = pipeline.Etapas(
        baixar=lambda _url: item,
        transcrever=lambda _p: transcricao.Resultado("Ya si quieres dinero, lo siento", "es", 0.98),
        extrair=lambda **_k: None,
    )
    texto, bruta, idioma, _imagens, legenda = pipeline._extrair_da_midia(item, etapas)
    assert texto is None, "música em espanhol não vira texto útil"
    assert bruta == "Ya si quieres dinero, lo siento", "a bruta é guardada para ela colar à mão"
    assert idioma is None, "o idioma do áudio descartado não descreve a fonte que sobrou"
    assert legenda == "Mousse de chocolate: bata tudo"
