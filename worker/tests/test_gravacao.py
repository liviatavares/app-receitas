"""Gravação: o que entra no banco, e principalmente o que NÃO entra numa receita curada.

Todo teste que planta uma receita usa `receita_curada`, que nasce em `URL`: se `gravar` criasse
uma segunda linha em vez de achar a curada, o teste cairia (mutar o
padrão da fixture para outra url derruba 26 testes). Os testes do grupo "contrato" ainda conferem às claras que `gravar`
devolveu o id da receita curada e que a contagem de `recipes` não mudou.
"""
import logging

import pytest

from conftest import (
    AGORA, ONTEM, URL, contar_recipes, contar_tags, etiquetas_de, ids_de_ingredientes,
    ingrediente, ingredientes_de, linha_recipes, nomes_dos_ingredientes, recipe,
)
from worker import gravacao
from worker.extracao import IngredienteExtraido, ReceitaExtraida


def receita_com(ingredientes=(), *, instructions=None, tags=(), title="Receita", servings=None):
    """`ingredientes`: tuplas (nome, quantidade[, raw_text])."""
    lista = []
    for t in ingredientes:
        nome, qtd, *resto = t
        lista.append(IngredienteExtraido(canonical_name=nome, quantity=qtd,
                                         raw_text=resto[0] if resto else None))
    return ReceitaExtraida(receita_encontrada=True, title=title, servings=servings,
                           instructions=instructions, ingredients=lista, tags=list(tags))


def receita_minima():
    return receita_com([("frango", None)])


def sem_receita():
    return ReceitaExtraida(receita_encontrada=False, title=None, ingredients=[], tags=[])


# --- nomes, plataforma, etiqueta ---

@pytest.mark.parametrize("nome,esperado", [
    ("frango", True), ("leite de coco", True), ("", False), ("   ", False),
    ("x" * 61, False), ("x" * 60, True),
    ("a b c d", True), ("a b c d e", False),
    ("500g de frango desossado sem pele", False),
])
def test_nome_valido(nome, esperado):
    assert gravacao.nome_valido(nome) is esperado


@pytest.mark.parametrize("url,esperado", [
    ("https://www.tiktok.com/@c/video/1", "tiktok"),
    ("https://vm.tiktok.com/ZMabc/", "tiktok"),
    ("https://www.instagram.com/reel/abc/", "instagram"),
    ("https://instagram.com/reel/abc", "instagram"),
    ("https://youtube.com/shorts/abc", "youtube"),
    ("https://exemplo.desconhecido/x", None),
    ("https://nao-e-tiktok.com.exemplo.com/x", None),
])
def test_plataforma_vem_do_host(url, esperado):
    assert gravacao.plataforma_de(url) == esperado


def test_ingrediente_existente_e_reaproveitado_sem_criar_outro(cli):
    antes = ids_de_ingredientes(cli)
    gravacao.gravar(cli, url=URL, extraida=receita_com([("Cebolas", None)]), transcricao="t")
    assert ids_de_ingredientes(cli) == antes  # "Cebolas" normaliza para "cebola", que já existe no seed


def test_ingrediente_novo_e_criado_minusculo_e_sem_espaco_nas_pontas(cli):
    antes = ids_de_ingredientes(cli)
    novo = gravacao.resolver_ingrediente(cli, "  Frango ")
    assert novo is not None and novo not in antes
    assert gravacao.resolver_ingrediente(cli, "frango") == novo  # e na segunda vez reaproveita
    achado = cli.table("ingredients").select("canonical_name").eq("id", novo).single().execute().data
    assert achado["canonical_name"] == "frango"


def test_resolver_ingrediente_com_nome_invalido_devolve_none_e_nao_cria(cli):
    antes = ids_de_ingredientes(cli)
    assert gravacao.resolver_ingrediente(cli, "500g de frango desossado sem pele") is None
    assert ids_de_ingredientes(cli) == antes


def test_etiqueta_existente_e_resolvida(cli):
    assert gravacao.resolver_etiqueta(cli, "janta") is not None


