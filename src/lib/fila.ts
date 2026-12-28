import type { SupabaseClient } from "@supabase/supabase-js";

/** Contagem da fila de importação por status.
 *
 *  Mora separado do serviço de propósito: contar a fila não é assunto de quem fala com o systemd.
 *  E devolve os quatro números **separados**, não uma fração: a fila guarda tudo que já passou
 *  por ela, então "6 de 94" seria verdade e mentira ao mesmo tempo — verdade sobre a tabela,
 *  mentira sobre o lote que ela acabou de colar.
 */
export type ResumoDaFila = {
  concluidos: number;
  pendentes: number;
  processando: number;
  falhados: number;
  total: number;
};

/** Os status que a tela conta. A ordem é a da leitura na tela. */
const STATUS = ["done", "pending", "processing", "failed"] as const;

/**
 * Conta no banco, com `count: "exact", head: true`: o Postgres conta e **nenhuma linha viaja**.
 *
 * Não é detalhe de desempenho, é correção. Contar no cliente obrigaria a trazer a fila inteira, e
 * o PostgREST corta em `max_rows: 1000` (`supabase/config.jsonc`): na milésima primeira linha, com
 * a ordem ascendente por `created_at`, a janela se encheria das mais velhas e os links novos
 * sumiriam da contagem — a tela dizendo "A fila está vazia" com link esperando no banco.
 */
export async function contarFila(db: SupabaseClient): Promise<ResumoDaFila> {
  const contagens = await Promise.all(
    STATUS.map(async (status) => {
      const { count, error } = await db
        .from("import_queue")
        .select("*", { count: "exact", head: true })
        .eq("status", status);
      if (error) throw new Error(`contar a fila (${status}): ${error.message}`);
      return count ?? 0;
    }),
  );
  const [concluidos, pendentes, processando, falhados] = contagens;
  return {
    concluidos,
    pendentes,
    processando,
    falhados,
    // Soma dos quatro, não um `count` sem filtro: assim o total nunca discorda das parcelas que a
    // tela mostra ao lado dele, mesmo que a tabela ganhe um status novo.
    total: concluidos + pendentes + processando + falhados,
  };
}
