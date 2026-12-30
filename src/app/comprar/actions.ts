import { comprei } from "@/lib/compras";
import { ligarPar, mensagemDePar } from "@/lib/conta-como";
import { definirSecao } from "@/lib/secoes";
import { getDb } from "@/lib/supabase/db";

/**
 * As ações da tela de compras, sem Next nenhum: os testes as importam direto, e a revalidação
 * vive na página, que é quem existe dentro de um request.
 */
export async function marcarComprado(ingredientId: string): Promise<void> {
  await comprei(ingredientId);
}

export async function guardarIngredienteEm(
  ingredientId: string,
  secaoId: string | null,
): Promise<void> {
  await definirSecao(ingredientId, secaoId);
}

/**
 * O par feito da lista de compras. Devolve a frase que a tela mostra — a mesma de /ajustes, para
 * que a mesma relação não seja descrita de dois jeitos em duas telas.
 */
export async function dizerQueResolve(ingredientId: string, geral: string): Promise<string> {
  const { data, error } = await getDb()
    .from("ingredients").select("canonical_name").eq("id", ingredientId).single();
  if (error) throw new Error(`compras: ${error.message}`);
  const geralNome = await ligarPar(ingredientId, geral);
  return mensagemDePar((data as { canonical_name: string }).canonical_name, geralNome);
}