def test_etiqueta_inexistente_devolve_none_e_nunca_e_criada(cli):
    """Ingrediente novo é criado; etiqueta nova NÃO. O conjunto é fechado de propósito: se
    isto criasse, a filtragem da extração viraria enfeite e o modelo passaria a inventar categorias."""
    antes = contar_tags(cli)
    assert gravacao.resolver_etiqueta(cli, "categoria inventada pelo modelo") is None
    assert contar_tags(cli) == antes


def test_gravar_descarta_etiqueta_inexistente_sem_erro_e_sem_criar(cli):
    antes = contar_tags(cli)
    rid = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", None)], tags=["inventada", "janta"]),
                          transcricao="t")
    assert etiquetas_de(cli, rid) == ["janta"]
    assert contar_tags(cli) == antes


# --- gravação de receita nova ---

def test_source_url_e_exatamente_a_url_da_fila(cli):
    url = "https://vm.tiktok.com/ZMabc/"
    gravacao.gravar(cli, url=url, extraida=receita_minima(), transcricao="t")
    assert linha_recipes(cli, url)["source_url"] == url


def test_quantidade_nula_nao_torna_a_receita_incompleta(cli):
    """Regra nº 1: a fonte que diz "sal a gosto" não deu medida, e quantity=None é a extração
    CORRETA. Se isto virasse incomplete, o rótulo apareceria em quase toda receita e não diria nada."""
    e = receita_com([("frango", 500.0), ("sal", None)], instructions="Doura.")
    rid = gravacao.gravar(cli, url=URL, extraida=e, transcricao="t")
    assert recipe(cli, rid)["status"] == "complete"


def test_sem_instrucoes_nasce_incomplete(cli):
    rid = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 500.0)]), transcricao="t")
    assert recipe(cli, rid)["status"] == "incomplete"


@pytest.mark.parametrize("instrucoes", [None, "", "   "])
def test_sem_modo_de_preparo_nasce_incomplete_mesmo_com_todas_as_quantidades(cli, instrucoes):
    e = receita_com([("frango", 500.0)], instructions=instrucoes)
    rid = gravacao.gravar(cli, url=URL, extraida=e, transcricao="t")
    assert recipe(cli, rid)["status"] == "incomplete"


def test_com_tudo_nasce_complete(cli):
    e = receita_com([("frango", 500.0)], instructions="Doura o frango.")
    rid = gravacao.gravar(cli, url=URL, extraida=e, transcricao="t")
    assert recipe(cli, rid)["status"] == "complete"


def test_receita_encontrada_com_zero_ingredientes_nasce_incomplete(cli):
    """`all([])` é verdadeiro: sem esta regra, receita sem ingrediente nenhum viraria complete."""
    e = receita_com([], instructions="Doura.")
    rid = gravacao.gravar(cli, url=URL, extraida=e, transcricao="t")
    assert recipe(cli, rid)["status"] == "incomplete"


def test_grava_titulo_porcoes_e_modo_de_preparo(cli):
    e = receita_com([("frango", 1.0)], title="Frango assado", servings=4, instructions="Assa.")
    linha = recipe(cli, gravacao.gravar(cli, url=URL, extraida=e, transcricao="t"))
    assert (linha["title"], linha["servings"], linha["instructions"]) == ("Frango assado", 4, "Assa.")


@pytest.mark.parametrize("nome", ["", "   ", "500g de frango desossado sem pele", "x" * 61])
def test_nome_canonico_lixo_e_descartado_sem_derrubar_a_receita(cli, nome):
    e = receita_com([(nome, None), ("frango", None)])
    rid = gravacao.gravar(cli, url=URL, extraida=e, transcricao="t")
    assert nomes_dos_ingredientes(cli, rid) == ["frango"]
    assert recipe(cli, rid)["status"] == "incomplete"


def test_dois_nomes_que_resolvem_no_mesmo_ingrediente_viram_uma_linha(cli):
    e = receita_com([("cebola", 1.0), ("Cebolas", 2.0)])
    rid = gravacao.gravar(cli, url=URL, extraida=e, transcricao="t")
    assert nomes_dos_ingredientes(cli, rid) == ["cebola"]


def test_todo_ingrediente_gravado_e_source_auto(cli):
    rid = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 500.0)], tags=["janta"]),
                          transcricao="t")
    assert {l["source"] for l in ingredientes_de(cli, rid)} == {"auto"}
    fontes = cli.table("recipe_tags").select("source").eq("recipe_id", rid).execute().data
    assert {l["source"] for l in fontes} == {"auto"}


