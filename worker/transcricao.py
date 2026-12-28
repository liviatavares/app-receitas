"""Transcrição local do áudio, via faster-whisper, e o julgamento de se o texto serve."""
from dataclasses import dataclass
from pathlib import Path

from faster_whisper import WhisperModel

_PROBABILIDADE_MINIMA_ESTRANGEIRO = 0.5

_modelo = None


@dataclass
class Resultado:
    texto: str
    idioma: str
    probabilidade_idioma: float


def _modelo_padrao():
    """Carrega o Whisper uma vez por processo: carregar por arquivo dominaria a passada."""
    global _modelo
    if _modelo is None:
        _modelo = WhisperModel("small", device="cpu", compute_type="int8")
    return _modelo


def transcrever(caminho_audio: Path, *, carregar_modelo=_modelo_padrao) -> Resultado:
    modelo = carregar_modelo()
    # Sem language="pt": fixar o idioma faria um áudio em espanhol virar português plausível e
    # errado. Deixamos o modelo detectar e util() decide.
    segmentos, info = modelo.transcribe(str(caminho_audio), language=None)
    texto = " ".join(s.text.strip() for s in segmentos).strip()
    return Resultado(texto, info.language, info.language_probability)


def util(r: Resultado) -> bool:
    """Dá para extrair receita daqui? Não, se não há palavra alguma ou se o áudio não é português."""
    if not any(c.isalnum() for c in r.texto):
        return False
    if r.idioma != "pt" and r.probabilidade_idioma >= _PROBABILIDADE_MINIMA_ESTRANGEIRO:
        return False
    return True
