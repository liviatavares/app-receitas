"use server";

// Sem `next/headers` aqui: os testes importam este módulo dentro do Vitest.
// O cliente vem de getDb(), que escolhe service role (teste) ou sessão (request).
import { getDb } from "@/lib/supabase/db";
import {
  addAlias,
  createIngredient,
  resolveIngredient,
  type IngredientMatch,
} from "@/lib/ingredients";

export type ResultadoAdicao =
  | { ok: true }
  | { ok: false; pergunta: "voce_quis_dizer"; candidatos: IngredientMatch[] };

function limpar(nome: string): string {
  const n = nome.trim();
  if (!n) throw new Error("Digite o nome do ingrediente.");
  return n;
}

/**
 * Quantidade é anotação em texto livre ("2 un", "meio pacote") e não entra no
 * matching. A coluna `pantry.quantity` é numérica, então o texto vai inteiro em
 * `pantry.unit`. `undefined`/vazio = não mexe na anotação que já existe.
 */
async function colocarNaDespensa(ingredientId: string, quantidade?: string): Promise<void> {
  const anotacao = quantidade?.trim();
  const linha: Record<string, unknown> = {
    ingredient_id: ingredientId,
    updated_at: new Date().toISOString(),
  };
  if (anotacao) linha.unit = anotacao;
  const { error } = await getDb().from("pantry").upsert(linha, { onConflict: "ingredient_id" });
  if (error) throw new Error(`Não consegui salvar na despensa: ${error.message}`);
}

/**
 * Três caminhos, decididos por resolveIngredient:
 * - 1 linha com similarity 1 (exato/apelido): insere direto;
 * - candidatos aproximados: NÃO grava nada, devolve a pergunta;
 * - nada parecido: cria o ingrediente e insere.
 */
export async function adicionarItem(nome: string, quantidade?: string): Promise<ResultadoAdicao> {
  const texto = limpar(nome);
  const achados = await resolveIngredient(texto);

  if (achados.length === 0) {
    const novo = await createIngredient(texto.toLowerCase());
    await colocarNaDespensa(novo.id, quantidade);
    return { ok: true };
  }
  if (achados.length === 1 && achados[0].similarity === 1) {
    await colocarNaDespensa(achados[0].ingredient_id, quantidade);
    return { ok: true };
  }
  return { ok: false, pergunta: "voce_quis_dizer", candidatos: achados };
}

/** "Sim, é este": grava o texto digitado como apelido e põe o ingrediente na despensa. */
export async function confirmarApelido(
  nome: string,
  ingredientId: string,
  quantidade?: string,
): Promise<ResultadoAdicao> {
  await addAlias(ingredientId, limpar(nome));
  await colocarNaDespensa(ingredientId, quantidade);
  return { ok: true };
}

/** "Não, é outro ingrediente": cria o ingrediente com o nome digitado e o põe na despensa. */
export async function criarNovoIngrediente(nome: string, quantidade?: string): Promise<ResultadoAdicao> {
  const novo = await createIngredient(limpar(nome).toLowerCase());
  await colocarNaDespensa(novo.id, quantidade);
  return { ok: true };
}

export async function removerItem(ingredientId: string): Promise<void> {
  const { error } = await getDb().from("pantry").delete().eq("ingredient_id", ingredientId);
  if (error) throw new Error(`Não consegui remover da despensa: ${error.message}`);
}
