import { getDb } from "@/lib/supabase/db";

export type IngredientMatch = {
  ingredient_id: string;
  canonical_name: string;
  similarity: number;
};

export type Ingredient = { id: string; canonical_name: string };

/**
 * Resolve um texto livre para ingredientes. A normalização vive só no SQL
 * (`normalize_ingredient`); aqui é só a chamada.
 * 0 linhas = nada parecido; 1 linha com similarity 1 = exato/apelido;
 * senão até 5 candidatos por similaridade.
 */
export async function resolveIngredient(name: string): Promise<IngredientMatch[]> {
  const { data, error } = await getDb().rpc("resolve_ingredient", { t: name });
  if (error) throw new Error(`resolve_ingredient: ${error.message}`);
  return (data ?? []) as IngredientMatch[];
}

export async function createIngredient(canonicalName: string): Promise<Ingredient> {
  const { data, error } = await getDb()
    .from("ingredients")
    .insert({ canonical_name: canonicalName })
    .select("id, canonical_name")
    .single();
  if (error) {
    if (error.code === "23505") {
      throw new Error(
        `createIngredient: já existe um ingrediente com o nome "${canonicalName}" ` +
          `(ignorando caixa, acento e plural). Use resolveIngredient antes de criar.`,
      );
    }
    throw new Error(`createIngredient: ${error.message}`);
  }
  return data as Ingredient;
}

export async function addAlias(ingredientId: string, alias: string): Promise<void> {
  const { error } = await getDb()
    .from("ingredient_aliases")
    .insert({ ingredient_id: ingredientId, alias });
  if (error) throw new Error(`addAlias: ${error.message}`);
}
