"""Download e identificação da mídia de um link, via yt-dlp. Só o que é público: sem cookies."""
import json
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from worker.config import Config

# Trechos de stderr que não melhoram tentando de novo. O que não casar é transitório.
#
# A RÉGUA, e é ela que decide os casos difíceis: **permanente = não melhora dentro do tempo
# entre uma tentativa e a seguinte, ou é insatisfazível por contrato.**
#
# Esse tempo é mais longo do que parece, e é por isso que o número não vem escrito aqui: uma
# passada toca cada linha no máximo uma vez, então a tentativa 2 só vem na passada seguinte —
# com a fila cheia, mais de uma hora depois. No `--watch` soma-se ainda o intervalo entre
# passadas; numa passada avulsa (`python -m worker` e pronto) **não há tentativa 2 nenhuma**
# até alguém rodar de novo. Em suma: o transitório é generoso, e só vale a pena para o que
# melhora sozinho em escala de hora.
#
# Com ela tudo se encaixa: o 429 ("Too Many Requests") é transitório com folga enorme, porque
# uma hora resolve limite de taxa; bloqueio de IP é permanente porque uma hora não desbloqueia;
# "--cookies" é insatisfazível por contrato, porque este worker nunca usa cookies; e
# "video not available"/"this video is unavailable" ficam permanentes porque a
# indisponibilidade que o TikTok anuncia assim não é de minutos — é de horas ou de nunca.
#
# A leitura "classifique pelo que a mensagem AFIRMA, não pelo que pode tê-la causado" ajuda a
# ler um stderr desconhecido, mas NÃO é a régua, e já foi tentada como tal: aplicada à risca,
# condenaria as duas entradas de indisponibilidade acima (afirmam um estado, não uma causa) e
# absolveria o 429, que afirma uma condição global do cliente tão explicitamente quanto o
# bloqueio de IP.
#
# Daí a assimetria com a resposta vazia do Instagram, que fica transitória: lá a mensagem não
# diz QUAL é a condição, e entre as candidatas há uma que o tempo resolve; aqui a mensagem
# nomeia um estado do post, e nenhuma leitura dela melhora em uma hora. Na dúvida sobre a
# duração, transitório; sobre duração conhecida e longa, permanente.
#
# O que cada erro de classificação custa: para transitório, três passadas e três downloads de
# um link que não tinha chance; para permanente, a reconquista automática — a linha termina em
# `failed` igual, mas sem as tentativas de graça. Nos dois casos a receita é criada e o botão
# "Tentar de novo" fica lá.
_PERMANENTES = (
    "video not available",
    "this video is unavailable",
    "is private",
    "has been removed",
    "does not exist",
    "unsupported url",
    "there is no video in this post",
    "login required",
    "requires login",
    "--cookies",
    # Bloqueio de IP. Permanente pela régua da duração: IP bloqueado não deixa de ser dentro de
    # uma passada. É condição global, não propriedade do post — se o IP está bloqueado, todo
    # link falha igual, e repetir o download três vezes não compra chance nenhuma.
    #
    # Era transitório até 27/12 (decisão da Task 2, com teste); a troca é ruling de 28/12. O
    # que ela custa, dito com honestidade: a classificação transitória dava duas tentativas de
    # reconquista automática, sem clique nenhum, e a permanente dá zero. Para bloqueio de IP de
    # verdade isso é irrelevante, porque nem horas desbloqueiam; o que se ganha é ela descobrir
    # na primeira passada em vez de na terceira, com a receita criada e o botão na tela.
    #
    # Apoio empírico, com a ressalva que ele merece: a Task 2 viu esta mensagem ao vivo em
    # 22/12 em todos os links que tentou, e eu a vi de novo em 27/12. Mas aqueles links eram
    # TODOS slideshows, então a medição é igualmente compatível com "o TikTok recusa post de
    # fotos com esta mensagem". Isso não derruba a classificação — ela sobrevive às duas
    # hipóteses, porque slideshow do TikTok já é permanente por outro motivo —, só derruba
    # "links diferentes, mesma recusa" como prova de que a condição é global.
    #
    # Recorte "ip address is blocked", não "is blocked": o genérico pegaria também bloqueio de
    # conteúdo pelo autor, que não é condição global.
    "ip address is blocked",
)


@dataclass
class Video:
    caminho_audio: Path
    legenda: str | None
    duracao_s: float


@dataclass
class Slideshow:
    imagens: list[Path]
    legenda: str | None


class FalhaDownload(Exception):
    def __init__(self, mensagem: str, permanente: bool):
        super().__init__(mensagem)
        self.mensagem = mensagem
        self.permanente = permanente


def e_permanente(stderr: str) -> bool:
    baixo = stderr.lower()
    return any(trecho in baixo for trecho in _PERMANENTES)


def _falha(stderr: str) -> FalhaDownload:
    erros = [l.strip() for l in stderr.splitlines() if l.strip().startswith("ERROR")]
    mensagem = erros[-1] if erros else (stderr.strip() or "yt-dlp falhou sem mensagem")
    return FalhaDownload(mensagem, e_permanente(stderr))


def _tem_video(info: dict) -> bool:
    return any(f.get("vcodec") not in (None, "none") for f in info.get("formats") or [])


