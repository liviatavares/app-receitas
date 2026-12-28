"""Cópia do que a limpeza da suíte vai apagar.

Irmã de `tests/helpers/salvaguarda.ts`, e existe pelo mesmo motivo: `.env.worker` e `.env.test`
apontam para o mesmo Postgres local, então o banco dos testes é o banco de uso. `conftest.reset()`
esvazia as tabelas antes e depois de CADA teste. Em 28/12/2026 isso levou dez links enfileirados,
e levou de novo duas horas depois, porque a primeira versão desta rede só cobria o Vitest.

Grava no MESMO lugar que o lado TypeScript (`tests/.backup-banco/`), de propósito: um só lugar
para procurar quando algo sumir.
"""
import json
from datetime import datetime, timezone
from pathlib import Path

# Toda tabela que `reset()` esvazia OU PODA, na ordem das chaves estrangeiras (quem é apontado vem
# antes de quem aponta), para que uma restauração possa seguir a lista de cima a baixo.
#
# A primeira versão desta lista dizia que `ingredients` e `tags` ficavam de fora "porque o reset as
# ressincroniza com o seed", e isso estava errado do mesmo jeito perigoso que no lado TypeScript: o
# reset apaga TODO ingrediente fora dos nove básicos, e `recipes` cascateia para
# `recipe_ingredients`. A cópia gravava a receita e deixava os ingredientes dela para trás, então
# restaurar devolveria as receitas VAZIAS, parecendo inteiras.
# `tests/test_salvaguarda.py` trava isso medindo o que `reset()` faz.
TABELAS = (
    "ingredients",
    "tags",
    "assumed_basics",
    "import_queue",
    "ingredient_aliases",
    "no_list",
    "pantry",
    "recipes",
    "recipe_ingredients",
    "recipe_tags",
)

# Quais dessas são DADO DELA. `ingredients`, `tags` e `assumed_basics` ficam de fora da DECISÃO
# porque o reset as ressincroniza com a semente: elas nunca ficam vazias, e somá-las faria a rede
# dizer "tinha dado a perder" em todo banco recém-limpo, enchendo a pasta de cópias de banco vazio.
# Elas continuam sendo SALVAS; só não contam para decidir se vale gravar.
TABELAS_DE_USO = (
    "import_queue",
    "ingredient_aliases",
    "no_list",
    "pantry",
    "recipes",
    "recipe_ingredients",
    "recipe_tags",
)

PASTA_PADRAO = Path(__file__).resolve().parents[2] / "tests" / ".backup-banco"


def salvar_antes_de_limpar(cli, pasta=None):
    """Grava a cópia e devolve o caminho; `None` quando não havia nada a perder."""
    pasta = Path(pasta) if pasta is not None else PASTA_PADRAO
    tabelas = {t: cli.table(t).select("*").execute().data or [] for t in TABELAS}
    if not any(tabelas[t] for t in TABELAS_DE_USO):
        return None
    pasta.mkdir(parents=True, exist_ok=True)
    agora = datetime.now(timezone.utc)
    caminho = pasta / f"{agora.isoformat().replace(':', '-').replace('.', '-')}-pytest.json"
    caminho.write_text(
        json.dumps({"gravado_em": agora.isoformat(), "tabelas": tabelas}, indent=2, ensure_ascii=False)
    )
    return caminho
