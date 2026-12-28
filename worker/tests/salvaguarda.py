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

# As tabelas que `reset()` esvazia por completo. `ingredients` e `tags` ficam de fora porque o
# reset as ressincroniza com o seed em vez de zerá-las.
TABELAS = ("import_queue", "recipes", "pantry", "no_list", "ingredient_aliases")

PASTA_PADRAO = Path(__file__).resolve().parents[2] / "tests" / ".backup-banco"


def salvar_antes_de_limpar(cli, pasta=None):
    """Grava a cópia e devolve o caminho; `None` quando não havia nada a perder."""
    pasta = Path(pasta) if pasta is not None else PASTA_PADRAO
    tabelas = {t: cli.table(t).select("*").execute().data or [] for t in TABELAS}
    if not any(tabelas.values()):
        return None
    pasta.mkdir(parents=True, exist_ok=True)
    agora = datetime.now(timezone.utc)
    caminho = pasta / f"{agora.isoformat().replace(':', '-').replace('.', '-')}-pytest.json"
    caminho.write_text(
        json.dumps({"gravado_em": agora.isoformat(), "tabelas": tabelas}, indent=2, ensure_ascii=False)
    )
    return caminho
