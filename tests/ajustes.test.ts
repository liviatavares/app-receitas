import { describe, it, expect } from "vitest";
import { withDb, seedCenario, seedParaPares, distances, byTitle, idDe } from "./helpers/db";
import { getDb } from "@/lib/supabase/db";
import { createIngredient } from "@/lib/ingredients";
import { avisosDaReceita, avisosDeNomes, substitutos, trocasDaReceita } from "@/lib/avisos";
import { ligarPar, paresAgrupados } from "@/lib/conta-como";
import {
  adicionarBasico,
  adicionarNoList,
  confirmarApelidoBasico,
  criarNovoBasico,
  ehBasico,
  noListAdicionarPorNome,
  removerBasico,
  removerNoList,
  basicoAdicionarPorNome,
} from "@/app/ajustes/actions";

async function idsNaNoList() {
  const { data, error } = await getDb().from("no_list").select("ingredient_id");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.ingredient_id as string);
}

describe("ajustes", () => {
  it("remover um básico faz ele voltar a contar como faltante", () =>
    withDb(async () => {
      await seedCenario();
      // alho está na despensa (não conta de qualquer jeito); óleo só é coberto por ser básico.
      expect(byTitle(await distances(), "Alho e óleo").missing_count).toBe(0);
      await removerBasico(await idDe("óleo"));
      expect(byTitle(await distances(), "Alho e óleo").missing_count).toBe(1);
    }));

  it("adicionar um básico de volta o torna presumido de novo", () =>
    withDb(async () => {
      await seedCenario();
      const oleo = await idDe("óleo");
      await removerBasico(oleo);
      expect(await ehBasico(oleo)).toBe(false);
      expect(byTitle(await distances(), "Alho e óleo").missing_count).toBe(1);
      await adicionarBasico(oleo);
      await adicionarBasico(oleo); // idempotente
      expect(await ehBasico(oleo)).toBe(true);
      expect(byTitle(await distances(), "Alho e óleo").missing_count).toBe(0);
    }));

  it("tempero incomum não é presumido", () =>
    withDb(async () => {
      const zaatar = await createIngredient("zaatar");
      expect(await ehBasico(zaatar.id)).toBe(false);
      expect(await ehBasico(await idDe("sal"))).toBe(true);
    }));

  it("no-list não esconde receita dela, só marca", () =>
    withDb(async () => {
      await seedCenario();
      const antes = (await distances()).map((r) => r.title);
      await adicionarNoList(await idDe("coentro"));
      const depois = await distances();
      expect(depois.map((r) => r.title)).toEqual(antes);
      const r = byTitle(depois, "Curry de grão-de-bico");
      expect(r.missing_count).toBe(2); // coentro é opcional: não conta como faltante
      expect(await avisosDaReceita(r.recipe_id)).toEqual(["contém coentro"]);
    }));

  it("avisos: vazio sem no-list, e some ao remover da no-list", () =>
    withDb(async () => {
      await seedCenario();
      const id = byTitle(await distances(), "Curry de grão-de-bico").recipe_id;
      expect(await avisosDaReceita(id)).toEqual([]);
      const coentro = await idDe("coentro");
      await adicionarNoList(coentro);
      await adicionarNoList(await idDe("alho"));
      expect(await avisosDaReceita(id)).toEqual(["contém alho", "contém coentro"]);
      await removerNoList(coentro);
      expect(await avisosDaReceita(id)).toEqual(["contém alho"]);
    }));

  it("no_list_hits de recipe_distances dá os mesmos avisos que avisosDaReceita (a home não faz uma consulta por receita)", () =>
    withDb(async () => {
      await seedCenario();
      const antes = await distances();
      expect(antes.every((r) => r.no_list_hits.length === 0)).toBe(true);
      await adicionarNoList(await idDe("coentro")); // opcional no curry: também conta
      await adicionarNoList(await idDe("alho"));
      const rows = await distances();
      for (const r of rows) {
        expect(avisosDeNomes(r.no_list_hits)).toEqual(await avisosDaReceita(r.recipe_id));
      }
      expect(byTitle(rows, "Curry de grão-de-bico").no_list_hits).toEqual(["alho", "coentro"]);
      expect(rows.some((r) => r.no_list_hits.length === 0)).toBe(true); // quem não tem fica com {}
    }));

  it("por nome: exato grava, aproximado pergunta sem gravar, novo é criado", () =>
    withDb(async () => {
      await seedCenario();
      expect(await noListAdicionarPorNome("Coentro")).toEqual({ ok: true });
      expect(await idsNaNoList()).toEqual([await idDe("coentro")]);

      const r = await noListAdicionarPorNome("leite cco");
      expect(r).toMatchObject({ ok: false, pergunta: "voce_quis_dizer" });
      expect(await idsNaNoList()).toHaveLength(1);

      expect(await noListAdicionarPorNome("jiló")).toEqual({ ok: true });
      expect(await idsNaNoList()).toHaveLength(2);
    }));

  it("básicos por nome: apelido confirmado e criar novo", () =>
    withDb(async () => {
      await seedCenario();
      const sal = await idDe("sal");
      await getDb().from("assumed_basics").delete().eq("ingredient_id", sal);
      expect(await confirmarApelidoBasico("sal grosso", sal)).toEqual({ ok: true });
      expect(await ehBasico(sal)).toBe(true);
      expect(await basicoAdicionarPorNome("sal grosso")).toEqual({ ok: true });

      expect(await criarNovoBasico("Louro")).toEqual({ ok: true });
      expect(await ehBasico(await idDe("louro"))).toBe(true);
    }));
});

