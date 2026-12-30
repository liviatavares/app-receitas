"""Um período por linha, no modo de preparo.

A transcrição chega num parágrafo só, e os passos de receita já vêm separados por ponto final. A
tela numera a lista POR LINHA, então um parágrafo vira um passo gigante e ela tinha de entrar em
cada receita e dar enter em cada ponto.

A divisão é conservadora de propósito: na dúvida, NÃO divide. Um passo partido no meio ("Junte 2
col." / "de açúcar") é pior do que um parágrafo só — ela conserta o parágrafo com dois enters, mas
o passo partido ela tem de ler, entender e juntar de novo.
"""
import re

# Abreviações de receita que terminam em ponto e não terminam frase. Sem acento e em minúsculas:
# a comparação é feita sobre a palavra rebaixada.
ABREVIACOES = {
    "col", "cols", "colher", "colheres", "xic", "xicara", "xicaras",
    "aprox", "min", "mins", "seg", "segs", "hr", "hrs", "h",
    "un", "unid", "g", "kg", "mg", "ml", "l", "cm", "mm",
    "sr", "sra", "dr", "dra", "etc", "ex", "obs", "ref", "pag", "p",
}

# Candidato a fim de período: pontuação, espaço(s), e o começo de algo que parece frase nova
# (maiúscula, acentuada incluída, ou dígito). A pontuação fica no grupo 1 para voltar ao texto.
_CORTE = re.compile(r"([.!?])\s+(?=[A-ZÁÀÂÃÉÊÍÓÔÕÚÜÇ0-9])")

# A palavra imediatamente antes do ponto, para checar a lista de abreviações.
_PALAVRA_ANTES = re.compile(r"([\wÁÀÂÃÉÊÍÓÔÕÚÜÇáàâãéêíóôõúüç]+)[.!?]$")


def _e_fim_de_periodo(ate_aqui: str) -> bool:
    """`ate_aqui` termina no sinal de pontuação. Diz se ali acaba mesmo um período."""
    # Reticências: "Mistura... até" não são três frases.
    if ate_aqui.endswith("..") or ate_aqui.endswith("…"):
        return False
    m = _PALAVRA_ANTES.search(ate_aqui)
    if m and m.group(1).lower() in ABREVIACOES:
        return False
    # "1.5 xícara": dígito antes E depois do ponto. O lookahead do _CORTE já exige espaço depois,
    # então um decimal só chega aqui se vier "1. 5" — que não é decimal. Nada a fazer.
    return True


def em_linhas(texto: str | None) -> str | None:
    """Devolve `texto` com um período por linha. Conservador: na dúvida, deixa como está.

    Texto que já tem quebra de linha volta intacto — quem separou, o modelo ou ela à mão, manda.
    """
    if not texto:
        return texto
    if "\n" in texto:
        return texto

    partes: list[str] = []
    inicio = 0
    for m in _CORTE.finditer(texto):
        fim = m.end(1)
        if _e_fim_de_periodo(texto[inicio:fim]):
            partes.append(texto[inicio:fim].strip())
            inicio = m.end()
    partes.append(texto[inicio:].strip())
    return "\n".join(p for p in partes if p)
