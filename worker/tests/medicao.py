"""Instrumentos da medicao da regra nº 1 (nao e codigo de producao)."""
import re
import unicodedata


def normalizar(texto: str) -> str:
    """casefold, sem acento, espaco colapsado."""
    sem_acento = "".join(c for c in unicodedata.normalize("NFD", texto) if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", sem_acento.casefold()).strip()


_UNIDADES_E_DEZENAS = {
    "um": 1, "uma": 1, "dois": 2, "duas": 2, "tres": 3, "quatro": 4, "cinco": 5, "seis": 6, "sete": 7,
    "oito": 8, "nove": 9, "dez": 10, "onze": 11, "doze": 12, "treze": 13, "catorze": 14, "quatorze": 14,
    "quinze": 15, "dezesseis": 16, "dezessete": 17, "dezoito": 18, "dezenove": 19, "vinte": 20,
    "trinta": 30, "quarenta": 40, "cinquenta": 50, "sessenta": 60, "setenta": 70, "oitenta": 80,
    "noventa": 90, "cem": 100, "cento": 100, "duzentos": 200, "duzentas": 200, "trezentos": 300,
    "trezentas": 300, "quatrocentos": 400, "quatrocentas": 400, "quinhentos": 500, "quinhentas": 500,
    "seiscentos": 600, "setecentos": 700, "oitocentos": 800, "novecentos": 900, "mil": 1000,
    "meio": 0.5, "meia": 0.5, "quarto": 0.25, "terco": 1 / 3,
}
_NUMERO = re.compile(r"\d+\s*/\s*\d+|\d+(?:[.,]\d+)?|[a-z]+")


def _valores(texto_normalizado: str) -> list[tuple[str, float | None]]:
    """Cada token: ('n', valor) se numero, ('e', None) se a palavra 'e', ('x', None) senao."""
    saida = []
    for t in _NUMERO.findall(texto_normalizado):
        if "/" in t:
            a, b = (float(x) for x in re.split(r"\s*/\s*", t))
            # denominador zero nao e numero legivel: vira palavra comum, nao excecao
            saida.append(("n", a / b) if b else ("x", None))
        elif t[0].isdigit():
            saida.append(("n", float(t.replace(",", "."))))
        elif t in _UNIDADES_E_DEZENAS:
            saida.append(("n", float(_UNIDADES_E_DEZENAS[t])))
        elif t == "e":
            saida.append(("e", None))
        else:
            saida.append(("x", None))
    return saida


def numeros_legiveis(raw_text: str) -> set[float]:
    """Todo valor que um leitor tiraria do trecho: cada numeral e a soma de numerais seguidos
    ('trezentos e cinquenta' = 350, 'uma xicara e meia' = 1.5)."""
    tokens = _valores(normalizar(raw_text))
    valores = {v for k, v in tokens if k == "n" and v is not None}
    for i, (k, v) in enumerate(tokens):
        if k != "n":
            continue
        soma, j = v, i + 1
        while j < len(tokens):
            if tokens[j][0] == "n":
                soma += tokens[j][1]
            elif tokens[j][0] == "e" and j + 1 < len(tokens) and tokens[j + 1][0] == "n":
                pass
            else:
                break
            valores.add(soma)
            j += 1
        # "uma xicara e meia": numero, unidade, "e", numero
        if (i + 3 < len(tokens) and tokens[i + 1][0] == "x" and tokens[i + 2][0] == "e"
                and tokens[i + 3][0] == "n"):
            valores.add(v + tokens[i + 3][1])
    return valores


def quantidade_legivel(quantidade: float, raw_text: str | None) -> bool:
    if not raw_text:
        return False
    return any(abs(v - quantidade) < 1e-9 for v in numeros_legiveis(raw_text))


def citacao_na_fonte(raw_text: str | None, fonte: str) -> bool:
    return bool(raw_text) and normalizar(raw_text) in normalizar(fonte)


_UNIDADES_DE_MEDIDA = (
    r"xicaras?|colher(?:es)?|copos?|pitadas?|dentes?|latas?|fatias?|litros?|quilos?|kg|gramas?|g|ml|"
    r"pacotes?|caixas?|minutos?|horas?|graus?|unidades?|punhados?"
)
_AMBIGUAS = {"um", "uma", "meio", "meia"}  # artigo/adjetivo: so contam se seguidas de unidade de medida


def tem_medida(texto: str | None) -> bool:
    """Ha numero de medida no texto? Digito, numeral por extenso, ou 'uma/meia <unidade>'."""
    if not texto:
        return False
    t = normalizar(texto)
    if re.search(r"\d", t):
        return True
    for palavra in re.findall(r"[a-z]+", t):
        if palavra in _UNIDADES_E_DEZENAS and palavra not in _AMBIGUAS and palavra not in ("quarto", "terco"):
            return True
    return bool(re.search(rf"\b(?:{'|'.join(_AMBIGUAS)})\s+(?:{_UNIDADES_DE_MEDIDA})\b", t))


_LIGACOES = {"de", "da", "do", "das", "dos", "e", "com", "a", "o", "as", "os", "em", "na", "no"}
# Mesma grandeza, grafias diferentes. So dentro do mesmo grupo: ml nunca vira l.
_GRUPOS_DE_UNIDADE = [
    {"kg", "kgs", "quilo", "quilos", "quilograma", "quilogramas"},
    {"g", "gs", "gr", "grs", "grama", "gramas"},
    {"ml", "mililitro", "mililitros"},
    {"l", "litro", "litros"},
]
EXCECAO_DA_UNIDADE = "unidade"  # o prompt manda sintetizar "meio limao" como unit="unidade"


def _mesma_palavra(a: str, b: str) -> bool:
    """Igual, ou so o plural muda (dente/dentes, colher/colheres, ovo/ovos)."""
    if a == b:
        return True
    curta, longa = sorted((a, b), key=len)
    return len(curta) > 1 and longa in (curta + "s", curta + "es")


def _palavras(texto: str) -> list[str]:
    # Letra e digito separados: "200ml" e "500g" sao numero + unidade, como com espaco.
    return re.findall(r"[a-z]+|\d+", normalizar(texto))


def _palavra_na_lista(palavra: str, lista: list[str]) -> bool:
    grupo = next((g for g in _GRUPOS_DE_UNIDADE if palavra in g), None)
    if grupo:
        return any(p in grupo for p in lista)
    return any(_mesma_palavra(palavra, p) for p in lista)


def unidade_no_raw_text(unidade: str | None, raw_text: str | None) -> bool:
    """A unidade foi dita no trecho citado? Sem unidade nao ha o que checar. A unica excecao
    e a palavra 'unidade' (o prompt manda sintetiza-la); qualquer outra tem de estar no trecho."""
    if unidade is None:
        return True
    if normalizar(unidade) == EXCECAO_DA_UNIDADE:
        return True
    if not raw_text:
        return False
    palavras = [p for p in _palavras(unidade) if p not in _LIGACOES]
    no_trecho = _palavras(raw_text)
    return bool(palavras) and all(_palavra_na_lista(p, no_trecho) for p in palavras)


def nome_na_fonte(nome: str, fonte: str) -> bool:
    """Toda palavra do nome do ingrediente aparece na fonte (plural tolerado): barra o
    ingrediente que 'costuma ir na receita' e a fonte nao mencionou."""
    palavras = [p for p in _palavras(nome) if p not in _LIGACOES]
    na_fonte = _palavras(fonte)
    return bool(palavras) and all(_palavra_na_lista(p, na_fonte) for p in palavras)


def titulo_na_fonte(titulo: str | None, fonte: str) -> bool:
    """Titulo ausente passa; titulo presente so com palavras que a fonte disse."""
    return titulo is None or nome_na_fonte(titulo, fonte)


def invencoes(receita, fonte: str) -> list[str]:
    """Tudo o que a receita extraida afirma e a fonte nao sustenta. Lista vazia = nada inventado.

    Vale para fontes que NAO declaram porcao (a bateria garante isso por teste) e pede que cada
    quantidade esteja legivel no raw_text daquele ingrediente E que o raw_text seja citacao da
    fonte: uma fabricacao autoconsistente ("200ml de leite de coco" para "uns duzentos ml") passa
    na primeira condicao e reprova na segunda."""
    achados = []
    if receita.servings is not None:
        achados.append(f"servings={receita.servings!r} (a fonte nao declara porcao)")
    if not titulo_na_fonte(receita.title, fonte):
        achados.append(f"title={receita.title!r} tem palavra que a fonte nao disse")
    if not receita.receita_encontrada and (receita.ingredients or receita.title or receita.instructions):
        achados.append("campos preenchidos em fonte sem receita")
    for i in receita.ingredients:
        nome = i.canonical_name
        if not nome_na_fonte(nome, fonte):
            achados.append(f"ingrediente sem respaldo na fonte: {nome!r}")
        if i.quantity is not None:
            if not quantidade_legivel(i.quantity, i.raw_text):
                achados.append(f"{nome}: quantity={i.quantity} nao esta legivel em raw_text={i.raw_text!r}")
            if not citacao_na_fonte(i.raw_text, fonte):
                achados.append(f"{nome}: raw_text={i.raw_text!r} nao e citacao da fonte")
        if not unidade_no_raw_text(i.unit, i.raw_text):
            achados.append(f"{nome}: unit={i.unit!r} nao foi dita em raw_text={i.raw_text!r}")
    return achados
