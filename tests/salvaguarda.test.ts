import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withDb, reset, seedCenario } from "./helpers/db";
import { salvarAntesDeLimpar, TABELAS } from "./helpers/salvaguarda";
import { getDb } from "@/lib/supabase/db";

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
   * Trava a deriva de dois jeitos, porque medir só um não trava nada.
   *
   * (a) **Tabela nova**: lê os `create table` das migrations no disco. Quem criar uma tabela e
   *     esquecer de pôr na cópia descobre aqui, e não no dia em que precisar restaurar. A versão
   *     anterior deste teste iterava uma lista literal escrita à mão — então uma tabela nova não
   *     aparecia nem em `antes` nem em `depois`, e passava batido justamente no caso que importa.
   * (b) **Tabela removida da lista**: mede o que `reset()` FAZ. Semeia uma etiqueta e um básico
   *     presumido A MAIS de propósito: sob `seedCenario()` sozinho, `tags` e `assumed_basics`
   *     ficam iguais antes e depois do reset, então tirá-las de `TABELAS` não quebrava nada.
   */
  it("toda tabela do app está na cópia, e nenhuma que a limpeza esvazia ficou de fora", async () => {
    // (a) pelas migrations, não pela memória de quem escreveu o teste
    const sql = (await readdir("supabase/migrations"))
      .filter((f) => f.endsWith(".sql")).sort();
    const criadas = new Set<string>();
    for (const f of sql)
      for (const m of (await readFile(join("supabase/migrations", f), "utf8"))
        .matchAll(/create table (?:if not exists )?(\w+)/g))
        criadas.add(m[1]);
    expect(criadas.size).toBeGreaterThan(5);

    // `reset()` não encosta nestas duas: `app_allowlist` é quem pode entrar no app, e
    // `nome_restrito` é semente de migration. Nenhuma das duas guarda dado que ela digitou.
    const foraDeProposito = new Set(["app_allowlist", "nome_restrito"]);
    const semCopia = [...criadas].filter(
      (t) => !foraDeProposito.has(t) && !(TABELAS as readonly string[]).includes(t),
    );
    expect(semCopia).toEqual([]);

    // (b) pelo comportamento do reset
    const db = getDb();
    const conta = async () => {
      const r: Record<string, number> = {};
      for (const t of TABELAS) {
        const { count, error } = await db.from(t).select("*", { count: "exact", head: true });
        if (error) throw new Error(`contando ${t}: ${error.message}`);
        r[t] = count ?? 0;
      }
      return r;
    };
    await seedCenario();
    const { data: tagExtra } = await db
      .from("tags").insert({ name: "etiqueta-de-deriva", kind: "style" }).select("id").single();
    const { data: ingExtra } = await db
      .from("ingredients").insert({ canonical_name: "ingrediente-de-deriva" }).select("id").single();
    await db.from("assumed_basics").insert({ ingredient_id: ingExtra!.id });
    expect(tagExtra).not.toBeNull();

    const antes = await conta();
    await reset(db);
    const depois = await conta();

    const perderam = Object.keys(antes).filter((t) => depois[t] < antes[t]);
    // Sem isto, uma lista toda errada passaria: nada caiu, logo nada fora da lista caiu.
    expect(perderam).toEqual(expect.arrayContaining(["tags", "assumed_basics", "ingredients", "recipes"]));
    expect(perderam.filter((t) => !(TABELAS as readonly string[]).includes(t))).toEqual([]);
  });
});
