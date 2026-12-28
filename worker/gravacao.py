"""Gravação da receita extraída, respeitando o contrato da correção manual
(docs/contrato-worker.md).

A regra que organiza o módulo: uma linha apagada não registra intenção. Numa receita com
`manual_edit_at`, o worker nunca apaga, nunca sobrescreve `source = 'manual'`, só preenche
campo nulo e só insere linha nova se `pode_inserir`. `status` é a exceção de propósito:
é dado derivado do que está nas linhas, propriedade do worker, recalculado a cada gravação —
com uma ressalva, que é a do segundo escritor: `pending` posto pelo app é intenção, não cache,
e a escrita de fechamento não passa por cima dele (ver `_recalcular_status`).
"""
import logging
from urllib.parse import urlparse

from supabase import Client

log = logging.getLogger("worker.gravacao")

_PLATAFORMAS = {"tiktok.com": "tiktok", "instagram.com": "instagram", "youtube.com": "youtube",
                "youtu.be": "youtube"}
_MAX_CARACTERES = 60
_MAX_PALAVRAS = 4


def nome_valido(nome: str) -> bool:
    nome = nome.strip()
    return bool(nome) and len(nome) <= _MAX_CARACTERES and len(nome.split()) <= _MAX_PALAVRAS


def plataforma_de(url: str) -> str | None:
    """Pelo host da url, não por `ItemFila.source` (que diz como o link entrou na fila)."""
    host = (urlparse(url).hostname or "").lower()
    for dominio, nome in _PLATAFORMAS.items():
        if host == dominio or host.endswith("." + dominio):
            return nome
    return None


def pode_inserir(manual_edit_at, transcript_pasted_at) -> bool:
    """O portão do contrato: inserir ingrediente ou etiqueta nova. `>` estrito: carimbos
    iguais dão False e a inserção fica fechada (a direção segura; não trocar por `>=`)."""
    if manual_edit_at is None:
        return True
    return transcript_pasted_at is not None and transcript_pasted_at > manual_edit_at


def resolver_ingrediente(cli: Client, nome: str) -> str | None:
    """Id do ingrediente; cria se não existir. Só o acerto exato da RPC (nome ou apelido,
    `similarity == 1`) conta: candidato por trigrama é para a tela da despensa, onde há quem responda.
    """
    if not nome_valido(nome):
        return None
    nome = nome.strip().lower()
    for acerto in cli.rpc("resolve_ingredient", {"t": nome}).execute().data:
        if acerto["similarity"] == 1:
            return acerto["ingredient_id"]
    return cli.table("ingredients").insert({"canonical_name": nome}).execute().data[0]["id"]


def resolver_etiqueta(cli: Client, nome: str) -> str | None:
    """Id da etiqueta de nome `nome`; `None` se não existir. NUNCA cria: o conjunto de etiquetas
    é fechado de propósito (a extração já filtra o que o modelo devolve contra ele). A assimetria
    com `resolver_ingrediente` é intencional."""
    achado = cli.table("tags").select("id").eq("name", nome).execute().data
    return achado[0]["id"] if achado else None


def _por_url(cli: Client, url: str) -> dict | None:
    achado = cli.table("recipes").select("*").eq("source_url", url).execute().data
    return achado[0] if achado else None


def _preencher_nulos(atual: dict, novos: dict) -> dict:
    return {k: v for k, v in novos.items() if v is not None and atual.get(k) is None}


def _campos_da_receita(existente: dict, novos: dict) -> dict:
    """Campos da própria receita (título, instruções, porções, legenda). Em receita curada só os
    nulos são preenchidos; título igual à url é o marcador de `registrar_falha` (ninguém escreve a
    url como título), então conta como vazio. Sem curadoria, a extração nova vale."""
    novos = {k: v for k, v in novos.items() if v is not None}
    if existente["manual_edit_at"] is None:
        return novos
    atual = dict(existente)
    if atual.get("title") == existente["source_url"]:
        atual["title"] = None
    return _preencher_nulos(atual, novos)


def _gravar_ingredientes(cli: Client, rid: str, extraida, *, pode_inserir_novos: bool) -> None:
    ja = {l["ingredient_id"]: l for l in
          cli.table("recipe_ingredients").select("*").eq("recipe_id", rid).execute().data}
    vistos = set()
    for ing in extraida.ingredients:
        iid = resolver_ingrediente(cli, ing.canonical_name)
        if iid is None or iid in vistos:
            continue  # nome lixo é descartado; a receita vale mais do que o ingrediente
        vistos.add(iid)
        novos = {"raw_text": ing.raw_text, "quantity": ing.quantity, "unit": ing.unit}
        if iid in ja:
            linha = ja[iid]
            if linha["source"] == "manual":
                continue  # nunca sobrescreve o que é dela
            # Sem curadoria o delete acima já levou as linhas `auto`, então aqui só sobra `manual` (já saiu
            # pelo `continue`); logo só chega aqui em receita curada: só se preenche o que é nulo.
            mudar = _preencher_nulos(linha, novos)
            if mudar:
                cli.table("recipe_ingredients").update(mudar).eq("id", linha["id"]).execute()
        elif pode_inserir_novos:
            cli.table("recipe_ingredients").insert(
                {"recipe_id": rid, "ingredient_id": iid, "optional": ing.optional,
                 **{k: v for k, v in novos.items() if v is not None}}
            ).execute()


def _gravar_etiquetas(cli: Client, rid: str, extraida) -> None:
    """Só insere (portão já verificado pelo chamador); nunca apaga. Etiqueta que não existe é descartada."""
    for nome in extraida.tags:
        tid = resolver_etiqueta(cli, nome)
        if tid is not None:
            cli.table("recipe_tags").upsert(
                {"recipe_id": rid, "tag_id": tid, "source": "auto"},
                on_conflict="recipe_id,tag_id", ignore_duplicates=True,
            ).execute()


