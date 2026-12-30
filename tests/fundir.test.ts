import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/supabase/db";
import { idDe, seedCenario, withDb } from "./helpers/db";
import { definirSecao, listarSecoes } from "@/lib/secoes";
import { fundirIngrediente } from "@/lib/renomear";

const existe = async (nome: string) => {
  const { count } = await getDb().from("ingredients")
    .select("*", { count: "exact", head: true }).eq("canonical_name", nome);
  return (count ?? 0) > 0;
};
const linhaDaReceita = async (recipeId: string, ingredientId: string) => {
  const { data } = await getDb().from("recipe_ingredients").select("*")
    .eq("recipe_id", recipeId).eq("ingredient_id", ingredientId).maybeSingle();
  return data as Record<string, unknown> | null;
};

describe("fundir_ingrediente", () => {
  it("move as linhas de receita, apaga o antigo e deixa o nome antigo como apelido", () =>
    withDb(async (db) => {
      await seedCenario();
      const velho = await idDe("grão-de-bico");
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const novo = await idDe("grão de bico");
      const d = await fundirIngrediente(velho, novo);
      expect(d.receitas).toEqual([]);
      expect(await existe("grão-de-bico")).toBe(false);
      const { data: ap } = await db.from("ingredient_aliases").select("ingredient_id").eq("alias", "grão-de-bico").single();
      expect(ap!.ingredient_id).toBe(novo);
      const { count } = await db.from("recipe_ingredients")
        .select("*", { count: "exact", head: true }).eq("ingredient_id", novo);
      expect(count).toBe(1);
    }));

  // Review Focus 3: ingredient_aliases.ingredient_id é on delete cascade.
  it("os apelidos do antigo migram, em vez de sumirem com o cascade", () =>
    withDb(async (db) => {
      await seedCenario();
      const velho = await idDe("grão-de-bico");
      await db.from("ingredient_aliases").insert({ ingredient_id: velho, alias: "grao de bico cozido" });
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const novo = await idDe("grão de bico");
      await fundirIngrediente(velho, novo);
      const { data } = await db.from("ingredient_aliases").select("ingredient_id").eq("alias", "grao de bico cozido").single();
      expect(data!.ingredient_id).toBe(novo);
    }));

  it("na mesma receita, a linha manual sobrevive inteira e a auto é descartada com aviso", () =>
    withDb(async (db) => {
      await seedCenario();
      const { data: rec } = await db.from("recipes").select("id").eq("title", "Curry de grão-de-bico").single();
      const velho = await idDe("grão-de-bico");
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const novo = await idDe("grão de bico");
      // A linha do nome novo é dela (manual, com texto); a do antigo veio da extração.
      await db.from("recipe_ingredients").insert({
        recipe_id: rec!.id, ingredient_id: novo, raw_text: "1 xícara, de molho", quantity: 1,
        unit: "xícara", source: "manual" });
      await db.from("recipe_ingredients").update({ raw_text: "200g de grão", quantity: 200, unit: "g" })
        .eq("recipe_id", rec!.id).eq("ingredient_id", velho);

      const d = await fundirIngrediente(velho, novo);
      expect(await linhaDaReceita(rec!.id, novo)).toMatchObject({
        raw_text: "1 xícara, de molho", unit: "xícara", source: "manual" });
      expect(d.receitas).toEqual([
        { titulo: "Curry de grão-de-bico", campos: ["raw_text", "quantity", "unit"] }]);
    }));

  it("entre duas linhas auto na mesma receita, fica a mais completa", () =>
    withDb(async (db) => {
      await seedCenario();
      const { data: rec } = await db.from("recipes").select("id").eq("title", "Curry de grão-de-bico").single();
      const velho = await idDe("grão-de-bico");
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const novo = await idDe("grão de bico");
      await db.from("recipe_ingredients").insert({ recipe_id: rec!.id, ingredient_id: novo });
      await db.from("recipe_ingredients").update({ raw_text: "200g", quantity: 200, unit: "g" })
        .eq("recipe_id", rec!.id).eq("ingredient_id", velho);
      const d = await fundirIngrediente(velho, novo);
      expect(await linhaDaReceita(rec!.id, novo)).toMatchObject({ raw_text: "200g", unit: "g" });
      // A perdedora (a `auto` vazia) não tinha campo nenhum com conteúdo a descartar.
      expect(d.receitas).toEqual([{ titulo: "Curry de grão-de-bico", campos: [] }]);
    }));

  it("a despensa vira uma linha: fica a quantidade do sobrevivente, e a outra é avisada", () =>
    withDb(async (db) => {
      await seedCenario();
      const velho = await idDe("abóbora"); // está na despensa pelo seedCenario
      await db.from("pantry").update({ quantity: "meio pacote" }).eq("ingredient_id", velho);
      await db.from("ingredients").insert({ canonical_name: "jerimum" });
      const novo = await idDe("jerimum");
      await db.from("pantry").insert({ ingredient_id: novo, quantity: "2 un" });
      const d = await fundirIngrediente(velho, novo);
      expect(d.anotacao).toBe("meio pacote");
      const { data } = await db.from("pantry").select("ingredient_id, quantity");
      expect(data).toContainEqual({ ingredient_id: novo, quantity: "2 un" });
      expect(data!.filter((p) => p.ingredient_id === novo)).toHaveLength(1);
    }));

  it("despensa só do antigo: a linha migra inteira, sem descarte", () =>
    withDb(async (db) => {
      await seedCenario();
      const velho = await idDe("abóbora");
      await db.from("pantry").update({ quantity: "meio pacote" }).eq("ingredient_id", velho);
      await db.from("ingredients").insert({ canonical_name: "jerimum" });
      const novo = await idDe("jerimum");
      const d = await fundirIngrediente(velho, novo);
      expect(d.anotacao).toBeNull();
      const { data } = await db.from("pantry").select("quantity").eq("ingredient_id", novo).single();
      expect(data!.quantity).toBe("meio pacote");
    }));

  // A decisão 2 do desenho: carregar a marcação junto marcaria prato vegetariano como carne,
  // e em assumed_basics faria o ingrediente sumir da conta de faltantes de TODAS as receitas.
  it("a marcação de no-list e de básico do antigo é descartada, e o relatório diz", () =>
    withDb(async (db) => {
      await seedCenario();
      const velho = await idDe("grão-de-bico");
      await db.from("no_list").insert({ ingredient_id: velho });
      await db.from("assumed_basics").insert({ ingredient_id: velho });
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const novo = await idDe("grão de bico");
      const d = await fundirIngrediente(velho, novo);
      expect(d).toMatchObject({ no_list: true, basico: true });
      const { count: n1 } = await db.from("no_list")
        .select("*", { count: "exact", head: true }).eq("ingredient_id", novo);
      const { count: n2 } = await db.from("assumed_basics")
        .select("*", { count: "exact", head: true }).eq("ingredient_id", novo);
      expect([n1, n2]).toEqual([0, 0]);
    }));

  // A seção é trabalho DELA: ela categorizou ingrediente por ingrediente, pela tela. Renomear e
  // fundir é operação comum neste app, e sem estes três a fusão apagaria essa categorização em
  // silêncio — o mesmo descarte silencioso que a 0018 consertou para o lado geral.
  it("só o antigo tem seção: o sobrevivente herda, e nada é relatado", () =>
    withDb(async (db) => {
      await seedCenario();
      const geladeira = (await listarSecoes())[0];
      const velho = await idDe("grão-de-bico");
      await definirSecao(velho, geladeira.id);
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const novo = await idDe("grão de bico");
      const d = await fundirIngrediente(velho, novo);
      expect(d.secao).toBeNull();
      const { data } = await db.from("ingredients").select("secao_id").eq("id", novo).single();
      expect((data as { secao_id: string | null }).secao_id).toBe(geladeira.id);
    }));

  it("seções diferentes: fica a do sobrevivente, e a do antigo entra no relatório", () =>
    withDb(async (db) => {
      await seedCenario();
      const [geladeira, armario] = await listarSecoes();
      const velho = await idDe("grão-de-bico");
      await definirSecao(velho, armario.id);
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const novo = await idDe("grão de bico");
      await definirSecao(novo, geladeira.id);
      const d = await fundirIngrediente(velho, novo);
      expect(d.secao).toBe("armário");
      const { data } = await db.from("ingredients").select("secao_id").eq("id", novo).single();
      expect((data as { secao_id: string | null }).secao_id).toBe(geladeira.id);
    }));

  it("a mesma seção nos dois: nada se perde e nada é relatado", () =>
    withDb(async (db) => {
      await seedCenario();
      const geladeira = (await listarSecoes())[0];
      const velho = await idDe("grão-de-bico");
      await definirSecao(velho, geladeira.id);
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const novo = await idDe("grão de bico");
      await definirSecao(novo, geladeira.id);
      const d = await fundirIngrediente(velho, novo);
      expect(d.secao).toBeNull();
      const { data } = await db.from("ingredients").select("secao_id").eq("id", novo).single();
      expect((data as { secao_id: string | null }).secao_id).toBe(geladeira.id);
    }));

  it("fundir um ingrediente com ele mesmo é recusado", () =>
    withDb(async () => {
      await seedCenario();
      const i = await idDe("grão-de-bico");
      await expect(fundirIngrediente(i, i)).rejects.toThrow();
    }));
});