def test_etiquetas_da_extracao_sao_gravadas(cli):
    rid = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", None)], tags=["janta", "rápida"]),
                          transcricao="t")
    assert etiquetas_de(cli, rid) == ["janta", "rápida"]


def test_gravar_duas_vezes_a_mesma_extracao_nao_duplica_nem_estoura(cli):
    e = receita_com([("frango", 500.0)], tags=["janta"])
    a = gravacao.gravar(cli, url=URL, extraida=e, transcricao="t")
    b = gravacao.gravar(cli, url=URL, extraida=e, transcricao="t")
    assert a == b and contar_recipes(cli) == 1
    assert nomes_dos_ingredientes(cli, a) == ["frango"] and etiquetas_de(cli, a) == ["janta"]


def test_transcricao_bruta_fica_guardada(cli):
    rid = gravacao.gravar(cli, url=URL, extraida=receita_minima(), transcricao="bate os ovos")
    assert recipe(cli, rid)["raw_transcript"] == "bate os ovos"


def test_legenda_fica_guardada(cli):
    """A coluna `caption` existe para isso. Perder a legenda é fazer ela recolar o que já tínhamos."""
    rid = gravacao.gravar(cli, url=URL, extraida=receita_minima(), transcricao="t",
                          legenda="receita de frango 🍛")
    assert recipe(cli, rid)["caption"] == "receita de frango 🍛"


def test_grava_a_plataforma_derivada_da_url(cli):
    rid = gravacao.gravar(cli, url="https://vm.tiktok.com/ZMabc/", extraida=receita_minima(), transcricao="t")
    assert recipe(cli, rid)["source_platform"] == "tiktok"


# --- quando não há receita nenhuma na fonte ---

def test_sem_receita_encontrada_vira_incomplete_com_a_url_de_titulo(cli):
    """Letra de música, vídeo só de montagem. `title` é not null: sem isto o insert estoura."""
    rid = gravacao.gravar(cli, url=URL, extraida=sem_receita(), transcricao="♪♪♪")
    linha = recipe(cli, rid)
    assert linha["status"] == "incomplete"
    assert linha["title"] == URL
    assert linha["raw_transcript"] == "♪♪♪"
    assert ingredientes_de(cli, rid) == []


def test_sem_receita_encontrada_nao_apaga_o_que_ela_ja_tinha(cli, receita_curada):
    rid = receita_curada(titulo="Arroz de forno", ingredientes=["frango"], manual_edit_at=AGORA)
    antes = contar_recipes(cli)
    assert gravacao.gravar(cli, url=URL, extraida=sem_receita(), transcricao="♪♪♪") == rid
    assert contar_recipes(cli) == antes
    assert recipe(cli, rid)["title"] == "Arroz de forno"
    assert nomes_dos_ingredientes(cli, rid) == ["frango"]


def test_sem_receita_encontrada_em_receita_nao_curada_tambem_nao_troca_o_titulo_por_url(cli, receita_curada):
    rid = receita_curada(titulo="Arroz de forno", instructions="Assa.")
    antes = contar_recipes(cli)
    assert gravacao.gravar(cli, url=URL, extraida=sem_receita(), transcricao="♪♪♪") == rid
    assert contar_recipes(cli) == antes
    linha = recipe(cli, rid)
    assert (linha["title"], linha["instructions"]) == ("Arroz de forno", "Assa.")


def test_extracao_vazia_em_receita_nao_curada_nao_apaga_o_que_o_worker_pos_antes(cli, receita_curada):
    """Vídeo só com trilha, ou modelo tímido: `receita_encontrada=False` não esvazia receita boa.
    Receita NÃO curada: quem protege aqui é o `receita_encontrada`, não o `not curada`."""
    rid = receita_curada(ingredientes=["frango", "arroz"], etiquetas=["almoço"])  # source='auto' (padrão)
    antes = contar_recipes(cli)
    assert gravacao.gravar(cli, url=URL, extraida=sem_receita(), transcricao="♪♪♪") == rid
    assert contar_recipes(cli) == antes
    assert nomes_dos_ingredientes(cli, rid) == ["arroz", "frango"]
    assert etiquetas_de(cli, rid) == ["almoço"]


