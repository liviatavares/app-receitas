"""Testes de worker/midia.py. O yt-dlp é falso (saída gravada em fixtures/); só o
@pytest.mark.rede fala com a internet de verdade."""
import json
import subprocess
from pathlib import Path

import pytest

from worker import config, midia

FIXTURES = Path(__file__).parent / "fixtures"
URL = "https://www.tiktok.com/@alguem/video/6718335390845095173"
URL_PUBLICA_CONHECIDA = "https://www.tiktok.com/@scout2015/video/6718335390845095173"


@pytest.fixture
def cfg():
    return config.Config(supabase_url="http://x", service_role_key="k")


def _destino(args):
    """Pasta do `-o` que o worker passa ao yt-dlp."""
    modelo = Path(args[args.index("-o") + 1])
    return modelo.parent


def fake_ytdlp(fixture, *, duration=None, registrar=None):
    info = json.loads((FIXTURES / fixture).read_text())
    if duration is not None:
        info["duration"] = duration

    def executar(args, **_):
        if registrar is not None:
            registrar.append(list(args))
        if "--dump-single-json" in args:
            return subprocess.CompletedProcess(args, 0, json.dumps(info), "")
        pasta = _destino(args)
        if "--extract-audio" in args:
            (pasta / "6718335390845095173.wav").write_bytes(b"RIFF")
        else:  # slideshow: uma miniatura por item
            for i, _ in enumerate(info["entries"], start=1):
                (pasta / f"{i:02d}.jpg").write_bytes(b"\xff\xd8")
        return subprocess.CompletedProcess(args, 0, "", "")
    return executar


def fake_falha(fixture):
    stderr = (FIXTURES / fixture).read_text()
    return lambda args, **_: subprocess.CompletedProcess(args, 1, "", stderr)


def test_video_vira_audio_extraido(tmp_path, cfg):
    m = midia.baixar(URL, tmp_path, cfg, executar=fake_ytdlp("ytdlp_video.json"))
    assert isinstance(m, midia.Video)
    assert m.caminho_audio.suffix == ".wav"
    assert m.caminho_audio.exists()
    assert m.legenda == "receita de frango com curry 🍛"
    assert m.duracao_s == 600


def test_audio_sai_em_16khz_mono_e_sem_cookies(tmp_path, cfg):
    chamadas = []
    midia.baixar(URL, tmp_path, cfg, executar=fake_ytdlp("ytdlp_video.json", registrar=chamadas))
    baixa = " ".join(next(c for c in chamadas if "--extract-audio" in c))
    assert "--audio-format wav" in baixa
    assert "-ar 16000 -ac 1" in baixa
    assert not any("cookie" in " ".join(c).lower() for c in chamadas)
    # Não basta não passar cookie: o yt-dlp lê arquivo de configuração por conta própria
    # (`~/.config/yt-dlp/config`, `/etc/yt-dlp.conf`, um `yt-dlp.conf` no diretório corrente),
    # e um `--cookies-from-browser` em qualquer um deles autenticaria em silêncio. A asserção
    # é por CHAMADA, nas duas passadas: metadados autenticado já é sessão dela usada.
    assert all("--ignore-config" in c for c in chamadas)


def test_slideshow_vira_lista_de_imagens(tmp_path, cfg):
    m = midia.baixar(URL, tmp_path, cfg, executar=fake_ytdlp("ytdlp_slideshow.json"))
    assert isinstance(m, midia.Slideshow)
    assert len(m.imagens) == 4
    assert all(i.exists() for i in m.imagens)
    assert m.legenda.startswith("receita de bolo de cenoura")


def test_slideshow_pede_so_as_miniaturas_em_jpg(tmp_path, cfg):
    chamadas = []
    midia.baixar(URL, tmp_path, cfg, executar=fake_ytdlp("ytdlp_slideshow.json", registrar=chamadas))
    baixa = " ".join(chamadas[-1])
    assert "--skip-download" in baixa
    assert "--write-thumbnail" in baixa
    assert "--convert-thumbnails jpg" in baixa
    assert all("--ignore-config" in c for c in chamadas)   # vale no carrossel também


