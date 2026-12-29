// O modo de preparo e UMA coluna de texto, e a linha e o passo. Nao e array nem tabela porque um
// passo nunca tem quebra de linha dentro: a linha carrega a mesma informacao que um array, e deixa
// o campo editavel ser um textarea em vez de um editor de lista.

// O prompt manda o modelo NAO numerar. Isto aqui e a rede: o pudim dela ja esta no banco numerado
// (veio assim antes de a regra existir) e numerar por cima daria "1. 1. Prepare a calda". O \s+
// final e o que separa marcador de medida — "1. Prepare" e marcador, "1.5 xicaras" nao e. O `$`
// cobre o marcador sozinho na linha, que e como um "1." aparece quando o numero e o texto se
// separam: sem ele, a linha "1." viraria um passo cujo conteudo e o proprio numero.
const MARCADOR = /^(?:\d+[.)]|[-*•–])(?:\s+|$)/;

/** Os passos do modo de preparo, um por linha. Texto sem quebra de linha e um passo so. */
export function passosDoPreparo(instructions: string | null | undefined): string[] {
  return (instructions ?? "")
    .split(/\r?\n/)
    .map((linha) => linha.trim().replace(MARCADOR, "").trim())
    .filter((linha) => linha.length > 0);
}