# --- o portão, isolado ---

@pytest.mark.parametrize("manual,colada,esperado", [
    (None, None, True),          # ninguém curou
    (None, AGORA, True),
    (AGORA, None, False),        # curada, sem pedido de extração nova
    (ONTEM, AGORA, True),        # pediu extração depois de curar
    (AGORA, ONTEM, False),       # curou depois de pedir
    (AGORA, AGORA, False),       # carimbos iguais: comparação estrita, inserção fechada
])
def test_portao_de_insercao(manual, colada, esperado):
    assert gravacao.pode_inserir(manual, colada) is esperado


# --- o contrato com a correção manual: o grupo que mais importa ---

def test_receita_curada_nao_perde_ingrediente_que_ela_removeu(cli, receita_curada):
    rid = receita_curada(ingredientes=["frango"], manual_edit_at=AGORA, transcript_pasted_at=None)
    antes = contar_recipes(cli)
    devolvido = gravacao.gravar(cli, url=URL, transcricao="t",
                                extraida=receita_com([("frango", None), ("bacon", None)]))
    assert devolvido == rid and contar_recipes(cli) == antes
    assert nomes_dos_ingredientes(cli, rid) == ["frango"]  # bacon não entra


def test_receita_curada_e_vazia_tambem_nao_recebe_insercao(cli, receita_curada):
    rid = receita_curada(ingredientes=[], etiquetas=[], manual_edit_at=AGORA, transcript_pasted_at=None)
    antes = contar_recipes(cli)
    devolvido = gravacao.gravar(cli, url=URL, transcricao="t",
                                extraida=receita_com([("bacon", None)], tags=["janta"]))
    assert devolvido == rid and contar_recipes(cli) == antes
    assert nomes_dos_ingredientes(cli, rid) == []
    assert etiquetas_de(cli, rid) == []


def test_transcricao_colada_depois_da_correcao_libera_insercao(cli, receita_curada):
    rid = receita_curada(ingredientes=[], manual_edit_at=ONTEM, transcript_pasted_at=AGORA)
    antes = contar_recipes(cli)
    devolvido = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", None)], tags=["janta"]),
                                transcricao=None)
    assert devolvido == rid and contar_recipes(cli) == antes
    assert nomes_dos_ingredientes(cli, rid) == ["frango"]
    assert etiquetas_de(cli, rid) == ["janta"]


def test_correcao_depois_da_transcricao_colada_fecha_de_novo(cli, receita_curada):
    rid = receita_curada(ingredientes=[], manual_edit_at=AGORA, transcript_pasted_at=ONTEM)
    antes = contar_recipes(cli)
    devolvido = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", None)], tags=["janta"]),
                                transcricao=None)
    assert devolvido == rid and contar_recipes(cli) == antes
    assert nomes_dos_ingredientes(cli, rid) == []
    assert etiquetas_de(cli, rid) == []


def test_carimbos_iguais_mantem_a_insercao_fechada_para_ingrediente_e_etiqueta(cli, receita_curada):
    """O caso que o `>=` abriria: os dois carimbos no mesmo instante."""
    rid = receita_curada(ingredientes=[], manual_edit_at=AGORA, transcript_pasted_at=AGORA)
    antes = contar_recipes(cli)
    devolvido = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", None)], tags=["janta"]),
                                transcricao=None)
    assert devolvido == rid and contar_recipes(cli) == antes
    assert nomes_dos_ingredientes(cli, rid) == []
    assert etiquetas_de(cli, rid) == []


def test_portao_fechado_nao_apaga_etiqueta_dela_mesmo_a_extracao_vindo_sem_etiquetas(cli, receita_curada):
    rid = receita_curada(etiquetas=["almoço"], manual_edit_at=AGORA)
    antes = contar_recipes(cli)
    assert gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", None)], tags=[]),
                           transcricao="t") == rid
    assert contar_recipes(cli) == antes
    assert etiquetas_de(cli, rid) == ["almoço"]


