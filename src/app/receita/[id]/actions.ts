"use server";

// Sem `next/headers` aqui: os testes importam este módulo dentro do Vitest.
// Toda escrita humana grava source='manual' na linha que toca, para que uma
// re-extração do worker nunca sobrescreva correção feita à mão (spec 7.8).
import { getDb } from "@/lib/supabase/db";
import { extrairLinks } from "@/lib/links";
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
 * O `<textarea>` manda a quebra de linha como CRLF — e o que o HTML manda fazer — enquanto o worker
 * grava LF. Sem normalizar, comparar o texto cru via diferenca em TODO salvar, e entao um "Salvar a
 * receita" que nao mudou nada regravava o preparo e CARIMBAVA a receita. O carimbo fecha
 * `pode_inserir`: o worker para de inserir ingrediente naquela receita, que e justamente o que o
 * aviso da tela existe para tornar deliberado.
 *
 * Medido no banco dela: a unica receita salva por este formulario tinha um CR gravado; nenhuma das
 * outras tinha.
 */
const umaQuebraSo = (s: string) => s.replace(/\r\n/g, "\n");

/**
 * Carimba a receita como curada à mão. O worker (plano 2) não mexe em etiquetas
 * nem ingredientes de receita com este carimbo: uma linha apagada não registra
 * intenção, o carimbo por receita é que registra (docs/contrato-worker.md).
 *
 * E recalcula o selo, aqui e não em cada chamador: três dos quatro mexem nas entradas do
 * status (as linhas de `recipe_ingredients` ou o modo de preparo), e **esquecer um caminho é
 * a falha que este projeto já teve duas vezes** — é a mesma escolha do trigger da carne. O
 * preço é que `alternarEtiqueta` ganha um recálculo que não muda nada, porque etiqueta não
 * entra no status: uma chamada a mais contra não haver caminho esquecido.
 */
async function carimbar(recipeId: string): Promise<void> {
  const { error } = await getDb()
    .from("recipes").update({ manual_edit_at: new Date().toISOString() }).eq("id", recipeId);
  if (error) throw new Error(`Não consegui registrar a edição: ${error.message}`);
  const { error: eStatus } = await getDb().rpc("recalcular_status", { r: recipeId });
  if (eStatus) throw new Error(`Não consegui recalcular o selo da receita: ${eStatus.message}`);
}

export type CamposReceita = {
  title?: string;
  instructions?: string | null;
  servings?: string | number | null;
};

/**
 * Título, modo de preparo e porções num "Salvar" só: para quem edita, os três são o texto da
 * mesma receita. Os três são validados ANTES de qualquer leitura ou escrita, porque recusar no
 * meio salvaria o formulário pela metade — o título entraria e as porções não, e a tela diria
 * que recusou.
 *
 * Fora isso é o formato de `editarIngrediente`, que é o padrão do projeto: lê o que está
 * gravado, monta só o que difere, e se nada difere não escreve nem carimba.
 */
