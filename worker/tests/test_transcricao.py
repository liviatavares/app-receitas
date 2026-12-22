from pathlib import Path
from types import SimpleNamespace

import pytest

from worker import transcricao

FIXTURES = Path(__file__).parent / "fixtures"


class _Modelo:
    def __init__(self, segmentos, idioma, prob):
        self._segmentos, self._idioma, self._prob = segmentos, idioma, prob
        self.ultimo_kwargs = None

    def transcribe(self, caminho, **kwargs):
        self.ultimo_kwargs = kwargs
        segs = [SimpleNamespace(text=t) for t in self._segmentos]
        return iter(segs), SimpleNamespace(language=self._idioma, language_probability=self._prob)

    def __call__(self):  # serve como `carregar_modelo`
        return self


@pytest.fixture
def fake_modelo():
    def criar(*, segmentos, idioma, prob):
        return _Modelo(segmentos, idioma, prob)
    return criar


def _transcrever(fake_modelo, segmentos, idioma="pt", prob=0.98):
    return transcricao.transcrever(
        Path("x.wav"), carregar_modelo=fake_modelo(segmentos=segmentos, idioma=idioma, prob=prob)
    )


def test_junta_os_segmentos_em_um_texto(fake_modelo):
    r = _transcrever(fake_modelo, ["Bate os ovos.", " Junta o queijo."], prob=0.99)
    assert r.texto == "Bate os ovos. Junta o queijo."
    assert (r.idioma, r.probabilidade_idioma) == ("pt", 0.99)


def test_nao_fixa_o_idioma_em_pt(fake_modelo):
    espiao = fake_modelo(segmentos=["hola"], idioma="es", prob=0.97)
    transcricao.transcrever(Path("x.wav"), carregar_modelo=espiao)
    assert espiao.ultimo_kwargs.get("language") is None


def test_espanhol_nao_e_util(fake_modelo):
    assert transcricao.util(_transcrever(fake_modelo, ["Pollo al curry"], "es", 0.97)) is False


def test_idioma_estrangeiro_com_probabilidade_baixa_nao_e_descartado(fake_modelo):
    # abaixo de 0.5 o detector não tem convicção; o texto vazio/pontuação é que decide
    assert transcricao.util(_transcrever(fake_modelo, ["Bate os ovos."], "en", 0.49)) is True


def test_estrangeiro_em_exatamente_meio_nao_e_util(fake_modelo):
    assert transcricao.util(_transcrever(fake_modelo, ["Bate os ovos."], "en", 0.5)) is False


def test_portugues_e_util(fake_modelo):
    assert transcricao.util(_transcrever(fake_modelo, ["Bate os ovos."])) is True


def test_portugues_com_probabilidade_baixa_continua_util(fake_modelo):
    assert transcricao.util(_transcrever(fake_modelo, ["Bate os ovos."], "pt", 0.2)) is True


@pytest.mark.parametrize("texto", ["", "   ", "...", "♪♪♪", " ♪ ... ! "])
def test_texto_vazio_ou_so_pontuacao_nao_e_util(texto, fake_modelo):
    assert transcricao.util(_transcrever(fake_modelo, [texto])) is False


def test_sem_nenhum_segmento_nao_e_util(fake_modelo):
    assert transcricao.util(_transcrever(fake_modelo, [])) is False


def test_numeros_contam_como_texto(fake_modelo):
    assert transcricao.util(_transcrever(fake_modelo, ["200"])) is True


def test_modelo_padrao_carrega_uma_vez_por_processo(monkeypatch):
    cargas = []

    class Falso:
        def __init__(self, *args, **kwargs):
            cargas.append((args, kwargs))

        def transcribe(self, caminho, **kwargs):
            return iter([SimpleNamespace(text="oi")]), SimpleNamespace(language="pt", language_probability=1.0)

    monkeypatch.setattr(transcricao, "WhisperModel", Falso)
    monkeypatch.setattr(transcricao, "_modelo", None)
    transcricao.transcrever(Path("a.wav"))
    transcricao.transcrever(Path("b.wav"))
    assert len(cargas) == 1
    assert cargas[0] == (("small",), {"device": "cpu", "compute_type": "int8"})


@pytest.mark.lento
def test_transcreve_o_audio_de_verdade_com_faster_whisper():
    arquivo = FIXTURES / "audio_curto.wav"
    if not arquivo.exists():
        pytest.skip("falta tests/fixtures/audio_curto.wav")
    r = transcricao.transcrever(arquivo)
    assert r.idioma == "pt" and len(r.texto) > 10