def test_portao_aberto_so_acrescenta_nunca_apaga_ingrediente_nem_etiqueta(cli, receita_curada):
    rid = receita_curada(ingredientes=["frango"], etiquetas=["almoço"],
                         manual_edit_at=ONTEM, transcript_pasted_at=AGORA)
    gravacao.gravar(cli, url=URL, extraida=receita_com([("bacon", None)], tags=["janta"]), transcricao=None)
    assert nomes_dos_ingredientes(cli, rid) == ["bacon", "frango"]
    assert etiquetas_de(cli, rid) == ["almoço", "janta"]


def test_so_preenche_campo_nulo_de_linha_existente(cli, receita_curada):
    rid = receita_curada(ingredientes=[("frango", {"raw_text": "meu texto", "quantity": None})],
                         manual_edit_at=AGORA, transcript_pasted_at=ONTEM)
    antes = contar_recipes(cli)
    devolvido = gravacao.gravar(cli, url=URL, transcricao=None,
                                extraida=receita_com([("frango", 500.0, "500 g de frango")]))
    assert devolvido == rid and contar_recipes(cli) == antes
    linha = ingrediente(cli, rid, "frango")
    assert linha["raw_text"] == "meu texto"   # o dela fica
    assert float(linha["quantity"]) == 500.0  # o nulo é preenchido


def test_nunca_sobrescreve_linha_marcada_manual(cli, receita_curada):
    rid = receita_curada(ingredientes=[("frango", {"source": "manual", "quantity": None})],
                         manual_edit_at=ONTEM, transcript_pasted_at=AGORA)  # portão ABERTO
    antes = contar_recipes(cli)
    devolvido = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 500.0, "500 g")]),
                                transcricao=None)
    assert devolvido == rid and contar_recipes(cli) == antes
    linha = ingrediente(cli, rid, "frango")
    assert linha["quantity"] is None and linha["raw_text"] is None and linha["source"] == "manual"


def test_nunca_rebaixa_etiqueta_marcada_manual(cli, receita_curada):
    """Par do teste de ingrediente: etiqueta é outra tabela e outro caminho de código.
    Rebaixada para 'auto' agora, seria apagada na próxima reextração de receita não curada."""
    rid = receita_curada(etiquetas=["janta"], manual_edit_at=ONTEM, transcript_pasted_at=AGORA)  # portão ABERTO
    cli.table("recipe_tags").update({"source": "manual"}).eq("recipe_id", rid).execute()
    antes = contar_recipes(cli)
    assert gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", None)], tags=["janta"]),
                           transcricao=None) == rid
    assert contar_recipes(cli) == antes
    linhas = cli.table("recipe_tags").select("source").eq("recipe_id", rid).execute().data
    assert [l["source"] for l in linhas] == ["manual"]


def test_so_o_acerto_exato_conta_leite_de_vaca_nao_vira_leite_de_coco(cli):
    """Medido: a RPC devolve 'leite de coco' com similaridade 0,474 para 'leite de vaca', dentro do
    limiar de 0,4. Sem o `== 1`, o ingrediente errado entraria em silêncio e contaminaria recipe_distances."""
    coco = cli.table("ingredients").insert({"canonical_name": "leite de coco"}).execute().data[0]["id"]
    vaca = gravacao.resolver_ingrediente(cli, "leite de vaca")
    assert vaca is not None and vaca != coco
    achado = cli.table("ingredients").select("canonical_name").eq("id", vaca).single().execute().data
    assert achado["canonical_name"] == "leite de vaca"


# --- campos da receita em receita curada (D4) e status derivado (D3) ---

def test_receita_curada_so_preenche_campos_nulos_da_propria_receita(cli, receita_curada):
    rid = receita_curada(titulo="Arroz de forno", manual_edit_at=AGORA, instructions=None, caption="minha legenda")
    antes = contar_recipes(cli)
    e = receita_com([("frango", 1.0)], title="Título do modelo", servings=4, instructions="Assa.")
    assert gravacao.gravar(cli, url=URL, extraida=e, transcricao="t", legenda="legenda da fonte") == rid
    assert contar_recipes(cli) == antes
    linha = recipe(cli, rid)
    assert linha["title"] == "Arroz de forno"      # dela
    assert linha["caption"] == "minha legenda"     # dela (D4)
    assert linha["instructions"] == "Assa."        # estava nulo
    assert linha["servings"] == 4                  # estava nulo


