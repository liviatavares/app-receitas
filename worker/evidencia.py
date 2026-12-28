"""O guarda mecânico da regra nº 1: o modelo extrai, ele nunca inventa.

Terceira camada da regra, depois da prosa do prompt e da bateria `llm`: uma checagem em
código que roda em toda receita, toda vez, sobre a saída de qualquer cliente (local ou
Anthropic). Degradar, nunca rejeitar — quantidade sem evidência vira null e a receita segue
inteira. Receita incompleta a spec aceita; quantidade inventada é o anti-objetivo nº 1.

Cinco checagens, cada uma com uma função pura:

A  `quantidade_legivel`  — a quantidade está legível no raw_text daquele ingrediente.
B  `citacao_na_fonte`    — o raw_text foi mesmo dito pela fonte (pulada em carrossel sem legenda).
C  `unidade_legivel`     — a unidade também está no raw_text (exceção: a sintetizada "unidade").
D  `um_justificado`      — rigor extra sobre quantity == 1, o número que o modelo inventa.
E  `servings_declarado`  — a porção foi declarada pela fonte, não deduzida pelo modelo.

Nada aqui importa `tests/medicao.py`: se o guarda e o instrumento que mede o guarda
compartilhassem o léxico, a medição não enxergaria os pontos cegos do léxico. Os pontos cegos
que a revisão da Task 4b mediu naquele arquivo (fração unicode, plural de fração, `dúzia`,
igualdade exata) estão cobertos aqui por teste próprio.
"""
import difflib
import re
import unicodedata

# Tolerância RELATIVA da comparação de números. Igualdade exata é null falso sobre quantidade
# boa: "1/3 de xícara" com quantity=0.33 é extração certa e erra 1,0% — exatamente na fronteira
# de 1%. 2% cobre a classe inteira do decimal arredondado e ainda reprova 0,3 por 1/3 (10%).
TOLERANCIA = 0.02

# Limiar da checagem B, no MEIO da banda viável medida: 293 citações reais da rodada 3 em 1,000,
# paráfrase legítima mais baixa em 0,9444, recombinação mais alta em 0,8750. Folga de 0,035 para
# baixo e 0,034 para cima. A primeira escolha (0,95) ficava no topo da banda e já reprovava
# "200 g de queijo" citando "200g de queijo" — o formato mais comum de legenda. Ver o relatório.
LIMIAR_CITACAO = 0.91

# Entre a palavra de porção e o número só pode haver PONTE: preposição de quantidade ou advérbio
# de aproximação, e nada mais ("serve de 4 a 6 pessoas", "rende cerca de 30 brigadeiros", "rende
# mais ou menos 25 coxinhas"). `com` fica de fora de propósito ("serve com dois ovos" é
# acompanhamento) e nenhum verbo, substantivo ou adjetivo entra — é o que separa regência de
# proximidade: em "serve gelado, bate três ovos" o `gelado` e o `bate` quebram a ponte.
#
# Sem isto, "Rende umas 20 bolinhas" — a forma dominante de rendimento contado em receita
# brasileira de doce — perdia o `servings`: o hedge entre o verbo e o número quebrava a ponte, e
# o lado direito não salvava porque "bolinhas" não é palavra de porção.
_PONTES_DA_PORCAO = {"de", "a", "para", "pra", "por",
                     "umas", "uns", "quase", "aproximadamente", "entre"}
# Locução de aproximação, casada como sequência e não palavra a palavra. `mais` e `em` ficam
# FORA da lista de cima de propósito: sozinhas elas aprovariam "serve mais 3 minutos" e
# "porção em 4 partes", que é a classe irmã de aprovação falsa (R2). Dentro da locução não,
# porque "mais ou menos" e "em torno de" só existem inteiras.
_LOCUCOES_DE_APROXIMACAO = (("mais", "ou", "menos"), ("em", "torno", "de"),
                            ("cerca", "de"), ("perto", "de"))
# Grandeza que uma receita nunca usa para contar o próprio rendimento: ninguém rende em horas nem
# serve em graus. Por isso esta lista é o oposto da dos hedges — curta, fechada e estável, sem
# caso legítimo do outro lado. Sem ela, "Serve em torno de 180 graus" põe "Serve: 180" na tela.
# Plural tolerado por `_mesma_palavra`, então basta o singular.
_GRANDEZAS_QUE_NAO_SAO_PORCAO = {"minuto", "hora", "dia", "semana", "mes", "ano",
                                 "grau", "vez", "segundo"}

