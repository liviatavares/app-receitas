/** Contagem da fila de importação por status.
 *
 *  Mora separado do serviço de propósito: contar a fila não é assunto de quem fala com o
 *  systemd. E devolve os quatro números **separados**, não uma fração: a fila guarda tudo que
 *  já passou por ela, então "6 de 94" seria verdade e mentira ao mesmo tempo — verdade sobre a
 *  tabela, mentira sobre o lote que ela acabou de colar.
 */
export type ResumoDaFila = {
  concluidos: number;
  pendentes: number;
  processando: number;
  falhados: number;
  total: number;
};

export function resumoDaFila(linhas: { status: string }[]): ResumoDaFila {
  const quantos = (s: string) => linhas.filter((l) => l.status === s).length;
  return {
    concluidos: quantos("done"),
    pendentes: quantos("pending"),
    processando: quantos("processing"),
    falhados: quantos("failed"),
    total: linhas.length,
  };
}
