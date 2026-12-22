"""Fixtures contra o Postgres local real (sem mocks), no espírito de tests/helpers/db.ts.

Antes e depois de cada teste o banco volta ao estado conhecido: dados de uso
apagados, 9 básicos e 7 etiquetas do seed preservados.
"""
import pytest

from worker import config, db

BASICOS = [
    "sal", "pimenta-do-reino", "orégano", "azeite", "óleo", "vinagre", "açúcar", "alho", "cebola",
]
ETIQUETAS = [
    {"name": "café da manhã", "kind": "meal"}, {"name": "almoço", "kind": "meal"},
    {"name": "janta", "kind": "meal"}, {"name": "lanche", "kind": "meal"},
    {"name": "saudável", "kind": "style"}, {"name": "rápida", "kind": "style"},
    {"name": "comfort", "kind": "style"},
]


def _em_lista(xs):
    return "(" + ",".join(f'"{x}"' for x in xs) + ")"


def _apagar_tudo(cli, tabela, coluna):
    cli.table(tabela).delete().not_.is_(coluna, "null").execute()


def reset(cli):
    """Mesmo contrato do reset() do lado TypeScript."""
    _apagar_tudo(cli, "recipes", "id")  # leva recipe_ingredients e recipe_tags (cascade)
    _apagar_tudo(cli, "pantry", "ingredient_id")
    _apagar_tudo(cli, "no_list", "ingredient_id")
    _apagar_tudo(cli, "import_queue", "id")
    _apagar_tudo(cli, "ingredient_aliases", "id")
    cli.table("ingredients").delete().not_.in_("canonical_name", BASICOS).execute()
    basicos = [
        r["id"]
        for r in cli.table("ingredients")
        .upsert([{"canonical_name": n} for n in BASICOS], on_conflict="canonical_name")
        .execute().data
    ]
    cli.table("assumed_basics").delete().not_.in_("ingredient_id", basicos).execute()
    cli.table("assumed_basics").upsert([{"ingredient_id": i} for i in basicos]).execute()
    cli.table("tags").delete().not_.in_("name", [e["name"] for e in ETIQUETAS]).execute()
    cli.table("tags").upsert(ETIQUETAS, on_conflict="name").execute()


@pytest.fixture
def cli():
    c = db.cliente(config.carregar())
    reset(c)
    try:
        yield c
    finally:
        reset(c)


@pytest.fixture
def fila(cli):
    def criar(url, *, source="tiktok", criada_em=None):
        linha = {"url": url, "source": source}
        if criada_em:
            linha["created_at"] = criada_em
        return cli.table("import_queue").insert(linha).execute().data[0]
    return criar


@pytest.fixture
def receita(cli):
    def criar(source_url, *, status="pending", transcript_pasted_at=None, title="Receita de teste"):
        return cli.table("recipes").insert({
            "source_url": source_url, "title": title, "status": status,
            "transcript_pasted_at": transcript_pasted_at,
        }).execute().data[0]
    return criar


def linha_de(cli, item_id, tabela="import_queue"):
    return cli.table(tabela).select("*").eq("id", item_id).single().execute().data
