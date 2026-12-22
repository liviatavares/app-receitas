"use server";

// Sem `next/headers` aqui: os testes importam este módulo dentro do Vitest.
// Toda escrita humana grava source='manual' na linha que toca, para que uma
// re-extração do worker nunca sobrescreva correção feita à mão (spec 7.8).
import { getDb } from "@/lib/supabase/db";
import {
  adicionarPorNome,
  confirmarComApelido,
  criarEGravar,
  limpar,
  type ResultadoAdicao,
} from "@/lib/adicionar";

export type { ResultadoAdicao };

export type CamposIngrediente = {
  raw_text?: string | null;
  quantity?: string | number | null;
  unit?: string | null;
  optional?: boolean;
};

/** "", null e undefined viram null; aceita vírgula decimal ("1,5"). */
function numero(q: string | number | null): number | null {
  if (q === null || q === "") return null;
  const n = typeof q === "number" ? q : Number(q.trim().replace(",", "."));
  if (!Number.isFinite(n)) throw new Error(`Quantidade inválida: "${q}".`);
  return n;
}

const vazioViraNull = (s: string | null) => (s?.trim() ? s.trim() : null);

/**
 * Carimba a receita como curada à mão. O worker (plano 2) não mexe em etiquetas
 * nem ingredientes de receita com este carimbo: uma linha apagada não registra
 * intenção, o carimbo por receita é que registra (docs/contrato-worker.md).
 */
async function carimbar(recipeId: string): Promise<void> {
  const { error } = await getDb()
    .from("recipes").update({ manual_edit_at: new Date().toISOString() }).eq("id", recipeId);
  if (error) throw new Error(`Não consegui registrar a edição: ${error.message}`);
}

/**
 * Só os campos presentes em `campos` são alterados. Se nada difere do que já está
 * gravado, não escreve nada: um toque em "Salvar" sem mudança não pode congelar a
 * linha (source) nem a receita contra re-extração.
 */
export async function editarIngrediente(
  recipeId: string,
  ingredientId: string,
  campos: CamposIngrediente,
): Promise<void> {
  const db = getDb();
  const { data: atual, error: e1 } = await db
    .from("recipe_ingredients").select("raw_text, quantity, unit, optional")
    .eq("recipe_id", recipeId).eq("ingredient_id", ingredientId).maybeSingle();
  if (e1) throw new Error(`Não consegui ler o ingrediente: ${e1.message}`);
  if (!atual) throw new Error("Esse ingrediente não está nesta receita.");

  const mudanca: Record<string, unknown> = {};
  if (campos.raw_text !== undefined) {
    const v = vazioViraNull(campos.raw_text);
    if (v !== atual.raw_text) mudanca.raw_text = v;
  }
  if (campos.quantity !== undefined) {
    const v = numero(campos.quantity);
    const antes = atual.quantity === null ? null : Number(atual.quantity);
    if (v !== antes) mudanca.quantity = v;
  }
  if (campos.unit !== undefined) {
    const v = vazioViraNull(campos.unit);
    if (v !== atual.unit) mudanca.unit = v;
  }
  if (campos.optional !== undefined && campos.optional !== atual.optional) mudanca.optional = campos.optional;
  if (Object.keys(mudanca).length === 0) return;

  const { error } = await db
    .from("recipe_ingredients").update({ ...mudanca, source: "manual" })
    .eq("recipe_id", recipeId).eq("ingredient_id", ingredientId);
  if (error) throw new Error(`Não consegui salvar o ingrediente: ${error.message}`);
  await carimbar(recipeId);
}

export async function removerIngrediente(recipeId: string, ingredientId: string): Promise<void> {
  const { error } = await getDb()
    .from("recipe_ingredients").delete().eq("recipe_id", recipeId).eq("ingredient_id", ingredientId);
  if (error) throw new Error(`Não consegui remover o ingrediente: ${error.message}`);
  await carimbar(recipeId);
}

/**
 * Liga o ingrediente à receita. Linha nova: grava o texto digitado em raw_text.
 * Linha que já existe: só reafirma source='manual'; raw_text, quantidade e demais
 * campos ficam como estão (o texto original da fonte não se perde).
 */
function ligarNaReceita(recipeId: string, texto: string) {
  return async (ingredientId: string): Promise<void> => {
    const db = getDb();
    const { data: existe, error: e1 } = await db
      .from("recipe_ingredients").select("ingredient_id")
      .eq("recipe_id", recipeId).eq("ingredient_id", ingredientId).maybeSingle();
    if (e1) throw new Error(`Não consegui ler a receita: ${e1.message}`);
    const { error } = existe
      ? await db.from("recipe_ingredients").update({ source: "manual" })
          .eq("recipe_id", recipeId).eq("ingredient_id", ingredientId)
      : await db.from("recipe_ingredients").insert(
          { recipe_id: recipeId, ingredient_id: ingredientId, raw_text: texto.trim(), source: "manual" });
    if (error) throw new Error(`Não consegui adicionar à receita: ${error.message}`);
    await carimbar(recipeId);
  };
}

/** Três caminhos (ver `adicionarPorNome`), gravando em recipe_ingredients. */
export async function adicionarIngrediente(recipeId: string, nome: string): Promise<ResultadoAdicao> {
  return adicionarPorNome(nome, ligarNaReceita(recipeId, limpar(nome)));
}

export async function confirmarApelidoNaReceita(
  recipeId: string,
  nome: string,
  ingredientId: string,
): Promise<ResultadoAdicao> {
  return confirmarComApelido(nome, ingredientId, ligarNaReceita(recipeId, nome));
}

export async function criarNovoNaReceita(recipeId: string, nome: string): Promise<ResultadoAdicao> {
  return criarEGravar(nome, ligarNaReceita(recipeId, nome));
}

/** Liga (insere com source='manual') ou desliga (remove a linha). */
export async function alternarEtiqueta(recipeId: string, tagId: string): Promise<void> {
  const db = getDb();
  const { data, error } = await db
    .from("recipe_tags").select("tag_id").eq("recipe_id", recipeId).eq("tag_id", tagId).maybeSingle();
  if (error) throw new Error(`Não consegui ler a etiqueta: ${error.message}`);
  const r = data
    ? await db.from("recipe_tags").delete().eq("recipe_id", recipeId).eq("tag_id", tagId)
    : await db.from("recipe_tags").insert({ recipe_id: recipeId, tag_id: tagId, source: "manual" });
  if (r.error) throw new Error(`Não consegui alternar a etiqueta: ${r.error.message}`);
  await carimbar(recipeId);
}

/**
 * Saída de emergência do pipeline: guarda a transcrição e devolve a receita à
 * fila (`pending`); o worker retoma da etapa de extração, sem baixar mídia.
 * Não dispara extração aqui. `transcript_pasted_at` é o que o worker enxerga: a
 * receita não tem linha pendente em `import_queue`, então é por este carimbo que
 * ele a descobre, e é ele que reabre a inserção de linhas numa receita curada
 * (docs/contrato-worker.md). Não mexe em `manual_edit_at`.
 */
export async function colarTranscricao(recipeId: string, texto: string): Promise<void> {
  const t = texto.trim();
  if (!t) throw new Error("Cole a transcrição antes de enviar.");
  const { error } = await getDb()
    .from("recipes").update({ raw_transcript: t, status: "pending", transcript_pasted_at: new Date().toISOString() }).eq("id", recipeId);
  if (error) throw new Error(`Não consegui salvar a transcrição: ${error.message}`);
}