/**
 * A fusão e os pares, depois da 0023: um ingrediente resolve várias palavras, então a função não
 * pode mais ler "o lado geral do descartado" no singular nem apagar todos os pares do antigo
 * quando o sobrevivente já tem um.
 */
describe("fundir_ingrediente e os pares múltiplos", () => {
  const criar = async (...nomes: string[]) => {
    const { error } = await getDb().from("ingredients")
      .upsert(nomes.map((canonical_name) => ({ canonical_name })), { onConflict: "canonical_name" });
    if (error) throw new Error(`criar: ${error.message}`);
  };
  const parear = async (quem: string, resolve: string) => {
    const { error } = await getDb().from("conta_como")
      .insert({ ingredient_id: await idDe(quem), geral_id: await idDe(resolve) });
    if (error) throw new Error(`parear(${quem}, ${resolve}): ${error.message}`);
  };
  const resolve = async (nome: string): Promise<string[]> => {
    const { data, error } = await getDb().from("conta_como")
      .select("geral:ingredients!conta_como_geral_id_fkey(canonical_name)")
      .eq("ingredient_id", await idDe(nome));
    if (error) throw new Error(`resolve: ${error.message}`);
    return ((data ?? []) as unknown as { geral: { canonical_name: string } }[])
      .map((p) => p.geral.canonical_name).sort((a, b) => a.localeCompare(b, "pt-BR"));
  };
  const resolvidoPor = async (nome: string): Promise<string[]> => {
    const { data, error } = await getDb().from("conta_como")
      .select("filho:ingredients!conta_como_ingredient_id_fkey(canonical_name)")
      .eq("geral_id", await idDe(nome));
    if (error) throw new Error(`resolvidoPor: ${error.message}`);
    return ((data ?? []) as unknown as { filho: { canonical_name: string } }[])
      .map((p) => p.filho.canonical_name).sort((a, b) => a.localeCompare(b, "pt-BR"));
  };

  it("leva TODOS os pares do nome antigo", () =>
    withDb(async () => {
      await seedCenario();
      await criar("ovo", "ovo caipira", "gema", "clara");
      await parear("ovo caipira", "gema");
      await parear("ovo caipira", "clara");

      const d = await fundirIngrediente(await idDe("ovo caipira"), await idDe("ovo"));

      expect(await resolve("ovo")).toEqual(["clara", "gema"]);
      expect(d.geral).toEqual([]);
    }));

  it("descarta o par que viraria ciclo e diz qual no relatório", () =>
    withDb(async () => {
      await seedCenario();
      await criar("ovo", "ovo caipira", "gema");
      // `ovo caipira` resolve `gema`, e `gema` resolve `ovo`: migrar faria ovo↔gema.
      await parear("ovo caipira", "gema");
      await parear("gema", "ovo");

      const d = await fundirIngrediente(await idDe("ovo caipira"), await idDe("ovo"));

      expect(await resolve("ovo")).toEqual([]);
      expect(await resolve("gema")).toEqual(["ovo"]);
      expect(d.geral).toEqual(["gema"]);
    }));

  it("não duplica o par que o sobrevivente já tem, e nada se perdeu", () =>
    withDb(async () => {
      await seedCenario();
      await criar("ovo", "ovo caipira", "gema");
      await parear("ovo caipira", "gema");
      await parear("ovo", "gema");

      const d = await fundirIngrediente(await idDe("ovo caipira"), await idDe("ovo"));

      expect(await resolve("ovo")).toEqual(["gema"]);
      expect(d.geral).toEqual([]);
    }));

  // A CORRENTE: o degrau único vale "por todas as portas que escrevem conta_como", e a fusão é uma
  // delas. Partindo de um estado válido — ninguém é filho e lado geral ao mesmo tempo — migrar os
  // pares do antigo podia deixar o sobrevivente nos dois papéis, e a corrente aparecia sem ninguém
  // dizer: /ajustes exibia o que a tela recusa criar, e a cobertura parava num degrau.
  it("não deixa o sobrevivente virar degrau do meio, e diz o par que se perdeu", () =>
    withDb(async () => {
      await seedCenario();
      await criar("ovo", "ovo caipira", "gema", "clara");
      // `clara` resolve `ovo`: o sobrevivente JÁ é lado geral de alguém.
      await parear("clara", "ovo");
      await parear("ovo caipira", "gema");

      const d = await fundirIngrediente(await idDe("ovo caipira"), await idDe("ovo"));

      expect(await resolve("ovo")).toEqual([]);
      expect(await resolvidoPor("ovo")).toEqual(["clara"]);
      expect(d.geral).toEqual(["gema"]);
    }));

  it("a corrente espelhada também não passa, e o par perdido diz quem resolvia", () =>
    withDb(async () => {
      await seedCenario();
      await criar("ovo", "ovo caipira", "gema", "clara");
      // `ovo` resolve `gema`: o sobrevivente JÁ é filho de alguém.
      await parear("ovo", "gema");
      await parear("clara", "ovo caipira");

      const d = await fundirIngrediente(await idDe("ovo caipira"), await idDe("ovo"));

      expect(await resolvidoPor("ovo")).toEqual([]);
      expect(await resolve("ovo")).toEqual(["gema"]);
      expect(d.filho).toEqual(["clara"]);
    }));

  it("como lado geral, leva todos os filhos do antigo", () =>
    withDb(async () => {
      await seedCenario();
      await criar("ovo", "ovo caipira", "gema", "clara");
      await parear("gema", "ovo caipira");
      await parear("clara", "ovo caipira");
      await parear("clara", "ovo");

      await fundirIngrediente(await idDe("ovo caipira"), await idDe("ovo"));

      expect(await resolvidoPor("ovo")).toEqual(["clara", "gema"]);
    }));
});