def test_slideshow_respeita_o_maximo_de_imagens(tmp_path, cfg):
    cfg.max_imagens = 2
    m = midia.baixar(URL, tmp_path, cfg, executar=fake_ytdlp("ytdlp_slideshow.json"))
    assert len(m.imagens) == 2


def test_slideshow_do_tiktok_so_com_audio_falha_com_clareza(tmp_path, cfg):
    info = json.loads((FIXTURES / "ytdlp_video.json").read_text())
    info["formats"] = [f for f in info["formats"] if f["vcodec"] == "none"]
    executar = lambda args, **_: subprocess.CompletedProcess(args, 0, json.dumps(info), "")
    with pytest.raises(midia.FalhaDownload) as e:
        midia.baixar(URL, tmp_path, cfg, executar=executar)
    assert e.value.permanente is True
    assert "slideshow" in e.value.mensagem


def test_video_longo_demais_e_recusado_antes_de_baixar(tmp_path, cfg):
    cfg.duracao_maxima_s = 900
    chamadas = []
    with pytest.raises(midia.FalhaDownload) as e:
        midia.baixar(URL, tmp_path, cfg, executar=fake_ytdlp("ytdlp_video.json", duration=5400, registrar=chamadas))
    assert e.value.permanente is True
    assert "90 min" in e.value.mensagem or "duração" in e.value.mensagem
    assert not any("--extract-audio" in " ".join(c) for c in chamadas)
    assert len(chamadas) == 1


def test_video_no_limite_exato_e_aceito(tmp_path, cfg):
    cfg.duracao_maxima_s = 900
    m = midia.baixar(URL, tmp_path, cfg, executar=fake_ytdlp("ytdlp_video.json", duration=900))
    assert isinstance(m, midia.Video)


@pytest.mark.parametrize("stderr,permanente", [
    ("ERROR: [TikTok] 123: Video not available", True),
    ("ERROR: This post is private", True),
    ("ERROR: Unable to download webpage: <urlopen error timed out>", False),
    ("ERROR: HTTP Error 429: Too Many Requests", False),
    # Era False até 27/12. Virou True por ruling: bloqueio de IP é condição global, não
    # propriedade do post — repetir não compra chance, e o desfecho é `failed` nos dois casos.
    ("ERROR: [TikTok] 7001934543861059846: Your IP address is blocked from accessing this post", True),
    ("ERROR: algo que ninguém previu", False),
])
def test_classificacao_de_falha(stderr, permanente):
    assert midia.e_permanente(stderr) is permanente


# Um stderr por fragmento permanente, cada um contendo só ele (apagar um deve quebrar um teste).
@pytest.mark.parametrize("stderr", [
    "ERROR: [TikTok] 1: Video not available, status code 10201",
    "ERROR: [Foo] 1: This video is unavailable",
    "ERROR: [Foo] 1: This post is private",
    "ERROR: [Foo] 1: This video has been removed by the uploader",
    "ERROR: [Foo] 1: This account does not exist",
    "ERROR: Unsupported URL: https://exemplo.com/x",
    "ERROR: [Instagram] 1: There is no video in this post",
    "ERROR: [Foo] 1: Login required to watch this",
    "ERROR: [Foo] 1: This content requires login",
    "ERROR: [TikTok] 1: You do not have permission to view this post. Log into an account that has access. Use --cookies-from-browser or --cookies for the authentication.",
    # Texto exato de uma execução real contra o TikTok, capturado em 27/12 (e a Task 2 já o
    # tinha visto ao vivo em 22/12, em todo slideshow que tentou — é a prova de que o
    # bloqueio é do IP e não do post).
    "ERROR: [TikTok] 1: Your IP address is blocked from accessing this post",
])
def test_cada_fragmento_permanente_e_reconhecido(stderr):
    assert midia.e_permanente(stderr) is True


