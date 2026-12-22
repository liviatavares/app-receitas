import { getDb } from "@/lib/supabase/db";

/**
 * Avisos da no-list para uma receita dela: ["contém coentro", ...], ordenados por
 * nome. Só marca; nunca esconde nem reordena receita (spec 7.7). Ignora `optional`
 * de propósito: ela pode omitir o ingrediente, mas quer saber que ele está lá.
 */
export async function avisosDaReceita(recipeId: string): Promise<string[]> {
  const db = getDb();
  const [itens, proibidos] = await Promise.all([
    db.from("recipe_ingredients").select("ingredient_id, ingredients(canonical_name)").eq("recipe_id", recipeId),
    db.from("no_list").select("ingredient_id"),
  ]);
  if (itens.error) throw new Error(`avisos: ${itens.error.message}`);
  if (proibidos.error) throw new Error(`avisos: ${proibidos.error.message}`);

  const naNoList = new Set((proibidos.data ?? []).map((r) => r.ingredient_id as string));
  const nomes = (itens.data ?? [])
    .filter((i) => naNoList.has(i.ingredient_id as string))
    .map((i) => (i.ingredients as unknown as { canonical_name: string }).canonical_name);
  return avisosDeNomes(nomes);
}

/**
 * Os mesmos avisos a partir dos nomes já resolvidos (`no_list_hits` de
 * `recipe_distances()`): a home os monta sem consultar o banco por receita.
 */
export function avisosDeNomes(nomes: string[]): string[] {
  return [...new Set(nomes)].sort((a, b) => a.localeCompare(b, "pt-BR")).map((n) => `contém ${n}`);
}
