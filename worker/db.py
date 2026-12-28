"""Acesso ao banco: reivindicação das duas filas e fechamento dos itens."""
from dataclasses import dataclass

from supabase import Client, create_client

from .config import Config


def cliente(cfg: Config) -> Client:
    # service role: o worker é código confiável na máquina do dono e ignora RLS.
    return create_client(cfg.supabase_url, cfg.service_role_key)


@dataclass
class ItemFila:
    id: str
    url: str
    source: str
    attempts: int


def _reivindicar(cli: Client, tabela: str, filtro, *, ignorar=(),
                 antes_do_update=lambda: None) -> dict | None:
    """Pega a linha mais antiga elegível e a muda para `processing`.

    O UPDATE só vale se a linha ainda estiver `pending`: se outra passada ganhou,
    nada volta e tentamos o próximo candidato.

    `antes_do_update` existe só para o teste de concorrência: ele roda entre o
    SELECT do candidato e o UPDATE, e assim força as duas passadas a passarem pelo
    SELECT antes de qualquer UPDATE. Em produção é um no-op.
    """
    candidatos = filtro(cli.table(tabela).select("id")).eq("status", "pending") \
        .order("created_at").execute().data
    # `ignorar` é filtrado aqui, não na query: a lista cresce com a passada (88 links = 88
    # ids) e um `not.in.(...)` com ela inteira engorda a URL do PostgREST sem necessidade,
    # já que esta consulta devolve todos os candidatos de qualquer jeito.
    for c in (c for c in candidatos if c["id"] not in ignorar):
        antes_do_update()
        res = (
            cli.table(tabela).update({"status": "processing"})
            .eq("id", c["id"]).eq("status", "pending").execute()
        )
        if res.data:
            return res.data[0]
    return None


def reivindicar_da_fila(cli: Client, *, ignorar=(), antes_do_update=lambda: None) -> ItemFila | None:
    """`ignorar`: ids que esta passada já tocou. Uma falha transitória devolve a linha para
    `pending`, e sem isto a mesma passada a pegaria de novo até gastar as três tentativas."""
    linha = _reivindicar(cli, "import_queue", lambda q: q, ignorar=set(ignorar),
                         antes_do_update=antes_do_update)
    if linha is None:
        return None
    return ItemFila(
        id=linha["id"], url=linha["url"],
        source=linha["source"], attempts=linha["attempts"],
    )


def reivindicar_transcricao_colada(cli: Client, *, ignorar=()) -> dict | None:
    """`ignorar`: mesma forma e mesmo nome de `reivindicar_da_fila`, e pelo mesmo motivo —
    `pending` não é fim de fila, então sem isto a passada pode reivindicar de novo uma receita
    que ela já tocou."""
    return _reivindicar(
        cli, "recipes", lambda q: q.not_.is_("transcript_pasted_at", "null"),
        ignorar=set(ignorar),
    )


def concluir(cli: Client, item_id: str) -> None:
    cli.table("import_queue").update({"status": "done"}).eq("id", item_id).execute()


def falhar(cli: Client, item_id: str, mensagem: str, *, permanente: bool) -> None:
    """Falha permanente fecha como `failed` sem gastar tentativa; a transitória
    devolve o item à fila (ver `devolver_para_fila`)."""
    if not permanente:
        devolver_para_fila(cli, item_id, mensagem)
        return
    cli.table("import_queue").update(
        {"status": "failed", "error": mensagem}
    ).eq("id", item_id).execute()


def devolver_para_fila(cli: Client, item_id: str, mensagem: str) -> None:
    # O SELECT seguido de UPDATE de `attempts` não é atômico de propósito: a
    # reivindicação é o mutex (só quem tem a linha `processing` mexe nela) e há um
    # único worker. Com um segundo worker ou recuperação de `processing` velho,
    # vira `attempts = attempts + 1` atômico.
    atual = cli.table("import_queue").select("attempts").eq("id", item_id).single().execute().data
    cli.table("import_queue").update(
        {"status": "pending", "attempts": atual["attempts"] + 1, "error": mensagem}
    ).eq("id", item_id).eq("status", "processing").execute()


def esgotar(cli: Client, item_id: str, mensagem: str) -> None:
    """Gasta a última tentativa e fecha como `failed`, num update só.

    É o fim da linha de uma falha transitória que bateu em `cfg.max_tentativas`. Precisa
    existir porque nem `falhar(permanente=True)` (que não encosta em `attempts`) nem
    `devolver_para_fila` (que volta para `pending`) produzem este estado. Fazê-lo em dois
    updates deixaria a linha `pending` numa janela em que outra passada a reivindicaria.

    Mesmo guarda de `devolver_para_fila`: só mexe em linha que ainda está `processing`.
    """
    atual = cli.table("import_queue").select("attempts").eq("id", item_id).single().execute().data
    cli.table("import_queue").update(
        {"status": "failed", "attempts": atual["attempts"] + 1, "error": mensagem}
    ).eq("id", item_id).eq("status", "processing").execute()


def devolver_abandonadas(cli: Client) -> int:
    """Devolve para `pending` tudo que ficou em `processing`, nas duas filas. Devolve quantas.

    **Com um worker só, `processing` é por definição linha abandonada**: ninguém a está
    processando, porque a passada que a reivindicou não existe mais. Ela fica assim quando a
    passada morre entre o `processing` e o fechamento — disco cheio no `mkdir`, `Ctrl-C`, ou a
    própria escrita de fechamento falhando. E linha presa em `processing` é pior que linha
    falhada: a tela de importar mostra "processando" sem erro e sem botão (`retentar` é
    `.eq("status", "failed")`), então ninguém a move nunca mais.

    `attempts` NÃO é zerado: a tentativa aconteceu, e zerar faria um link que falha sempre
    rodar para sempre.

    Não há recorte por tempo ("`processing` há mais de N minutos") de propósito: com um worker
    só o relógio não compra nada e abriria janela para roubar linha viva.

    **ATENÇÃO, se um dia houver um segundo worker:** esta varredura passa a roubar a linha que
    o outro está processando, e aí ela precisa de recorte por tempo (ou de `locked_by`). Junto
    com isso, o `attempts` de `devolver_para_fila` e de `esgotar` precisa virar incremento
    atômico — o comentário em `devolver_para_fila` já avisa disso pelo mesmo motivo.

    E o ponto pior, que não é o começo da passada: `pipeline` também chama esta função **de
    dentro do tratamento de `Ctrl-C`**, no meio da passada. Com dois workers, esse caminho
    devolveria para `pending` a linha que o OUTRO está processando legitimamente — e o `Ctrl-C`
    de um worker viraria reprocessamento no outro. Quem for tornar isto multi-worker precisa
    trocar aquele caminho por uma devolução dirigida a um id só, não por esta varredura.
    """
    fila = cli.table("import_queue").update({"status": "pending"}) \
        .eq("status", "processing").execute().data
    # Nas receitas, o mesmo recorte da reivindicação: `processing` sem transcrição colada não
    # é linha desta fila, e voltar para `pending` diria "na fila de extração" sem ser verdade.
    receitas = cli.table("recipes").update({"status": "pending"}) \
        .eq("status", "processing").not_.is_("transcript_pasted_at", "null").execute().data
    return len(fila) + len(receitas)
