import { describe, it, expect } from "vitest";
import { withDb } from "./helpers/db";
import { getDb } from "@/lib/supabase/db";
import { extrairLinks, separarLinhas } from "@/lib/links";
import { enfileirar, retentar } from "@/app/importar/actions";

const TT = "https://www.tiktok.com/@a/video/123";

async function fila() {
  const { data, error } = await getDb().from("import_queue").select("url, source, status").order("url");
  if (error) throw new Error(error.message);
  return data ?? [];
}
async function receitas() {
  const { data, error } = await getDb().from("recipes").select("source_url");
  if (error) throw new Error(error.message);
  return data ?? [];
}
async function criarReceita(url: string) {
  const { error } = await getDb().from("recipes").insert({ title: "Já importada", status: "complete", source_url: url });
  if (error) throw new Error(error.message);
}
const oitentaEOito = Array.from({ length: 88 }, (_, i) => `https://www.tiktok.com/@a/video/${1000 + i}`).join("\n");

describe("extrairLinks", () => {
  it("extrai um link por linha e ignora lixo", () => {
    expect(extrairLinks(`
      https://www.tiktok.com/@a/video/123

      isso não é link
      https://www.instagram.com/reel/XYZ/
    `)).toEqual([
      "https://www.tiktok.com/@a/video/123",
      "https://www.instagram.com/reel/XYZ/",
    ]);
  });

  it("normaliza query de rastreamento antes de comparar", () => {
    expect(extrairLinks(
      "https://www.tiktok.com/@a/video/123?is_from_webapp=1&sender_device=pc\n" +
      "https://www.tiktok.com/@a/video/123",
    )).toHaveLength(1);
  });

  it("mantém link encurtado como está", () => {
    expect(extrairLinks("https://vm.tiktok.com/ZMabc/")).toEqual(["https://vm.tiktok.com/ZMabc/"]);
  });

  it("tira fragmento e preserva a ordem da primeira ocorrência", () => {
    expect(extrairLinks(
      "https://www.instagram.com/reel/B/?igsh=1#x\nhttps://www.tiktok.com/@a/video/1\nhttps://www.instagram.com/reel/B/",
    )).toEqual(["https://www.instagram.com/reel/B/", "https://www.tiktok.com/@a/video/1"]);
  });

  it("devolve os descartados em ignorados, sem abortar o lote", () => {
    const r = separarLinhas("isso não é link\nhttps://youtube.com/watch?v=1\nftp://tiktok.com/x\n  " + TT + "  ");
    expect(r.links).toEqual([TT]);
    expect(r.ignorados).toEqual(["isso não é link", "https://youtube.com/watch?v=1", "ftp://tiktok.com/x"]);
  });

  it("não confunde host parecido com tiktok.com", () => {
    expect(extrairLinks("https://tiktok.com.evil.test/@a/video/1\nhttps://eviltiktok.com/x")).toEqual([]);
  });
});