EXCECAO_DA_UNIDADE = "unidade"  # o prompt manda sintetizar "meio limão" como unit="unidade"
ARTIGOS = {"um", "uma"}

_CARDINAIS = {
    "um": 1, "uma": 1, "dois": 2, "duas": 2, "tres": 3, "quatro": 4, "cinco": 5, "seis": 6,
    "sete": 7, "oito": 8, "nove": 9, "dez": 10, "onze": 11, "doze": 12, "treze": 13,
    "catorze": 14, "quatorze": 14, "quinze": 15, "dezesseis": 16, "dezessete": 17, "dezoito": 18,
    "dezenove": 19, "vinte": 20, "trinta": 30, "quarenta": 40, "cinquenta": 50, "sessenta": 60,
    "setenta": 70, "oitenta": 80, "noventa": 90, "cem": 100, "cento": 100, "duzentos": 200,
    "duzentas": 200, "trezentos": 300, "trezentas": 300, "quatrocentos": 400, "quatrocentas": 400,
    "quinhentos": 500, "quinhentas": 500, "seiscentos": 600, "seiscentas": 600, "setecentos": 700,
    "setecentas": 700, "oitocentos": 800, "oitocentas": 800, "novecentos": 900, "novecentas": 900,
    "mil": 1000, "meio": 0.5, "meia": 0.5,
}
# Fração por extenso, no singular E no plural (o plural era ponto cego medido do instrumento:
# ele lia 3 em "três quartos"). Multiplicam o numeral anterior: "três quartos" = 3 × 1/4.
_FRACOES = {
    "meios": 0.5, "quarto": 0.25, "quartos": 0.25, "terco": 1 / 3, "tercos": 1 / 3,
    "quinto": 0.2, "quintos": 0.2, "sexto": 1 / 6, "sextos": 1 / 6, "oitavo": 0.125,
    "oitavos": 0.125,
}
# Multiplicam o numeral anterior sem deixar de ser unidade: "uma dúzia" é tanto 12 quanto
# 1 dúzia, e pela regra "não converta" a extração certa é a segunda. O guarda lê as duas.
_MULTIPLICADORES = {"duzia": 12, "duzias": 12, "par": 2, "pares": 2}
# ¼½¾ e o bloco ⅐…⅞. O valor vem do unicodedata, não de uma tabela escrita à mão.
_FRACAO_UNICODE = {
    chr(c): unicodedata.numeric(chr(c))
    for c in list(range(0x00BC, 0x00BF)) + list(range(0x2150, 0x215F))
}

_PALAVRAS_DE_PORCAO = {
    "porcao", "porcoes", "rende", "rendem", "rendimento", "serve", "servem", "servir",
    "pessoa", "pessoas",
}

_LIGACOES = {"de", "da", "do", "das", "dos", "e", "com", "a", "o", "as", "os", "em", "na", "no",
             "um", "uma", "uns", "umas", "ao", "aos", "mais", "pra", "para", "por"}

# Mesma grandeza, grafias diferentes. Só dentro do mesmo grupo: ml nunca vira l.
_GRUPOS_DE_UNIDADE = [
    {"kg", "kgs", "quilo", "quilos", "quilograma", "quilogramas"},
    {"g", "gs", "gr", "grs", "grama", "gramas"},
    {"ml", "mililitro", "mililitros"},
    {"l", "litro", "litros"},
]

# Letra e dígito separados ("200ml" é número + unidade); fração em barra e fração unicode são
# um token só. `_TOKEN` é o reconhecimento de numeral; `_palavras` é o de palavra.
_TOKEN = re.compile(r"\d+\s*/\s*\d+|\d+(?:[.,]\d+)?|[a-z]+|[\u00bc-\u00be\u2150-\u215e]")
_PALAVRA = re.compile(r"[a-z]+|\d+")


def normalizar(texto: str) -> str:
    """casefold, sem acento, espaço colapsado."""
    sem_acento = "".join(
        c for c in unicodedata.normalize("NFD", texto) if unicodedata.category(c) != "Mn"
    )
    return re.sub(r"\s+", " ", sem_acento.casefold()).strip()


def _palavras(texto: str | None) -> list[str]:
    return _PALAVRA.findall(normalizar(texto or ""))


def _conteudo(texto: str | None) -> list[str]:
    """Palavras que afirmam alguma coisa: ligação e artigo não contam."""
    return [p for p in _palavras(texto) if p not in _LIGACOES]