def test_resposta_vazia_do_instagram_e_transitoria():
    # Pela régua da duração: esta mensagem não diz qual é a condição (limite de taxa, bloqueio
    # ou login), e entre as candidatas há pelo menos uma que o tempo entre tentativas resolve.
    # Na dúvida sobre a duração, transitório.
    assert midia.e_permanente("ERROR: [Instagram] x: Instagram sent an empty media response.") is False


def test_limite_de_taxa_continua_transitorio():
    """O 429 é o caso em que esperar RESOLVE, e com folga enorme: o tempo até a tentativa
    seguinte é de uma passada inteira. É a régua da duração no seu caso mais claro, e é por isso
    que o recorte do bloqueio de IP não pode engolir limite de taxa.
    Repare que ele afirma uma condição global do cliente tão explicitamente quanto o bloqueio
    de IP: é o caso que prova que "o que a mensagem afirma" não é a régua."""
    assert midia.e_permanente("ERROR: HTTP Error 429: Too Many Requests") is False


def test_recorte_do_bloqueio_nao_e_largo_demais():
    """O recorte é "ip address is blocked", não "is blocked".

    O fraseado abaixo é ILUSTRATIVO, não stderr capturado: o que este teste trava é a LARGURA
    do recorte (com `"is blocked"` no lugar dele, cai), não o texto do yt-dlp nem a
    classificação de bloqueio nenhum.

    Escolhi bloqueio pelo autor, e não geo-bloqueio, porque geo-bloqueio num IP residencial
    fixo é tão global e tão imutável entre duas passadas quanto bloqueio de IP — pela régua da
    duração ele seria permanente, e o teste não pode afirmar o contrário de passagem.
    """
    assert midia.e_permanente("ERROR: [Foo] 1: This post is blocked by the uploader") is False


def test_live_e_recusada_antes_de_baixar(tmp_path, cfg):
    info = json.loads((FIXTURES / "ytdlp_video.json").read_text())
    info.update(live_status="is_live", duration=None)
    chamadas = []
    def executar(args, **_):
        chamadas.append(args)
        return subprocess.CompletedProcess(args, 0, json.dumps(info), "")
    with pytest.raises(midia.FalhaDownload) as e:
        midia.baixar(URL, tmp_path, cfg, executar=executar)
    assert e.value.permanente is True
    assert len(chamadas) == 1


def test_duracao_ausente_nao_para_mais_na_primeira_passada(tmp_path, cfg):
    """A regra velha recusava aqui, com uma chamada só. Hoje a dúvida vai até o download.

    Este teste existia para travar a recusa (`permanente=False`, `len(chamadas) == 1`). A recusa
    custou os dez links do Instagram dela em 28/12/2026: eram vídeos de verdade sem o metadado de
    duração. O que ele trava agora é a regra nova — a dúvida é resolvida medindo, não recusando —,
    e ele continua provando a coisa que importava: que uma duração *conhecida* e grande demais
    ainda para antes de baixar (ver `test_video_longo_demais_...`)."""
    info = json.loads((FIXTURES / "ytdlp_video.json").read_text())
    info["duration"] = None
    chamadas = []

    def executar(args, **_):
        chamadas.append(list(args))
        if "--dump-single-json" in args:
            return subprocess.CompletedProcess(args, 0, json.dumps(info), "")
        (_destino(args) / "video.wav").write_bytes(b"RIFF")
        return subprocess.CompletedProcess(args, 0, "", "")

    v = midia.baixar(URL, tmp_path, cfg, executar=executar, medir=lambda _c: 42.0)
    assert v.duracao_s == 42.0
    assert len(chamadas) == 2, "metadados e download: a dúvida agora é resolvida, não recusada"


