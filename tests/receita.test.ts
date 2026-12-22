import { describe, it, expect } from "vitest";
import { getDb } from "@/lib/supabase/db";
import {
  adicionarIngrediente,
  alternarEtiqueta,
  colarTranscricao,
  confirmarApelidoNaReceita,
  criarNovoNaReceita,
  editarIngrediente,
  removerIngrediente,
} from "@/app/receita/[id]/actions";
import { byTitle, distances, idDaTag, idDe, seedCenario, withDb } from "./helpers/db";

async function curry() {
  return byTitle(await distances(), "Curry de grão-de-bico").recipe_id;
}

async function linha(recipeId: string, ingredientId: string) {
  const { data, error } = await getDb()
    .from("recipe_ingredients").select("*").eq("recipe_id", recipeId).eq("ingredient_id", ingredientId).maybeSingle();
  if (error) throw new Error(error.message);
  return data as Record<string, unknown> | null;
}
async function sourceDaTag(recipeId: string, tagId: string) {
  const { data, error } = await getDb()
    .from("recipe_tags").select("source").eq("recipe_id", recipeId).eq("tag_id", tagId).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { source: string } | null)?.source ?? null;
}
async function contar(tabela: string, filtro?: [string, string]) {
  let q = getDb().from(tabela).select("*", { count: "exact", head: true });
  if (filtro) q = q.eq(filtro[0], filtro[1]);
  const { count, error } = await q;
  if (error) throw new Error(error.message);
  return count ?? 0;
}
async function carimbo(recipeId: string) {
  const { data, error } = await getDb().from("recipes").select("manual_edit_at").eq("id", recipeId).single();
  if (error) throw new Error(error.message);
  return (data as { manual_edit_at: string | null }).manual_edit_at;
}
async function receita(recipeId: string) {
  const { data, error } = await getDb().from("recipes").select("status, raw_transcript").eq("id", recipeId).single();
  if (error) throw new Error(error.message);
  return data as { status: string; raw_transcript: string | null };
}

const esperar = () => new Promise((ok) => setTimeout(ok, 15));
async function pedidos(recipeId: string) {
  const { data, error } = await getDb()
    .from("recipes").select("manual_edit_at, transcript_pasted_at").eq("id", recipeId).single();
  if (error) throw new Error(error.message);
  return data as { manual_edit_at: string | null; transcript_pasted_at: string | null };
}
/** O predicado de descoberta do contrato do worker, literal. */
async function descobertas() {
  const { data, error } = await getDb()
    .from("recipes").select("id").eq("status", "pending").not("transcript_pasted_at", "is", null);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.id as string);
}

describe("receita: correção manual", () => {
  it("editar ingrediente marca source=manual", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      const i = await idDe("leite de coco");
      // Linha nasce 'auto': sem isso, ver 'manual' depois poderia ser só o default.
      expect((await linha(r, i))!.source).toBe("auto");

      await editarIngrediente(r, i, { quantity: "200", unit: "ml", raw_text: "200ml de leite de coco" });

      const depois = (await linha(r, i))!;
      expect(depois.source).toBe("manual");
      expect(Number(depois.quantity)).toBe(200);
      expect(depois.unit).toBe("ml");
      expect(depois.raw_text).toBe("200ml de leite de coco");
      // Só a linha editada muda de proveniência.
      expect((await linha(r, await idDe("alho")))!.source).toBe("auto");
    }));

  it("alternar etiqueta liga com source=manual e desliga removendo a linha", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      const lanche = await idDaTag("lanche");
      expect(await sourceDaTag(r, lanche)).toBeNull();
      expect(await sourceDaTag(r, await idDaTag("janta"))).toBe("auto");

      await alternarEtiqueta(r, lanche);
      expect(await sourceDaTag(r, lanche)).toBe("manual");

      await alternarEtiqueta(r, lanche);
      expect(await sourceDaTag(r, lanche)).toBeNull();

      // Desligar uma etiqueta que veio da extração também vale.
      await alternarEtiqueta(r, await idDaTag("janta"));
      expect(await sourceDaTag(r, await idDaTag("janta"))).toBeNull();
    }));

  it("colar transcrição à mão põe a receita de volta na fila de extração", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      expect((await receita(r)).status).toBe("complete");
      await colarTranscricao(r, "bate tudo no liquidificador...");
      const depois = await receita(r);
      expect(depois.status).toBe("pending");
      expect(depois.raw_transcript).toContain("liquidificador");
    }));

  it("colar transcrição carimba transcript_pasted_at, sem tocar em manual_edit_at, e a receita fica descobrível pelo worker", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      expect((await pedidos(r)).transcript_pasted_at).toBeNull();
      expect(await descobertas()).toEqual([]); // pending sem colagem não é pedido dela
      await getDb().from("recipes").update({ status: "pending" }).eq("id", r);
      expect(await descobertas()).toEqual([]);

      await colarTranscricao(r, "bate tudo no liquidificador...");
      const p = await pedidos(r);
      expect(p.transcript_pasted_at).not.toBeNull();
      expect(p.manual_edit_at).toBeNull();
      expect(await descobertas()).toEqual([r]); // o predicado do contrato acha a receita
    }));

  // A regra de inserção do contrato é `manual_edit_at is null or transcript_pasted_at > manual_edit_at`.
  // Aqui só se prova a ordem dos carimbos que as ações produzem, que é o que a regra lê.
  it("a última coisa que ela fez decide: colar depois de corrigir reabre a inserção; corrigir depois de colar a fecha", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      const aberta = async () => {
        const p = await pedidos(r);
        return p.manual_edit_at === null || (p.transcript_pasted_at !== null && p.transcript_pasted_at > p.manual_edit_at);
      };
      expect(await aberta()).toBe(true); // nunca curada
      await alternarEtiqueta(r, await idDaTag("rápida"));
      expect(await aberta()).toBe(false); // curada
      await esperar();
      await colarTranscricao(r, "texto colado");
      expect(await aberta()).toBe(true); // pediu extração nova
      await esperar();
      await alternarEtiqueta(r, await idDaTag("rápida")); // desliga: apaga a linha e carimba
      expect(await aberta()).toBe(false); // a remoção dela vale; o worker não re-adiciona
    }));

  it("colar transcrição vazia não mexe na receita", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      await expect(colarTranscricao(r, "   ")).rejects.toThrow();
      expect((await receita(r)).status).toBe("complete");
    }));

  it("remover ingrediente apaga só a linha dele", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      await removerIngrediente(r, await idDe("coentro"));
      expect(await linha(r, await idDe("coentro"))).toBeNull();
      expect(await linha(r, await idDe("alho"))).not.toBeNull();
    }));
});

