import { getDb } from "@/lib/supabase/db";

/**
 * O par que decide se uma receita tem nome. É o mínimo que as telas precisam ler — nenhuma delas
 * recebe a linha inteira de `recipes`.
 */
export type ReceitaComEndereco = { title: string; source_url: string | null };

/**
 * A receita ainda não tem nome: o título gravado É o endereço de onde ela veio.
 *
 * Não é link "vazando" na tela — é ausência de título aparecendo como link. `recipes.title` é
 * `not null`, e ao criar a receita o worker grava a URL porque é tudo que ele tem
 * (`worker/gravacao.py:171`). A comparação aqui é a MESMA que ele faz em `gravacao.py:84` para
 * saber que pode sobrescrever depois: no dia em que o modelo acertar o título, isto vira `false`
 * sozinho, sem migração nenhuma.
 *
 * Receita criada à mão não tem endereço (`null`): ela SEMPRE tem nome, porque o título é o único
 * campo que o formulário de criar exige.
 */
export function semTitulo(r: ReceitaComEndereco): boolean {
  return r.source_url !== null && r.title === r.source_url;
}

/**
 * O endereço como ela lê: sem `https://` e sem a barra final. Nada MAIS é normalizado — caixa,
 * parâmetros e o resto do caminho ficam literais, pelo mesmo motivo de `extrairLinks`
 * (`tests/links.test.ts`): o endereço é a identidade da receita, e é por ele que ela distingue
 * uma receita sem nome da outra.
 */
export function enderecoCurto(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

/**
 * O que mandar em `title` para `editarReceita`, a partir do que ela digitou.
 *
 * `undefined` significa "não toque na coluna": é a chave ausente que faz `editarReceita` deixar o
 * título quieto. Só acontece numa receita SEM nome — ali o campo nasce vazio, e se o branco virasse
 * `""` o `editarReceita` recusaria o formulário inteiro ("O título não pode ficar em branco"), e ela
 * não conseguiria corrigir o modo de preparo antes de batizar a receita.
 *
 * Na receita COM nome o branco segue chegando lá e sendo recusado com a razão: apagar um título de
 * verdade em silêncio seria pior que recusar.
 */
export function tituloParaGravar(digitado: string, r: ReceitaComEndereco): string | undefined {
  const nome = digitado.trim();
  if (!nome && semTitulo(r)) return undefined;
  return nome;
}

/**
 * `recipe_id → source_url`, numa consulta para a tela inteira.
 *
 * A home e a lista de compras leem receita por RPC (`recipe_distances()`, `lista_de_compras()`), e
 * nenhuma delas devolve o endereço. Trazer por aqui, e não por coluna nova nas duas funções, foi
 * decisão de 30/12/2026: `source_url` é coluna crua, a leitura mora neste arquivo, e assim uma
 * mudança de apresentação não custa duas migrações de derruba-e-recria na base de uso.
 */
export async function enderecosDasReceitas(): Promise<Map<string, string | null>> {
  const { data, error } = await getDb().from("recipes").select("id, source_url");
  if (error) throw new Error(`endereços das receitas: ${error.message}`);
  return new Map(((data ?? []) as { id: string; source_url: string | null }[])
    .map((r) => [r.id, r.source_url]));
}
