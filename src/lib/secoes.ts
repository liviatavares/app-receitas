import { getDb } from "@/lib/supabase/db";

/**
 * As seções da despensa: onde cada ingrediente fica guardado em casa.
 *
 * Elas existem para a compra, não para a arrumação (ver 0019_secoes.sql). Por isso a seção é do
 * INGREDIENTE: o que ela vai comprar não está na despensa, e precisa de seção do mesmo jeito.
 */
export type Secao = { id: string; nome: string; ordem: number };

export async function listarSecoes(): Promise<Secao[]> {
  const { data, error } = await getDb().from("secoes").select("id, nome, ordem").order("ordem");
  if (error) throw new Error(`secoes: ${error.message}`);
  return (data ?? []) as Secao[];
}

/** `null` tira o ingrediente de qualquer seção — é como ela volta para "Sem seção". */
export async function definirSecao(ingredientId: string, secaoId: string | null): Promise<void> {
  const { error } = await getDb()
    .from("ingredients")
    .update({ secao_id: secaoId })
    .eq("id", ingredientId);
  if (error) throw new Error(`secoes: ${error.message}`);
}