def mesmo_numero(a: float, b: float) -> bool:
    """Dois números são o mesmo a menos de `TOLERANCIA` relativa."""
    return abs(a - b) <= TOLERANCIA * max(abs(a), abs(b), 1e-9)


def _classificar(texto: str, *, artigo_conta: bool) -> list[tuple[str, float | None, str]]:
    """Cada token vira ('n', valor, texto) numeral, ('f'|'m', fator, texto) multiplicador,
    ('e', None, 'e') conjunção ou ('x', None, texto) palavra comum."""
    saida = []
    for t in _TOKEN.findall(normalizar(texto)):
        if t in _FRACAO_UNICODE:
            saida.append(("n", _FRACAO_UNICODE[t], t))
        elif "/" in t:
            a, b = (float(x) for x in re.split(r"\s*/\s*", t))
            # denominador zero não é número legível: vira palavra comum, não exceção
            saida.append(("n", a / b, t) if b else ("x", None, t))
        elif t[0].isdigit():
            saida.append(("n", float(t.replace(",", ".")), t))
        elif t in _FRACOES:
            saida.append(("f", _FRACOES[t], t))
        elif t in _MULTIPLICADORES:
            saida.append(("m", _MULTIPLICADORES[t], t))
        elif t in _CARDINAIS:
            # "uns duzentos ml" é aproximação de 200, não 1: `uns`/`umas` ficam fora do léxico.
            vale = artigo_conta or t not in ARTIGOS
            saida.append(("n", float(_CARDINAIS[t]), t) if vale else ("x", None, t))
        elif t == "e":
            saida.append(("e", None, t))
        else:
            saida.append(("x", None, t))
    return saida


def numeros_legiveis(texto: str | None, *, artigo_conta: bool = True) -> set[float]:
    """Todo valor que um leitor tiraria do trecho.

    Compõe o que o português compõe: soma de numerais seguidos ("cento e cinquenta" = 150,
    "1 1/2" = 1,5, "uma colher e meia" = 1,5) e produto por fração ou multiplicador
    ("três quartos" = 0,75, "meia dúzia" = 6). Com `artigo_conta=False` o artigo
    "um"/"uma" deixa de ser numeral — é assim que a checagem D pergunta se o 1 tem outra
    justificativa além do artigo.
    """
    if not texto:
        return set()
    tokens = _classificar(texto, artigo_conta=artigo_conta)
    valores: set[float] = set()
    for i, (tipo, valor, _) in enumerate(tokens):
        if tipo != "n":
            continue
        seguinte = tokens[i + 1][0] if i + 1 < len(tokens) else None
        # "três quartos" nunca é 3; "uma dúzia", pela regra "não converta", é 1 (dúzia).
        if seguinte != "f":
            valores.add(valor)
        if seguinte in ("f", "m"):
            valores.add(valor * tokens[i + 1][1])
        for j in (i + 1, i + 2, i + 3):
            # numeral colado, "X e Y", ou "X <palavra> e Y" ("uma colher e meia")
            if j >= len(tokens) or tokens[j][0] != "n":
                continue
            meio = [t[0] for t in tokens[i + 1:j]]
            if all(t in ("e", "x") for t in meio) and meio.count("e") <= 1 and len(meio) <= 2:
                if tokens[j][1] < valor:
                    valores.add(valor + tokens[j][1])
    return valores


def quantidade_legivel(quantidade: float | None, raw_text: str | None) -> bool:
    """Checagem A: a quantidade preenchida está legível dentro do raw_text do ingrediente."""
    if quantidade is None or not raw_text:
        return False
    return any(mesmo_numero(v, quantidade) for v in numeros_legiveis(raw_text))


def _mesma_palavra(a: str, b: str) -> bool:
    """Igual, ou só o plural muda (dente/dentes, colher/colheres, ovo/ovos)."""
    if a == b:
        return True
    curta, longa = sorted((a, b), key=len)
    return len(curta) > 1 and longa in (curta + "s", curta + "es")


def _presente(palavra: str, lista: list[str], *, aproximar: bool = False) -> bool:
    """A palavra foi dita na lista? Plural tolerado e grafia de unidade tolerada dentro do
    próprio grupo. Com `aproximar`, erro de transcrição numa palavra longa também
    (`acuar` por `acucar`) — nunca em dígito, porque 200 e 2000 são parecidos e diferentes."""
    grupo = next((g for g in _GRUPOS_DE_UNIDADE if palavra in g), None)
    if grupo:
        return any(p in grupo for p in lista)
    if any(_mesma_palavra(palavra, p) for p in lista):
        return True
    if aproximar and len(palavra) >= 4 and not palavra.isdigit():
        return any(
            len(p) >= 4 and not p.isdigit()
            and difflib.SequenceMatcher(None, palavra, p).ratio() >= 0.85
            for p in lista
        )
    return False


