import type { SupabaseClient } from "@supabase/supabase-js";
import { getDb } from "@/lib/supabase/db";

export type DistanceRow = {
  recipe_id: string;
  title: string;
  title_norm: string;
  status: "pending" | "processing" | "complete" | "incomplete" | "failed";
  tags: string[];
  required_count: number;
  missing_count: number;
  missing_names: string[];
  /** O terceiro estado: obrigatórios que a despensa resolve por `conta_como`, não por identidade. */
  outro_tipo_count: number;
  outro_tipo_names: string[];
  no_list_hits: string[];
  /** Obrigatórios da no-list que ela não tem: fora da contagem de faltantes. */
  nolist_names: string[];
};

function check<T>(res: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as NonNullable<T>;
}

// Estado conhecido vindo do seed da migration 0001. Declarado aqui de propósito:
// reset() não pode derivá-lo de tabelas que os testes mutam.
const BASICOS = [
  "sal", "pimenta-do-reino", "orégano", "azeite", "óleo", "vinagre", "açúcar", "alho", "cebola",
];
const ETIQUETAS: { name: string; kind: "meal" | "style" }[] = [
  { name: "café da manhã", kind: "meal" }, { name: "almoço", kind: "meal" },
  { name: "janta", kind: "meal" }, { name: "lanche", kind: "meal" },
  { name: "saudável", kind: "style" }, { name: "rápida", kind: "style" },
  { name: "comfort", kind: "style" }, { name: "sobremesa", kind: "meal" },
];
// As seções semeadas pela 0019. Mesmo motivo das etiquetas: `reset()` não pode derivá-las de uma
// tabela que os testes mutam, e sem esta lista um teste que apague uma seção a tiraria do banco
// para sempre — todos os seguintes rodariam sem geladeira.
const SECOES: { nome: string; ordem: number }[] = [
  { nome: "geladeira", ordem: 1 }, { nome: "armário", ordem: 2 },
];

// Lista no formato do filtro `in` do PostgREST, com aspas (nomes têm hífen e acento).
const emLista = (xs: string[]) => `(${xs.map((x) => `"${x}"`).join(",")})`;

/**
 * Devolve o banco ao estado conhecido: apaga todos os dados de uso (receitas,
 * despensa, no_list, fila, aliases, ingredientes e etiquetas fora do seed) e
 * ressincroniza o seed: exatamente os 9 básicos em `ingredients` e
 * `assumed_basics`, exatamente as 8 etiquetas em `tags` e as 2 seções em `secoes`.
 */
export async function reset(db: SupabaseClient): Promise<void> {
  // Apagar receita leva junto recipe_ingredients e recipe_tags (on delete cascade).
  check(await db.from("recipes").delete().not("id", "is", null), "limpar recipes");
  check(await db.from("pantry").delete().not("ingredient_id", "is", null), "limpar pantry");
  check(await db.from("no_list").delete().not("ingredient_id", "is", null), "limpar no_list");
  check(await db.from("import_queue").delete().not("id", "is", null), "limpar import_queue");
  check(await db.from("ingredient_aliases").delete().not("id", "is", null), "limpar aliases");

  // Ingredientes: some tudo que não é básico; recria básicos que um teste tenha apagado.
  check(
    await db.from("ingredients").delete().not("canonical_name", "in", emLista(BASICOS)),
    "limpar ingredients",
  );
  const basicos = check(
    await db
      .from("ingredients")
      .upsert(BASICOS.map((canonical_name) => ({ canonical_name })), { onConflict: "canonical_name" })
      .select("id"),
    "restaurar básicos",
  ).map((r: { id: string }) => r.id);

  // assumed_basics = exatamente os 9.
  check(
    await db.from("assumed_basics").delete().not("ingredient_id", "in", `(${basicos.join(",")})`),
    "limpar assumed_basics",
  );
  check(
    await db.from("assumed_basics").upsert(basicos.map((ingredient_id: string) => ({ ingredient_id }))),
    "restaurar assumed_basics",
  );

  // Etiquetas = exatamente as 7 (apagar etiqueta leva junto recipe_tags).
  check(
    await db.from("tags").delete().not("name", "in", emLista(ETIQUETAS.map((e) => e.name))),
    "limpar tags",
  );
  check(await db.from("tags").upsert(ETIQUETAS, { onConflict: "name" }), "restaurar tags");

  // Seções = exatamente as 2, e nenhum ingrediente sobrevivente guardando seção de outro teste.
  // A ordem importa: zerar `secao_id` ANTES de apagar seção fora do seed evitaria o cascade, mas
  // `on delete set null` já cuida disso; o que não pode é um básico levar a seção para o teste
  // seguinte, porque básico não é apagado no reset.
  check(
    await db.from("secoes").delete().not("nome", "in", emLista(SECOES.map((s) => s.nome))),
    "limpar secoes",
  );
  check(await db.from("secoes").upsert(SECOES, { onConflict: "nome" }), "restaurar secoes");
  check(
    await db.from("ingredients").update({ secao_id: null }).not("secao_id", "is", null),
    "limpar secao_id",
  );
}

