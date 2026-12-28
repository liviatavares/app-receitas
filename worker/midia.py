"""Download e identificação da mídia de um link, via yt-dlp. Só o que é público: sem cookies."""
import json
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from worker.config import Config

# Trechos de stderr que não melhoram tentando de novo. O que não casar é transitório:
# errar para transitório custa uma tentativa, errar para permanente custa a receita.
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
    # Bloqueio de IP (visto ao vivo em 22/12, na Task 2, e de novo em 27/12 — texto exato no
    # teste). Era transitório até 27/12 e virou permanente por um motivo que não é sobre o
    # link: **bloqueio de IP é condição global, não propriedade do post**. Se o IP está
    # bloqueado, todo link falha igual, então repetir o download três vezes não compra chance
    # nenhuma — só gasta tempo e CPU para terminar em `failed` do mesmo jeito, horas depois.
    # A receita continua sendo criada e o `retentar` da tela continua disponível, então
    # nada se perde: o que muda é ela descobrir em minutos em vez de numa noite.
    # O recorte é "ip address is blocked" e não "is blocked": o genérico pegaria também o
    # bloqueio por país/direitos autorais, que é outra condição, com outra resposta certa e
    # nenhuma medição por trás.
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


def baixar(url: str, destino: Path, cfg: Config, *, executar=subprocess.run) -> Video | Slideshow:
    base = [sys.executable, "-m", "yt_dlp", "--no-warnings"]  # o yt-dlp do mesmo venv, sem depender do PATH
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

    # Duração ausente: recusamos (transitório, custa uma tentativa se for falha passageira
    # do metadado). Aceitar custaria um download sem teto, que é o que a regra existe p/ evitar.
    duracao = info.get("duration")
    if duracao is None:
        raise FalhaDownload("o yt-dlp não informou a duração do vídeo", permanente=False)
    if duracao > cfg.duracao_maxima_s:
        raise FalhaDownload(
            f"vídeo longo demais: duração de {duracao / 60:.0f} min, o máximo é "
            f"{cfg.duracao_maxima_s / 60:.0f} min",
            permanente=True,
        )

    # Passada 2: o download, já como WAV 16 kHz mono (o que o Whisper quer).
    r = executar(
        [*base, "--extract-audio", "--audio-format", "wav", "--postprocessor-args", "-ar 16000 -ac 1",
         "-o", modelo, url],
        capture_output=True, text=True,
    )
    if r.returncode != 0:
        raise _falha(r.stderr)
    audios = sorted(destino.glob("*.wav"))
    if not audios:
        raise FalhaDownload("o yt-dlp terminou sem gerar o áudio", permanente=False)
    return Video(audios[0], legenda, float(duracao))
