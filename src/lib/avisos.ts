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

export type Troca = { pede: string; tem: string };

/**
 * As trocas de uma receita: para cada obrigatório que caiu em "tem outro tipo", QUEM o cobre.
 *
 * Canal separado do aviso da no-list de propósito. `avisosDaReceita` tem de continuar idêntico a
 * `avisosDeNomes(no_list_hits)` — é o que impede a home e a receita de se contradizerem —, e a
 * home não tem como montar esta frase: `recipe_distances` diz QUE houve troca, nunca quem cobriu.
 *
 * Quem classifica continua sendo o banco: esta função não reimplementa os três estados, ela parte
 * de `outro_tipo_names` e só procura o coberto. Se a classificação e esta busca divergissem, a
 * receita diria "você tem X" sobre um ingrediente que a contagem ainda chama de faltante.
 */
export async function trocasDaReceita(recipeId: string): Promise<Troca[]> {
  const { data, error } = await getDb().rpc("recipe_distances");
  if (error) throw new Error(`trocas: ${error.message}`);
  const linha = ((data ?? []) as { recipe_id: string; outro_tipo_names: string[] }[]).find(
    (r) => r.recipe_id === recipeId,
  );
  return trocasDeNomes(linha?.outro_tipo_names ?? []);
}

/**
 * As mesmas trocas a partir de `outro_tipo_names` já em mãos. A página da receita lê
 * `recipe_distances` para o selo da faixa; chamar `trocasDaReceita` ali faria a MESMA função do
 * banco rodar duas vezes no mesmo request.
 */
export async function trocasDeNomes(pedidos: string[]): Promise<Troca[]> {
  if (pedidos.length === 0) return [];
  const db = getDb();

  const [ids, pares, despensa, basicos] = await Promise.all([
    db.from("ingredients").select("id, canonical_name"),
    db.from("conta_como").select("ingredient_id, geral_id"),
    db.from("pantry").select("ingredient_id"),
    db.from("assumed_basics").select("ingredient_id"),
  ]);
  for (const r of [ids, pares, despensa, basicos]) {
    if (r.error) throw new Error(`trocas: ${r.error.message}`);
  }
  const nomeDe = new Map((ids.data ?? []).map((i) => [i.id as string, i.canonical_name as string]));
  const idDe = new Map((ids.data ?? []).map((i) => [i.canonical_name as string, i.id as string]));
  const geralDe = new Map(
    (pares.data ?? []).map((p) => [p.ingredient_id as string, p.geral_id as string]),
  );
  const emCasa = new Set([
    ...(despensa.data ?? []).map((p) => p.ingredient_id as string),
    ...(basicos.data ?? []).map((b) => b.ingredient_id as string),
  ]);

  const trocas: Troca[] = [];
  for (const pede of pedidos) {
    const id = idDe.get(pede);
    const geral = id ? geralDe.get(id) : undefined;
    if (!id || !geral) continue;
    // Primeiro o próprio lado geral, depois um irmão: é a ordem em que ela pensaria. "Pede
    // parmesão, tenho queijo" vem antes de "pede parmesão, tenho ralado".
    const cobre = emCasa.has(geral)
      ? geral
      : (pares.data ?? [])
          .filter((p) => p.geral_id === geral && p.ingredient_id !== id)
          .map((p) => p.ingredient_id as string)
          .find((irmao) => emCasa.has(irmao));
    const nome = cobre ? nomeDe.get(cobre) : undefined;
    if (nome) trocas.push({ pede, tem: nome });
  }
  return trocas;
}
