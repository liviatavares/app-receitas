import { describe, it, expect } from "vitest";
import { withDb, seedCenario, distances, byTitle, idDe } from "./helpers/db";
import { getDb } from "@/lib/supabase/db";
import { resolveIngredient } from "@/lib/ingredients";
import {
  adicionarItem,
  confirmarApelido,
  criarNovoIngrediente,
  editarQuantidade,
  removerItem,
} from "@/app/despensa/actions";

async function itensDaDespensa() {
  const { data, error } = await getDb()
    .from("pantry")
    .select("ingredient_id, quantity, ingredients(canonical_name)");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    ingredient_id: r.ingredient_id as string,
    quantity: r.quantity as string | null,
    canonical_name: (r.ingredients as unknown as { canonical_name: string }).canonical_name,
  }));
}

const nomes = async () => (await itensDaDespensa()).map((i) => i.canonical_name).sort();

describe("despensa", () => {
  it("adiciona item que casa exato, sem perguntar nada", () =>
    withDb(async () => {
      await getDb().from("ingredients").insert({ canonical_name: "abóbora" });
      expect(await adicionarItem("Abóbora")).toEqual({ ok: true });
      expect(await itensDaDespensa()).toContainEqual(expect.objectContaining({ canonical_name: "abóbora" }));
    }));

  it("pergunta quando o texto é aproximado, sem gravar nada", () =>
    withDb(async () => {
      await seedCenario();
      const antes = await nomes();
      const antesIngredientes = (await getDb().from("ingredients").select("id")).data!.length;
      const r = await adicionarItem("leite cco");
      expect(r).toMatchObject({ ok: false, pergunta: "voce_quis_dizer" });
      if (r.ok || !("candidatos" in r)) throw new Error("esperava pergunta");
      expect(r.candidatos[0].canonical_name).toBe("leite de coco");
      expect(r.candidatos[0]).toHaveProperty("ingredient_id");
      expect(r.candidatos[0].similarity).toBeLessThan(1);
      expect(await nomes()).toEqual(antes);
      // "não grava nada" vale para as três tabelas, não só a despensa
      const ings = await getDb().from("ingredients").select("canonical_name");
      expect(ings.data).toHaveLength(antesIngredientes);
      expect((await getDb().from("ingredient_aliases").select("id")).data).toEqual([]);
      expect(await resolveIngredient("leite cco")).not.toMatchObject([{ similarity: 1 }]);
    }));

  it("sem nada parecido, cria o ingrediente e adiciona", () =>
    withDb(async () => {
      expect(await adicionarItem("zaatar")).toEqual({ ok: true });
      expect(await nomes()).toEqual(["zaatar"]);
      expect((await resolveIngredient("zaatar"))[0].similarity).toBe(1);
    }));

  it("confirmar apelido grava o apelido e o item", () =>
    withDb(async () => {
      await seedCenario();
      await confirmarApelido("leite cco", await idDe("leite de coco"));
      expect(await resolveIngredient("leite cco")).toMatchObject([{ similarity: 1 }]);
      expect(await nomes()).toContain("leite de coco");
    }));

  it("recusar cria ingrediente novo e o põe na despensa", () =>
    withDb(async () => {
      await criarNovoIngrediente("zaatar");
      expect((await resolveIngredient("zaatar"))[0].similarity).toBe(1);
      expect(await nomes()).toEqual(["zaatar"]);
    }));

  it("recusar um candidato mantém o ingrediente parecido separado (azeitona não vira azeite)", () =>
    withDb(async () => {
      const r = await adicionarItem("azeitona");
      expect(r).toMatchObject({ ok: false, pergunta: "voce_quis_dizer" });
      await criarNovoIngrediente("azeitona");
      expect(await nomes()).toEqual(["azeitona"]);
      expect((await resolveIngredient("azeite"))[0].canonical_name).toBe("azeite");
    }));

  it("quantidade é opcional e não afeta o matching", () =>
    withDb(async () => {
      await seedCenario();
      const limpa = () => getDb().from("pantry").delete().not("ingredient_id", "is", null);
      const reduzir = (rows: Awaited<ReturnType<typeof distances>>) =>
        rows.map((r) => [r.title, r.missing_count, r.missing_names]);

      await limpa();
      await adicionarItem("palmito");
      await adicionarItem("massa folhada");
      const semQuantidade = reduzir(await distances());

      await limpa();
      await adicionarItem("palmito", "2 latas");
      await adicionarItem("massa folhada", "meio pacote");
      const itens = await itensDaDespensa();
      expect(itens.find((i) => i.canonical_name === "massa folhada")?.quantity).toBe("meio pacote");
      expect(reduzir(await distances())).toEqual(semQuantidade);
      expect(byTitle(await distances(), "Torta de palmito").missing_count).toBe(0);
    }));

  it("adicionar duas vezes não duplica e atualiza a quantidade", () =>
    withDb(async () => {
      await seedCenario();
      await adicionarItem("tomate", "2 un");
      await adicionarItem("tomate", "5 un");
      const tomates = (await itensDaDespensa()).filter((i) => i.canonical_name === "tomate");
      expect(tomates).toHaveLength(1);
      expect(tomates[0].quantity).toBe("5 un");
      await adicionarItem("tomate"); // sem quantidade: não apaga a anotação
      expect((await itensDaDespensa()).find((i) => i.canonical_name === "tomate")?.quantity).toBe("5 un");
    }));

  it("remove o item e é idempotente", () =>
    withDb(async () => {
      await seedCenario();
      const id = await idDe("palmito");
      await removerItem(id);
      expect(await nomes()).not.toContain("palmito");
      await removerItem(id);
    }));
});

describe("despensa: editar a anotação de quantidade", () => {
  it("edita a anotação de quantidade sem redigitar o nome", () =>
    withDb(async (db) => {
      await db.from("ingredients").insert({ canonical_name: "abóbora" });
      await adicionarItem("abóbora", "2 un");
      const id = await idDe("abóbora");
      await editarQuantidade(id, "meio pacote");
      expect(await itensDaDespensa()).toContainEqual(
        expect.objectContaining({ canonical_name: "abóbora", quantity: "meio pacote" }));
    }));

  it("anotação vazia apaga a anotação, em vez de mantê-la", () =>
    withDb(async (db) => {
      await db.from("ingredients").insert({ canonical_name: "abóbora" });
      await adicionarItem("abóbora", "2 un");
      await editarQuantidade(await idDe("abóbora"), "   ");
      expect(await itensDaDespensa()).toContainEqual(
        expect.objectContaining({ canonical_name: "abóbora", quantity: null }));
    }));

  it("editar a quantidade de item que não está na despensa é recusado", () =>
    withDb(async (db) => {
      await db.from("ingredients").insert({ canonical_name: "abóbora" });
      await expect(editarQuantidade(await idDe("abóbora"), "2 un")).rejects.toThrow();
    }));
});
