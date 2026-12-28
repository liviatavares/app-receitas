import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withDb, reset, seedCenario } from "./helpers/db";
import { salvarAntesDeLimpar, TABELAS } from "./helpers/salvaguarda";
import { createClient } from "@supabase/supabase-js";

/**
 * A rede que faltava no dia 28/12/2026: a suíte limpa `import_queue` antes de cada teste, e o
 * banco dos testes é o mesmo banco de uso (127.0.0.1:54321). Dez links enfileirados sumiram sem
 * cópia nenhuma. Isto não impede o apagamento — impede que ele seja irreversível.
 */
const sujeira: string[] = [];
afterEach(async () => {
  for (const d of sujeira.splice(0)) await rm(d, { recursive: true, force: true });
});

const pasta = async () => {
  const d = await mkdtemp(join(tmpdir(), "salvaguarda-"));
  sujeira.push(d);
  return d;
};

describe("salvarAntesDeLimpar", () => {
  it("grava as linhas de uso num arquivo antes que a limpeza as leve", async () => {
    const dir = await pasta();
    const url = "https://tiktok.com/@dela/video/987654321";
    const caminho = await withDb(async (db) => {
      await db.from("import_queue").insert({ url, source: "tiktok", status: "pending" });
      return salvarAntesDeLimpar(db, dir);
    });
    expect(caminho).not.toBeNull();
    const salvo = JSON.parse(await readFile(caminho as string, "utf8"));
    expect(salvo.tabelas.import_queue).toHaveLength(1);
    expect(salvo.tabelas.import_queue[0].url).toBe(url);
  });

  it("banco sem dado de uso não gera arquivo nenhum", async () => {
    const dir = await pasta();
    const caminho = await withDb(async (db) => salvarAntesDeLimpar(db, dir));
    expect(caminho).toBeNull();
    expect(await readdir(dir)).toEqual([]);
  });

  /**
   * O buraco achado em 28/12/2026, antes de morder: `reset()` apaga `recipes`, e o banco
   * cascateia para `recipe_ingredients`. A cópia levava a receita e deixava os ingredientes para
   * trás, então restaurar devolveria a receita dela VAZIA — a extração, que custou minutos de
   * modelo e de áudio, perdida de vez e em silêncio, porque a receita voltaria parecendo inteira.
   */
  it("a cópia leva os ingredientes da receita, não só a receita", async () => {
    const dir = await pasta();
    const caminho = await withDb(async (db) => {
      await seedCenario();
      return salvarAntesDeLimpar(db, dir);
    });
    const salvo = JSON.parse(await readFile(caminho as string, "utf8"));
    expect(salvo.tabelas.recipes.length).toBeGreaterThan(0);
    expect(salvo.tabelas.recipe_ingredients.length).toBeGreaterThan(0);
    expect(salvo.tabelas.ingredients.length).toBeGreaterThan(0);
  });

  /**
   * Trava a deriva: quem acrescentar um `delete` em `reset()` sem pôr a tabela em `TABELAS`
   * quebra este teste, em vez de descobrir o esquecimento no dia em que precisar restaurar.
   * Mede o que a limpeza FAZ, não o que eu lembrei de listar.
   */
  it("toda tabela que a limpeza esvazia está na cópia", async () => {
    const db = createClient(process.env.SUPABASE_URL as string, process.env.SUPABASE_SERVICE_ROLE_KEY as string);
    const conta = async () => {
      const r: Record<string, number> = {};
      for (const t of ["ingredients", "assumed_basics", "import_queue", "ingredient_aliases",
                       "no_list", "pantry", "recipes", "recipe_ingredients", "tags", "recipe_tags"]) {
        const { count, error } = await db.from(t).select("*", { count: "exact", head: true });
        if (error) throw new Error(`contando ${t}: ${error.message}`);
        r[t] = count ?? 0;
      }
      return r;
    };
    await seedCenario();
    const antes = await conta();
    await reset(db);
    const depois = await conta();
    const perderam = Object.keys(antes).filter((t) => depois[t] < antes[t]);
    expect(perderam.length).toBeGreaterThan(0);
    expect(perderam.filter((t) => !(TABELAS as readonly string[]).includes(t))).toEqual([]);
  });
});
