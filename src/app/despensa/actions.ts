"use server";

// Sem `next/headers` aqui: os testes importam este módulo dentro do Vitest.
// O cliente vem de getDb(), que escolhe service role (teste) ou sessão (request).
import { getDb } from "@/lib/supabase/db";
import {
  adicionarPorNome,
  confirmarComApelido,
  criarEGravar,
  type ResultadoAdicao,
} from "@/lib/adicionar";

export type { ResultadoAdicao };

/**
 * Quantidade é anotação em texto livre ("2 un", "meio pacote") e não entra no
 * matching, gravada em `pantry.quantity` (text). `undefined`/vazio = não mexe na
 * anotação que já existe.
 */
async function colocarNaDespensa(ingredientId: string, quantidade?: string): Promise<void> {
  const anotacao = quantidade?.trim();
  const linha: Record<string, unknown> = {
    ingredient_id: ingredientId,
    updated_at: new Date().toISOString(),
  };
  if (anotacao) linha.quantity = anotacao;
  const { error } = await getDb().from("pantry").upsert(linha, { onConflict: "ingredient_id" });
  if (error) throw new Error(`Não consegui salvar na despensa: ${error.message}`);
}

/** Três caminhos (ver `adicionarPorNome`), gravando na despensa. */
export async function adicionarItem(nome: string, quantidade?: string): Promise<ResultadoAdicao> {
  return adicionarPorNome(nome, (id) => colocarNaDespensa(id, quantidade));
}

export async function confirmarApelido(
  nome: string,
  ingredientId: string,
  quantidade?: string,
): Promise<ResultadoAdicao> {
  return confirmarComApelido(nome, ingredientId, (id) => colocarNaDespensa(id, quantidade));
}

export async function criarNovoIngrediente(nome: string, quantidade?: string): Promise<ResultadoAdicao> {
  return criarEGravar(nome, (id) => colocarNaDespensa(id, quantidade));
}

/**
 * Troca a anotação de um item que JÁ está na despensa.
 *
 * Aqui vazio APAGA, ao contrário de `colocarNaDespensa`, onde vazio quer dizer "não mexe na
 * anotação que já existe". A diferença não é inconsistência: lá o vazio vem de adicionar o mesmo
 * item de novo, e adicionar não pode apagar o que ela escreveu antes; aqui o vazio é o que ela
 * acabou de digitar NESTE campo, olhando para o valor que estava lá.
 *
 * `update`, nunca `upsert`: a quantidade é de um item que já está na despensa, e um `upsert`
 * criaria a linha em silêncio se o id estivesse errado — pondo na despensa algo que ela não pôs.
 * O `.select` é o que permite saber que alguma linha foi mesmo tocada, porque um `update` que não
 * casa com nada não é erro no Postgres.
 */
export async function editarQuantidade(ingredientId: string, quantidade: string): Promise<void> {
  const anotacao = quantidade.trim();
  const { data, error } = await getDb()
    .from("pantry")
    .update({ quantity: anotacao || null, updated_at: new Date().toISOString() })
    .eq("ingredient_id", ingredientId)
    .select("ingredient_id");
  if (error) throw new Error(`Não consegui salvar a quantidade: ${error.message}`);
  if ((data ?? []).length === 0) throw new Error("Esse ingrediente não está na despensa.");
}

export async function removerItem(ingredientId: string): Promise<void> {
  const { error } = await getDb().from("pantry").delete().eq("ingredient_id", ingredientId);
  if (error) throw new Error(`Não consegui remover da despensa: ${error.message}`);
}
