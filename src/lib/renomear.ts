import { getDb } from "@/lib/supabase/db";
import { limpar } from "@/lib/adicionar";
import { resolveIngredient } from "@/lib/ingredients";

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
  /**
   * Os `canonical_name` dos lados gerais que o antigo resolvia e que se perderam na fusão — desde a
   * 0024 são vários, em ordem alfabética, e `[]` quando nada se perdeu. Entram aqui os pares que
   * fariam do sobrevivente um degrau do meio (a 0026; o ciclo da 0024 é um caso disto): duplicata e
   * auto-referência não perdem relação nenhuma. Chama-se `geral`, e não `tipo`, porque
   * `ResultadoRenomear` usa `tipo` como discriminante: dois `tipo` lado a lado seria armadilha de
   * leitura.
   */
  geral: string[];
  /**
   * O outro lado do mesmo descarte (0026): os `canonical_name` de quem RESOLVIA o nome antigo e cujo
   * par se perdeu, em ordem alfabética. Array próprio e não junto de `geral` porque a direção é
   * outra — a frase precisa dizer "que \"clara\" resolvia o nome antigo", e não o contrário, senão
   * ela refaz o par invertido.
   */
  filho: string[];
  /**
   * O `nome` da seção que o antigo tinha e que se perdeu na fusão — só quando o sobrevivente já
   * estava em OUTRA. Categorizar é trabalho dela, um ingrediente de cada vez; dizer onde aquilo
   * ficava é o que torna recategorizar possível.
   */
  secao: string | null;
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

export type ResultadoRenomear =
  | { tipo: "sem_mudanca" }
  // `apelido` e o nome ANTIGO, quando ele ficou valendo como apelido do novo. Vai no resultado para
  // a tela poder dizer: ela so tira um apelido que sabe que existe.
  | { tipo: "renomeado"; nome: string; apelido: string | null }
  | { tipo: "fundido"; nome: string; descartado: Descartado };

/**
 * Renomeia `ingredientId`, e FUNDE quando o nome novo já pertence a outro ingrediente — por
 * canônico ou por apelido, que é a ordem em que `resolve_ingredient` resolve. Na fusão sobrevive o
 * ingrediente do NOME NOVO, e nenhum `canonical_name` muda: é por isso que a regra da carne não
 * dispara ali, e tirar da no-list continua definitivo.
 *
 * Aqui NÃO há "você quis dizer…?", ao contrário de `adicionarPorNome`. Lá o texto aproximado pode
 * ser uma coisa que já existe e que ela está prestes a duplicar; aqui ela está corrigindo um nome
 * que já escolheu, e perguntar a cada parecido tornaria a correção impossível — "tomate" vira
 * "tomate italiano" e o parecido é o próprio nome que ela está trocando.
 */
