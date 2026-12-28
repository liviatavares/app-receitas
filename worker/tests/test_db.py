import pytest

from conftest import linha_de
from worker import config, db


def test_reivindicar_muda_para_processing_e_devolve_a_mais_antiga(cli, fila):
    fila("https://www.tiktok.com/@c/video/2", criada_em="2026-01-02")
    fila("https://www.tiktok.com/@c/video/1", criada_em="2026-01-01")
    item = db.reivindicar_da_fila(cli)
    assert item.url.endswith("/1")
    assert linha_de(cli, item.id)["status"] == "processing"


def test_reivindicar_nao_pega_a_mesma_linha_duas_vezes(cli, fila):
    fila("https://www.tiktok.com/@c/video/1")
    primeiro = db.reivindicar_da_fila(cli)
    assert db.reivindicar_da_fila(cli) is None
    assert primeiro is not None


def test_reivindicar_devolve_none_com_fila_vazia(cli):
    assert db.reivindicar_da_fila(cli) is None


def test_concluir_marca_done(cli, fila):
    """A fila só esvazia por aqui. Sem isto o worker reprocessa a mesma linha para sempre."""
    fila("https://www.tiktok.com/@c/video/1")
    item = db.reivindicar_da_fila(cli)
    db.concluir(cli, item.id)
    assert linha_de(cli, item.id)["status"] == "done"
    assert db.reivindicar_da_fila(cli) is None


def test_falha_permanente_nao_gasta_tentativa(cli, fila):
    fila("https://www.tiktok.com/@c/video/1")
    item = db.reivindicar_da_fila(cli)
    db.falhar(cli, item.id, "vídeo removido", permanente=True)
    linha = linha_de(cli, item.id)
    assert linha["status"] == "failed" and linha["attempts"] == 0
    assert linha["error"] == "vídeo removido"


def test_devolver_para_fila_incrementa_tentativa(cli, fila):
    fila("https://www.tiktok.com/@c/video/1")
    item = db.reivindicar_da_fila(cli)
    db.devolver_para_fila(cli, item.id, "timeout")
    linha = linha_de(cli, item.id)
    assert linha["status"] == "pending" and linha["attempts"] == 1


def test_falhar_transitoria_devolve_para_a_fila_gastando_tentativa(cli, fila):
    fila("https://www.tiktok.com/@c/video/1")
    item = db.reivindicar_da_fila(cli)
    db.falhar(cli, item.id, "timeout", permanente=False)
    linha = linha_de(cli, item.id)
    assert linha["status"] == "pending" and linha["attempts"] == 1


def test_devolver_para_fila_nao_ressuscita_linha_ja_concluida(cli, fila):
    fila("https://www.tiktok.com/@c/video/1")
    item = db.reivindicar_da_fila(cli)
    db.concluir(cli, item.id)
    db.devolver_para_fila(cli, item.id, "chamada tardia")
    linha = linha_de(cli, item.id)
    assert linha["status"] == "done" and linha["attempts"] == 0


def test_reivindicar_transcricao_colada_so_pega_quem_tem_carimbo(cli, receita):
    receita("https://www.tiktok.com/@c/video/9", status="pending", transcript_pasted_at=None)
    assert db.reivindicar_transcricao_colada(cli) is None
    receita("https://www.tiktok.com/@c/video/7", status="complete", transcript_pasted_at="2025-01-01T00:00:00Z")
    receita("https://www.tiktok.com/@c/video/8", status="pending", transcript_pasted_at="2026-01-01T00:00:00Z")
    achada = db.reivindicar_transcricao_colada(cli)
    assert achada["source_url"].endswith("/8")


def test_config_reclama_a_variavel_que_falta(monkeypatch, tmp_path):
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    # sem isto o .env.worker real da máquina supriria a variável removida
    monkeypatch.setattr(config, "ARQUIVO_ENV", tmp_path / "nao-existe")
    monkeypatch.setenv("SUPABASE_URL", "http://127.0.0.1:54321")
    with pytest.raises(RuntimeError, match="SUPABASE_SERVICE_ROLE_KEY"):
        config.carregar()


