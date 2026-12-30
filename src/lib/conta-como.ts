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


/** O exato (nome ou apelido), ou nada. A normalização inteira vive no SQL. */
async function exatoDe(nomeDigitado: string): Promise<Ingredient | null> {
  const achados = await resolveIngredient(limpar(nomeDigitado).toLowerCase());
  const exato = achados.length === 1 && achados[0].similarity === 1 ? achados[0] : null;
  return exato ? { id: exato.ingredient_id, canonical_name: exato.canonical_name } : null;
}

/**
 * O ingrediente que ELA JÁ TEM, pelo nome digitado — nunca criando nada.
 *
 * É o lado esquerdo do par escrito à mão. O desenho dá UM lado que cria ("escolhe o ingrediente e
 * digita o nome do lado geral, que é criado se não existir"), e este não é ele: toda outra porta
 * deste app pergunta "você quis dizer?" antes de cunhar um nome novo, e um formulário que criasse
 * em silêncio traria pela porta nova justamente o anti-objetivo da relação — o mesmo ingrediente
 * com dois nomes. Ela escolhe da lista; o campo tem o `datalist` com todos.
 */
export async function resolverExistente(nomeDigitado: string): Promise<Ingredient> {
  const achado = await exatoDe(nomeDigitado);
  if (!achado) {
    throw new Error(
      `"${limpar(nomeDigitado).toLowerCase()}" não existe como ingrediente. Escolha um nome da ` +
        `lista: o par liga dois ingredientes que o app já conhece.`,
    );
  }
  return achado;
}

/**
 * A relação é de UM DEGRAU: ninguém é filho e lado geral ao mesmo tempo. O guarda antigo olhava só
 * o par inverso exato, então corrente (`A→B`, `B→C`) e ciclo de três passavam — achado pela
 * revisão de 29/12/2026. A regra do desenho é mais larga, e são estas duas perguntas.
 *
 * A outra porta é `fundir_ingrediente`, que também escreve `conta_como`: lá o mesmo invariante é
 * mantido pela migration 0018, porque uma fusão não pode ser RECUSADA por causa de um par — ela
 * descarta o par e põe no relatório.
 */
type Degrau = {
  ingredient_id: string;
  geral_id: string;
  filho: { canonical_name: string };
  geral: { canonical_name: string };
};

const SELECT_DEGRAU =
  "ingredient_id, geral_id, " +
  "filho:ingredients!conta_como_ingredient_id_fkey(canonical_name), " +
  "geral:ingredients!conta_como_geral_id_fkey(canonical_name)";

/** Alguém já conta como `ingredientId`: ele é lado geral, e lado geral não vira filho. */
async function recusarSeJaEhGeral(ingredientId: string): Promise<void> {
  const { data, error } = await getDb()
    .from("conta_como").select(SELECT_DEGRAU).eq("geral_id", ingredientId).limit(1);
  if (error) throw new Error(`ligarPar: ${error.message}`);
  const linha = ((data ?? []) as unknown as Degrau[])[0];
  if (linha) {
    throw new Error(
      `"${linha.filho.canonical_name}" já resolve "${linha.geral.canonical_name}". ` +
        `A relação tem um degrau só: desfaça aquele par antes, se quiser inverter a direção.`,
    );
  }
}

/** O lado geral escolhido já conta como outra coisa — o ciclo de dois entra aqui também. */
async function recusarSeJaEhFilho(geral: Ingredient, ingredientId: string): Promise<void> {
  const { data, error } = await getDb()
    .from("conta_como").select(SELECT_DEGRAU).eq("ingredient_id", geral.id).limit(1);
  if (error) throw new Error(`ligarPar: ${error.message}`);
  const linha = ((data ?? []) as unknown as Degrau[])[0];
  if (linha) {
    throw new Error(
      `"${geral.canonical_name}" já conta como "${linha.geral.canonical_name}". ` +
        `A relação tem um degrau só: o que já resolve outra coisa não pode ser o lado geral de ` +
        `ninguém.${linha.geral_id === ingredientId ? " Os dois não podem resolver um ao outro." : ""}`,
    );
  }
}

/**
 * Liga `ingredientId` ao lado geral chamado `geralNome` e devolve o canonical_name dele.
 * Mesmo caminho de `adicionarIngrediente`: resolve primeiro, cria só se não achou exato — o
 * lado geral do exemplo dela (`queijo`) não existe como ingrediente, medido em 29/12/2026.
 *
 * Ligar um par NOVO não mexe nos que já existem: desde a 0023 a chave é o par inteiro, e um
 * ingrediente dela resolve quantas palavras forem precisas ("ovo resolve clara E gema", pedido
 * dela em 30/12/2026). Ligar o MESMO par duas vezes continua sendo a mesma linha — é clique
 * duplo, não pedido novo —, como `recusarPar` já tratava.
 */
