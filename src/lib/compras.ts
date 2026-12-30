import { getDb } from "@/lib/supabase/db";

export type ItemDeCompra = {
  ingredientId: string;
  nome: string;
  secao: { id: string; nome: string } | null;
};

export type ReceitaDeCompra = {
  recipeId: string;
  titulo: string;
  faltam: number;
  itens: ItemDeCompra[];
};

type Linha = {
  recipe_id: string;
  title: string;
  missing_count: number;
  ingredient_id: string;
  nome: string;
  secao_id: string | null;
  secao: string | null;
};

/**
 * O que comprar, agrupado por receita, da que falta menos para a que falta mais.
 *
 * O agrupamento PRESERVA a ordem que o banco deu, em vez de reordenar aqui: a ordenação vive em
 * `lista_de_compras()` justamente para esta tela e o cartão da home nunca discordarem.
 */
export async function listaDeCompras(): Promise<ReceitaDeCompra[]> {
  const { data, error } = await getDb().rpc("lista_de_compras");
  if (error) throw new Error(`compras: ${error.message}`);

  const receitas: ReceitaDeCompra[] = [];
  for (const l of (data ?? []) as Linha[]) {
    let receita = receitas.find((r) => r.recipeId === l.recipe_id);
    if (!receita) {
      receita = { recipeId: l.recipe_id, titulo: l.title, faltam: l.missing_count, itens: [] };
      receitas.push(receita);
    }
    receita.itens.push({
      ingredientId: l.ingredient_id,
      nome: l.nome,
      secao: l.secao_id && l.secao ? { id: l.secao_id, nome: l.secao } : null,
    });
  }
  return receitas;
}

/**
 * Quantas COISAS comprar, não quantas linhas tem a lista: um fermento que serve quatro receitas é
 * uma coisa só no mercado.
 */
export function totalDeCoisas(receitas: ReceitaDeCompra[]): number {
  return new Set(receitas.flatMap((r) => r.itens.map((i) => i.ingredientId))).size;
}

/**
 * "Comprei": a coisa entra na despensa e some da lista.
 *
 * `ignoreDuplicates` porque o mesmo ingrediente aparece em cada receita que o pede, e ela pode
 * marcar o segundo antes de a tela recarregar — e porque sobrescrever a linha existente apagaria a
 * anotação de quantidade que ela escreveu na despensa.
 */
export async function comprei(ingredientId: string): Promise<void> {
  const { error } = await getDb()
    .from("pantry")
    .upsert({ ingredient_id: ingredientId }, { onConflict: "ingredient_id", ignoreDuplicates: true });
  if (error) throw new Error(`compras: ${error.message}`);
}