describe("enfileirar", () => {
  it("não enfileira link que já virou receita", () =>
    withDb(async () => {
      await criarReceita(TT);
      const r = await enfileirar(TT);
      expect(r).toMatchObject({ enfileirados: 0, repetidos: 1 });
      expect(await fila()).toEqual([]); // só a checagem contra recipes pode ter barrado
    }));

  it("não enfileira link que já está na fila (mesmo com query de rastreamento)", () =>
    withDb(async () => {
      expect(await enfileirar(TT)).toMatchObject({ enfileirados: 1, repetidos: 0 });
      const r = await enfileirar(TT + "?is_from_webapp=1");
      expect(r).toMatchObject({ enfileirados: 0, repetidos: 1 });
      expect(await fila()).toHaveLength(1);
      expect(await receitas()).toEqual([]); // só a checagem contra a fila pode ter barrado
    }));

  it("colar a mesma lista duas vezes não duplica nada", () =>
    withDb(async () => {
      await criarReceita("https://www.tiktok.com/@a/video/1");
      const lista = "https://www.tiktok.com/@a/video/1\nhttps://www.tiktok.com/@a/video/2\nhttps://www.instagram.com/reel/Z/";
      expect(await enfileirar(lista)).toMatchObject({ enfileirados: 2, repetidos: 1 });
      expect(await enfileirar(lista)).toMatchObject({ enfileirados: 0, repetidos: 3 });
      expect(await fila()).toHaveLength(2);
    }));

  it("grava pendente com a origem e devolve os ignorados", () =>
    withDb(async () => {
      const r = await enfileirar(`${TT}\nhttps://www.instagram.com/reel/Z/\nlixo`);
      expect(r).toEqual({ enfileirados: 2, repetidos: 0, ignorados: ["lixo"] });
      expect(await fila()).toEqual([
        { url: "https://www.instagram.com/reel/Z/", source: "instagram", status: "pending" },
        { url: TT, source: "tiktok", status: "pending" },
      ]);
    }));

  it("o índice único sozinho segura a duplicata e não aborta o lote (corrida)", () =>
    withDb(async () => {
      // Simula a segunda requisição que leu a fila vazia: insere direto o que a primeira já pôs.
      await getDb().from("import_queue").insert({ url: TT, source: "tiktok" });
      const dup = await getDb().from("import_queue").insert({ url: TT, source: "tiktok" });
      expect(dup.error?.code).toBe("23505");
      // E o caminho de upsert tolera o conflito no meio de um lote.
      const { error } = await getDb()
        .from("import_queue")
        .upsert([{ url: TT }, { url: "https://www.tiktok.com/@a/video/2" }], { onConflict: "url", ignoreDuplicates: true });
      expect(error).toBeNull();
      expect(await fila()).toHaveLength(2);
    }));

  it("duas colagens simultâneas da mesma lista: ambas resolvem e a fila fica com uma linha por link", () =>
    withDb(async () => {
      const lista = [1, 2, 3].map((n) => `https://www.tiktok.com/@a/video/${n}`).join("\n");
      // Ambas conferem a fila vazia antes de qualquer insert: só o upsert com ignoreDuplicates evita o 23505.
      await Promise.all([enfileirar(lista), enfileirar(lista)]);
      expect(await fila()).toHaveLength(3); // contagem da fila, não o retorno (que na corrida pode superestimar)
    }));

  it("duas colagens da mesma lista: a segunda não soma nada", () =>
    withDb(async () => {
      const lista = oitentaEOito;
      const [a, b] = [await enfileirar(lista), await enfileirar(lista)];
      expect([a.enfileirados, b.enfileirados, b.repetidos]).toEqual([88, 0, 88]);
      expect(await fila()).toHaveLength(88);
    }));

  it("enfileira 88 links num lote só", () =>
    withDb(async () => {
      expect((await enfileirar(oitentaEOito)).enfileirados).toBe(88);
      expect(await fila()).toHaveLength(88);
    }));
});

describe("retentar", () => {
  it("devolve a falha para pendente e limpa a mensagem; não mexe no que não falhou", () =>
    withDb(async () => {
      const db = getDb();
      const { data } = await db.from("import_queue").insert([
        { url: "https://www.tiktok.com/@a/video/1", status: "failed", error: "yt-dlp: 403" },
        { url: "https://www.tiktok.com/@a/video/2", status: "processing" },
      ]).select("id, url");
      const [falhou, processando] = [data!.find((r) => r.url.endsWith("/1"))!, data!.find((r) => r.url.endsWith("/2"))!];
      await retentar(falhou.id); // update na linha existente: a unique não interfere
      await retentar(processando.id);
      const { data: depois } = await db.from("import_queue").select("url, status, error").order("url");
      expect(depois).toEqual([
        { url: "https://www.tiktok.com/@a/video/1", status: "pending", error: null },
        { url: "https://www.tiktok.com/@a/video/2", status: "processing", error: null },
      ]);
    }));
});
