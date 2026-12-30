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
 * Toda tabela que a limpeza esvazia OU PODA entra aqui, e `tests/salvaguarda.test.ts` trava essa
 * regra medindo o que `reset()` faz, não o que alguém lembrou de listar. A primeira versão desta
 * lista dizia que `ingredients` e `tags` ficavam de fora "porque o reset as ressincroniza com o
 * seed", e isso estava errado de um jeito perigoso: o reset apaga TODO ingrediente fora dos nove
 * básicos — os 46 que as receitas dela criaram, inclusive — e `recipes` cascateia para
 * `recipe_ingredients`. A cópia levava a receita e deixava os ingredientes, então restaurar
 * devolveria a receita VAZIA, parecendo inteira. Achado em 28/12/2026 antes de morder.
 *
 * A ordem é a das chaves estrangeiras, para que uma restauração possa seguir a lista de cima a
 * baixo: quem é apontado vem antes de quem aponta.
 */
export const TABELAS = [
  // `secoes` vem antes de `ingredients` porque `ingredients.secao_id` aponta para ela. A
  // categorização dela (o que fica na geladeira) viaja dentro das linhas de `ingredients`, mas
  // sem as seções salvas uma restauração teria ids apontando para nada.
  "secoes",
  "ingredients",
  "tags",
  "assumed_basics",
  "import_queue",
  "ingredient_aliases",
  "no_list",
  "pantry",
  "recipes",
  "recipe_ingredients",
  "recipe_tags",
  // `conta_como` e `nao_conta_como` apontam para `ingredients` com `on delete cascade`: o reset,
  // ao apagar todo ingrediente fora dos nove básicos, leva os pares junto. Sem elas aqui, uma
  // restauração devolveria os ingredientes e perderia as relações que ela confirmou uma a uma.
  "conta_como",
  "nao_conta_como",
] as const;

/**
 * Quais dessas tabelas são DADO DELA. `ingredients`, `tags` e `assumed_basics` ficam de fora: o
 * reset as ressincroniza com a semente em vez de zerá-las, então elas nunca ficam vazias e um
 * total somado sobre elas diria "tinha dado a perder" em todo banco recém-limpo — enchendo a pasta
 * de cópias de banco vazio. Elas continuam SENDO SALVAS (a lista acima), porque
 * `recipe_ingredients` e `pantry` apontam para `ingredients` e uma restauração sem ela quebraria;
 * só não contam para decidir se vale gravar.
 */
const TABELAS_DE_USO = [
  "conta_como",
  "nao_conta_como",
  "import_queue",
  "ingredient_aliases",
  "no_list",
  "pantry",
  "recipes",
  "recipe_ingredients",
  "recipe_tags",
] as const;

/** Grava a cópia em `dir` e devolve o caminho; devolve `null` quando não havia nada a perder. */
export async function salvarAntesDeLimpar(db: SupabaseClient, dir: string): Promise<string | null> {
  const tabelas: Record<string, unknown[]> = {};
  let aPerder = 0;
  for (const t of TABELAS) {
    const { data, error } = await db.from(t).select("*");
    if (error) throw new Error(`salvaguarda, lendo ${t}: ${error.message}`);
    tabelas[t] = data ?? [];
    if ((TABELAS_DE_USO as readonly string[]).includes(t)) aPerder += tabelas[t].length;
  }
  if (aPerder === 0) return null;

  await mkdir(dir, { recursive: true });
  const caminho = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(caminho, JSON.stringify({ gravado_em: new Date().toISOString(), tabelas }, null, 2));
  return caminho;
}