def test_duas_passadas_concorrentes_nao_pegam_a_mesma_linha(fila):
    """Uma linha pending, duas passadas (cada uma com seu cliente). A barreira garante
    que ambas passaram pelo SELECT antes de qualquer UPDATE; só o guard
    `status = 'pending'` no UPDATE faz a perdedora voltar sem linha.
    Asserta o resultado observável: exatamente uma reivindicou."""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    fila("https://www.tiktok.com/@c/video/1")
    clientes = [db.cliente(config.carregar()) for _ in range(2)]
    barreira = Barrier(2, timeout=10)
    with ThreadPoolExecutor(max_workers=2) as ex:
        resultados = list(ex.map(
            lambda c: db.reivindicar_da_fila(c, antes_do_update=barreira.wait), clientes))
    assert sum(r is not None for r in resultados) == 1


def test_esgotar_fecha_como_failed_gastando_a_ultima_tentativa(cli, fila):
    """O teto das tentativas num update só. Devolver para a fila e depois falhar deixaria a
    linha `pending` numa janela em que outra passada poderia reivindicá-la — a corrida que a
    reivindicação fechou — e não existe estado `failed` com a última tentativa gasta sem isto."""
    fila("https://www.tiktok.com/@c/video/1")
    item = db.reivindicar_da_fila(cli)
    db.esgotar(cli, item.id, "timeout")
    linha = linha_de(cli, item.id)
    assert linha["status"] == "failed" and linha["attempts"] == 1
    assert linha["error"] == "timeout"


def test_esgotar_nao_ressuscita_linha_ja_concluida(cli, fila):
    """O guarda `status = 'processing'`: sem ele uma chamada tardia fecharia como `failed`
    uma linha que já terminou bem."""
    fila("https://www.tiktok.com/@c/video/1")
    item = db.reivindicar_da_fila(cli)
    db.concluir(cli, item.id)
    db.esgotar(cli, item.id, "chamada tardia")
    linha = linha_de(cli, item.id)
    assert linha["status"] == "done" and linha["attempts"] == 0 and linha["error"] is None


def test_reivindicar_pula_as_linhas_ja_tocadas_na_passada(cli, fila):
    """Uma falha transitória devolve a linha para `pending`, e `pending` não é fim de fila:
    sem `ignorar`, a mesma passada a reivindicaria de novo e queimaria as três tentativas
    de uma vez (e nenhuma outra linha seria processada antes dela)."""
    fila("https://www.tiktok.com/@c/video/1", criada_em="2026-01-01")
    fila("https://www.tiktok.com/@c/video/2", criada_em="2026-01-02")
    primeiro = db.reivindicar_da_fila(cli)
    db.devolver_para_fila(cli, primeiro.id, "timeout")
    segundo = db.reivindicar_da_fila(cli, ignorar={primeiro.id})
    assert segundo.url.endswith("/2")
    assert db.reivindicar_da_fila(cli, ignorar={primeiro.id, segundo.id}) is None


def test_reivindicar_colada_pula_as_receitas_ja_tocadas_na_passada(cli, receita_curada):
    """Mesmo `ignorar` da fila dos links, mesma forma, mesmo nome — e é a metade de baixo do
    que impede a fila das coladas de laçar: sem ele, `vistos` no laço não teria onde agir."""
    from conftest import AGORA
    primeira = receita_curada(source_url="https://www.tiktok.com/@c/video/1", status="pending",
                              raw_transcript="bate os ovos", transcript_pasted_at=AGORA)
    segunda = receita_curada(source_url="https://www.tiktok.com/@c/video/2", status="pending",
                             raw_transcript="bate os ovos", transcript_pasted_at=AGORA)
    assert db.reivindicar_transcricao_colada(cli, ignorar={primeira})["id"] == segunda
    assert db.reivindicar_transcricao_colada(cli, ignorar={primeira, segunda}) is None
