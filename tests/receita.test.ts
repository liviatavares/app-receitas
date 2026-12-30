import { describe, it, expect } from "vitest";
import { getDb } from "@/lib/supabase/db";
import {
  adicionarIngrediente,
  alternarEtiqueta,
  colarTranscricao,
  confirmarApelidoNaReceita,
  criarNovoNaReceita,
  editarIngrediente,
  editarReceita,
  removerIngrediente,
} from "@/app/receita/[id]/actions";
import { dizerQueResolve } from "@/lib/conta-como";
import { byTitle, distances, idDaTag, idDe, seedCenario, seedParaPares, withDb } from "./helpers/db";
import { renomearIngrediente } from "@/lib/renomear";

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

describe("receita: editar o texto da receita", () => {
  it("salva título, preparo e porções de uma vez, e carimba uma vez só", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      await editarReceita(r, { title: "Curry de grão-de-bico da Lívia", instructions: "refoga e cozinha", servings: "4" });
      const { data } = await getDb().from("recipes").select("title, instructions, servings, manual_edit_at").eq("id", r).single();
      expect(data).toMatchObject({
        title: "Curry de grão-de-bico da Lívia", instructions: "refoga e cozinha", servings: 4,
      });
      expect(data!.manual_edit_at).not.toBeNull();
    }));

  it("salvar sem mudar nada não carimba", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      await editarReceita(r, { title: "Curry de grão-de-bico" });
      expect(await carimbo(r)).toBeNull();
    }));

  it("título em branco é recusado, e nada mais do formulário é salvo", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      await expect(editarReceita(r, { title: "   ", instructions: "não deve entrar" })).rejects.toThrow(/título/i);
      const { data } = await getDb().from("recipes").select("title, instructions").eq("id", r).single();
      expect(data).toMatchObject({ title: "Curry de grão-de-bico", instructions: null });
    }));

  // Review Focus 4: valida tudo antes de escrever qualquer coisa.
  it("porções não inteira é recusada, e o título do mesmo formulário não fica salvo", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      await expect(editarReceita(r, { title: "Outro nome", servings: "2 a 3" })).rejects.toThrow(/porç/i);
      expect((await getDb().from("recipes").select("title").eq("id", r).single()).data!.title)
        .toBe("Curry de grão-de-bico");
    }));

  // O formulário da tela não manda mais "porções" — ela nunca aparecia em lugar nenhum e o campo
  // ficava ali, sem rótulo, acima do botão de salvar (30/12/2026). A coluna continua, e o worker
  // continua extraindo: salvar o título não pode zerar o que ele achou.
  it("salvar sem mandar porções deixa intacto o que o worker extraiu", () =>
    withDb(async (db) => {
      await seedCenario();
      const r = await curry();
      await db.from("recipes").update({ servings: 4 }).eq("id", r);
      await editarReceita(r, { title: "Curry de grão-de-bico", instructions: "refoga e cozinha" });
      expect((await getDb().from("recipes").select("servings").eq("id", r).single()).data!.servings)
        .toBe(4);
    }));

  // Review Focus 5: null, nunca '' — senão a receita nunca mais vira complete.
  it("esvaziar o modo de preparo grava null", () =>
    withDb(async (db) => {
      await seedCenario();
      const r = await curry();
      await db.from("recipes").update({ instructions: "texto velho" }).eq("id", r);
      await editarReceita(r, { instructions: "   " });
      expect((await db.from("recipes").select("instructions").eq("id", r).single()).data!.instructions).toBeNull();
    }));

  it("salvar recalcula o selo: receita sem preparo que ganha preparo vira complete", () =>
    withDb(async () => {
      await seedCenario();
      const r = await curry();
      expect((await receita(r)).status).toBe("complete"); // o seed mente; o salvar conserta
      await editarReceita(r, { instructions: "refoga e cozinha" });
      expect((await receita(r)).status).toBe("complete");
      await editarReceita(r, { instructions: "" });
      expect((await receita(r)).status).toBe("incomplete");
    }));

  it("remover o último ingrediente também recalcula o selo", () =>
    withDb(async () => {
      await seedCenario();
      const r = byTitle(await distances(), "Omelete de espinafre").recipe_id;
      for (const n of ["espinafre", "ovo"]) await removerIngrediente(r, await idDe(n));
      expect((await receita(r)).status).toBe("incomplete");
    }));
});