def unidade_legivel(unidade: str | None, raw_text: str | None) -> bool:
    """Checagem C: a unidade preenchida foi dita no raw_text daquele ingrediente.

    Sem unidade não há o que checar. A única exceção é a palavra `unidade`, que o prompt manda
    sintetizar ("meio limão"); qualquer outra, inclusive `unidades`, tem de estar no trecho.
    """
    if unidade is None:
        return True
    if normalizar(unidade) == EXCECAO_DA_UNIDADE:
        return True
    if not raw_text:
        return False
    alvo = _conteudo(unidade)
    no_trecho = _palavras(raw_text)
    return bool(alvo) and all(_presente(p, no_trecho) for p in alvo)


def _cobertura_ordenada(raw_text: str, fonte: str) -> float:
    """Que fração dos caracteres da citação a fonte contém, na mesma ordem. Citação exata = 1.

    Conta **só letra e dígito**: espaço e pontuação ficam de fora dos dois lados. Com eles na
    conta, citar "200g de queijo" como "200 g de queijo" custava 0,067 de cobertura — e pôr o
    espaço é exatamente o que um modelo faz, sobre o formato mais comum de legenda do Instagram
    ("• 200g de queijo"). Medido: os três formatos colados e "1 xícara (chá) de açúcar" sobem de
    0,917–0,944 para 1,000, enquanto as recombinações caem (0,818 -> 0,778; 0,893 -> 0,870), o
    que alarga a banda viável nos dois lados ao mesmo tempo: de 0,024 para 0,069 de largura.
    """
    a = "".join(_PALAVRA.findall(normalizar(raw_text)))
    b = "".join(_PALAVRA.findall(normalizar(fonte)))
    if not a:
        return 0.0
    blocos = difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks()
    return sum(bloco.size for bloco in blocos) / len(a)


def citacao_na_fonte(raw_text: str | None, fonte: str | None) -> bool:
    """Checagem B: o raw_text é citação da fonte, não reescrita dela.

    Duas condições, e a primeira é a que pega o modo de falha nomeado pela revisão: a fonte
    disse "uns duzentos ml" e o modelo devolveu "200ml de leite de coco", que parece evidência
    e não é. O dígito 200 não está na fonte, então a palavra não foi dita. A segunda condição
    pega a remontagem que só usa palavras da fonte, mas fora de ordem.
    """
    if not raw_text or not fonte:
        return False
    na_fonte = _palavras(fonte)
    if not all(_presente(p, na_fonte, aproximar=True) for p in _conteudo(raw_text)):
        return False
    return _cobertura_ordenada(raw_text, fonte) >= LIMIAR_CITACAO


def _artigo_antes_de(raw_text: str, alvos: list[str]) -> bool:
    """O artigo "um"/"uma" vem antes de uma destas palavras, no máximo com um adjetivo no
    meio ("uma boa colher de sopa")?

    Colado importa: em "um pouco de azeite, umas duas colheres" o artigo não quantifica a
    colher, e é por isso que a distância não pode ser livre. Com "de" no meio a palavra já
    fica a três tokens — é o que separa "um ovo" (contagem) de "um fio de azeite" (nada).
    """
    tokens = _palavras(raw_text)
    return any(
        t in ARTIGOS and any(
            j < len(tokens) and _presente(tokens[j], alvos) for j in (i + 1, i + 2)
        )
        for i, t in enumerate(tokens)
    )


