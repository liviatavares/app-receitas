"""Fixtures contra o Postgres local real (sem mocks), no espírito de tests/helpers/db.ts.

Antes e depois de cada teste o banco volta ao estado conhecido: dados de uso
apagados, 9 básicos e 7 etiquetas do seed preservados.
"""
from datetime import datetime, timedelta, timezone

import pytest

from worker import config, db
from worker.tests.porta import porta_de_teste
from worker.tests.salvaguarda import salvar_antes_de_limpar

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


@pytest.fixture(scope="session")
def salvaguarda_do_banco():
    """Roda UMA vez por rodada, antes do primeiro `reset()`: é o único instante em que o banco
    ainda tem o que estava lá antes da suíte. Depois disso, o que houver nas tabelas é lixo de
    teste. Veja `worker/tests/salvaguarda.py` para o porquê.

    A RECUSA vem antes da cópia: a cópia é o último recurso, e em 30/12/2026 foi a única coisa
    entre esta bateria e as 58 receitas dela. Veja `worker/tests/porta.py`."""
    cfg = config.carregar()
    porta_de_teste(cfg.supabase_url)
    caminho = salvar_antes_de_limpar(db.cliente(cfg))
    if caminho:
        print(f"\n  O banco tinha dados de uso. Cópia antes da limpeza: {caminho}\n")
    return caminho


@pytest.fixture
def cli(salvaguarda_do_banco):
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


# --- gravação: constantes, fixture da receita curada e ajudantes de leitura ---

URL = "https://tiktok.com/@c/video/1"  # a url da fila que `gravar` recebe nos testes de gravação
AGORA = datetime.now(timezone.utc)
# Folga de um dia, não de microssegundos: o teste do `>` estrito não pode depender do relógio.
ONTEM = AGORA - timedelta(days=1)


def _iso(momento):
    return momento.isoformat() if momento is not None else None


def _id_do_ingrediente(cli, nome):
    achado = cli.table("ingredients").select("id").eq("canonical_name", nome).execute().data
    if achado:
        return achado[0]["id"]
    return cli.table("ingredients").insert({"canonical_name": nome}).execute().data[0]["id"]


@pytest.fixture
def receita_curada(cli):
    """Receita que uma pessoa mexeu (ou não), nascendo SEMPRE em `source_url` (padrão: URL).

    É isso que impede o grupo do contrato de passar por acidente: se a receita curada
    nascesse noutra url, `gravar(url=URL)` criaria uma segunda linha e o "ela não perdeu
    nada" seria verdade com o portão quebrado. Os testes ainda conferem o id devolvido.

    `ingredientes`: lista de `"nome"` ou `("nome", {coluna: valor})`.
    `etiquetas`: lista de nomes que já existem em `tags`.
    """
    def criar(*, source_url=URL, titulo="Receita curada", ingredientes=(), etiquetas=(),
              manual_edit_at=None, transcript_pasted_at=None, raw_transcript=None,
              status="complete", instructions=None, caption=None):
        rid = cli.table("recipes").insert({
            "source_url": source_url, "title": titulo, "status": status,
            "manual_edit_at": _iso(manual_edit_at),
            "transcript_pasted_at": _iso(transcript_pasted_at),
            "raw_transcript": raw_transcript, "instructions": instructions, "caption": caption,
        }).execute().data[0]["id"]
        for item in ingredientes:
            nome, colunas = (item, {}) if isinstance(item, str) else item
            cli.table("recipe_ingredients").insert(
                {"recipe_id": rid, "ingredient_id": _id_do_ingrediente(cli, nome), **colunas}
            ).execute()
        for nome in etiquetas:
            tag = cli.table("tags").select("id").eq("name", nome).single().execute().data
            cli.table("recipe_tags").insert({"recipe_id": rid, "tag_id": tag["id"]}).execute()
        return rid
    return criar


def recipe(cli, rid):
    return cli.table("recipes").select("*").eq("id", rid).single().execute().data


def linha_recipes(cli, url):
    return cli.table("recipes").select("*").eq("source_url", url).single().execute().data


def contar_recipes(cli):
    return len(cli.table("recipes").select("id").execute().data)


def contar_tags(cli):
    return len(cli.table("tags").select("id").execute().data)


def ids_de_ingredientes(cli):
    return sorted(r["id"] for r in cli.table("ingredients").select("id").execute().data)


def ingredientes_de(cli, rid):
    return cli.table("recipe_ingredients").select("*, ingredients(canonical_name)") \
        .eq("recipe_id", rid).execute().data


def nomes_dos_ingredientes(cli, rid):
    return sorted(l["ingredients"]["canonical_name"] for l in ingredientes_de(cli, rid))


def ingrediente(cli, rid, nome):
    return next(l for l in ingredientes_de(cli, rid) if l["ingredients"]["canonical_name"] == nome)


def etiquetas_de(cli, rid):
    linhas = cli.table("recipe_tags").select("source, tags(name)").eq("recipe_id", rid).execute().data
    return sorted(l["tags"]["name"] for l in linhas)
