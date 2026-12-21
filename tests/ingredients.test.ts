import { describe, it, expect } from "vitest";
import { withDb, seedCenario, idDe } from "./helpers/db";
import { resolveIngredient, createIngredient, addAlias } from "@/lib/ingredients";

describe("resolveIngredient", () => {
  it("casa exato ignorando caixa e acento", () =>
    withDb(async () => {
      await seedCenario();
      const m = await resolveIngredient("Leite de Côco");
      expect(m).toHaveLength(1);
      expect(m[0].canonical_name).toBe("leite de coco");
      expect(m[0].similarity).toBe(1);
    }));

  it("casa por apelido", () =>
    withDb(async () => {
      await seedCenario();
      await addAlias(await idDe("grão-de-bico"), "grao de bico");
      const m = await resolveIngredient("grao de bico");
      expect(m).toHaveLength(1);
      expect(m[0].canonical_name).toBe("grão-de-bico");
      expect(m[0].similarity).toBe(1);
    }));

  it("devolve candidatos para texto aproximado", () =>
    withDb(async () => {
      await seedCenario();
      const m = await resolveIngredient("leite cco");
      expect(m.map((x) => x.canonical_name)).toContain("leite de coco");
      expect(m[0].similarity).toBeLessThan(1);
    }));

  it("devolve vazio para texto sem nada parecido", () =>
    withDb(async () => {
      await seedCenario();
      expect(await resolveIngredient("zzzzparafuso")).toEqual([]);
    }));

  it("createIngredient cria e passa a resolver exato", () =>
    withDb(async () => {
      const novo = await createIngredient("gengibre");
      expect(novo.canonical_name).toBe("gengibre");
      const m = await resolveIngredient("Gengibre");
      expect(m[0].ingredient_id).toBe(novo.id);
    }));
});