def test_receita_curada_com_titulo_ainda_igual_a_url_recebe_o_titulo_da_extracao(cli, receita_curada):
    """Título == url é o marcador de `registrar_falha`; ninguém escreve a url como título."""
    rid = receita_curada(titulo=URL, manual_edit_at=AGORA)
    gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 1.0)], title="Frango"), transcricao="t")
    assert recipe(cli, rid)["title"] == "Frango"


def test_receita_nao_curada_e_atualizada_pela_extracao_nova(cli, receita_curada):
    rid = receita_curada(titulo=URL, status="failed", caption="velha")
    gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 1.0)], title="Frango", instructions="Assa."),
                    transcricao="t", legenda="nova")
    linha = recipe(cli, rid)
    assert (linha["title"], linha["caption"], linha["status"]) == ("Frango", "nova", "complete")


def test_nao_sobrescreve_transcricao_colada_por_ela(cli, receita_curada):
    rid = receita_curada(raw_transcript="texto que ela colou", transcript_pasted_at=AGORA)
    assert gravacao.gravar(cli, url=URL, extraida=receita_minima(), transcricao="minha transcricao") == rid
    assert recipe(cli, rid)["raw_transcript"] == "texto que ela colou"


def test_sem_transcricao_colada_a_transcricao_nova_substitui_a_antiga(cli, receita_curada):
    rid = receita_curada(raw_transcript="antiga")
    gravacao.gravar(cli, url=URL, extraida=receita_minima(), transcricao="nova")
    assert recipe(cli, rid)["raw_transcript"] == "nova"


def test_status_e_recalculado_em_receita_curada_esvaziada_e_nada_e_inserido(cli, receita_curada):
    """`status` é cache de "isto tem tudo?". Ela esvaziou a lista: não pode seguir complete
    (apareceria em "dá pra fazer agora" sem ingrediente) e o portão fechado não deixa inserir."""
    rid = receita_curada(ingredientes=[], manual_edit_at=AGORA, status="complete", instructions="Assa.")
    gravacao.gravar(cli, url=URL, extraida=receita_com([("bacon", 1.0)], instructions="Assa."), transcricao="t")
    assert recipe(cli, rid)["status"] == "incomplete"
    assert nomes_dos_ingredientes(cli, rid) == []


def test_status_vira_complete_quando_o_que_ela_curou_esta_inteiro(cli, receita_curada):
    rid = receita_curada(ingredientes=[("frango", {"quantity": 500})], manual_edit_at=AGORA,
                         status="incomplete", instructions="Assa.")
    gravacao.gravar(cli, url=URL, extraida=sem_receita(), transcricao="t")
    assert recipe(cli, rid)["status"] == "complete"


# --- reextração: substitui o que o worker pôs, só em receita não curada ---

def test_reextracao_em_receita_nao_curada_substitui_os_ingredientes(cli):
    rid = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 1.0), ("arroz", 1.0)]), transcricao="t")
    gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 1.0), ("bacon", 1.0)]), transcricao="t")
    assert nomes_dos_ingredientes(cli, rid) == ["bacon", "frango"]


def test_reextracao_em_receita_nao_curada_substitui_as_etiquetas(cli):
    rid = gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 1.0)], tags=["almoço", "rápida"]),
                          transcricao="t")
    gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 1.0)], tags=["almoço", "janta"]),
                    transcricao="t")
    assert etiquetas_de(cli, rid) == ["almoço", "janta"]


def test_reextracao_em_receita_curada_nao_apaga_nada(cli, receita_curada):
    rid = receita_curada(ingredientes=["frango", "arroz"], etiquetas=["almoço"], manual_edit_at=ONTEM,
                         transcript_pasted_at=AGORA)
    cli.table("recipe_ingredients").update({"source": "auto"}).eq("recipe_id", rid).execute()
    cli.table("recipe_tags").update({"source": "auto"}).eq("recipe_id", rid).execute()
    gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", None), ("bacon", None)], tags=["janta"]),
                    transcricao=None)
    assert nomes_dos_ingredientes(cli, rid) == ["arroz", "bacon", "frango"]
    assert etiquetas_de(cli, rid) == ["almoço", "janta"]


