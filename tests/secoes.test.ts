import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { agruparPorSecao, definirSecao, listarSecoes } from "@/lib/secoes";
import { idDe, withDb } from "./helpers/db";

/**
 * As seções da despensa. Elas existem para a compra, não para a arrumação: a seção mora no
 * INGREDIENTE, e não na linha da despensa, porque o que se compra justamente não está na
 * despensa — se morasse lá, os faltantes ficariam sem seção nenhuma, que é o caso que importa.
 */
async function secaoDe(db: SupabaseClient, ingredientId: string): Promise<string | null> {
  const { data, error } = await db
    .from("ingredients")
    .select("secao_id")
    .eq("id", ingredientId)
    .single();
  if (error) throw new Error(`secaoDe: ${error.message}`);
  return (data as { secao_id: string | null }).secao_id;
}

describe("secoes", () => {
  it("vem semeada com geladeira e armário, nessa ordem", () =>
    withDb(async () => {
      expect((await listarSecoes()).map((s) => s.nome)).toEqual(["geladeira", "armário"]);
    }));

  it("definir a seção de um ingrediente e depois tirá-la", () =>
    withDb(async (db) => {
      const alho = await idDe("alho");
      const geladeira = (await listarSecoes())[0];
      await definirSecao(alho, geladeira.id);
      expect(await secaoDe(db, alho)).toBe(geladeira.id);
      await definirSecao(alho, null);
      expect(await secaoDe(db, alho)).toBeNull();
    }));

  it("apagar a seção não apaga o ingrediente", () =>
    withDb(async (db) => {
      const alho = await idDe("alho");
      const geladeira = (await listarSecoes())[0];
      await definirSecao(alho, geladeira.id);
      await db.from("secoes").delete().eq("id", geladeira.id);
      expect(await secaoDe(db, alho)).toBeNull();
      expect(await idDe("alho")).toBe(alho);
    }));
});

describe("etiquetas", () => {
  it("sobremesa é etiqueta de refeição", () =>
    withDb(async (db) => {
      const { data } = await db.from("tags").select("kind").eq("name", "sobremesa").single();
      expect(data?.kind).toBe("meal");
    }));
});

describe("agruparPorSecao", () => {
  const secoes = [{ id: "g", nome: "geladeira", ordem: 1 }, { id: "a", nome: "armário", ordem: 2 }];

  it("agrupa na ordem das seções, com sem-seção por último e grupo vazio fora", () => {
    const g = agruparPorSecao(
      [{ nome: "arroz", secaoId: "a" }, { nome: "temperos", secaoId: null }, { nome: "ovo", secaoId: "g" }],
      secoes,
    );
    expect(g.map((x) => [x.secao?.nome ?? null, x.itens.map((i) => i.nome)]))
      .toEqual([["geladeira", ["ovo"]], ["armário", ["arroz"]], [null, ["temperos"]]]);
  });

  it("tudo sem seção: um grupo só", () => {
    expect(agruparPorSecao([{ nome: "ovo", secaoId: null }], secoes).map((x) => x.secao)).toEqual([null]);
  });
});
