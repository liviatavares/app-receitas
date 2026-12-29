import { getDb } from "@/lib/supabase/db";

/**
 * O que a fusão descartou. Existe porque descarte silencioso é pior que recusa: renomear para um
 * nome que já existe funde, e fundir sempre perde alguma coisa — a tela precisa poder dizer o quê.
 *
 * `campos` são os da linha de receita que perdeu, entre "raw_text", "quantity" e "unit".
 * `anotacao` é a quantidade escrita à mão na despensa que sumiu (null quando não havia).
 * `no_list` e `basico` dizem que a marcação do ingrediente antigo não foi carregada junto — de
 * propósito: carregar marcaria prato vegetariano como carne, ou tiraria o ingrediente da conta de
 * faltantes de todas as receitas.
 */
export type Descartado = {
  receitas: { titulo: string; campos: string[] }[];
  anotacao: string | null;
  no_list: boolean;
  basico: boolean;
};

/**
 * Funde `antigo` em `sobrevivente`: as linhas do antigo passam a apontar para o sobrevivente, as
 * duplicatas são resolvidas, o nome antigo vira apelido e o antigo é apagado. Tudo numa transação,
 * no banco (`fundir_ingrediente`, migration 0013), porque a ordem importa e nada pode ficar pela
 * metade.
 */
export async function fundirIngrediente(antigo: string, sobrevivente: string): Promise<Descartado> {
  const { data, error } = await getDb().rpc("fundir_ingrediente", { antigo, sobrevivente });
  if (error) throw new Error(`fundir_ingrediente: ${error.message}`);
  return data as Descartado;
}