/**
 * ATENÇÃO: isto NÃO é uma transação. supabase-js fala HTTP com o PostgREST e não
 * sustenta transação entre chamadas. `withDb` faz `reset()` ANTES de `fn` (cada
 * teste começa do mesmo estado conhecido) e de novo ao final (para não deixar
 * lixo). Se `fn` falhar, o banco ainda é limpo. Consequência: os testes
 * compartilham um banco e não podem rodar em paralelo (vitest.config.ts já
 * desliga `fileParallelism`).
 */
export async function withDb<T>(fn: (db: SupabaseClient) => Promise<T>): Promise<T> {
  const db = getDb();
  await reset(db);
  try {
    return await fn(db);
  } finally {
    await reset(db);
  }
}

type Receita = {
  titulo: string;
  status: DistanceRow["status"];
  ingredientes: { nome: string; optional?: boolean }[];
  etiquetas: string[];
};

const RECEITAS: Receita[] = [
  { titulo: "Nhoque de abóbora", status: "complete", etiquetas: ["almoço"],
    ingredientes: [{ nome: "abóbora" }, { nome: "sal" }, { nome: "salsinha", optional: true }] },
  { titulo: "Omelete de espinafre", status: "complete", etiquetas: ["café da manhã"],
    ingredientes: [{ nome: "espinafre" }, { nome: "ovo" }] },
  { titulo: "Torta de palmito", status: "complete", etiquetas: ["almoço"],
    ingredientes: [{ nome: "palmito" }, { nome: "massa folhada" }] },
  { titulo: "Curry de grão-de-bico", status: "complete", etiquetas: ["janta", "saudável"],
    ingredientes: [{ nome: "grão-de-bico" }, { nome: "leite de coco" }, { nome: "alho" },
      { nome: "coentro", optional: true }] },
  { titulo: "Alho e óleo", status: "complete", etiquetas: ["rápida"],
    ingredientes: [{ nome: "alho" }, { nome: "óleo" }] },
  { titulo: "Receita vazia", status: "incomplete", etiquetas: [], ingredientes: [] },
  { titulo: "Receita quebrada", status: "failed", etiquetas: [], ingredientes: [] },
];

const DESPENSA = ["abóbora", "espinafre", "ovo", "alho", "palmito"];
const INGREDIENTES_NOVOS = [
  "abóbora", "espinafre", "ovo", "palmito", "massa folhada", "grão-de-bico",
  "leite de coco", "salsinha", "coentro", "tomate",
];

/**
 * Semeia o cenário comum a todas as tasks (ver o plano, adendo A5). Chame dentro
 * de `withDb`. Os básicos presumidos já existem (migration). `no_list` fica vazia.
 */
export async function seedCenario(): Promise<void> {
  const db = getDb();
  check(
    await db.from("ingredients").insert(INGREDIENTES_NOVOS.map((canonical_name) => ({ canonical_name }))),
    "inserir ingredients",
  );
  const ing = new Map(
    check(await db.from("ingredients").select("id, canonical_name"), "ler ingredients").map(
      (r: { id: string; canonical_name: string }) => [r.canonical_name, r.id] as const,
    ),
  );
  const tag = new Map(
    check(await db.from("tags").select("id, name"), "ler tags").map(
      (r: { id: string; name: string }) => [r.name, r.id] as const,
    ),
  );
  const id = (m: Map<string, string>, nome: string) => {
    const v = m.get(nome);
    if (!v) throw new Error(`seedCenario: "${nome}" não existe`);
    return v;
  };

  check(
    await db.from("pantry").insert(DESPENSA.map((n) => ({ ingredient_id: id(ing, n) }))),
    "inserir pantry",
  );

  for (const r of RECEITAS) {
    const [row] = check(
      await db
        .from("recipes")
        .insert({ title: r.titulo, status: r.status, source_url: `https://exemplo.test/${encodeURIComponent(r.titulo)}` })
        .select("id"),
      `inserir receita ${r.titulo}`,
    ) as { id: string }[];
    if (r.ingredientes.length) {
      check(
        await db.from("recipe_ingredients").insert(
          r.ingredientes.map((i) => ({
            recipe_id: row.id,
            ingredient_id: id(ing, i.nome),
            optional: i.optional ?? false,
          })),
        ),
        `inserir ingredientes de ${r.titulo}`,
      );
    }
    if (r.etiquetas.length) {
      check(
        await db.from("recipe_tags").insert(
          r.etiquetas.map((e) => ({ recipe_id: row.id, tag_id: id(tag, e) })),
        ),
        `inserir etiquetas de ${r.titulo}`,
      );
    }
  }
}

