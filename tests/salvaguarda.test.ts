import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withDb } from "./helpers/db";
import { salvarAntesDeLimpar } from "./helpers/salvaguarda";

/**
 * A rede que faltava no dia 28/12/2026: a suíte limpa `import_queue` antes de cada teste, e o
 * banco dos testes é o mesmo banco de uso (127.0.0.1:54321). Dez links enfileirados sumiram sem
 * cópia nenhuma. Isto não impede o apagamento — impede que ele seja irreversível.
 */
const sujeira: string[] = [];
afterEach(async () => {
  for (const d of sujeira.splice(0)) await rm(d, { recursive: true, force: true });
});

const pasta = async () => {
  const d = await mkdtemp(join(tmpdir(), "salvaguarda-"));
  sujeira.push(d);
  return d;
};

describe("salvarAntesDeLimpar", () => {
  it("grava as linhas de uso num arquivo antes que a limpeza as leve", async () => {
    const dir = await pasta();
    const url = "https://tiktok.com/@dela/video/987654321";
    const caminho = await withDb(async (db) => {
      await db.from("import_queue").insert({ url, source: "tiktok", status: "pending" });
      return salvarAntesDeLimpar(db, dir);
    });
    expect(caminho).not.toBeNull();
    const salvo = JSON.parse(await readFile(caminho as string, "utf8"));
    expect(salvo.tabelas.import_queue).toHaveLength(1);
    expect(salvo.tabelas.import_queue[0].url).toBe(url);
  });

  it("banco sem dado de uso não gera arquivo nenhum", async () => {
    const dir = await pasta();
    const caminho = await withDb(async (db) => salvarAntesDeLimpar(db, dir));
    expect(caminho).toBeNull();
    expect(await readdir(dir)).toEqual([]);
  });
});
