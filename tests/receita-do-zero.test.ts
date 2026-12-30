import { describe, it, expect } from "vitest";
import { withDb } from "./helpers/db";
import { getDb } from "@/lib/supabase/db";
import { criarReceita, removerReceita } from "@/app/receita/[id]/actions";

/**
 * Receita que não veio de vídeo: foto de livro, print, papel escrito à mão. Ela digita o título e
 * o resto edita na tela da receita, que já sabe fazer tudo isso. Aqui só nasce a linha.
 */
describe("criarReceita", () => {
  it("nasce sem link nenhum, porque a fonte é uma foto", () =>
    withDb(async () => {
      const id = await criarReceita({ titulo: "Bolo da vó" });
      const { data } = await getDb()
        .from("recipes").select("title, source_url, status").eq("id", id).single();
      expect(data).toEqual({ title: "Bolo da vó", source_url: null, status: "incomplete" });
    }));

  it("nasce com link quando ela tem um: a foto veio de um post", () =>
    withDb(async () => {
      const id = await criarReceita({ titulo: "Pão caseiro", link: "https://instagram.com/p/XYZ" });
      const { data } = await getDb()
        .from("recipes").select("title, source_url").eq("id", id).single();
      expect(data).toEqual({ title: "Pão caseiro", source_url: "https://instagram.com/p/XYZ" });
    }));

  it("duas receitas à mão sem link convivem: nulo não colide com nulo", () =>
    withDb(async () => {
      await criarReceita({ titulo: "Primeira" });
      await criarReceita({ titulo: "Segunda" });
      const { count } = await getDb()
        .from("recipes").select("*", { count: "exact", head: true }).is("source_url", null);
      expect(count).toBe(2);
    }));

  it("título em branco é recusado: é ele que aparece na lista", () =>
    withDb(async () => {
      await expect(criarReceita({ titulo: "   " })).rejects.toThrow(/título/i);
    }));

  it("link que já é de uma receita é recusado com o nome dela, não com erro de banco", () =>
    withDb(async () => {
      await getDb().from("recipes").insert({
        title: "Já importada", status: "complete", source_url: "https://tiktok.com/@a/video/1",
      });
      await expect(criarReceita({ titulo: "Outra", link: "https://tiktok.com/@a/video/1" }))
        .rejects.toThrow(/Já importada/);
    }));

  it("o que não é link é recusado antes de gravar", () =>
    withDb(async () => {
      await expect(criarReceita({ titulo: "Torta", link: "foto do livro" }))
        .rejects.toThrow(/endereço/i);
      const { count } = await getDb().from("recipes").select("*", { count: "exact", head: true });
      expect(count).toBe(0);
    }));

  it("link em branco conta como sem link", () =>
    withDb(async () => {
      const id = await criarReceita({ titulo: "Sopa", link: "  " });
      const { data } = await getDb().from("recipes").select("source_url").eq("id", id).single();
      expect(data!.source_url).toBeNull();
    }));
});

/**
 * Remover é definitivo, e LIBERA o link (escolha dela, 30/12/2026): sem apagar a linha da fila,
 * recolar o mesmo endereço não faria nada — `enfileirar` descarta link que já tem linha lá.
 */
describe("removerReceita", () => {
  it("apaga a receita e devolve o título, para a tela dizer qual saiu", () =>
    withDb(async () => {
      const id = await criarReceita({ titulo: "Para apagar" });
      expect(await removerReceita(id)).toBe("Para apagar");
      const { count } = await getDb().from("recipes").select("*", { count: "exact", head: true });
      expect(count).toBe(0);
    }));

  it("leva junto os ingredientes e as etiquetas da receita", () =>
    withDb(async () => {
      const db = getDb();
      const id = await criarReceita({ titulo: "Com tudo" });
      const { data: ing } = await db.from("ingredients")
        .insert({ canonical_name: "farinha de trigo" }).select("id").single();
      await db.from("recipe_ingredients")
        .insert({ recipe_id: id, ingredient_id: ing!.id, raw_text: "2 xíc de farinha" });
      const { data: etq } = await db.from("tags").select("id").limit(1).single();
      await db.from("recipe_tags").insert({ recipe_id: id, tag_id: etq!.id, source: "manual" });

      await removerReceita(id);
      const { count: ri } = await db
        .from("recipe_ingredients").select("*", { count: "exact", head: true });
      const { count: rt } = await db.from("recipe_tags").select("*", { count: "exact", head: true });
      expect([ri, rt]).toEqual([0, 0]);
    }));

  it("libera o link: a linha da fila sai junto, e ela pode colar de novo", () =>
    withDb(async () => {
      const db = getDb();
      const url = "https://tiktok.com/@a/video/7";
      await db.from("import_queue").insert({ url, status: "done" });
      const id = await criarReceita({ titulo: "Veio de vídeo", link: url });

      await removerReceita(id);
      const { count } = await db.from("import_queue").select("*", { count: "exact", head: true });
      expect(count).toBe(0);
    }));

  it("não arrasta a fila de outra receita: só o próprio endereço sai", () =>
    withDb(async () => {
      const db = getDb();
      await db.from("import_queue").insert([
        { url: "https://tiktok.com/@a/video/8", status: "done" },
        { url: "https://tiktok.com/@a/video/9", status: "pending" },
      ]);
      const id = await criarReceita({ titulo: "A oitava", link: "https://tiktok.com/@a/video/8" });

      await removerReceita(id);
      const { data } = await db.from("import_queue").select("url");
      expect(data).toEqual([{ url: "https://tiktok.com/@a/video/9" }]);
    }));

  it("receita que não existe mais não vira erro de tela", () =>
    withDb(async () => {
      await expect(removerReceita("00000000-0000-0000-0000-000000000000"))
        .rejects.toThrow(/não existe/i);
    }));
});