export async function editarReceita(recipeId: string, campos: CamposReceita): Promise<void> {
  let title: string | undefined;
  if (campos.title !== undefined) {
    title = campos.title.trim();
    if (!title) {
      throw new Error("O título não pode ficar em branco: é ele que aparece na lista de receitas.");
    }
  }
  let servings: number | null | undefined;
  if (campos.servings !== undefined) {
    const s = campos.servings === null ? "" : String(campos.servings).trim();
    if (!s) servings = null;
    else if (/^\d+$/.test(s)) servings = Number(s);
    else throw new Error(`Porções precisa ser um número inteiro: "${s}".`);
  }
  const instructions =
    campos.instructions === undefined
      ? undefined
      : vazioViraNull(campos.instructions === null ? null : umaQuebraSo(campos.instructions));

  const db = getDb();
  const { data: atual, error: e1 } = await db
    .from("recipes").select("title, instructions, servings").eq("id", recipeId).maybeSingle();
  if (e1) throw new Error(`Não consegui ler a receita: ${e1.message}`);
  if (!atual) throw new Error("Essa receita não existe.");

  const mudanca: Record<string, unknown> = {};
  if (title !== undefined && title !== atual.title) mudanca.title = title;
  if (instructions !== undefined && instructions !== atual.instructions) mudanca.instructions = instructions;
  if (servings !== undefined && servings !== atual.servings) mudanca.servings = servings;
  if (Object.keys(mudanca).length === 0) return;

  const { error: e2 } = await db.from("recipes").update(mudanca).eq("id", recipeId);
  if (e2) throw new Error(`Não consegui salvar a receita: ${e2.message}`);
  await carimbar(recipeId);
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

export type ReceitaNova = { titulo: string; link?: string | null };

/**
 * Receita que nasce à mão, sem passar pelo worker: a fonte é uma FOTO (print, página de livro,
 * papel da avó), e não há mídia para baixar nem transcrição para extrair.
 *
 * Nasce `incomplete` de propósito. `pending` faria o worker enxergá-la quando ela colasse uma
 * transcrição, e — mais importante — `recalcular_status` não mexe em linha `pending`
 * (migração 0012), então o selo ficaria travado para sempre no dia em que ela terminasse de
 * preencher. `incomplete` é verdade no nascimento e vira `complete` sozinho no primeiro "Salvar"
 * com preparo e ingrediente.
 *
 * Não carimba `manual_edit_at`: a receita inteira é manual, e carimbar aqui fecharia
 * `pode_inserir` antes de ela ter qualquer linha — se amanhã ela colar a transcrição do vídeo
 * desta mesma receita, o worker precisa poder inserir ingrediente.
 */
export async function criarReceita(campos: ReceitaNova): Promise<string> {
  const title = campos.titulo.trim();
  if (!title) {
    throw new Error("O título não pode ficar em branco: é ele que aparece na lista de receitas.");
  }

  // O link é opcional, mas quando vem precisa ser endereço de verdade: `semTitulo` compara título
  // com endereço, e a fila casa por url — texto solto em `source_url` quebraria as duas coisas.
  const bruto = (campos.link ?? "").trim();
  let source_url: string | null = null;
  if (bruto) {
    // TikTok e Instagram passam por `extrairLinks` para sair na MESMA forma que o worker grava;
    // é essa igualdade exata que faz a fila e a deduplicação casarem. Qualquer outro endereço
    // http(s) entra como ela digitou: a foto pode ter vindo de um blog ou de um livro digital, e
    // recusar por host transformaria "crie do zero" em "crie do zero, mas só de vídeo".
    const [doWorker] = extrairLinks(bruto);
    if (doWorker) source_url = doWorker;
    else {
      let u: URL;
      try {
        u = new URL(bruto);
      } catch {
        throw new Error(`"${bruto}" não é um endereço de página. Deixe em branco se a receita veio de uma foto.`);
      }
      if (u.protocol !== "https:" && u.protocol !== "http:") {
        throw new Error(`"${bruto}" não é um endereço de página. Deixe em branco se a receita veio de uma foto.`);
      }
      source_url = u.href.replace(/\/$/, "");
    }

    const { data: jaTem, error: eLeitura } = await getDb()
      .from("recipes").select("title").eq("source_url", source_url).maybeSingle();
    if (eLeitura) throw new Error(`Não consegui conferir o endereço: ${eLeitura.message}`);
    if (jaTem) throw new Error(`Esse endereço já é da receita "${jaTem.title}".`);
  }

  const { data, error } = await getDb()
    .from("recipes")
    .insert({ title, source_url, status: "incomplete" })
    .select("id")
    .single();
  if (error) throw new Error(`Não consegui criar a receita: ${error.message}`);
  return data!.id as string;
}

/**
 * Apaga a receita de vez, e devolve o título — a tela precisa dele para dizer qual saiu.
 *
 * `recipe_ingredients` e `recipe_tags` caem por cascade (migração 0001). A linha de
 * `import_queue` do mesmo endereço sai junto, de propósito e por escolha dela (30/12/2026):
 * remover a receita LIBERA o link. Sem isso, recolar o endereço não faria nada — `enfileirar`
 * descarta link que já tem linha na fila — e o caminho de volta seria SQL no Studio.
 */
export async function removerReceita(recipeId: string): Promise<string> {
  const db = getDb();
  const { data: receita, error: eLeitura } = await db
    .from("recipes").select("title, source_url").eq("id", recipeId).maybeSingle();
  if (eLeitura) throw new Error(`Não consegui ler a receita: ${eLeitura.message}`);
  if (!receita) throw new Error("Essa receita não existe mais.");

  const { error } = await db.from("recipes").delete().eq("id", recipeId);
  if (error) throw new Error(`Não consegui remover a receita: ${error.message}`);

  if (receita.source_url) {
    const { error: eFila } = await db.from("import_queue").delete().eq("url", receita.source_url);
    if (eFila) throw new Error(`Receita removida, mas o link continua na fila: ${eFila.message}`);
  }
  return receita.title as string;
}
