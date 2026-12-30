import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { byTitle, distances, idDe, seedCenario, seedParaPares, withDb } from "./helpers/db";
import { ligarPar } from "@/lib/conta-como";
import { agruparPorDistancia } from "@/lib/ranking";
import { avisosDaReceita, avisosDeNomes } from "@/lib/avisos";

describe("recipe_distances", () => {
  it("classifica receitas por quantos ingredientes faltam", () =>
    withDb(async () => {
      await seedCenario();
      const rows = await distances();
      expect(byTitle(rows, "Nhoque de abóbora").missing_count).toBe(0);
      expect(byTitle(rows, "Curry de grão-de-bico").missing_count).toBe(2);
      expect(byTitle(rows, "Curry de grão-de-bico").missing_names).toEqual([
        "grão-de-bico",
        "leite de coco",
      ]);
    }));

  it("não conta ingrediente opcional como faltante", () =>
    withDb(async () => {
      await seedCenario();
      const rows = await distances();
      // salsinha é optional e não está na despensa
      const r = byTitle(rows, "Nhoque de abóbora");
      expect(r.required_count).toBe(2);
      expect(r.missing_count).toBe(0);
    }));

  it("não conta duas vezes ingrediente que está na despensa e nos básicos", () =>
    withDb(async () => {
      await seedCenario();
      const rows = await distances();
      // alho na despensa E em assumed_basics
      expect(byTitle(rows, "Alho e óleo").missing_count).toBe(0);
      expect(byTitle(rows, "Alho e óleo").required_count).toBe(2);
    }));

  it("reporta required_count 0 para receita sem ingredientes", () =>
    withDb(async () => {
      await seedCenario();
      const rows = await distances();
      const r = byTitle(rows, "Receita vazia");
      expect(r.required_count).toBe(0);
      expect(r.missing_count).toBe(0);
      expect(r.missing_names).toEqual([]);
      expect(r.tags).toEqual([]);
    }));
});

/**
 * O terceiro estado: "tem outro tipo". Os nomes vêm de `seedParaPares` — os casos reais
 * medidos na base dela em 29/12/2026. A decisão dela, de 29/12/2026: "tem outro tipo" NÃO
 * conta como faltante.
 */
describe("recipe_distances com conta_como", () => {
  const semear = async () => {
    await seedCenario();
    await seedParaPares();
  };

  const naDespensa = async (db: SupabaseClient, nome: string) => {
    const { error } = await db.from("pantry").insert({ ingredient_id: await idDe(nome) });
    if (error) throw new Error(`naDespensa(${nome}): ${error.message}`);
  };

  // Caso 1 dela: pede o lado geral, tem algo que conta como ele. Não é falta.
  it("pede batata, tem batata inglesa contando como batata: não falta", () =>
    withDb(async (db) => {
      await semear();
      const inglesa = await idDe("batata inglesa");
      await naDespensa(db, "batata inglesa");
      await ligarPar(inglesa, "batata");
      const r = byTitle(await distances(), "Esfirra de batata");
      expect(r.missing_names).not.toContain("batata");
      expect(r.outro_tipo_names).not.toContain("batata");
    }));

  // Caso 2 dela: pede um específico, tem um irmão pelo lado geral comum.
  it("pede queijo parmesão, tem queijo ralado, os dois contando como queijo: tem outro tipo", () =>
    withDb(async (db) => {
      await semear();
      await ligarPar(await idDe("queijo ralado"), "queijo");
      await ligarPar(await idDe("queijo parmesão"), "queijo");
      await naDespensa(db, "queijo ralado");
      const r = byTitle(await distances(), "Torta de couve-flor");
      expect(r.outro_tipo_names).toContain("queijo parmesão");
      expect(r.missing_names).not.toContain("queijo parmesão");
    }));

  it("tem o LADO GERAL do que a receita pede: tem outro tipo, não é falta", () =>
    withDb(async (db) => {
      await semear();
      await ligarPar(await idDe("açúcar refinado"), "açúcar");
      await naDespensa(db, "açúcar");
      const r = byTitle(await distances(), "Pudim");
      expect(r.outro_tipo_names).toContain("açúcar refinado");
      expect(r.missing_names).not.toContain("açúcar refinado");
    }));

  // Os dois casos que ela trouxe em 29/12/2026. O primeiro é o que sobrou do "leite morno": o
  // nome já é apelido de `leite`, mas a despensa tem `leite desnatado` e as receitas diziam
  // "falta leite".
  it("pede leite, tem leite desnatado: tem, e some do faltante", () =>
    withDb(async (db) => {
      await semear();
      await ligarPar(await idDe("leite desnatado"), "leite");
      await naDespensa(db, "leite desnatado");
      const r = byTitle(await distances(), "Esfirra caseira");
      expect(r.missing_names).not.toContain("leite");
      expect(r.outro_tipo_names).not.toContain("leite");
    }));

  // O segundo: `gema` é PARTE do ovo, não um tipo dele — e a mesma tabela resolve, porque a
  // pergunta da tela é sobre o que resolve o quê. `ovo` já está nos básicos presumidos.
  it("pede gema, tem ovo nos básicos: tem outro tipo, não é falta", () =>
    withDb(async () => {
      await semear();
      await ligarPar(await idDe("gema"), "ovo");
      const r = byTitle(await distances(), "Pão de alho recheado");
      expect(r.outro_tipo_names).toContain("gema");
      expect(r.missing_names).not.toContain("gema");
    }));

  // Irmãos NAO se cobrem quando não há lado geral comum declarado.
  it("leite condensado e leite desnatado sem lado geral comum continuam sendo falta", () =>
    withDb(async (db) => {
      await semear();
      await naDespensa(db, "leite desnatado");
      expect(byTitle(await distances(), "Pudim").missing_names).toContain("leite condensado");
    }));

  // Review Focus 5.
  it("dois que contam como o mesmo lado geral na despensa não contam duas vezes", () =>
    withDb(async (db) => {
      await semear();
      await ligarPar(await idDe("queijo ralado"), "queijo");
      await ligarPar(await idDe("queijo mussarela"), "queijo");
      await ligarPar(await idDe("queijo parmesão"), "queijo");
      await naDespensa(db, "queijo ralado");
      await naDespensa(db, "queijo mussarela");
      const r = byTitle(await distances(), "Torta de couve-flor");
      expect(r.outro_tipo_count).toBe(r.outro_tipo_names.length);
      expect(r.outro_tipo_count).toBe(1);
    }));

  it("a receita com só uma troca de tipo entra em 'dá pra fazer agora'", () =>
    withDb(async (db) => {
      await semear();
      await ligarPar(await idDe("queijo ralado"), "queijo");
      await ligarPar(await idDe("queijo parmesão"), "queijo");
      await naDespensa(db, "queijo ralado");
      expect(byTitle(await distances(), "Torta de couve-flor").missing_count).toBe(0);
    }));
});

