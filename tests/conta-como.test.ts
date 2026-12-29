import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/supabase/db";
import { idDe, seedCenario, seedParaPares, withDb } from "./helpers/db";
import { candidatosDePar, desligarPar, ligarPar, recusarPar } from "@/lib/conta-como";

/**
 * Ligar, desligar, recusar e propor os pares de "uma resolve a outra".
 *
 * Os nomes vêm de `seedParaPares`: os casos reais medidos na base dela em 29/12/2026. O
 * cenário comum (`seedCenario`) não tem nenhum deles, e somá-los lá quebraria as listas
 * exatas de `ranking.test.ts`.
 */
const semear = async () => {
  await seedCenario();
  await seedParaPares();
};

/** Põe o ingrediente na despensa: é de lá que sai o lado que ELA tem. */
const naDespensa = async (nome: string) => {
  const { error } = await getDb().from("pantry").insert({ ingredient_id: await idDe(nome) });
  if (error) throw new Error(`naDespensa(${nome}): ${error.message}`);
};

describe("ligar par", () => {
  it("liga ao lado geral que já existe", () =>
    withDb(async () => {
      await semear();
      expect(await ligarPar(await idDe("queijo mussarela"), "Leite")).toBe("leite");
    }));

  // O pai do exemplo dela, `queijo`, NAO existe como ingrediente: medido em 29/12/2026.
  it("cria o lado geral quando ele não existe", () =>
    withDb(async (db) => {
      await semear();
      expect(await ligarPar(await idDe("queijo mussarela"), "queijo")).toBe("queijo");
      const { count } = await db.from("ingredients")
        .select("*", { count: "exact", head: true }).eq("canonical_name", "queijo");
      expect(count).toBe(1);
    }));

  it("nome do lado geral em branco é recusado", () =>
    withDb(async () => {
      await semear();
      await expect(ligarPar(await idDe("tomate"), "  ")).rejects.toThrow();
    }));

  it("contar como si mesmo é recusado", () =>
    withDb(async () => {
      await semear();
      await expect(ligarPar(await idDe("tomate"), "Tomates")).rejects.toThrow();
    }));

  // Review Focus 3.
  it("ciclo é recusado, com a razão dita", () =>
    withDb(async () => {
      await semear();
      await ligarPar(await idDe("queijo mussarela"), "leite");
      await expect(ligarPar(await idDe("leite"), "queijo mussarela"))
        .rejects.toThrow(/já conta como/);
    }));

  it("ligar de novo troca o lado geral, em vez de dar erro", () =>
    withDb(async () => {
      await semear();
      const filho = await idDe("queijo mussarela");
      await ligarPar(filho, "leite");
      expect(await ligarPar(filho, "tomate")).toBe("tomate");
    }));

  it("desligar apaga o par", () =>
    withDb(async (db) => {
      await semear();
      const filho = await idDe("queijo mussarela");
      await ligarPar(filho, "leite");
      await desligarPar(filho);
      const { count } = await db.from("conta_como")
        .select("*", { count: "exact", head: true }).eq("ingredient_id", filho);
      expect(count).toBe(0);
    }));
});

describe("propor candidatos", () => {
  it("propõe o par que a dona reclamou: batata inglesa na despensa, batata na receita", () =>
    withDb(async () => {
      await semear();
      await naDespensa("batata inglesa");
      const nomes = (await candidatosDePar()).map((c) => `${c.nome}->${c.geral}`);
      expect(nomes).toContain("batata inglesa->batata");
    }));

  // Review Focus 4.
  it("par recusado não volta a ser proposto", () =>
    withDb(async () => {
      await semear();
      await naDespensa("batata inglesa");
      const c = (await candidatosDePar()).find((x) => x.nome === "batata inglesa")!;
      await recusarPar(c.ingredient_id, c.geral_id);
      expect((await candidatosDePar()).some((x) => x.nome === "batata inglesa")).toBe(false);
    }));

  it("par que já existe não é proposto de novo", () =>
    withDb(async () => {
      await semear();
      await naDespensa("batata inglesa");
      await ligarPar(await idDe("batata inglesa"), "batata");
      expect((await candidatosDePar()).some((x) => x.nome === "batata inglesa")).toBe(false);
    }));

  it("ordena por semelhança decrescente", () =>
    withDb(async () => {
      await semear();
      await naDespensa("batata inglesa");
      await naDespensa("leite desnatado");
      const s = (await candidatosDePar()).map((c) => c.semelhanca);
      expect(s).toEqual([...s].sort((a, b) => b - a));
    }));
});