def test_reextracao_em_receita_nao_curada_apaga_as_auto_e_deixa_a_manual(cli, receita_curada):
    rid = receita_curada(ingredientes=[("arroz", {"source": "auto"}), ("feijão", {"source": "manual"})],
                         etiquetas=["almoço", "comfort"])
    cli.table("recipe_tags").update({"source": "manual"}).eq("recipe_id", rid) \
        .eq("tag_id", cli.table("tags").select("id").eq("name", "comfort").single().execute().data["id"]).execute()
    gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 1.0)], tags=["janta"]), transcricao="t")
    assert nomes_dos_ingredientes(cli, rid) == ["feijão", "frango"]
    assert etiquetas_de(cli, rid) == ["comfort", "janta"]


# --- registrar_falha ---

def test_registrar_falha_cria_receita_com_a_url_de_titulo(cli):
    rid = gravacao.registrar_falha(cli, url=URL)
    linha = recipe(cli, rid)
    assert linha["status"] == "failed" and linha["title"] == URL and linha["source_url"] == URL


def test_registrar_falha_guarda_a_legenda_e_a_plataforma(cli):
    rid = gravacao.registrar_falha(cli, url=URL, legenda="legenda")
    linha = recipe(cli, rid)
    assert linha["caption"] == "legenda" and linha["source_platform"] == "tiktok"


def test_registrar_falha_duas_vezes_nao_duplica(cli):
    a = gravacao.registrar_falha(cli, url=URL)
    b = gravacao.registrar_falha(cli, url=URL)
    assert a == b and contar_recipes(cli) == 1


def test_registrar_falha_nao_apaga_o_titulo_que_ela_escreveu(cli, receita_curada):
    """Ela colou transcrição, curou o título e o download falhou de novo: o título é dela."""
    rid = receita_curada(titulo="Arroz de forno", status="pending", manual_edit_at=AGORA,
                         transcript_pasted_at=ONTEM)
    antes = contar_recipes(cli)
    assert gravacao.registrar_falha(cli, url=URL) == rid and contar_recipes(cli) == antes
    assert recipe(cli, rid)["title"] == "Arroz de forno"


def test_registrar_falha_marca_failed_so_se_nao_ha_ingrediente_a_perder(cli, receita_curada):
    # `processing` e não `pending`: é o estado em que a fila das coladas de fato entrega a
    # receita a `registrar_falha` (ela foi reivindicada), e `pending` tem outro dono agora —
    # ver `test_registrar_falha_nao_passa_por_cima_de_pending`.
    vazia = receita_curada(status="processing", transcript_pasted_at=AGORA)
    gravacao.registrar_falha(cli, url=URL)
    assert recipe(cli, vazia)["status"] == "failed"


def test_registrar_falha_nao_rebaixa_receita_que_tem_ingredientes(cli, receita_curada):
    rid = receita_curada(ingredientes=[("frango", {"quantity": 1})], status="processing", manual_edit_at=ONTEM,
                         transcript_pasted_at=AGORA, instructions="Assa.")
    gravacao.registrar_falha(cli, url=URL)
    assert recipe(cli, rid)["status"] == "complete"  # recalculado, não 'failed' nem 'processing'


def test_registrar_falha_em_linha_existente_nao_curada_recalcula_status_e_nao_toca_no_titulo(cli, receita_curada):
    """A assimetria: criando, 'failed' e title=url; numa linha que já existe, status pelas linhas e title intocado."""
    rid = receita_curada(titulo="Frango da vovó", ingredientes=[("frango", {"quantity": 1})],
                         status="incomplete", instructions="Assa.")
    gravacao.registrar_falha(cli, url=URL)
    linha = recipe(cli, rid)
    assert linha["status"] == "complete" and linha["title"] == "Frango da vovó"


# --- o segundo escritor: `pending` posto pelo app é intenção, não cache ---