export async function ligarPar(ingredientId: string, geralNome: string): Promise<string> {
  // Os guardas rodam ANTES de criar o lado geral, e não depois: um par recusado não pode deixar
  // para trás o ingrediente que ela digitou (achado pela revisão de 29/12/2026). A pergunta
  // "alguém já conta como este?" não precisa do lado geral, então vem primeiro de todas.
  await recusarSeJaEhGeral(ingredientId);

  const nome = limpar(geralNome).toLowerCase();
  const exato = await exatoDe(nome);
  if (exato) await recusarSeJaEhFilho(exato, ingredientId);
  // Um ingrediente recém-criado não pode ser filho de ninguém nem ser ele mesmo: os dois guardas
  // acima só têm o que achar quando o nome já existia.
  const geral = exato ?? (await createIngredient(nome));

  if (geral.id === ingredientId) {
    throw new Error(`"${geral.canonical_name}" é o próprio ingrediente: nada a resolver.`);
  }

  const { error: erroGravar } = await getDb()
    .from("conta_como")
    .upsert({ ingredient_id: ingredientId, geral_id: geral.id }, {
      onConflict: "ingredient_id,geral_id",
      ignoreDuplicates: true,
    });
  if (erroGravar) throw new Error(`ligarPar: ${erroGravar.message}`);
  return geral.canonical_name;
}

/**
 * Desfaz UM par, pelos dois lados. Ela pode ter errado o lado geral, e desfazer precisa custar um
 * clique.
 *
 * Os dois lados, e não só o esquerdo: com `ovo` resolvendo `clara` e `gema`, apagar por
 * `ingredient_id` levaria junto o par que ela não apontou — perda de dado silenciosa, que é
 * justamente o que a 0023 veio consertar.
 */
