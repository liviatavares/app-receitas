"""A porta do banco, para a bateria do worker recusar o banco de USO.

Irmã de `tests/helpers/porta.ts`, e existe porque o lado Python ficou sem essa rede: em 30/12/2026
a bateria do worker rodou contra o banco de uso e apagou 58 receitas, 40 itens de despensa e 48
pares. A cópia de `salvaguarda.py` salvou o dia, mas a cópia é o último recurso — recusar é o
primeiro.

O stack de teste é o mesmo projeto com todas as portas +1000 (`supabase-test/supabase/config.jsonc`),
então a porta distingue os dois sem ambiguidade.
"""
from urllib.parse import urlparse

PORTA_DE_USO = 54321


def porta_de_teste(url: str | None) -> int:
    """A porta de `url`, se for a de um banco de teste.

    Explode se for a do banco de uso, se a url faltar, ou se não tiver porta — `reset()` apaga as
    tabelas de uso antes e depois de CADA teste, e apontar para o banco errado não dá erro, dá
    silêncio e um banco vazio.
    """
    if not url:
        raise RuntimeError(
            "SUPABASE_URL não está definida. Rode `npm run db:test` e `npm run test:env`, e chame a "
            "bateria com `npm run test:worker`."
        )
    porta = urlparse(url).port
    if porta is None:
        raise RuntimeError(f"SUPABASE_URL sem porta: {url}. A bateria precisa saber qual banco é.")
    if porta == PORTA_DE_USO:
        raise RuntimeError(
            f"RECUSADO: {url} é o banco de USO, e a bateria APAGA as tabelas de uso a cada teste. "
            "Rode `npm run test:worker`, que aponta para o stack de teste (55321)."
        )
    return porta