/**
 * A troca que a receita mostra: QUAL item da casa cobre o que a receita pede. `recipe_distances`
 * sabe que houve troca (`outro_tipo_names`), mas não quem cobriu — e é o nome de quem cobriu que
 * responde a pergunta dela na frente do fogão.
 */
describe("trocasDaReceita", () => {
  const semear = async () => {
    await seedCenario();
    await seedParaPares();
  };

  it("a receita que tem outro tipo diz qual item da casa cobre", () =>
    withDb(async (db) => {
      await semear();
      // Pede `queijo parmesão`, tem `queijo ralado`, os dois contando como `queijo`.
      await ligarPar(await idDe("queijo ralado"), "queijo");
      await ligarPar(await idDe("queijo parmesão"), "queijo");
      const { error } = await db.from("pantry").insert({ ingredient_id: await idDe("queijo ralado") });
      if (error) throw new Error(error.message);
      const r = byTitle(await distances(), "Torta de couve-flor");
      expect(await trocasDaReceita(r.recipe_id)).toEqual([
        { pede: "queijo parmesão", tem: ["queijo ralado"], por: "tipo" },
      ]);
    }));

  /**
   * O pedido dela de 30/12/2026: "ovo resolve clara E gema". Com um ovo só na despensa, as duas
   * linhas da receita de pavê têm de dizer que ela tem — e nomear o ovo, que é o que ela vai pegar.
   */
  it("pede clara e gema, e um ovo só cobre as duas", () =>
    withDb(async (db) => {
      await semear();
      await db.from("ingredients").insert({ canonical_name: "clara" });
      const { data } = await db.from("recipes").select("id").eq("title", "Pão de alho recheado");
      const receita = (data as { id: string }[])[0].id;
      await db.from("recipe_ingredients")
        .insert({ recipe_id: receita, ingredient_id: await idDe("clara"), raw_text: "clara" });
      const ovo = await idDe("ovo");
      await db.from("pantry").insert({ ingredient_id: ovo });
      await ligarPar(ovo, "gema");
      await ligarPar(ovo, "clara");

      const r = byTitle(await distances(), "Pão de alho recheado");
      expect(r.missing_names).not.toContain("gema");
      expect(r.missing_names).not.toContain("clara");
      expect(await trocasDaReceita(receita)).toEqual([
        { pede: "clara", tem: ["ovo"], por: "par" },
        { pede: "gema", tem: ["ovo"], por: "par" },
      ]);
    }));

  it("duas coisas da casa cobrindo o mesmo pedido são nomeadas as duas", () =>
    withDb(async (db) => {
      await semear();
      // `queijo ralado` e `queijo mussarela` na despensa, os dois resolvendo `queijo parmesão`.
      await db.from("pantry").insert([
        { ingredient_id: await idDe("queijo ralado") },
        { ingredient_id: await idDe("queijo mussarela") },
      ]);
      await ligarPar(await idDe("queijo ralado"), "queijo parmesão");
      await ligarPar(await idDe("queijo mussarela"), "queijo parmesão");

      const r = byTitle(await distances(), "Torta de couve-flor");
      expect(await trocasDaReceita(r.recipe_id)).toEqual([
        { pede: "queijo parmesão", tem: ["queijo mussarela", "queijo ralado"], por: "par" },
      ]);
    }));

  it("sem par nenhum, nenhuma troca", () =>
    withDb(async () => {
      await semear();
      const r = byTitle(await distances(), "Torta de couve-flor");
      expect(await trocasDaReceita(r.recipe_id)).toEqual([]);
    }));

  it("o lado geral na despensa também é a troca que ela vai usar", () =>
    withDb(async (db) => {
      await semear();
      await ligarPar(await idDe("açúcar refinado"), "açúcar");
      const { error } = await db.from("pantry").insert({ ingredient_id: await idDe("açúcar") });
      if (error) throw new Error(error.message);
      const r = byTitle(await distances(), "Pudim");
      expect(await trocasDaReceita(r.recipe_id)).toContainEqual(
        { pede: "açúcar refinado", tem: ["açúcar"], por: "tipo" },
      );
    }));

  // I1/I7 da revisão de 29/12/2026: quando o par resolve no sentido "ela tem o específico, a
  // receita pede o geral", a classificação devolve TEM, e não "outro tipo". A contagem está
  // certa — ela tem com o que fazer —, mas a linha dizia só "Você tem", sobre um ingrediente que
  // ela NÃO tem com aquele nome. O nome do que ela vai pegar é a resposta que falta.
  it("pede o lado geral e ela tem o específico: a troca também é dita", () =>
    withDb(async (db) => {
      await semear();
      await ligarPar(await idDe("batata inglesa"), "batata");
      const { error } = await db.from("pantry").insert({ ingredient_id: await idDe("batata inglesa") });
      if (error) throw new Error(error.message);
      const r = byTitle(await distances(), "Esfirra de batata");
      expect(r.missing_names).not.toContain("batata");
      expect(r.outro_tipo_names).not.toContain("batata");
      expect(await trocasDaReceita(r.recipe_id)).toContainEqual(
        { pede: "batata", tem: ["batata inglesa"], por: "par" },
      );
    }));

  it("o que ela tem pelo nome exato não vira troca", () =>
    withDb(async () => {
      await semear();
      // `abóbora` está na despensa do cenário, com o nome que a receita usa.
      const r = byTitle(await distances(), "Nhoque de abóbora");
      expect((await trocasDaReceita(r.recipe_id)).map((t) => t.pede)).not.toContain("abóbora");
    }));

  // O aviso da no-list e o da troca são canais DIFERENTES de propósito: `avisosDaReceita` tem de
  // continuar igual a `avisosDeNomes(no_list_hits)`, senão a home e a receita se contradizem.
  it("a troca não entra nos avisos da no-list", () =>
    withDb(async (db) => {
      await semear();
      await ligarPar(await idDe("queijo ralado"), "queijo");
      await ligarPar(await idDe("queijo parmesão"), "queijo");
      const { error } = await db.from("pantry").insert({ ingredient_id: await idDe("queijo ralado") });
      if (error) throw new Error(error.message);
      const r = byTitle(await distances(), "Torta de couve-flor");
      expect(await avisosDaReceita(r.recipe_id)).toEqual(avisosDeNomes(r.no_list_hits));
    }));
});

