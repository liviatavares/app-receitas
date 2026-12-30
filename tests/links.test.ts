import { describe, it, expect } from "vitest";
import { withDb } from "./helpers/db";
import { getDb } from "@/lib/supabase/db";
import { extrairLinks, separarLinhas } from "@/lib/links";
import { enfileirar, retentar, retentarTodas, tirarDaFila } from "@/app/importar/actions";

const TT = "https://tiktok.com/@a/video/123";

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
const oitentaEOito = Array.from({ length: 88 }, (_, i) => `https://tiktok.com/@a/video/${1000 + i}`).join("\n");

describe("extrairLinks", () => {
  it("extrai um link por linha e ignora lixo", () => {
    expect(extrairLinks(`
      https://www.tiktok.com/@a/video/123

      isso não é link
      https://www.instagram.com/reel/XYZ/
    `)).toEqual([
      "https://tiktok.com/@a/video/123",
      "https://instagram.com/reel/XYZ",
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

  // Cada variação abaixo vira a MESMA identidade; apagar a regra correspondente
  // em `normalizar` quebra exatamente o teste dela.
  it("www. e sem www. são o mesmo link", () => {
    expect(extrairLinks("https://www.instagram.com/reel/XYZ\nhttps://instagram.com/reel/XYZ"))
      .toEqual(["https://instagram.com/reel/XYZ"]);
    expect(extrairLinks("https://www.tiktok.com/@a/video/1\nhttps://tiktok.com/@a/video/1"))
      .toEqual(["https://tiktok.com/@a/video/1"]);
  });

  it("barra final e sem barra final são o mesmo link", () => {
    expect(extrairLinks("https://instagram.com/reel/XYZ/\nhttps://instagram.com/reel/XYZ"))
      .toEqual(["https://instagram.com/reel/XYZ"]);
  });

  it("http e https são o mesmo link, e a forma canônica é https", () => {
    expect(extrairLinks("http://tiktok.com/@a/video/1\nhttps://tiktok.com/@a/video/1"))
      .toEqual(["https://tiktok.com/@a/video/1"]);
  });

  it("host em maiúsculas é o mesmo link", () => {
    expect(extrairLinks("https://WWW.TikTok.com/@a/video/1\nhttps://tiktok.com/@a/video/1"))
      .toEqual(["https://tiktok.com/@a/video/1"]);
  });

  it("todas as variações juntas colapsam em uma só", () => {
    expect(extrairLinks([
      "http://www.instagram.com/reel/XYZ/?igsh=1",
      "https://instagram.com/reel/XYZ/",
      "https://WWW.instagram.com/reel/XYZ#f",
      "https://instagram.com/reel/XYZ",
    ].join("\n"))).toEqual(["https://instagram.com/reel/XYZ"]);
  });

  it("o encurtado vm.tiktok.com continua literal: barra final, esquema e caixa do caminho ficam como vieram", () => {
    expect(extrairLinks("https://vm.tiktok.com/ZMabc/")).toEqual(["https://vm.tiktok.com/ZMabc/"]);
    expect(extrairLinks("https://vm.tiktok.com/ZMabc")).toEqual(["https://vm.tiktok.com/ZMabc"]);
    expect(extrairLinks("http://vm.tiktok.com/ZMAbc/")).toEqual(["http://vm.tiktok.com/ZMAbc/"]);
    // e as duas formas dele não se fundem (identidade é o caminho inteiro)
    expect(extrairLinks("https://vm.tiktok.com/ZMabc/\nhttps://vm.tiktok.com/ZMabc")).toHaveLength(2);
  });

  it("tira fragmento e preserva a ordem da primeira ocorrência", () => {
    expect(extrairLinks(
      "https://www.instagram.com/reel/B/?igsh=1#x\nhttps://www.tiktok.com/@a/video/1\nhttps://www.instagram.com/reel/B/",
    )).toEqual(["https://instagram.com/reel/B", "https://tiktok.com/@a/video/1"]);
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

  it("variantes do mesmo link em colagens diferentes não duplicam (fila e receita)", () =>
    withDb(async () => {
      expect(await enfileirar("https://www.instagram.com/reel/XYZ/")).toMatchObject({ enfileirados: 1 });
      for (const variante of [
        "https://instagram.com/reel/XYZ/",
        "https://www.instagram.com/reel/XYZ",
        "http://instagram.com/reel/XYZ",
      ]) {
        expect(await enfileirar(variante)).toMatchObject({ enfileirados: 0, repetidos: 1 });
      }
      expect(await fila()).toHaveLength(1);

      await criarReceita("https://tiktok.com/@a/video/9"); // forma canônica, como o worker grava
      expect(await enfileirar("https://www.tiktok.com/@a/video/9/")).toMatchObject({ enfileirados: 0, repetidos: 1 });
    }));

  it("colar a mesma lista duas vezes não duplica nada", () =>
    withDb(async () => {
      await criarReceita("https://tiktok.com/@a/video/1");
      const lista = "https://tiktok.com/@a/video/1\nhttps://tiktok.com/@a/video/2\nhttps://instagram.com/reel/Z";
      expect(await enfileirar(lista)).toMatchObject({ enfileirados: 2, repetidos: 1 });
      expect(await enfileirar(lista)).toMatchObject({ enfileirados: 0, repetidos: 3 });
      expect(await fila()).toHaveLength(2);
    }));

  it("grava pendente com a origem e devolve os ignorados", () =>
    withDb(async () => {
      const r = await enfileirar(`${TT}\nhttps://instagram.com/reel/Z\nlixo`);
      expect(r).toEqual({ enfileirados: 2, repetidos: 0, ignorados: ["lixo"] });
      expect(await fila()).toEqual([
        { url: "https://instagram.com/reel/Z", source: "instagram", status: "pending" },
        { url: TT, source: "tiktok", status: "pending" },
      ]);
    }));

  it("o índice único sozinho segura a duplicata e o upsert tolera o conflito no meio do lote", () =>
    withDb(async () => {
      // Sem corrida aqui: só o índice e o upsert, chamados à mão, em sequência.
      // (A corrida de verdade é o teste seguinte.)
      await getDb().from("import_queue").insert({ url: TT, source: "tiktok" });
      const dup = await getDb().from("import_queue").insert({ url: TT, source: "tiktok" });
      expect(dup.error?.code).toBe("23505");
      // E o caminho de upsert tolera o conflito no meio de um lote.
      const { error } = await getDb()
        .from("import_queue")
        .upsert([{ url: TT }, { url: "https://tiktok.com/@a/video/2" }], { onConflict: "url", ignoreDuplicates: true });
      expect(error).toBeNull();
      expect(await fila()).toHaveLength(2);
    }));

  it("duas colagens simultâneas da mesma lista: ambas resolvem e a fila fica com uma linha por link", () =>
    withDb(async () => {
      const lista = [1, 2, 3].map((n) => `https://www.tiktok.com/@a/video/${n}`).join("\n");
      // Este teste PRECISA ser concorrente, e não deve ser "consertado" para sequencial: é o único
      // que cobre o `ignoreDuplicates` do upsert. Em sequência, a pré-checagem de `enfileirar` já
      // barra a segunda chamada antes do insert e o upsert nunca vê conflito, então o teste passaria
      // mesmo sem `ignoreDuplicates`. Nada garante o interleaving, mas com duas chamadas disparadas
      // juntas é provável que ambas leiam a fila vazia; se isso for flaky, o certo é reforçar a
      // corrida, nunca serializá-la.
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
        { url: "https://tiktok.com/@a/video/1", status: "failed", error: "yt-dlp: 403" },
        { url: "https://tiktok.com/@a/video/2", status: "processing" },
      ]).select("id, url");
      const [falhou, processando] = [data!.find((r) => r.url.endsWith("/1"))!, data!.find((r) => r.url.endsWith("/2"))!];
      await retentar(falhou.id); // update na linha existente: a unique não interfere
      await retentar(processando.id);
      const { data: depois } = await db.from("import_queue").select("url, status, error").order("url");
      expect(depois).toEqual([
        { url: "https://tiktok.com/@a/video/1", status: "pending", error: null },
        { url: "https://tiktok.com/@a/video/2", status: "processing", error: null },
      ]);
    }));
});

describe("retentarTodas", () => {
  it("devolve todas as falhadas de uma vez e não toca em processing nem done", () =>
    withDb(async () => {
      const db = getDb();
      await db.from("import_queue").insert([
        { url: "https://tiktok.com/@a/video/1", status: "failed", error: "Your IP address is blocked" },
        { url: "https://tiktok.com/@a/video/2", status: "failed", error: "Your IP address is blocked" },
        { url: "https://tiktok.com/@a/video/3", status: "processing" },
        { url: "https://tiktok.com/@a/video/4", status: "done" },
      ]);
      expect(await retentarTodas()).toBe(2);
      const { data } = await db.from("import_queue").select("url, status, error").order("url");
      expect(data).toEqual([
        { url: "https://tiktok.com/@a/video/1", status: "pending", error: null },
        { url: "https://tiktok.com/@a/video/2", status: "pending", error: null },
        { url: "https://tiktok.com/@a/video/3", status: "processing", error: null },
        { url: "https://tiktok.com/@a/video/4", status: "done", error: null },
      ]);
    }));

  it("sem falha nenhuma não muda nada e devolve 0", () =>
    withDb(async () => {
      const db = getDb();
      await db.from("import_queue").insert([{ url: "https://tiktok.com/@a/video/1", status: "pending" }]);
      expect(await retentarTodas()).toBe(0);
      const { data } = await db.from("import_queue").select("status");
      expect(data).toEqual([{ status: "pending" }]);
    }));

  it("limpa `error` junto, que é o que o worker precisa para a linha voltar limpa", () =>
    withDb(async () => {
      const db = getDb();
      // 88 falhadas é o cenário real: bloqueio de IP na noite da carga, a fila inteira em
      // `failed` na primeira tentativa. É esta tela que substitui o SQL no Studio.
      const oitentaEOito = Array.from({ length: 88 }, (_, i) => ({
        url: `https://tiktok.com/@a/video/${i + 1}`, status: "failed" as const, error: "Your IP address is blocked",
      }));
      await db.from("import_queue").insert(oitentaEOito);
      expect(await retentarTodas()).toBe(88);
      const { data } = await db.from("import_queue").select("id").eq("status", "pending").is("error", null);
      expect(data).toHaveLength(88);
    }));
});

describe("tirarDaFila", () => {
  it("tira o link da fila e devolve a url, para a tela dizer qual saiu", () =>
    withDb(async () => {
      const db = getDb();
      const { data } = await db.from("import_queue").insert([
        { url: "https://tiktok.com/@a/video/1", status: "failed", error: "yt-dlp: 403" },
        { url: "https://tiktok.com/@a/video/2", status: "pending" },
      ]).select("id, url");
      const falhou = data!.find((r) => r.url.endsWith("/1"))!;
      expect(await tirarDaFila(falhou.id)).toBe("https://tiktok.com/@a/video/1");
      const { data: depois } = await db.from("import_queue").select("url").order("url");
      expect(depois).toEqual([{ url: "https://tiktok.com/@a/video/2" }]);
    }));

  it("não tira o que o worker está processando agora: o processo escreveria numa linha morta", () =>
    withDb(async () => {
      const db = getDb();
      const { data } = await db.from("import_queue")
        .insert({ url: "https://tiktok.com/@a/video/3", status: "processing" }).select("id");
      await expect(tirarDaFila(data![0].id)).rejects.toThrow(/sendo processado/i);
      const { count } = await db.from("import_queue").select("*", { count: "exact", head: true });
      expect(count).toBe(1);
    }));

  it("linha que não existe mais não vira erro de tela: diz que já não está lá", () =>
    withDb(async () => {
      await expect(tirarDaFila("00000000-0000-0000-0000-000000000000"))
        .rejects.toThrow(/não está mais na fila/i);
    }));

  it("tirar da fila LIBERA o link: ela pode colar de novo", () =>
    withDb(async () => {
      const db = getDb();
      const { data } = await db.from("import_queue")
        .insert({ url: "https://tiktok.com/@a/video/9", status: "failed", error: "sem áudio" })
        .select("id");
      await tirarDaFila(data![0].id);
      expect((await enfileirar("https://tiktok.com/@a/video/9")).enfileirados).toBe(1);
    }));
});
