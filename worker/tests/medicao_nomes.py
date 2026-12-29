"""Conta, por classe, os defeitos de `canonical_name` que a Livia relatou na tela.

NAO e codigo de producao (vive ao lado de `medicao.py` pelo mesmo motivo): hoje so mede. Se a
decisao for construir o guarda deterministico, isto e a semente dele.

A lista de palavras e FECHADA: o instrumento enxerga o que esta nela e nada mais. Essa e a sua
limitacao honesta, e e por isso que `medir_corpus` devolve tambem os nomes distintos de cada
rodada — para que se possa ver o que a lista deixou passar em vez de supor que nao havia nada.

As classes saem dos defeitos reais da base, nao de teoria:
  estado       "leite morno"            — estado de preparo; a regra ja existe em prompts.py:18
  variante     "requeijao light"        — versao do mesmo produto; 1 ingrediente virou 3
  categoria    "temperos"               — categoria, de "Temperos a gosto"
  nao_alimento "papel manteiga"         — nao e comida
  disjuncao    "oleo ou manteiga"       — duas coisas num nome so
  nome_longo   "fermento biologico para paes" — qualificador que nenhuma lista pega
  vazio        ""
"""
import re

from tests.medicao import normalizar

# Estado de preparo: o que foi FEITO com o ingrediente, nao o que ele e.
ESTADO = {
    "morno", "morna", "quente", "frio", "fria", "gelado", "gelada",
    "picado", "picada", "ralado", "ralada", "cozido", "cozida", "cru", "crua",
    "derretido", "derretida", "batido", "batida", "peneirado", "peneirada",
    "amassado", "amassada", "fatiado", "fatiada", "triturado", "triturada",
    "moido", "moida", "refogado", "refogada", "assado", "assada", "frito", "frita",
    "lavado", "lavada", "descascado", "descascada", "temperado", "temperada",
}

# Versao comercial do mesmo produto: nao e outro ingrediente, e outra embalagem.
VARIANTE = {
    "light", "diet", "zero", "cremoso", "cremosa", "desnatado", "desnatada",
    "semidesnatado", "semidesnatada", "integral", "tradicional", "original",
    "seco", "seca", "liquido", "liquida", "instantaneo", "instantanea",
}

# Categoria no lugar de ingrediente.
CATEGORIA = {
    "temperos", "tempero", "especiarias", "especiaria", "condimentos", "condimento",
    "legumes", "verduras", "frutas", "graos", "cereais", "oleaginosas", "ervas",
    "ingredientes", "recheio", "cobertura", "massa", "molho",
}

# Nao e comida: utensilio ou material.
NAO_ALIMENTO = {
    "papel manteiga", "papel aluminio", "papel toalha", "papel filme", "filme plastico",
    "forma", "assadeira", "liquidificador", "batedeira", "peneira", "espatula",
    "agua filtrada para lavar",
}

_PALAVRAS = re.compile(r"[a-z]+")


def classificar(nome: str | None) -> list[str]:
    """As classes de defeito deste nome, em ordem fixa. Lista vazia = nome limpo."""
    if nome is None or not nome.strip():
        return ["vazio"]
    n = normalizar(nome)
    palavras = _PALAVRAS.findall(n)
    # Para CONTAR, hifen junta: "farinha de grao-de-bico" sao 3 palavras, nao 5. Sem isto todo
    # composto legitimo com hifen (grao-de-bico, couve-flor, erva-doce) vira "nome_longo".
    palavras_contadas = n.split()
    achados = []
    if n in NAO_ALIMENTO:
        achados.append("nao_alimento")
    if " ou " in f" {n} ":
        achados.append("disjuncao")
    if CATEGORIA & set(palavras) and len(palavras) == 1:
        # "massa" sozinho e categoria; "massa de pizza" e o produto. So o nome nu conta.
        achados.append("categoria")
    if ESTADO & set(palavras):
        achados.append("estado")
    if VARIANTE & set(palavras):
        achados.append("variante")
    if len(palavras_contadas) >= 4 and not achados:
        # Qualificador que nenhuma lista pega ("fermento biologico para paes"). So quando
        # nenhuma outra classe ja explicou o nome, para nao contar o mesmo defeito duas vezes.
        achados.append("nome_longo")
    return achados


def defeito_de_titulo(titulo: str | None, url: str) -> str | None:
    if titulo is None or not titulo.strip():
        return "titulo_ausente"
    if normalizar(titulo) == normalizar(url):
        return "titulo_e_o_link"
    return None
