import { getDb } from "@/lib/supabase/db";
import { createIngredient, resolveIngredient, type Ingredient } from "@/lib/ingredients";
import { limpar } from "@/lib/adicionar";

export type Candidato = {
  ingredient_id: string;
  nome: string;
  geral_id: string;
  geral: string;
  semelhanca: number;
};

/** O canonical_name de um ingrediente, para a mensagem de recusa. */
async function nomeDe(id: string): Promise<string> {
  const { data, error } = await getDb()
    .from("ingredients").select("canonical_name").eq("id", id).maybeSingle();
  if (error) throw new Error(`nomeDe: ${error.message}`);
  return (data as { canonical_name: string } | null)?.canonical_name ?? "esse ingrediente";
}

/**
 * Acha o ingrediente pelo nome digitado, e só cria se não houver exato. Exportada porque a tela
 * de Ajustes pede os DOIS lados por nome: o par escrito à mão não tem id nenhum em mãos.
 */
export async function resolverOuCriar(nomeDigitado: string): Promise<Ingredient> {
  const nome = limpar(nomeDigitado).toLowerCase();
  const achados = await resolveIngredient(nome);
  const exato = achados.length === 1 && achados[0].similarity === 1 ? achados[0] : null;
  return exato
    ? { id: exato.ingredient_id, canonical_name: exato.canonical_name }
    : await createIngredient(nome);
}

/**
 * Liga `ingredientId` ao lado geral chamado `geralNome` e devolve o canonical_name dele.
 * Mesmo caminho de `adicionarIngrediente`: resolve primeiro, cria só se não achou exato — o
 * lado geral do exemplo dela (`queijo`) não existe como ingrediente, medido em 29/12/2026.
 *
 * Ligar de novo TROCA o lado geral, em vez de dar erro: a chave primária é `ingredient_id`, e
 * um ingrediente tem um lado geral só. Erro aqui obrigaria ela a desligar antes de corrigir.
 */
export async function ligarPar(ingredientId: string, geralNome: string): Promise<string> {
  const geral = await resolverOuCriar(geralNome);

  if (geral.id === ingredientId) {
    throw new Error(`"${geral.canonical_name}" é o próprio ingrediente: nada a resolver.`);
  }

  // O ciclo é checado AQUI, e não no banco, porque esta regra tem uma porta só: a tela de
  // Ajustes. A regra da carne mora no banco porque ingrediente nasce em duas portas (tela e
  // worker) e em duas linguagens; par só nasce de um clique dela.
  const { data: inverso, error } = await getDb()
    .from("conta_como")
    .select("ingredient_id")
    .eq("ingredient_id", geral.id)
    .eq("geral_id", ingredientId)
    .maybeSingle();
  if (error) throw new Error(`ligarPar: ${error.message}`);
  if (inverso) {
    throw new Error(
      `"${geral.canonical_name}" já conta como "${await nomeDe(ingredientId)}". ` +
        `A relação tem um lado só: os dois não podem resolver um ao outro.`,
    );
  }

  const { error: erroGravar } = await getDb()
    .from("conta_como")
    .upsert({ ingredient_id: ingredientId, geral_id: geral.id }, { onConflict: "ingredient_id" });
  if (erroGravar) throw new Error(`ligarPar: ${erroGravar.message}`);
  return geral.canonical_name;
}

/** Desfaz o par. Ela pode ter errado o lado geral, e desfazer precisa custar um clique. */
export async function desligarPar(ingredientId: string): Promise<void> {
  const { error } = await getDb().from("conta_como").delete().eq("ingredient_id", ingredientId);
  if (error) throw new Error(`desligarPar: ${error.message}`);
}

/**
 * Guarda a recusa, para o par nunca mais ser proposto. `ignoreDuplicates` porque recusar duas
 * vezes é a mesma recusa — e a tela pode mandar o mesmo par duas vezes num clique duplo.
 */
export async function recusarPar(ingredientId: string, geralId: string): Promise<void> {
  const { error } = await getDb()
    .from("nao_conta_como")
    .upsert({ ingredient_id: ingredientId, geral_id: geralId }, {
      onConflict: "ingredient_id,geral_id",
      ignoreDuplicates: true,
    });
  if (error) throw new Error(`recusarPar: ${error.message}`);
}

/** Os palpites, do mais parecido para o menos. Quem decide é ela; ver a migration 0016. */
export async function candidatosDePar(): Promise<Candidato[]> {
  const { data, error } = await getDb().rpc("candidatos_de_par");
  if (error) throw new Error(`candidatos_de_par: ${error.message}`);
  return (data ?? []) as Candidato[];
}
