"""A mesma rede do lado TypeScript, para a suíte do Python.

Em 28/12/2026 eu construí a salvaguarda só no Vitest (`tests/global-setup.ts`) e dei o assunto
por encerrado. Duas horas depois o pytest apagou os mesmos dez links: `conftest.py` limpa as
mesmas tabelas, no mesmo banco. Meia rede não é rede.
"""
import json

from worker.tests.salvaguarda import salvar_antes_de_limpar


def test_grava_as_linhas_de_uso_antes_da_limpeza(cli, tmp_path):
    cli.table("import_queue").insert(
        {"url": "https://instagram.com/p/Antes", "source": "instagram", "status": "pending"}
    ).execute()
    caminho = salvar_antes_de_limpar(cli, tmp_path)
    assert caminho is not None
    salvo = json.loads(caminho.read_text())
    assert [l["url"] for l in salvo["tabelas"]["import_queue"]] == ["https://instagram.com/p/Antes"]


def test_banco_sem_dado_de_uso_nao_gera_arquivo(cli, tmp_path):
    assert salvar_antes_de_limpar(cli, tmp_path) is None
    assert list(tmp_path.iterdir()) == []