export async function desligarPar(ingredientId: string, geralId: string): Promise<void> {
  const { error } = await getDb().from("conta_como").delete()
    .eq("ingredient_id", ingredientId).eq("geral_id", geralId);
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

/** Um par visto do lado de quem ela tem: o que ele resolve, com o id para desfazer. */
export type ParDoIngrediente = { geralId: string; geral: string };
/** Tudo que um ingrediente dela resolve, para a tela desenhar um cartão por ingrediente. */
export type IngredienteComPares = { id: string; nome: string; resolve: ParDoIngrediente[] };

/**
 * Os pares salvos, agrupados por quem ela TEM — a lista de /ajustes.
 *
 * Agrupado, e não uma linha por par solto, porque desde a 0023 um ingrediente resolve várias
 * palavras: `ovo` apareceria três vezes como se fossem três assuntos. Vive aqui, e não na página,
 * porque é consulta de par como as outras — e porque daqui dá para prová-la sem renderizar tela.
 *
 * As duas pontas são a MESMA tabela, então cada lado precisa dizer por qual chave estrangeira
 * entrou: sem os nomes das constraints o PostgREST não sabe qual `ingredients` é qual.
 *
 * Ordem dos dois níveis por nome, em pt-BR: sem o segundo critério, `ovo resolve clara` e
 * `ovo resolve gema` trocariam de lugar entre carregadas da página.
 */
export async function paresAgrupados(): Promise<IngredienteComPares[]> {
  const { data, error } = await getDb()
    .from("conta_como")
    .select(
      "ingredient_id, geral_id, " +
        "filho:ingredients!conta_como_ingredient_id_fkey(canonical_name), " +
        "geral:ingredients!conta_como_geral_id_fkey(canonical_name)",
    );
  if (error) throw new Error(`paresAgrupados: ${error.message}`);
  // O `select` montado por concatenação não é literal, e sem literal o cliente não deriva o tipo
  // do embed; a forma está logo acima, na própria consulta.
  type Linha = {
    ingredient_id: string;
    geral_id: string;
    filho: { canonical_name: string };
    geral: { canonical_name: string };
  };
  const grupos = new Map<string, IngredienteComPares>();
  for (const p of (data ?? []) as unknown as Linha[]) {
    const grupo = grupos.get(p.ingredient_id) ?? {
      id: p.ingredient_id,
      nome: p.filho.canonical_name,
      resolve: [],
    };
    grupo.resolve.push({ geralId: p.geral_id, geral: p.geral.canonical_name });
    grupos.set(p.ingredient_id, grupo);
  }
  const porNome = (a: string, b: string) => a.localeCompare(b, "pt-BR");
  for (const grupo of grupos.values()) grupo.resolve.sort((a, b) => porNome(a.geral, b.geral));
  return [...grupos.values()].sort((a, b) => porNome(a.nome, b.nome));
}

/** Os palpites, do mais parecido para o menos. Quem decide é ela; ver a migration 0016. */
export async function candidatosDePar(): Promise<Candidato[]> {
  const { data, error } = await getDb().rpc("candidatos_de_par");
  if (error) throw new Error(`candidatos_de_par: ${error.message}`);
  return (data ?? []) as Candidato[];
}

/**
 * A frase que o app diz quando um par é criado — a MESMA nas três telas (ajustes, receita e
 * compras). Diz os dois sentidos de propósito: a relação resolve nos dois, e sem a segunda metade
 * ela leria o par pelo lado contrário ao que acabou de fazer.
 */
export function mensagemDePar(nome: string, geral: string): string {
  return (
    `Agora "${nome}" resolve "${geral}": a receita que pede "${geral}" fica resolvida com ` +
    `"${nome}", e a que pede "${nome}" fica resolvida se você tiver "${geral}".`
  );
}

/**
 * O que a tela pode oferecer na linha de `ingredientId` quando ela diz "tenho parecido": o que ela
 * tem em casa (despensa ∪ básicos presumidos), menos o que `ligarPar` recusaria.
 *
 * O filtro é o espelho da direção em que o par é gravado. Desde a 0023 o lado esquerdo é o que ela
 * TEM, então sai da lista quem já é lado **geral** de alguém (seria corrente) — e não mais quem já
 * tem par. Era esse filtro antigo que escondia dela justamente o que queria: "manteiga com sal não
 * aparece manteiga" (relatado em 30/12/2026), porque `manteiga` já resolvia `manteiga sem sal`. Na
 * base dela, 10 dos 16 pares têm à esquerda algo que ela tem em casa; com o filtro antigo o
 * controle vinha vazio bem nos ingredientes que ela mais usa.
 *
 * Devolve vazio — e a tela então não desenha controle nenhum — quando o próprio faltante já resolve
 * outra coisa: nesse caso NENHUMA escolha passaria a guarda do degrau, e um seletor cheio de opções
 * mortas é pior que a ausência dele. Esse caso se resolve em /ajustes, que é onde os pares moram.
 */
export async function opcoesDeParecido(ingredientId: string): Promise<string[]> {
  return (await opcoesDeParecidoEmLote([ingredientId])).get(ingredientId) ?? [];
}

/**
 * O mesmo, para a tela inteira de uma vez: as quatro listas que a resposta usa são as MESMAS para
 * todos os ingredientes, e uma tela de compras com 27 faltantes fazia 27 clientes e 135 consultas
 * para preencher uns `<select>`. Em lote são quatro, e ela está de pé no mercado.
 *
 * Devolve um mapa por id (ids repetidos contam uma vez só). Um id que já resolve outra coisa vem
 * com a lista vazia, pelo mesmo motivo de sempre: nenhuma escolha passaria.
 */
export async function opcoesDeParecidoEmLote(
  ingredientIds: string[],
): Promise<Map<string, string[]>> {
  const ids = [...new Set(ingredientIds)];
  const mapa = new Map<string, string[]>();
  if (ids.length === 0) return mapa;

  const db = getDb();
  const [pares, despensa, basicos, nomes] = await Promise.all([
    db.from("conta_como").select("ingredient_id, geral_id"),
    db.from("pantry").select("ingredient_id"),
    db.from("assumed_basics").select("ingredient_id"),
    db.from("ingredients").select("id, canonical_name"),
  ]);
  for (const r of [pares, despensa, basicos, nomes]) {
    if (r.error) throw new Error(`opcoesDeParecido: ${r.error.message}`);
  }

  const jaEhFilho = new Set((pares.data ?? []).map((f) => f.ingredient_id as string));
  const jaEhGeral = new Set((pares.data ?? []).map((f) => f.geral_id as string));
  const nomeDe = new Map((nomes.data ?? []).map((i) => [i.id as string, i.canonical_name as string]));
  const emCasa = [...new Set([
    ...(despensa.data ?? []).map((p) => p.ingredient_id as string),
    ...(basicos.data ?? []).map((b) => b.ingredient_id as string),
  ])];

  for (const id of ids) {
    mapa.set(
      id,
      jaEhFilho.has(id)
        ? []
        : emCasa
            .filter((outro) => outro !== id && !jaEhGeral.has(outro))
            .map((outro) => nomeDe.get(outro))
            .filter((n): n is string => n !== undefined)
            .sort((a, b) => a.localeCompare(b, "pt-BR")),
    );
  }
  return mapa;
}

/**
 * O par feito da LINHA DO FALTANTE — na receita ou na tela de compras. Devolve a frase que a tela
 * mostra.
 *
 * Direção tem → pede, a MESMA do formulário de /ajustes: à esquerda o que ela tem (`temNome`, o que
 * ela escolheu no seletor), à direita o que a receita pede (`pedidoId`). Era o contrário até a
 * 0023, e o motivo era a chave antiga — pôr o que ela tem à esquerda fazia o segundo "tenho ovo"
 * substituir o par do primeiro. Com a chave sendo o par inteiro esse motivo some, e as duas telas
 * passam a gravar a mesma coisa: ela não precisa saber por onde entrou.
 *
 * Vive aqui, e não na action de uma das duas telas, porque as duas fazem exatamente isto.
 */
export async function dizerQueResolve(pedidoId: string, temNome: string): Promise<string> {
  const { data, error } = await getDb()
    .from("ingredients").select("canonical_name").eq("id", pedidoId).single();
  if (error) throw new Error(`dizerQueResolve: ${error.message}`);
  const pedido = (data as { canonical_name: string }).canonical_name;
  // `resolverExistente` e não `ligarPar(…, temNome)` direto: o lado esquerdo nunca é criado por
  // esta porta — ela escolheu de uma lista do que já tem, então o nome existe.
  const tem = await resolverExistente(temNome);
  await ligarPar(tem.id, pedido);
  return mensagemDePar(tem.canonical_name, pedido);
}