def um_justificado(*, unidade: str | None, raw_text: str | None, nome: str) -> bool:
    """Checagem D: o rigor extra sobre `quantity == 1`.

    Medido na rodada 3: "Bota aí um leite de coco, uns duzentos ml" devolveu `quantity=1.0`
    em 16 de 16 execuções, e as checagens A e B aprovam as duas — o "um" está no trecho e o
    trecho está na fonte. O 1 também é a invenção natural de "um pouco", "um fio", "uma
    pitada", os exemplos que o próprio prompt dá para quantity=null.

    Então, quando o único motivo de ler 1 no trecho é o artigo, o artigo tem de quantificar
    alguma coisa:
    - a unidade citada do próprio ingrediente ("uma colher de sopa", "uma lata de 400 g"); ou
    - o próprio ingrediente ("um ovo", "um limão") e, aí, o trecho não pode trazer outro
      número — se a fonte disse um número e o modelo preencheu 1, ele ignorou o que leu.
    """
    if not raw_text:
        return False
    if any(mesmo_numero(v, 1) for v in numeros_legiveis(raw_text, artigo_conta=False)):
        return True  # há 1 em dígito ou numeral que não é artigo
    da_unidade = [] if unidade is None or normalizar(unidade) == EXCECAO_DA_UNIDADE \
        else _conteudo(unidade)
    if da_unidade and _artigo_antes_de(raw_text, da_unidade):
        return True
    outro_numero = any(
        not mesmo_numero(v, 1) for v in numeros_legiveis(raw_text, artigo_conta=False)
    )
    return _artigo_antes_de(raw_text, _conteudo(nome)) and not outro_numero


def _comprimento_da_locucao(tokens: list[tuple[str, float | None, str]], j: int, passo: int) -> int:
    """Quantos tokens tem a locução de aproximação que, andando no sentido `passo`, começa em
    `j`. Zero quando não há nenhuma. A locução é casada na ordem do texto, não na da caminhada."""
    for locucao in _LOCUCOES_DE_APROXIMACAO:
        n = len(locucao)
        inicio = j - n + 1 if passo < 0 else j
        if 0 <= inicio and inicio + n <= len(tokens):
            if tuple(t[2] for t in tokens[inicio:inicio + n]) == locucao:
                return n
    return 0


def _conta_grandeza(tokens: list[tuple[str, float | None, str]], i: int) -> bool:
    """O número em `i` está contando tempo, temperatura ou frequência?

    Olha o substantivo **colado** no número à direita, pulando só outro numeral e a conjunção
    "e" ("entre 10 e 15 minutos" — a grandeza rege os dois números). É a mesma forma da regra de
    porção, que já olhava o substantivo seguinte; só diz agora o que ele não pode ser.

    Colado importa, e aqui ele corta para o outro lado: se a caminhada pulasse ponte, "Serve 4
    por dia" perderia o `servings` — ali o "dia" não é o que o 4 conta. Em "Porção para 2 dias" é,
    e essa continua reprovando porque a grandeza está colada no número.
    """
    j = i + 1
    while j < len(tokens) and (tokens[j][0] == "n" or tokens[j][2] == "e"):
        j += 1
    return j < len(tokens) and any(
        _mesma_palavra(tokens[j][2], g) for g in _GRANDEZAS_QUE_NAO_SAO_PORCAO
    )


def _vizinhos_da_porcao(tokens: list[tuple[str, float | None, str]], i: int) -> list[int]:
    """Posições onde uma palavra de porção ainda rege o número que está em `i`: coladas nele, ou
    do outro lado de uma sequência de pontes ("serve DE 4", "rende CERCA DE 30", "rende MAIS OU
    MENOS 25"). A sequência pode ter qualquer comprimento porque `_PONTES_DA_PORCAO` é fechada e
    não tem verbo nem substantivo comum: a primeira palavra de conteúdo quebra a ponte, e é isso
    que impede "serve gelado, bate três ovos" de passar. Vizinhança livre aprovaria.
    """
    vizinhos = [i - 1, i + 1]
    for passo in (-1, 1):
        j = i + passo
        while 0 <= j < len(tokens):
            # Locução antes de palavra solta: em "cerca de 30" o `de` é ponte sozinho e deixaria
            # o `cerca` órfão, que não é ponte nenhuma.
            passos = _comprimento_da_locucao(tokens, j, passo) or (
                1 if tokens[j][2] in _PONTES_DA_PORCAO else 0)
            if not passos:
                break
            j += passo * passos
            vizinhos.append(j)
    return [j for j in vizinhos if 0 <= j < len(tokens)]


