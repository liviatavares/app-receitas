import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/supabase/db";
import { idDe, withDb } from "./helpers/db";

const BASICOS = [
  "açúcar", "alho", "azeite", "cebola", "orégano", "pimenta-do-reino", "sal", "vinagre", "óleo",
].sort();
const ETIQUETAS = ["café da manhã", "almoço", "janta", "lanche", "saudável", "rápida", "comfort"].sort();

describe("withDb: contrato de isolamento", () => {
  it("mutações em básicos, aliases e etiquetas não vazam para o próximo teste", async () => {
    await withDb(async (db) => {
      const alho = await idDe("alho");
      const sal = await idDe("sal");
      // como as Tasks 2 e 5: tira básico, põe alias num básico, cria básico novo e etiqueta própria
      await db.from("assumed_basics").delete().eq("ingredient_id", alho);
      await db.from("ingredient_aliases").insert({ ingredient_id: sal, alias: "sal grosso" });
      const { data } = await db.from("ingredients").insert({ canonical_name: "tomate" }).select("id").single();
      await db.from("assumed_basics").insert({ ingredient_id: data!.id });
      await db.from("tags").insert({ name: "vegana", kind: "style" });
      await db.from("ingredients").delete().eq("canonical_name", "cebola"); // apaga um básico
    });

    await withDb(async () => {
      const db = getDb();
      const nomes = async (q: PromiseLike<{ data: unknown[] | null }>, campo: string) =>
        ((await q).data ?? []).map((r) => (r as Record<string, string>)[campo]).sort();

      expect(await nomes(db.from("ingredients").select("canonical_name"), "canonical_name")).toEqual(BASICOS);
      expect(
        await nomes(
          db.from("assumed_basics").select("ingredients(canonical_name)").then((r) => ({
            data: (r.data ?? []).map((x) => ({
              canonical_name: (x as unknown as { ingredients: { canonical_name: string } }).ingredients.canonical_name,
            })),
          })),
          "canonical_name",
        ),
      ).toEqual(BASICOS);
      expect((await db.from("ingredient_aliases").select("id")).data).toEqual([]);
      expect(await nomes(db.from("tags").select("name"), "name")).toEqual(ETIQUETAS.sort());
    });
  });
});
