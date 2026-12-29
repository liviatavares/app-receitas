import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/supabase/db";
import { byTitle, distances, idDe, seedCenario, withDb } from "./helpers/db";

const recalcular = async (r: string, semIngredientes?: string) => {
  const { data, error } = await getDb().rpc("recalcular_status",
    semIngredientes ? { r, sem_ingredientes: semIngredientes } : { r });
  if (error) throw new Error(error.message);
  return data as string | null;
};
const statusDe = async (r: string) => {
  const { data, error } = await getDb().from("recipes").select("status").eq("id", r).single();
  if (error) throw new Error(error.message);
  return (data as { status: string }).status;
};

describe("recalcular_status", () => {
  it("com ingrediente e modo de preparo: complete", () =>
    withDb(async (db) => {
      await seedCenario();
      const r = byTitle(await distances(), "Curry de grão-de-bico").recipe_id;
      await db.from("recipes").update({ instructions: "mistura tudo" }).eq("id", r);
      expect(await recalcular(r)).toBe("complete");
      expect(await statusDe(r)).toBe("complete");
    }));

  it("com ingrediente e sem modo de preparo: incomplete", () =>
    withDb(async () => {
      await seedCenario();
      const r = byTitle(await distances(), "Curry de grão-de-bico").recipe_id;
      expect(await recalcular(r)).toBe("incomplete");
    }));

  it("sem ingrediente nenhum: o que o chamador pedir", () =>
    withDb(async () => {
      await seedCenario();
      const r = byTitle(await distances(), "Receita vazia").recipe_id;
      expect(await recalcular(r)).toBe("incomplete");
      expect(await recalcular(r, "failed")).toBe("failed");
    }));

  // O guarda do segundo escritor: `pending` posto pelo app é intenção, não cache.
  it("receita pending não é tocada, e a função devolve null", () =>
    withDb(async (db) => {
      await seedCenario();
      const r = byTitle(await distances(), "Curry de grão-de-bico").recipe_id;
      await db.from("recipes").update({ status: "pending" }).eq("id", r);
      expect(await recalcular(r)).toBeNull();
      expect(await statusDe(r)).toBe("pending");
    }));

  // A regra nº 1 manda nular o que a fonte não disse: "sal a gosto" é receita correta.
  it("quantidade nula não torna a receita incompleta", () =>
    withDb(async (db) => {
      await seedCenario();
      const r = byTitle(await distances(), "Curry de grão-de-bico").recipe_id;
      await db.from("recipes").update({ instructions: "mistura tudo" }).eq("id", r);
      await db.from("recipe_ingredients").update({ quantity: null })
        .eq("recipe_id", r).eq("ingredient_id", await idDe("alho"));
      expect(await recalcular(r)).toBe("complete");
    }));
});