def test_gravar_nao_passa_por_cima_de_pending(cli, receita_curada, caplog):
    """A colagem feita DURANTE a extração daquela receita não pode ser engolida.

    `colarTranscricao` escreve `status: "pending"` sem guarda; `gravar` escrevia `status`
    sempre. Na janela da extração (50 s a 210 s medidos, com a página aberta) o worker
    terminava o texto velho e sobrescrevia o `pending` dela: o texto novo ficava salvo, o
    status virava `complete`/`incomplete`, nenhuma passada pegava aquilo nunca mais
    (`reivindicar_transcricao_colada` exige `pending`), e a tela não mostra `raw_transcript`
    para ela perceber. Agora a escrita de status vira no-op e a passada seguinte reprocessa.
    """
    rid = receita_curada(status="processing", raw_transcript="texto velho",
                         transcript_pasted_at=AGORA)
    # ela cola de novo no meio da extração: é exatamente o UPDATE de `colarTranscricao`
    cli.table("recipes").update({"raw_transcript": "texto NOVO", "status": "pending"}) \
        .eq("id", rid).execute()
    with caplog.at_level(logging.INFO, logger="worker.gravacao"):
        gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 1, "1 frango")],
                                                           instructions="Assa."),
                        transcricao=None)
    linha = recipe(cli, rid)
    assert linha["status"] == "pending"          # a receita continua reivindicável
    assert linha["raw_transcript"] == "texto NOVO"
    assert any("pending" in r.getMessage() for r in caplog.records), \
        "o no-op tem de aparecer no log: a passada conta esta receita como processada"


def test_registrar_falha_nao_passa_por_cima_de_pending(cli, receita_curada):
    """O mesmo guarda no caminho da falha, e aqui o dano seria pior: a receita sairia de
    `pending` para `failed`/`incomplete` com a transcrição dela salva e nunca extraída."""
    rid = receita_curada(status="pending", raw_transcript="texto NOVO",
                         transcript_pasted_at=AGORA)
    gravacao.registrar_falha(cli, url=URL)
    assert recipe(cli, rid)["status"] == "pending"


def test_a_receita_que_nasce_agora_tem_o_status_escrito(cli):
    """O outro lado do guarda: na fila dos links a receita nasce `incomplete` e o recálculo
    TEM de valer. Um guarda `eq("status", "processing")` — a forma mais óbvia — deixaria toda
    receita nova presa em `incomplete`, porque a linha de `recipes` nunca está `processing`
    nesse caminho: quem fica `processing` é a linha de `import_queue`."""
    gravacao.gravar(cli, url=URL, extraida=receita_com([("frango", 1, "1 frango")],
                                                       instructions="Assa."),
                    transcricao="bate os ovos")
    assert linha_recipes(cli, URL)["status"] == "complete"


def test_carne_gravada_pelo_worker_entra_na_no_list_e_vegetariano_nao(cli):
    """A SEGUNDA porta. O ingrediente nasce em dois lugares — aqui, em Python, e em
    `src/lib/ingredients.ts`, em TypeScript. A regra mora num trigger do banco justamente para não
    ser escrita duas vezes; este teste é o que pega alguém trocando o trigger por código de
    aplicação numa das portas, porque aí a outra porta para de pôr carne na no-list em silêncio.

    `carne de caju` entra junto de propósito: a semelhança dela com 'carne' é 0.50, acima do
    limiar do projeto, então ela é a prova de que o casamento é exato e não por aproximação.
    """
    gravacao.gravar(cli, url=URL, extraida=receita_com([("linguiça", 200.0), ("carne de caju", 300.0)]),
                    transcricao="t")

    def na_no_list(nome):
        ing = cli.table("ingredients").select("id").eq("canonical_name", nome).execute().data
        assert ing, f"{nome} nem foi criado"
        return len(cli.table("no_list").select("ingredient_id").eq("ingredient_id", ing[0]["id"]).execute().data)

    assert na_no_list("linguiça") == 1
    assert na_no_list("carne de caju") == 0


def test_o_preparo_nasce_com_um_periodo_por_linha(cli):
    """A tela numera a lista POR LINHA. Vindo num parágrafo só, a receita toda vira um passo e ela
    tinha de entrar em cada uma para dar enter em cada ponto final."""
    url = "https://exemplo.test/periodos"
    gravacao.gravar(cli, url=url, transcricao=None, extraida=receita_com(
        [("ovo", 2)], title="Bolo simples",
        instructions="Bata os ovos. Junte a farinha. Leve ao forno por 40 min.",
    ))
    assert linha_recipes(cli, url)["instructions"] == (
        "Bata os ovos.\nJunte a farinha.\nLeve ao forno por 40 min."
    )