/**
 * A lista de pares de /ajustes, depois da 0023: um ingrediente dela resolve várias palavras, então
 * a tela agrupa por quem ela tem e mostra um "Desfazer" por par.
 */
describe("pares agrupados", () => {
  it("agrupa pelo que ela tem, com um par por linha e em ordem", () =>
    withDb(async () => {
      await seedCenario();
      await seedParaPares();
      await getDb().from("ingredients").insert({ canonical_name: "clara" });
      const ovo = await idDe("ovo");
      await ligarPar(ovo, "gema");
      await ligarPar(ovo, "clara");
      await ligarPar(await idDe("queijo mussarela"), "leite");

      const grupos = await paresAgrupados();

      expect(grupos.map((g) => g.nome)).toEqual(["ovo", "queijo mussarela"]);
      expect(grupos[0].resolve.map((p) => p.geral)).toEqual(["clara", "gema"]);
      expect(grupos[0].resolve.map((p) => p.geralId))
        .toEqual([await idDe("clara"), await idDe("gema")]);
      expect(grupos[1].resolve.map((p) => p.geral)).toEqual(["leite"]);
    }));

  it("sem par nenhum, a lista é vazia", () =>
    withDb(async () => {
      await seedCenario();
      expect(await paresAgrupados()).toEqual([]);
    }));
});

describe("substitutos", () => {
  // A frase da linha quando mais de uma coisa da casa cobre o mesmo pedido. Nomear todos faria a
  // linha mais longa que o ingrediente num celular de 390.
  it("um nome é o nome", () => expect(substitutos(["ovo"])).toBe("ovo"));
  it("dois viram uma escolha", () => expect(substitutos(["clara", "ovo"])).toBe("clara ou ovo"));
  it("três ou mais viram o primeiro e a conta", () =>
    expect(substitutos(["clara", "gema", "ovo"])).toBe("clara e mais 2"));
  it("nenhum é frase vazia", () => expect(substitutos([])).toBe(""));
});