export async function renomearIngrediente(
  ingredientId: string,
  nomeNovo: string,
): Promise<ResultadoRenomear> {
  const nome = limpar(nomeNovo).toLowerCase();

  // O nome gravado vem ANTES de tudo: e ele que diz se algo muda, e e aqui que se descobre que o
  // ingrediente nao existe mais — uma segunda aba, ou o botao voltar, sobre uma linha que uma fusao
  // ja apagou. Sem esta leitura, o `update` seguinte nao casaria com nada e, como um update vazio
  // nao e erro no Postgres, a tela diria "Agora e X, em todo o app" sobre zero linhas.
  const gravado = await nomeGravado(ingredientId);
  if (gravado === null) throw new Error("Esse ingrediente não existe mais.");
  if (nome === gravado) return { tipo: "sem_mudanca" };

  const achados = await resolveIngredient(nome);
  const dono = achados.length === 1 && achados[0].similarity === 1 ? achados[0] : null;

  // O proprio ingrediente, por dois caminhos diferentes que exigem respostas diferentes:
  //
  // - MESMA chave normalizada, texto diferente: e correcao de acento ou plural ("acucar" ->
  //   "açúcar", "jabuticabas" -> "jabuticaba"). Grava. Parar aqui recusava a correcao mais comum
  //   de todas — a do nome que o modelo transcreveu errado — dizendo "Esse ja e o nome.". E e
  //   seguro: a chave nao muda, entao nenhum indice unico pode ser violado.
  // - Chave DIFERENTE: o casamento veio por apelido do proprio ingrediente ("tomatinho" para
  //   "tomate"). Nao e correcao de grafia, e o nome dele por outro nome. Nada muda.
  //
  // Quem decide e `normalize_ingredient`, no banco, porque e a unica fonte do que conta como "mesmo
  // nome" neste projeto. Reescrever a regra aqui seria regra escrita duas vezes.
  if (dono?.ingredient_id === ingredientId) {
    const [chaveNova, chaveAtual] = await Promise.all([normalizar(nome), normalizar(gravado)]);
    if (chaveNova === chaveAtual) {
      // Mesma chave, texto diferente: correcao de acento ou plural. Sem apelido, porque a palavra
      // velha ja casa com o canonico novo pela propria normalizacao.
      return gravarNome(ingredientId, nome, null);
    }
    // Chave diferente: o casamento veio por um apelido DELE MESMO, e o que ela pediu e trocar qual
    // dos nomes e o principal. O apelido que vira principal sai da lista de apelidos antes — ele
    // nao e apelido de si mesmo — e o principal antigo entra no lugar.
    //
    // O plano dizia "nada muda" aqui, e naquele momento estava certo: apelido so nascia do "voce
    // quis dizer". Depois que renomear passou a deixar o nome antigo valendo, aquela decisao
    // tornava a correcao IRREVERSIVEL — corrigiu e nao conseguia mais voltar.
    const { error } = await getDb()
      .from("ingredient_aliases").delete().eq("ingredient_id", ingredientId).eq("alias", nome);
    if (error) throw new Error(`renomearIngrediente (apelido): ${error.message}`);
    return gravarNome(ingredientId, nome, gravado);
  }
  if (dono) {
    const descartado = await fundirIngrediente(ingredientId, dono.ingredient_id);
    return { tipo: "fundido", nome: dono.canonical_name, descartado };
  }

  // Nem zero linhas nem candidatos aproximados são colisão: o índice único é sobre a forma
  // normalizada EXATA, então um nome só parecido grava sem conflito.
  return gravarNome(ingredientId, nome, gravado);
}

/** A forma normalizada, pedida ao BANCO: `normalize_ingredient` e a unica fonte de "mesmo nome". */
async function normalizar(t: string): Promise<string> {
  const { data, error } = await getDb().rpc("normalize_ingredient", { t });
  if (error) throw new Error(`normalize_ingredient: ${error.message}`);
  return data as string;
}

async function nomeGravado(ingredientId: string): Promise<string | null> {
  const { data, error } = await getDb()
    .from("ingredients").select("canonical_name").eq("id", ingredientId).maybeSingle();
  if (error) throw new Error(`renomearIngrediente: ${error.message}`);
  return (data as { canonical_name: string } | null)?.canonical_name ?? null;
}

/**
 * O `.select` nao e zelo: um `update` que nao casa com NENHUMA linha nao e erro no Postgres, entao
 * sem ele a tela diria "Agora e X, em todo o app" sobre zero linhas. Alcancavel de verdade — uma
 * segunda aba, ou o botao voltar, sobre uma linha cujo ingrediente uma fusao ja apagou — e tambem
 * o que acontece sob RLS, onde foi MEDIDO neste projeto que escrita barrada devolve zero linhas
 * sem erro. Mesma guarda que `editarQuantidade`.
 */
async function gravarNome(
  ingredientId: string,
  nome: string,
  apelidoAntigo: string | null,
): Promise<ResultadoRenomear> {
  const { data, error } = await getDb()
    .from("ingredients").update({ canonical_name: nome }).eq("id", ingredientId)
    .select("id");
  if (error) throw new Error(`renomearIngrediente: ${error.message}`);
  if ((data ?? []).length === 0) throw new Error("Esse ingrediente não existe mais.");
  if (apelidoAntigo !== null) await guardarApelido(ingredientId, apelidoAntigo);
  return { tipo: "renomeado", nome, apelido: apelidoAntigo };
}