def servings_declarado(servings: int | None, fonte: str | None) -> bool:
    """Checagem E: a fonte declarou essa porção.

    Medido: `servings` saiu de fontes que não declaram porção nenhuma em 23 das 80 execuções.
    Exigir só "algum numeral da fonte bate com o servings" não serve — a fonte da citação tem
    "um", "dois" e "meia", e o `servings=1` inventado passaria em 16 de 16. O número tem de
    estar perto de uma palavra que declare porção ("serve 4 pessoas", "rende 12", "2 porções").

    E **estar perto de "serve" não é ser contado por "serve"**, que era aprovação falsa — a
    direção do anti-objetivo nº 1. "Serve com um pouco de arroz", "Tempera e serve com dois ovos"
    e "Serve gelado. Bate três ovos" têm um numeral a dois ou três tokens do verbo e nenhum deles
    declara porção. Por isso o número tem de estar colado na palavra de porção, com no máximo uma
    preposição de quantidade no meio — regência, não proximidade.

    O artigo continua contando (ao contrário da checagem D): com a regra de regência, "um" colado
    numa palavra de porção praticamente só aparece quando declara mesmo ("serve uma pessoa",
    "rende uma porção"), e suprimi-lo custava essas duas sem fechar nenhum caso a mais.

    Custo conhecido e aceito, nos dois casos erro para o lado do null, que a spec aceita: "rende
    uma dúzia de cookies" com `servings=12` (12 não é token da fonte, é leitura composta), e
    "serve bem, dá para quatro", onde quem rege o número é "dá" — que não entra no léxico porque
    aceitaria "dá dois minutos no micro-ondas".
    """
    if servings is None:
        return True
    if not fonte:
        return False
    tokens = _classificar(fonte, artigo_conta=True)
    porcoes = {i for i, t in enumerate(tokens) if t[2] in _PALAVRAS_DE_PORCAO}
    return any(
        porcoes & set(_vizinhos_da_porcao(tokens, i)) and not _conta_grandeza(tokens, i)
        for i, t in enumerate(tokens)
        if t[0] == "n" and mesmo_numero(t[1], servings)
    )


def aplicar(receita, *, fonte: str | None) -> None:
    """Roda o guarda sobre a saída do modelo, degradando o que não tem evidência.

    Única função impura do módulo: mexe na receita no lugar, como a filtragem de etiquetas em
    `extrair`. Registra o que zerou nos atributos privados da `ReceitaExtraida` (mesmo
    mecanismo de `imagens_ignoradas`: fora do schema, o modelo não os vê nem os preenche).

    `fonte` é a transcrição mais a legenda. Sem texto da fonte (carrossel sem legenda) não há
    contra o que comparar o raw_text: a checagem B é pulada e isso não é falha. A, C e D
    continuam valendo, porque o raw_text é autocontido.

    Uma coisa aqui MEDE sem degradar: os números do modo de preparo que a fonte não diz. Ver o
    comentário no fim da função — é instrumento, não guarda, e de propósito.
    """
    # Guardado ANTES de qualquer mudança: quem mede a saída de `extrair` tem de conseguir medir
    # o modelo, não o guarda. Sem isto a bateria `llm` ficaria verde pelo motivo errado.
    receita._saida_do_modelo = receita.model_copy(deep=True)
    tem_fonte = bool(_palavras(fonte))
    zeradas, unidades = [], []
    for ing in receita.ingredients:
        aprovada = ing.quantity is None or (
            quantidade_legivel(ing.quantity, ing.raw_text)
            and (not tem_fonte or citacao_na_fonte(ing.raw_text, fonte))
            and (not mesmo_numero(ing.quantity, 1) or um_justificado(
                unidade=ing.unit, raw_text=ing.raw_text, nome=ing.canonical_name))
        )
        if not aprovada:
            # A unidade vai junto: medida sem número é ruído na tela, e é o que o brief manda.
            ing.quantity, ing.unit = None, None
            zeradas.append(ing.canonical_name)
        elif not unidade_legivel(ing.unit, ing.raw_text):
            # Só a unidade cai. Zerar junto um número que a fonte DISSE seria o null falso
            # que esta tarefa mais precisa evitar.
            ing.unit = None
            unidades.append(ing.canonical_name)
    if receita.servings is not None and not servings_declarado(receita.servings, fonte):
        receita.servings = None
        receita._servings_zerado = True
    receita._quantidades_zeradas = zeradas
    receita._unidades_zeradas = unidades
    # INSTRUMENTO, não guarda, e é a única coisa aqui que mede sem degradar: `instructions` é o
    # campo com número que não tem rede mecânica nenhuma e é o mais visível da tela, então
    # "asse 30 min a 180 graus" sobre "asse até dourar" chega à cozinha dela. Zerar o preparo
    # inteiro por causa de um número seria perder um preparo bom, então o texto sai como veio e
    # o número vai para o log. Sem fonte textual (carrossel sem legenda) todo número aparece
    # aqui, pela mesma razão que a checagem B é pulada: não há contra o que comparar.
    receita._numeros_no_preparo_sem_fonte = sorted(
        numeros_legiveis(receita.instructions) - numeros_legiveis(fonte))