describe("receita: renomear o ingrediente de dentro dela", () => {
  // Estes dois nao constroem nada: prendem, pelo CAMINHO da receita, o que o motor da Task 5 faz.
  // E esse caminho que nenhum teste cobria — e e onde estao os 29 ingredientes dela que nao estao
  // em nenhuma das tres listas, so dentro de receitas, que sao justamente os nomes quebrados.
  it("renomear de dentro de uma receita vale nas outras receitas também", () =>
    withDb(async (db) => {
      await seedCenario();
      const curryId = await curry();
      const { data: alhoEOleo } = await db.from("recipes").select("id").eq("title", "Alho e óleo").single();
      const velho = await idDe("alho");
      await renomearIngrediente(velho, "alho poró");
      expect((await db.from("ingredients").select("canonical_name").eq("id", velho).single()).data!.canonical_name)
        .toBe("alho poró");
      // A mesma linha, nas duas receitas, continua apontando para o ingrediente renomeado.
      for (const r of [curryId, alhoEOleo!.id]) expect(await linha(r, velho)).not.toBeNull();
    }));

  it("fundir de dentro da receita deduplica a linha e preserva a curada à mão", () =>
    withDb(async (db) => {
      await seedCenario();
      const r = await curry();
      const velho = await idDe("grão-de-bico");
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const novo = await idDe("grão de bico");
      await db.from("recipe_ingredients").insert({
        recipe_id: r, ingredient_id: novo, raw_text: "1 xícara", source: "manual" });
      expect((await renomearIngrediente(velho, "grão de bico")).tipo).toBe("fundido");
      expect(await linha(r, velho)).toBeNull();
      expect(await linha(r, novo)).toMatchObject({ raw_text: "1 xícara", source: "manual" });
    }));
});

describe("receita: o salvar que não muda nada não carimba", () => {
  // Achado da revisao de ramo inteiro, e MEDIDO no banco dela: `Arroz de forno com queijo` — a
  // unica receita salva pelo formulario do navegador — tinha um CR na posicao 41, e nenhuma das
  // semeadas tinha. O <textarea> manda a quebra de linha como CRLF; o worker grava LF. Comparando
  // texto cru, o primeiro salvar SEMPRE via diferenca, carimbava a receita e com isso fechava
  // `pode_inserir` — o worker parava de inserir ingrediente nela, que e exatamente o que o aviso
  // da tela existe para tornar deliberado.
  it("salvar o mesmo preparo com a quebra de linha do navegador não carimba a receita", () =>
    withDb(async (db) => {
      await seedCenario();
      const r = await curry();
      await editarReceita(r, { instructions: "Passo um.\nPasso dois." });
      await db.from("recipes").update({ manual_edit_at: null }).eq("id", r);

      await editarReceita(r, { instructions: "Passo um.\r\nPasso dois." });

      const { data } = await db.from("recipes")
        .select("manual_edit_at, instructions").eq("id", r).single();
      expect(data!.manual_edit_at).toBeNull();
      // E o que fica gravado e LF, nunca CRLF: senao `passosDoPreparo` levaria o \r no passo.
      expect(data!.instructions).toBe("Passo um.\nPasso dois.");
    }));
});

/**
 * O par feito de dentro da receita: ela vê "Falta em casa" na linha da gema, sabe que tem ovo, e
 * diz isso ali mesmo em vez de ir aos Ajustes.
 *
 * A direção é pede → tem (o lado esquerdo é o que a RECEITA pede), o inverso do formulário de
 * /ajustes. É de propósito: a chave de `conta_como` é o lado esquerdo, então pôr ali o que ela tem
 * faria o segundo "tenho ovo" substituir o par do primeiro em silêncio.
 */
describe("dizer da receita que uma coisa resolve a outra", () => {
  it("o par resolve o faltante e fica gravado para desfazer", () =>
    withDb(async (db) => {
      await seedParaPares();
      await db.from("pantry").insert({ ingredient_id: await idDe("ovo") });
      await dizerQueResolve(await idDe("gema"), "ovo");
      const r = byTitle(await distances(), "Pão de alho recheado");
      expect(r.missing_names).not.toContain("gema");
      const { data } = await getDb()
        .from("conta_como")
        .select("ingredient_id, geral_id")
        .eq("ingredient_id", await idDe("gema"));
      expect(data).toHaveLength(1);
      expect((data as { geral_id: string }[])[0].geral_id).toBe(await idDe("ovo"));
    }));

  it("o par recusado não grava nada pela metade", () =>
    withDb(async (db) => {
      await seedParaPares();
      await db.from("pantry").insert({ ingredient_id: await idDe("batata inglesa") });
      await dizerQueResolve(await idDe("batata inglesa"), "batata");
      await expect(dizerQueResolve(await idDe("batata"), "batata inglesa")).rejects.toThrow(
        /um degrau só/,
      );
      const { count } = await getDb()
        .from("conta_como").select("*", { count: "exact", head: true });
      expect(count).toBe(1);
    }));
});