/**
 * O nome antigo continua valendo, como apelido do novo. Escolha dela, 29/12/2026: sem isto,
 * renomear solta a palavra antiga, e a reimportacao daquela receita nao a acha mais, CRIA um
 * ingrediente novo com o nome velho e desfaz a correcao — na receita que o worker ainda pode mexer,
 * apagando a linha dela antes. O par duplicado que esta feature existe para matar, voltando pela
 * porta da importacao.
 *
 * O custo que ela aceitou: a palavra velha fica presa ao nome novo. Renomear `tomate` ->
 * `tomate italiano` faz uma receita futura que diga so "tomate" cair no italiano. Ela VE isso na
 * despensa e pode tirar o apelido; o defeito de nao apelidar, ao contrario, e calado.
 *
 * Duplicado nao e erro: se a palavra ja e apelido de alguem, fica como esta. Roubar o apelido de um
 * terceiro seria pior que nao guardar, e a renomeacao em si ja esta gravada de qualquer forma.
 */
async function guardarApelido(ingredientId: string, alias: string): Promise<void> {
  const { error } = await getDb()
    .from("ingredient_aliases").insert({ ingredient_id: ingredientId, alias });
  if (error && error.code !== "23505") throw new Error(`renomearIngrediente (apelido): ${error.message}`);
}

const CAMPO: Record<string, string> = {
  raw_text: "o texto",
  quantity: "a quantidade",
  unit: "a unidade",
};

/** "o texto, a quantidade e a unidade" — vírgula entre todos, "e" antes do último. */
function enumerar(partes: string[]): string {
  if (partes.length <= 1) return partes.join("");
  return `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}`;
}

/** A frase que a tela mostra depois de renomear. Diz o que se perdeu, porque descarte silencioso
 *  é pior que recusa: ela precisa poder desfazer à mão o que a fusão jogou fora. */
export function mensagemDeRenomear(r: ResultadoRenomear): string {
  if (r.tipo === "sem_mudanca") return "Esse já é o nome.";
  if (r.tipo === "renomeado") {
    const frase = `Agora é "${r.nome}", em todo o app.`;
    if (r.apelido === null) return frase;
    return `${frase} "${r.apelido}" continua valendo para ele, `
      + "para uma reimportação não desfazer a correção.";
  }

  const d = r.descartado;
  const perdas: string[] = [];
  if (d.anotacao !== null) perdas.push(`a anotação da despensa ("${d.anotacao}")`);
  for (const receita of d.receitas) {
    const campos = receita.campos.map((c) => CAMPO[c] ?? c);
    perdas.push(campos.length === 0
      ? `em "${receita.titulo}", uma linha repetida`
      : `em "${receita.titulo}", ${enumerar(campos)} da linha repetida`);
  }
  if (d.no_list) perdas.push("a marcação da no-list do nome antigo");
  if (d.basico) perdas.push("a marcação de básico presumido do nome antigo");
  // Por último na lista: é a perda mais abstrata das quatro, e a que ela mais facilmente refaz
  // (um clique em Ajustes). Dizer QUAL era o lado geral é o que torna refazer possível.
  if (d.geral.length > 0) {
    perdas.push(`que o nome antigo resolvia ${enumerar(d.geral.map((g) => `"${g}"`))}`);
  }
  if (d.filho.length > 0) {
    const quem = enumerar(d.filho.map((f) => `"${f}"`));
    perdas.push(`que ${quem} ${d.filho.length === 1 ? "resolvia" : "resolviam"} o nome antigo`);
  }
  // Por último: refazer um par é um clique em Ajustes, recategorizar é um clique na despensa. A
  // lista vai da perda mais cara de refazer para a mais barata.
  if (d.secao !== null) perdas.push(`que o nome antigo ficava em "${d.secao}"`);

  if (perdas.length === 0) return `Juntei com "${r.nome}". Nada se perdeu.`;
  return `Juntei com "${r.nome}". Descartei: ${perdas.join("; ")}.`;
}