def duracao_do_audio(caminho: Path, *, executar=subprocess.run) -> float | None:
    """Duração em segundos de um arquivo de áudio, pelo ffprobe. `None` quando não dá para saber.

    Existe porque "o yt-dlp não informou a duração" não é o mesmo que "este vídeo não presta": os
    posts do Instagram vêm com `duration: NA` e são vídeos normais. Medir o que já está no disco
    responde a pergunta que o metadado não respondeu.
    """
    r = executar(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", str(caminho)],
        capture_output=True, text=True,
    )
    if r.returncode != 0:
        return None
    try:
        return float(r.stdout.strip())
    except ValueError:
        return None


def baixar(
    url: str, destino: Path, cfg: Config, *, executar=subprocess.run, medir=None
) -> Video | Slideshow:
    # `--ignore-config`: o yt-dlp lê `/etc/yt-dlp.conf`, `/etc/yt-dlp/config`,
    # `~/.config/yt-dlp/config`, `~/.config/yt-dlp.conf` e um `yt-dlp.conf` no diretório
    # corrente POR CONTA PRÓPRIA, sem ninguém passar flag. Um `--cookies-from-browser` em
    # qualquer um deles — o que todo tutorial de yt-dlp manda escrever — faria este worker
    # autenticar com a sessão dela, em silêncio, e nenhum teste veria: o `executar` falso só
    # inspeciona os argumentos que NÓS montamos. A promessa "sem cookies, nunca" não é detalhe
    # de implementação, é o que protege a conta dela de restrição; esta palavra é o que a
    # transforma de invariante que vale hoje em invariante garantida pelo código.
    # O serviço systemd fixa `WorkingDirectory` na raiz do repositório, então o `yt-dlp.conf` do
    # diretório corrente é um arquivo na raiz do repositório: nem precisa de root para existir.
    base = [sys.executable, "-m", "yt_dlp", "--no-warnings", "--ignore-config"]  # o yt-dlp do mesmo venv, sem depender do PATH
    modelo = str(destino / "%(autonumber)s.%(ext)s")

    # Passada 1: só metadados. Duração, legenda e formato decidem tudo antes de baixar.
    r = executar([*base, "--dump-single-json", "--no-download", url], capture_output=True, text=True)
    if r.returncode != 0:
        raise _falha(r.stderr)
    try:
        info = json.loads(r.stdout)
    except json.JSONDecodeError:
        raise FalhaDownload("yt-dlp devolveu metadados ilegíveis", permanente=False)
    legenda = info.get("description") or None

    if info.get("_type") == "playlist":
        # NÃO VERIFICADO contra saída real: o Instagram exige login, que o worker não usa.
        # Desenho lido do extrator: carrossel = playlist, imagem de cada item em `thumbnails`.
        r = executar(
            [*base, "--skip-download", "--write-thumbnail", "--convert-thumbnails", "jpg", "-o", modelo, url],
            capture_output=True, text=True,
        )
        if r.returncode != 0:
            raise _falha(r.stderr)
        imagens = sorted(destino.glob("*.jpg"))[: cfg.max_imagens]
        if not imagens:
            raise FalhaDownload("o carrossel não rendeu nenhuma imagem", permanente=False)
        return Slideshow(imagens, legenda)

    if not _tem_video(info):
        if info.get("extractor") == "TikTok":
            # O yt-dlp só expõe o áudio de um slideshow do TikTok; as imagens não vêm.
            raise FalhaDownload(
                "slideshow do TikTok: o yt-dlp só entrega o áudio, não as imagens", permanente=True
            )
        # Outro site sem formato de vídeo: não sabemos o que é, então tenta de novo.
        raise FalhaDownload("o yt-dlp não encontrou um formato de vídeo", permanente=False)

    if info.get("live_status") in ("is_live", "is_upcoming"):
        raise FalhaDownload("transmissão ao vivo: não há duração a respeitar", permanente=True)

    # Duração ausente não é recusa. O teto de 15 min continua valendo — o que muda é quando ele é
    # aplicado: aqui, se o metadado disser; depois do download, medindo o áudio, se não disser. O
    # download da dúvida vai com teto de bytes para não virar download sem fim.
    duracao = info.get("duration")
    if duracao is not None and duracao > cfg.duracao_maxima_s:
        raise FalhaDownload(
            f"vídeo longo demais: duração de {duracao / 60:.0f} min, o máximo é "
            f"{cfg.duracao_maxima_s / 60:.0f} min",
            permanente=True,
        )

    # Passada 2: o download, já como WAV 16 kHz mono (o que o Whisper quer).
    teto = [] if duracao is not None else ["--max-filesize", f"{cfg.tamanho_maximo_mb}m"]
    r = executar(
        [*base, "--extract-audio", "--audio-format", "wav", "--postprocessor-args", "-ar 16000 -ac 1",
         *teto, "-o", modelo, url],
        capture_output=True, text=True,
    )
    if r.returncode != 0:
        raise _falha(r.stderr)
    audios = sorted(destino.glob("*.wav"))
    if not audios:
        raise FalhaDownload("o yt-dlp terminou sem gerar o áudio", permanente=False)

    if duracao is None:
        medida = (medir or duracao_do_audio)(audios[0])
        if medida is None:
            # Nem o metadado nem o arquivo responderam: não dá para afirmar que cabe no teto.
            raise FalhaDownload(
                "não consegui descobrir a duração: nem o yt-dlp a informou, nem o ffprobe a leu",
                permanente=False,
            )
        if medida > cfg.duracao_maxima_s:
            raise FalhaDownload(
                f"vídeo longo demais: duração de {medida / 60:.0f} min, o máximo é "
                f"{cfg.duracao_maxima_s / 60:.0f} min",
                permanente=True,
            )
        duracao = medida

    return Video(audios[0], legenda, float(duracao))
