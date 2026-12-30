import { describe, expect, it } from "vitest";
import { comprei, listaDeCompras, totalDeCoisas } from "@/lib/compras";
import { definirSecao, listarSecoes } from "@/lib/secoes";
import { ligarPar } from "@/lib/conta-como";
import { getDb } from "@/lib/supabase/db";
import { byTitle, distances, idDe, seedCenario, seedParaPares, withDb } from "./helpers/db";

/**
 * A lista do que comprar. Existe porque a dona do app olhava os faltantes receita por receita e
 * montava a compra de cabeça; o porquê dela, dito em 29/12/2026, é "me ajuda a organizar melhor as
 * compras depois".
 *
 * A tela é por receita, da que falta menos para a que falta mais — é assim que ela decide o que
 * vale comprar. A ordem vem do BANCO e não do TypeScript: se as duas pontas ordenassem, o cartão
 * da home e esta lista discordariam na primeira divergência.
 */
describe("listaDeCompras", () => {
  it("uma entrada por receita, da que falta menos para a que falta mais", () =>
    withDb(async () => {
      await seedCenario();
      const l = await listaDeCompras();
      expect(l.map((r) => [r.titulo, r.faltam])).toEqual([
        ["Torta de palmito", 1],
        ["Curry de grão-de-bico", 2],
      ]);
      expect(l[1].itens.map((i) => i.nome)).toEqual(["grão-de-bico", "leite de coco"]);
    }));

  it("dentro da receita, a seção manda, e sem seção vem por último", () =>
    withDb(async () => {
      await seedCenario();
      const geladeira = (await listarSecoes())[0];
      await definirSecao(await idDe("leite de coco"), geladeira.id);
      const curry = (await listaDeCompras()).find((r) => r.titulo === "Curry de grão-de-bico")!;
      expect(curry.itens.map((i) => [i.nome, i.secao?.nome ?? null])).toEqual([
        ["leite de coco", "geladeira"],
        ["grão-de-bico", null],
      ]);
    }));

  it("receita sem faltante nenhum não aparece", () =>
    withDb(async () => {
      await seedCenario();
      expect((await listaDeCompras()).map((r) => r.titulo)).not.toContain("Nhoque de abóbora");
    }));

  it("o que está na no-list não vira compra", () =>
    withDb(async (db) => {
      await seedCenario();
      await db.from("no_list").insert({ ingredient_id: await idDe("massa folhada") });
      expect((await listaDeCompras()).map((r) => r.titulo)).not.toContain("Torta de palmito");
    }));

  it("o que ela cobre com um par não vira compra", () =>
    withDb(async (db) => {
      await seedParaPares();
      await db.from("pantry").insert({ ingredient_id: await idDe("batata inglesa") });
      await ligarPar(await idDe("batata inglesa"), "batata");
      expect((await listaDeCompras()).map((r) => r.titulo)).not.toContain("Esfirra de batata");
    }));

  it("receita que o início não rankeia não aparece", () =>
    withDb(async (db) => {
      await seedCenario();
      const curry = byTitle(await distances(), "Curry de grão-de-bico");
      await db.from("recipes").update({ status: "pending" }).eq("id", curry.recipe_id);
      expect((await listaDeCompras()).map((r) => r.titulo)).not.toContain("Curry de grão-de-bico");
    }));

  it("o total conta coisas distintas, não linhas", () =>
    withDb(async () => {
      await seedCenario();
      expect(totalDeCoisas(await listaDeCompras())).toBe(3);
    }));
});

describe("comprei", () => {
  it("põe o ingrediente na despensa e tira a receita da lista", () =>
    withDb(async () => {
      await seedCenario();
      await comprei(await idDe("massa folhada"));
      expect((await listaDeCompras()).map((r) => r.titulo)).not.toContain("Torta de palmito");
    }));

  it("comprar o que já está na despensa não estoura", () =>
    withDb(async () => {
      await seedCenario();
      await comprei(await idDe("ovo"));
      await expect(comprei(await idDe("ovo"))).resolves.toBeUndefined();
    }));

  it("comprar não apaga a anotação de quantidade que já estava lá", () =>
    withDb(async (db) => {
      await seedCenario();
      const ovo = await idDe("ovo");
      await db.from("pantry").update({ quantity: "meia dúzia" }).eq("ingredient_id", ovo);
      await comprei(ovo);
      const { data } = await getDb()
        .from("pantry").select("quantity").eq("ingredient_id", ovo).single();
      expect((data as { quantity: string | null }).quantity).toBe("meia dúzia");
    }));
});