/** Chama a RPC `recipe_distances()`. */
export async function distances(): Promise<DistanceRow[]> {
  return check(await getDb().rpc("recipe_distances"), "recipe_distances") as DistanceRow[];
}

/** Acha a linha pelo título exato; falha se não existir. */
export function byTitle(rows: DistanceRow[], titulo: string): DistanceRow {
  const row = rows.find((r) => r.title === titulo);
  if (!row) throw new Error(`receita "${titulo}" não encontrada`);
  return row;
}

/** uuid do ingrediente pelo canonical_name. */
export async function idDe(nomeCanonico: string): Promise<string> {
  const { data, error } = await getDb()
    .from("ingredients").select("id").eq("canonical_name", nomeCanonico).maybeSingle();
  if (error) throw new Error(`idDe(${nomeCanonico}): ${error.message}`);
  if (!data) throw new Error(`ingrediente "${nomeCanonico}" não existe`);
  return data.id;
}

/** uuid da etiqueta pelo nome. */
export async function idDaTag(nome: string): Promise<string> {
  const { data, error } = await getDb()
    .from("tags").select("id").eq("name", nome).maybeSingle();
  if (error) throw new Error(`idDaTag(${nome}): ${error.message}`);
  if (!data) throw new Error(`etiqueta "${nome}" não existe`);
  return data.id;
}

/**
 * O fixture dos PARES ("uma resolve a outra"), somado ao `seedCenario`.
 *
 * Fixture próprio, e não mais linhas no `seedCenario`, de propósito: `ranking.test.ts` afirma
 * listas exatas de receitas por etiqueta e por busca, e `matching.test.ts` afirma `missing_names`
 * exato. Somar receita ao fixture compartilhado quebraria testes que não têm nada a ver com
 * pares. Quem chama este aqui é só quem precisa destes nomes.
 *
 * Os nomes são os casos reais dela, medidos na base em 29/12/2026: o genérico que ela tem em
 * versão específica (`batata` × `batata inglesa`), os dois irmãos por um pai que ainda não existe
 * (`queijo parmesão` × `queijo ralado`), a parte pelo todo (`gema` × `ovo`) e os irmãos que NÃO
 * se cobrem (`leite condensado` × `leite desnatado`).
 */
export async function seedParaPares(): Promise<void> {
  const db = getDb();
  const nomes = [
    "batata", "batata inglesa",
    "queijo mussarela", "queijo ralado", "queijo parmesão",
    "leite", "leite desnatado", "leite condensado",
    "gema", "ovo", "açúcar refinado",
    "bacon",
  ];
  check(
    await db.from("ingredients").upsert(
      nomes.map((canonical_name) => ({ canonical_name })),
      { onConflict: "canonical_name" },
    ),
    "seedParaPares: inserir ingredients",
  );
  const ing = new Map(
    check(await db.from("ingredients").select("id, canonical_name"), "seedParaPares: ler ingredients")
      .map((r: { id: string; canonical_name: string }) => [r.canonical_name, r.id] as const),
  );
  const id = (nome: string) => {
    const v = ing.get(nome);
    if (!v) throw new Error(`seedParaPares: "${nome}" não existe`);
    return v;
  };

  // Uma receita por caso, sem etiqueta: etiqueta entraria nas listas exatas de ranking.test.ts.
  const receitas: { titulo: string; ingredientes: string[] }[] = [
    { titulo: "Esfirra de batata", ingredientes: ["batata"] },
    { titulo: "Torta de couve-flor", ingredientes: ["queijo parmesão"] },
    { titulo: "Pudim", ingredientes: ["açúcar refinado", "leite condensado"] },
    { titulo: "Esfirra caseira", ingredientes: ["leite"] },
    { titulo: "Pão de alho recheado", ingredientes: ["gema"] },
  ];
  for (const r of receitas) {
    const [row] = check(
      await db.from("recipes").insert({
        title: r.titulo,
        status: "complete",
        source_url: `https://exemplo.test/${encodeURIComponent(r.titulo)}`,
      }).select("id"),
      `seedParaPares: inserir ${r.titulo}`,
    ) as { id: string }[];
    check(
      await db.from("recipe_ingredients").insert(
        r.ingredientes.map((n) => ({ recipe_id: row.id, ingredient_id: id(n), optional: false })),
      ),
      `seedParaPares: ingredientes de ${r.titulo}`,
    );
  }
}