def _apagar_o_que_o_worker_pos(cli: Client, rid: str) -> None:
    """Só para receita SEM `manual_edit_at` (o chamador garante): não há intenção humana a proteger,
    então a reextração substitui o que o worker pôs em vez de somar ao erro da extração anterior.
    Linha `source = 'manual'` nunca sai, nem aqui: se existe, é dado dela."""
    for tabela in ("recipe_ingredients", "recipe_tags"):
        cli.table(tabela).delete().eq("recipe_id", rid).eq("source", "auto").execute()


def _recalcular_status(cli: Client, rid: str, *, sem_ingredientes: str = "incomplete") -> None:
    """`complete` com pelo menos um ingrediente e modo de preparo. Quantidade nula NÃO pesa: a regra
    nº 1 manda nular o que a fonte não disse, e "sal a gosto" é receita correta, não quebrada.
    Sai das linhas que de fato estão lá (também em receita curada): é o cache de "isto tem tudo?".

    **O `neq("status", "pending")` é o guarda do segundo escritor, e ele é o app.** `pending` numa
    receita quer dizer "alguém pediu uma extração que esta passada não fez": é o que
    `colarTranscricao` escreve, sem guarda nenhum, no instante em que ela cola a transcrição. Se
    ela colar enquanto o worker está extraindo aquela receita — janela de 50 s a 210 s, com a
    página aberta, 88 links na primeira noite —, a escrita de fechamento passaria por cima do
    `pending` dela: o texto novo ficaria salvo, o status viraria `complete`/`incomplete`, e
    **nenhuma passada pegaria aquilo nunca mais** (`reivindicar_transcricao_colada` exige
    `pending`), sem nada na tela que dissesse por quê.

    Com o guarda a escrita vira no-op, a linha fica `pending` e a passada seguinte reprocessa com
    o texto novo — que é exatamente o que ela pediu ao colar. O custo é a contagem da passada, que
    conta a receita como processada; daí a linha de log, porque contagem errada em silêncio é o
    que esta branch combate.
    """
    linhas = cli.table("recipe_ingredients").select("id").eq("recipe_id", rid).execute().data
    instrucoes = cli.table("recipes").select("instructions").eq("id", rid).single().execute().data["instructions"]
    if not linhas:
        status = sem_ingredientes
    elif instrucoes and instrucoes.strip():
        status = "complete"
    else:
        status = "incomplete"
    escrito = cli.table("recipes").update({"status": status}) \
        .eq("id", rid).neq("status", "pending").execute().data
    if not escrito:
        log.info("%s: a receita voltou para `pending` enquanto eu extraía (transcrição colada de "
                 "novo?); não escrevi o status %s, e a passada seguinte reprocessa com o texto "
                 "novo. A passada conta esta receita como processada mesmo assim.", rid, status)


def gravar(cli: Client, *, url: str, extraida, transcricao: str | None, legenda: str | None = None) -> str:
    """Cria ou atualiza a receita de `url` (exatamente a url da fila) e devolve o id."""
    existente = _por_url(cli, url)
    campos = {}
    if extraida.receita_encontrada:
        campos = {"title": extraida.title, "servings": extraida.servings, "instructions": extraida.instructions}

    if existente is None:
        # A linha só nasce depois de a extração ter voltado; `status` é recalculado ao fim.
        rid = cli.table("recipes").insert({
            "source_url": url, "source_platform": plataforma_de(url),
            "title": campos.get("title") or url, "servings": campos.get("servings"),
            "instructions": campos.get("instructions"), "status": "incomplete",
            "raw_transcript": transcricao, "caption": legenda,
        }).execute().data[0]["id"]
        curada = False
        abrir = True
    else:
        rid = existente["id"]
        curada = existente["manual_edit_at"] is not None
        abrir = pode_inserir(existente["manual_edit_at"], existente["transcript_pasted_at"])
        mudar = _campos_da_receita(existente, {**campos, "caption": legenda})
        if existente["transcript_pasted_at"] is None and transcricao is not None:
            mudar["raw_transcript"] = transcricao  # com transcrição colada, o texto é dela
        if existente["source_platform"] is None and plataforma_de(url):
            mudar["source_platform"] = plataforma_de(url)
        if mudar:
            cli.table("recipes").update(mudar).eq("id", rid).execute()

    if extraida.receita_encontrada:
        if not curada:
            _apagar_o_que_o_worker_pos(cli, rid)
        _gravar_ingredientes(cli, rid, extraida, pode_inserir_novos=abrir)
        if abrir:
            _gravar_etiquetas(cli, rid, extraida)
    _recalcular_status(cli, rid)
    return rid


def registrar_falha(cli: Client, *, url: str, legenda: str | None = None) -> str:
    """Garante a linha em `recipes` para ela poder colar a transcrição. O motivo não mora aqui
    (não há coluna): fica em `import_queue.error`, por `db.falhar`.

    `title = url` só ao CRIAR. Numa linha que já existe o título pode ser dela e nunca é tocado."""
    existente = _por_url(cli, url)
    if existente is None:
        return cli.table("recipes").insert({
            "source_url": url, "source_platform": plataforma_de(url), "title": url,
            "status": "failed", "caption": legenda,
        }).execute().data[0]["id"]
    rid = existente["id"]
    mudar = _campos_da_receita(existente, {"caption": legenda})
    if mudar:
        cli.table("recipes").update(mudar).eq("id", rid).execute()
    # 'failed' só quando não há ingrediente a perder de vista; senão o status volta a refletir as linhas.
    _recalcular_status(cli, rid, sem_ingredientes="failed")
    return rid
