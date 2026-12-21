import { describe, expect, it } from "vitest";
import { byTitle, distances, seedCenario, withDb } from "./helpers/db";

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