/**
 * A no-list fora do "falta X coisas". Decisão dela, 29/12/2026, com o porquê na mesma frase: "se
 * algum dos faltantes estiver na no-list não adiciona ao 'falta x coisas', já que não vou botar na
 * receita de todo jeito".
 *
 * O que estes testes guardam é o limite da decisão: o que ela TEM continua sendo "tem" (um
 * ingrediente da no-list na despensa não vira "você não usa"), e o aviso "contém X" não muda —
 * tirar da contagem não pode virar tirar da tela.
 */
describe("recipe_distances com a no-list", () => {
  it("faltante que está na no-list sai da contagem e entra em nolist_names", () =>
    withDb(async (db) => {
      await seedCenario();
      await db.from("no_list").insert({ ingredient_id: await idDe("massa folhada") });
      const r = byTitle(await distances(), "Torta de palmito");
      expect(r.missing_count).toBe(0);
      expect(r.missing_names).toEqual([]);
      expect(r.nolist_names).toEqual(["massa folhada"]);
      expect(r.no_list_hits).toEqual(["massa folhada"]);
    }));

  it("ingrediente da no-list que ela TEM continua sendo 'tem', não 'nolist'", () =>
    withDb(async (db) => {
      await seedCenario();
      await db.from("no_list").insert({ ingredient_id: await idDe("ovo") });
      const r = byTitle(await distances(), "Omelete de espinafre");
      expect(r.missing_count).toBe(0);
      expect(r.nolist_names).toEqual([]);
      expect(r.no_list_hits).toEqual(["ovo"]);
    }));

  it("a receita cujos faltantes são TODOS da no-list entra em 'dá pra fazer agora'", () =>
    withDb(async (db) => {
      await seedCenario();
      for (const n of ["grão-de-bico", "leite de coco"]) {
        await db.from("no_list").insert({ ingredient_id: await idDe(n) });
      }
      expect(agruparPorDistancia(await distances()).agora.map((r) => r.title))
        .toContain("Curry de grão-de-bico");
    }));

  it("o aviso da no-list não muda com a contagem", () =>
    withDb(async (db) => {
      await seedCenario();
      await db.from("no_list").insert({ ingredient_id: await idDe("massa folhada") });
      const r = byTitle(await distances(), "Torta de palmito");
      expect(await avisosDaReceita(r.recipe_id)).toEqual(avisosDeNomes(r.no_list_hits));
    }));
});