def test_sem_formato_de_video_fora_do_tiktok_e_transitorio(tmp_path, cfg):
    info = json.loads((FIXTURES / "ytdlp_video.json").read_text())
    info["extractor"] = "Generic"
    info["formats"] = []
    executar = lambda args, **_: subprocess.CompletedProcess(args, 0, json.dumps(info), "")
    with pytest.raises(midia.FalhaDownload) as e:
        midia.baixar(URL, tmp_path, cfg, executar=executar)
    assert e.value.permanente is False


def test_falha_do_ytdlp_vira_excecao_com_a_mensagem_dele(tmp_path, cfg):
    with pytest.raises(midia.FalhaDownload) as e:
        midia.baixar(URL, tmp_path, cfg, executar=fake_falha("ytdlp_privado.txt"))
    assert e.value.permanente is True
    assert "permission to view" in e.value.mensagem
    assert "impersonat" not in e.value.mensagem  # só a linha ERROR, sem o ruído de WARNING


@pytest.mark.rede
def test_baixa_um_tiktok_publico_de_verdade(tmp_path, cfg):
    m = midia.baixar(URL_PUBLICA_CONHECIDA, tmp_path, cfg)
    assert isinstance(m, (midia.Video, midia.Slideshow))


# --- Duração ausente: medir o áudio em vez de recusar na dúvida -----------------------------
#
# Achado em uso, 28/12/2026: os dez links do Instagram dela são vídeos de verdade ("Video by
# acozinhadaraisa", mp4), mas o Instagram não informa a duração — `duration: NA`. A trava antiga
# tratava "não sei quanto dura" como motivo para recusar, e os dez voltavam para a fila até
# falharem de vez. O teto de 15 min continua valendo; o que muda é QUANDO ele é aplicado: depois
# de medir o áudio baixado, não antes, com um teto de bytes no download para a dúvida não virar
# download sem fim.

def _sem_duracao(fixture="ytdlp_video.json", *, registrar=None):
    info = json.loads((FIXTURES / fixture).read_text())
    info.pop("duration", None)

    def executar(args, **_):
        if registrar is not None:
            registrar.append(list(args))
        if "--dump-single-json" in args:
            return subprocess.CompletedProcess(args, 0, json.dumps(info), "")
        (_destino(args) / "6718335390845095173.wav").write_bytes(b"RIFF")
        return subprocess.CompletedProcess(args, 0, "", "")
    return executar


def test_sem_duracao_mede_o_audio_e_aceita(cfg, tmp_path):
    chamadas = []
    v = midia.baixar(URL, tmp_path, cfg, executar=_sem_duracao(registrar=chamadas),
                     medir=lambda _caminho: 120.0)
    assert isinstance(v, midia.Video)
    assert v.duracao_s == 120.0
    baixada = [c for c in chamadas if "--extract-audio" in c][0]
    assert "--max-filesize" in baixada, "download sem teto de bytes é o que a trava antiga evitava"


def test_sem_duracao_e_audio_longo_demais_e_permanente(cfg, tmp_path):
    with pytest.raises(midia.FalhaDownload) as e:
        midia.baixar(URL, tmp_path, cfg, executar=_sem_duracao(), medir=lambda _c: 5400.0)
    assert e.value.permanente is True
    assert "longo demais" in e.value.mensagem


def test_sem_duracao_e_sem_conseguir_medir_e_transitorio(cfg, tmp_path):
    # Não dá para afirmar que cabe no teto nem que não cabe: volta para a fila.
    with pytest.raises(midia.FalhaDownload) as e:
        midia.baixar(URL, tmp_path, cfg, executar=_sem_duracao(), medir=lambda _c: None)
    assert e.value.permanente is False
    assert "duração" in e.value.mensagem


def test_a_medicao_de_verdade_le_um_wav_de_verdade(tmp_path):
    """O `medir` padrão, contra um arquivo real — sem rede, só ffmpeg/ffprobe locais."""
    wav = tmp_path / "dois-segundos.wav"
    subprocess.run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
         "anullsrc=r=16000:cl=mono", "-t", "2", str(wav)],
        check=True,
    )
    assert midia.duracao_do_audio(wav) == pytest.approx(2.0, abs=0.2)