describe("receita: edição não destrutiva e carimbo", () => {
  it("editar só a quantidade deixa raw_text nulo", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      const i = await idDe("leite de coco");
      expect((await linha(r, i))!.raw_text).toBeNull();
      await editarIngrediente(r, i, { raw_text: "", quantity: "200", unit: "", optional: false });
      const l = (await linha(r, i))!;
      expect(Number(l.quantity)).toBe(200);
      expect(l.raw_text).toBeNull();
    }));

  it("salvar sem mudar nada não escreve: source e carimbo ficam como estavam", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      const i = await idDe("leite de coco");
      await editarIngrediente(r, i, { raw_text: "", quantity: "", unit: "", optional: false });
      expect((await linha(r, i))!.source).toBe("auto");
      expect(await carimbo(r)).toBeNull();
    }));

  it("editar ingrediente que não está na receita falha em voz alta", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      await expect(editarIngrediente(r, await idDe("tomate"), { quantity: "1" })).rejects.toThrow();
    }));

  it("readicionar ingrediente existente preserva raw_text", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      const i = await idDe("alho");
      await editarIngrediente(r, i, { raw_text: "2 dentes de alho" });
      await adicionarIngrediente(r, "alho");
      const l = (await linha(r, i))!;
      expect(l.raw_text).toBe("2 dentes de alho");
      expect(l.source).toBe("manual");
    }));

  it("toda ação manual carimba a receita; receita intocada fica sem carimbo", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      expect(await carimbo(r)).toBeNull();
      const passos: (() => Promise<unknown>)[] = [
        async () => editarIngrediente(r, await idDe("alho"), { quantity: "2" }),
        async () => removerIngrediente(r, await idDe("coentro")),
        async () => adicionarIngrediente(r, "tomate"),
        async () => confirmarApelidoNaReceita(r, "palmito em conserva", await idDe("palmito")),
        async () => criarNovoNaReceita(r, "zaatar"),
        async () => alternarEtiqueta(r, await idDaTag("lanche")),
        async () => alternarEtiqueta(r, await idDaTag("lanche")),
      ];
      for (const passo of passos) {
        await getDb().from("recipes").update({ manual_edit_at: null }).eq("id", r);
        await passo();
        expect(await carimbo(r)).not.toBeNull();
      }
    }));
});

describe("receita: adicionar ingrediente (mesmos três caminhos)", () => {
  it("nome exato liga o ingrediente existente, com source=manual e raw_text", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      const tomate = await idDe("tomate");
      expect(await adicionarIngrediente(r, "tomate")).toEqual({ ok: true });
      const l = (await linha(r, tomate))!;
      expect(l.source).toBe("manual");
      expect(l.raw_text).toBe("tomate");
    }));

  it("nome parecido pergunta e não grava; confirmar liga ao existente e cria apelido", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      const coco = await idDe("leite de coco");
      const antes = await contar("ingredients");

      const res = await adicionarIngrediente(r, "leite cco");
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.candidatos.map((c) => c.ingredient_id)).toContain(coco);
      expect(await contar("ingredients")).toBe(antes);

      // coco já está na receita; usa um ingrediente que ainda não está.
      const palmito = await idDe("palmito");
      await confirmarApelidoNaReceita(r, "palmito em conserva", palmito);
      expect((await linha(r, palmito))!.source).toBe("manual");
      expect(await contar("ingredient_aliases", ["ingredient_id", palmito])).toBe(1);
    }));

  it("nome sem parecido cria o ingrediente e liga", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      expect(await adicionarIngrediente(r, "Xuxu")).toEqual({ ok: true });
      const l = (await linha(r, await idDe("xuxu")))!;
      expect(l.source).toBe("manual");
    }));

  it("'não, é outro' cria o ingrediente novo e liga", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      await criarNovoNaReceita(r, "leite cco");
      expect((await linha(r, await idDe("leite cco")))!.source).toBe("manual");
    }));
});
