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

export type Grupo<T> = { secao: Secao | null; itens: T[] };

/**
 * Agrupa por seção, na ordem de exibição, com "Sem seção" por último.
 *
 * Grupo vazio não aparece: uma geladeira sem nada dentro seria uma linha dizendo que ela não tem
 * nada na geladeira. A lista de seções continua inteira no `<select>` de cada item, que é por onde
 * ela categoriza — então nada fica inalcançável por não ter grupo na tela.
 */
export function agruparPorSecao<T extends { secaoId: string | null }>(
  itens: T[],
  secoes: Secao[],
): Grupo<T>[] {
  const grupos = secoes
    .map((secao) => ({ secao, itens: itens.filter((i) => i.secaoId === secao.id) }))
    .filter((g) => g.itens.length > 0) as Grupo<T>[];
  const semSecao = itens.filter((i) => i.secaoId === null);
  if (semSecao.length > 0) grupos.push({ secao: null, itens: semSecao });
  return grupos;
}
