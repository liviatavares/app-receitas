import type { SupabaseClient } from "@supabase/supabase-js";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Cópia do que a limpeza vai apagar.
 *
 * `reset()` apaga as tabelas de uso antes e depois de cada teste, e o banco dos testes é o mesmo
 * banco de uso (`127.0.0.1:54321` nos dois `.env`). Em 28/12/2026 isso levou dez links
 * enfileirados, sem cópia nenhuma: o heap já tinha sido truncado pelo autovacuum quando fomos
 * procurar. Esta função não impede o apagamento — ninguém lembra de rodar uma proteção que
 * precisa ser lembrada. Ela torna o apagamento reversível.
 *
 * Só as tabelas que `reset()` esvazia por completo entram. `ingredients` e `tags` ficam de fora
 * porque o reset as ressincroniza com o seed em vez de zerá-las.
 */
export const TABELAS = ["import_queue", "recipes", "pantry", "no_list", "ingredient_aliases"] as const;

/** Grava a cópia em `dir` e devolve o caminho; devolve `null` quando não havia nada a perder. */
export async function salvarAntesDeLimpar(db: SupabaseClient, dir: string): Promise<string | null> {
  const tabelas: Record<string, unknown[]> = {};
  let total = 0;
  for (const t of TABELAS) {
    const { data, error } = await db.from(t).select("*");
    if (error) throw new Error(`salvaguarda, lendo ${t}: ${error.message}`);
    tabelas[t] = data ?? [];
    total += tabelas[t].length;
  }
  if (total === 0) return null;

  await mkdir(dir, { recursive: true });
  const caminho = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(caminho, JSON.stringify({ gravado_em: new Date().toISOString(), tabelas }, null, 2));
  return caminho;
}
