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

/** Só os campos presentes em `campos` são alterados. */
export async function editarIngrediente(
  recipeId: string,
  ingredientId: string,
  campos: CamposIngrediente,
): Promise<void> {
  const mudanca: Record<string, unknown> = { source: "manual" };
  if (campos.raw_text !== undefined) mudanca.raw_text = vazioViraNull(campos.raw_text);
  if (campos.quantity !== undefined) mudanca.quantity = numero(campos.quantity);
  if (campos.unit !== undefined) mudanca.unit = vazioViraNull(campos.unit);
  if (campos.optional !== undefined) mudanca.optional = campos.optional;

  const { error } = await getDb()
    .from("recipe_ingredients").update(mudanca).eq("recipe_id", recipeId).eq("ingredient_id", ingredientId);
  if (error) throw new Error(`Não consegui salvar o ingrediente: ${error.message}`);
}

export async function removerIngrediente(recipeId: string, ingredientId: string): Promise<void> {
  const { error } = await getDb()
    .from("recipe_ingredients").delete().eq("recipe_id", recipeId).eq("ingredient_id", ingredientId);
  if (error) throw new Error(`Não consegui remover o ingrediente: ${error.message}`);
}

/**
 * Liga o ingrediente à receita. Se já estava ligado, só reafirma a proveniência
 * (quantidade e demais campos ficam como estão).
 */
function ligarNaReceita(recipeId: string, texto: string) {
  return async (ingredientId: string): Promise<void> => {
    const { error } = await getDb()
      .from("recipe_ingredients")
      .upsert(
        { recipe_id: recipeId, ingredient_id: ingredientId, raw_text: texto.trim(), source: "manual" },
        { onConflict: "recipe_id,ingredient_id" },
      );
    if (error) throw new Error(`Não consegui adicionar à receita: ${error.message}`);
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
}

/**
 * Saída de emergência do pipeline: guarda a transcrição e devolve a receita à
 * fila (`pending`); o worker retoma da etapa de extração, sem baixar mídia.
 * Não dispara extração aqui.
 */
export async function colarTranscricao(recipeId: string, texto: string): Promise<void> {
  const t = texto.trim();
  if (!t) throw new Error("Cole a transcrição antes de enviar.");
  const { error } = await getDb()
    .from("recipes").update({ raw_transcript: t, status: "pending" }).eq("id", recipeId);
  if (error) throw new Error(`Não consegui salvar a transcrição: ${error.message}`);
}
