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
};

function check<T>(res: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as NonNullable<T>;
}

/**
 * Devolve o banco ao estado conhecido: apaga todos os dados de uso (receitas,
 * despensa, no_list, fila, ingredientes que não são básicos) e mantém o que veio
 * do seed da migration (os 9 básicos presumidos e as etiquetas).
 */
async function reset(db: SupabaseClient): Promise<void> {
  const basics = check(
    await db.from("assumed_basics").select("ingredient_id"),
    "ler assumed_basics",
  ).map((r: { ingredient_id: string }) => r.ingredient_id);

  // Apagar receita leva junto recipe_ingredients e recipe_tags (on delete cascade).
  check(await db.from("recipes").delete().not("id", "is", null), "limpar recipes");
  check(await db.from("pantry").delete().not("ingredient_id", "is", null), "limpar pantry");
  check(await db.from("no_list").delete().not("ingredient_id", "is", null), "limpar no_list");
  check(await db.from("import_queue").delete().not("id", "is", null), "limpar import_queue");
  // Apagar ingrediente leva junto aliases e o que o referencia.
  check(
    await db.from("ingredients").delete().not("id", "in", `(${basics.join(",")})`),
    "limpar ingredients",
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
