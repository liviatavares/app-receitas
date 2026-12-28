import { describe, it, expect } from "vitest";
import { withDb } from "./helpers/db";
import { contarFila } from "@/lib/fila";

/**
 * Achado da revisão final (I2): acrescentar `"done"` à consulta da tela criou um teto silencioso.
 * O PostgREST corta em `max_rows: 1000` (supabase/config.jsonc) e a ordem é `created_at`
 * ascendente — então a janela se enche das linhas mais velhas, quase todas `done`, e os links
 * novos somem das contagens e da lista. "A fila está vazia" com links esperando.
 *
 * Por isso contar é `count: "exact", head: true`: o Postgres conta, nenhuma linha viaja, e não há
 * janela para encher.
 */
describe("contarFila", () => {
  it("conta cada status separado", async () => {
    await withDb(async (db) => {
      await db.from("import_queue").insert([
        { url: "https://tiktok.com/@x/video/1", source: "tiktok", status: "done" },
        { url: "https://tiktok.com/@x/video/2", source: "tiktok", status: "done" },
        { url: "https://tiktok.com/@x/video/3", source: "tiktok", status: "pending" },
        { url: "https://tiktok.com/@x/video/4", source: "tiktok", status: "processing" },
        { url: "https://tiktok.com/@x/video/5", source: "tiktok", status: "failed" },
      ]);
      expect(await contarFila(db)).toEqual({
        concluidos: 2, pendentes: 1, processando: 1, falhados: 1, total: 5,
      });
    });
  });

  it("fila vazia conta zero, sem dividir por nada", async () => {
    await withDb(async (db) => {
      expect(await contarFila(db)).toEqual({
        concluidos: 0, pendentes: 0, processando: 0, falhados: 0, total: 0,
      });
    });
  });

  it("passa de mil linhas sem teto — é o defeito que originou esta função", async () => {
    await withDb(async (db) => {
      const velhas = Array.from({ length: 1000 }, (_, i) => ({
        url: `https://tiktok.com/@antigas/video/${i}`, source: "tiktok", status: "done",
      }));
      const { error } = await db.from("import_queue").insert([
        ...velhas,
        { url: "https://instagram.com/p/DaNovinha", source: "instagram", status: "pending" },
      ]);
      expect(error).toBeNull();
      const r = await contarFila(db);
      expect(r.concluidos).toBe(1000);
      expect(r.pendentes).toBe(1); // o link novo, atrás de mil linhas velhas, continua visível
      expect(r.total).toBe(1001);
    });
  }, 40_000);
});
