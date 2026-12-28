"""A mesma rede do lado TypeScript, para a suíte do Python.

Em 28/12/2026 eu construí a salvaguarda só no Vitest (`tests/global-setup.ts`) e dei o assunto
por encerrado. Duas horas depois o pytest apagou os mesmos dez links: `conftest.py` limpa as
mesmas tabelas, no mesmo banco. Meia rede não é rede.
"""
import json

from worker.tests.conftest import reset
from worker.tests.salvaguarda import TABELAS, salvar_antes_de_limpar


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


def test_toda_tabela_que_a_limpeza_esvazia_esta_na_copia(cli):
    """Irmão do teste de deriva do lado TypeScript, e ele faltava.

    A primeira versão desta lista repetia, palavra por palavra, o comentário que o lado TypeScript
    já tinha declarado errado: dizia que `ingredients` e `tags` ficavam de fora "porque o reset as
    ressincroniza com o seed". O reset apaga TODO ingrediente fora dos nove básicos, e `recipes`
    cascateia para `recipe_ingredients` — então a cópia gravava a receita e deixava os ingredientes
    dela para trás. Restaurar devolveria as receitas VAZIAS, parecendo inteiras.

    Mede o que `reset()` FAZ, não o que alguém lembrou de listar.
    """
    todas = ("ingredients", "tags", "assumed_basics", "import_queue", "ingredient_aliases",
             "no_list", "pantry", "recipes", "recipe_ingredients", "recipe_tags")

    def conta():
        return {t: len(cli.table(t).select("id" if t not in
                ("pantry", "no_list", "assumed_basics", "recipe_tags") else "ingredient_id"
                if t != "recipe_tags" else "recipe_id").execute().data) for t in todas}

    ing = cli.table("ingredients").insert({"canonical_name": "ingrediente-de-deriva"}).execute().data[0]
    tag = cli.table("tags").insert({"name": "etiqueta-de-deriva", "kind": "style"}).execute().data[0]
    rec = cli.table("recipes").insert({"source_url": "https://tiktok.com/@d/video/9", "title": "t",
                                       "status": "incomplete"}).execute().data[0]
    cli.table("recipe_ingredients").insert({"recipe_id": rec["id"], "ingredient_id": ing["id"],
                                            "raw_text": "x"}).execute()
    cli.table("recipe_tags").insert({"recipe_id": rec["id"], "tag_id": tag["id"]}).execute()
    cli.table("pantry").insert({"ingredient_id": ing["id"]}).execute()
    cli.table("no_list").insert({"ingredient_id": ing["id"]}).execute()
    cli.table("assumed_basics").insert({"ingredient_id": ing["id"]}).execute()
    cli.table("ingredient_aliases").insert({"ingredient_id": ing["id"], "alias": "apelido-de-deriva"}).execute()
    cli.table("import_queue").insert({"url": "https://tiktok.com/@d/video/8", "source": "tiktok"}).execute()

    antes = conta()
    reset(cli)
    depois = conta()

    perderam = [t for t in todas if depois[t] < antes[t]]
    assert perderam, "a limpeza não apagou nada; o teste não está medindo o que acha que mede"
    assert [t for t in perderam if t not in TABELAS] == []
