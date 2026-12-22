import pytest

from conftest import linha_de
from worker import config, db


def test_reivindicar_muda_para_processing_e_devolve_a_mais_antiga(cli, fila):
    fila("https://www.tiktok.com/@c/video/1", criada_em="2026-01-01")
    fila("https://www.tiktok.com/@c/video/2", criada_em="2026-01-02")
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


def test_reivindicar_transcricao_colada_so_pega_quem_tem_carimbo(cli, receita):
    receita("https://www.tiktok.com/@c/video/9", status="pending", transcript_pasted_at=None)
    assert db.reivindicar_transcricao_colada(cli) is None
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
    """Com uma linha pending, duas passadas simultâneas (cada uma com seu cliente)
    veem ambas a candidata. Só o guard `status = 'pending'` no UPDATE faz a perdedora
    voltar sem linha. Asserta o resultado observável: exatamente uma reivindicou."""
    from concurrent.futures import ThreadPoolExecutor

    fila("https://www.tiktok.com/@c/video/1")
    clientes = [db.cliente(config.carregar()) for _ in range(2)]
    with ThreadPoolExecutor(max_workers=2) as ex:
        resultados = list(ex.map(db.reivindicar_da_fila, clientes))
    assert sum(r is not None for r in resultados) == 1
