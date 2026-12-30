import { comprei } from "@/lib/compras";
import { definirSecao } from "@/lib/secoes";

// O par feito da linha do faltante e o mesmo da receita: uma funcao so, na biblioteca.
export { dizerQueResolve } from "@/lib/conta-como";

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
