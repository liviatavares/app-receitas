"use server";

// Sem `next/*` aqui (os testes importam este módulo); a revalidação fica em page.tsx.
// Nada aqui baixa ou extrai: só põe na fila e muda estado da fila.
import { getDb } from "@/lib/supabase/db";
import { origemDoLink, separarLinhas } from "@/lib/links";

export type ResultadoLote = { enfileirados: number; repetidos: number; ignorados: string[] };

const LOTE_CONSULTA = 50; // `in` vai na URL do PostgREST; 88 links de uma vez estouram folgado

async function jaExistem(tabela: "recipes" | "import_queue", coluna: "source_url" | "url", links: string[]) {
  const achados = new Set<string>();
  for (let i = 0; i < links.length; i += LOTE_CONSULTA) {
    const { data, error } = await getDb()
      .from(tabela)
      .select(coluna)
      .in(coluna, links.slice(i, i + LOTE_CONSULTA));
    if (error) throw new Error(`Não consegui conferir ${tabela}: ${error.message}`);
    for (const r of (data ?? []) as unknown as Record<string, string>[]) achados.add(r[coluna]);
  }
  return achados;
}

export async function enfileirar(texto: string): Promise<ResultadoLote> {
  const { links, ignorados } = separarLinhas(texto);
  if (links.length === 0) return { enfileirados: 0, repetidos: 0, ignorados };

  const [receitas, naFila] = await Promise.all([
    jaExistem("recipes", "source_url", links),
    jaExistem("import_queue", "url", links),
  ]);
  const novos = links.filter((l) => !receitas.has(l) && !naFila.has(l));

  if (novos.length > 0) {
    const { error } = await getDb()
      .from("import_queue")
      // A unique em url é a garantia; a conferência acima só serve para contar `repetidos`.
      // ignoreDuplicates: um conflito (colagem concorrente) não aborta o lote inteiro.
      .upsert(novos.map((url) => ({ url, source: origemDoLink(url) })), {
        onConflict: "url",
        ignoreDuplicates: true,
      });
    if (error) throw new Error(`Não consegui enfileirar: ${error.message}`);
  }
  return { enfileirados: novos.length, repetidos: links.length - novos.length, ignorados };
}

/** Falhou -> pendente, para o worker pegar de novo. Não toca em linha que não falhou. */
export async function retentar(id: string): Promise<void> {
  const { error } = await getDb()
    .from("import_queue")
    .update({ status: "pending", error: null })
    .eq("id", id)
    .eq("status", "failed");
  if (error) throw new Error(`Não consegui retentar: ${error.message}`);
}
