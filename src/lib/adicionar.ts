import { addAlias, createIngredient, resolveIngredient, type IngredientMatch } from "@/lib/ingredients";

export type ResultadoAdicao =
  | { ok: true }
  | { ok: false; pergunta: "voce_quis_dizer"; candidatos: IngredientMatch[] };

/** Grava o ingrediente resolvido onde a lista dele quiser (despensa, básicos, no-list). */
export type Gravar = (ingredientId: string) => Promise<void>;

export function limpar(nome: string): string {
  const n = nome.trim();
  if (!n) throw new Error("Digite o nome do ingrediente.");
  return n;
}

/**
 * Três caminhos, decididos por resolveIngredient:
 * - 1 linha com similarity 1 (exato/apelido): grava direto;
 * - candidatos aproximados: NÃO grava nada, devolve a pergunta;
 * - nada parecido: cria o ingrediente e grava.
 */
export async function adicionarPorNome(nome: string, gravar: Gravar): Promise<ResultadoAdicao> {
  const texto = limpar(nome);
  const achados = await resolveIngredient(texto);

  if (achados.length === 0) {
    const novo = await createIngredient(texto.toLowerCase());
    await gravar(novo.id);
    return { ok: true };
  }
  if (achados.length === 1 && achados[0].similarity === 1) {
    await gravar(achados[0].ingredient_id);
    return { ok: true };
  }
  return { ok: false, pergunta: "voce_quis_dizer", candidatos: achados };
}

/** "Sim, é este": grava o texto digitado como apelido e grava o ingrediente. */
export async function confirmarComApelido(nome: string, ingredientId: string, gravar: Gravar): Promise<ResultadoAdicao> {
  await addAlias(ingredientId, limpar(nome));
  await gravar(ingredientId);
  return { ok: true };
}

/** "Não, é outro": cria o ingrediente com o texto digitado e o grava. */
export async function criarEGravar(nome: string, gravar: Gravar): Promise<ResultadoAdicao> {
  const novo = await createIngredient(limpar(nome).toLowerCase());
  await gravar(novo.id);
  return { ok: true };
}
