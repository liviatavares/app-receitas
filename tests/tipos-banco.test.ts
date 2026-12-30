import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/supabase/db";
import { idDe, seedCenario, seedParaPares, withDb } from "./helpers/db";
import { fundirIngrediente } from "@/lib/renomear";

/**
 * As duas tabelas de "uma resolve a outra", e a fusão passando a conhecê-las.
 *
 * O que estes testes guardam é o que o desenho chama de descarte silencioso: fundir dois
 * ingredientes move despensa, receitas, no-list e básicos do antigo para o sobrevivente, e
 * apagaria a relação em silêncio se ninguém olhasse.
 */

/** O canonical_name do lado geral de um ingrediente, ou null. */
/** Todos os lados gerais de um ingrediente, por nome e em ordem: desde a 0023 são vários. */
const geraisDe = async (quem: string): Promise<string[]> => {
  const { data } = await getDb()
    .from("conta_como")
    .select("ingredients!conta_como_geral_id_fkey(canonical_name)")
    .eq("ingredient_id", quem);
  return ((data ?? []) as unknown as { ingredients: { canonical_name: string } }[])
    .map((p) => p.ingredients.canonical_name)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
};

const semear = async () => {
  await seedCenario();
  await seedParaPares();
};

describe("conta_como", () => {
  it("um ingrediente não pode contar como ele mesmo", () =>
    withDb(async (db) => {
      await semear();
      const id = await idDe("tomate");
      const { error } = await db.from("conta_como").insert({ ingredient_id: id, geral_id: id });
      // 23514 = violação de `check`. Sem o código, "a tabela não existe" também passaria.
      expect(error?.code).toBe("23514");
    }));

  // Até a 0023 esta prova era a oposta: a chave era `ingredient_id` sozinho e o segundo par batia
  // em unicidade — por isso o segundo par dela sumia. Agora a chave é o par inteiro.
  it("um ingrediente resolve várias palavras", () =>
    withDb(async (db) => {
      await semear();
      const quem = await idDe("queijo mussarela");
      const { error } = await db.from("conta_como").insert([
        { ingredient_id: quem, geral_id: await idDe("leite") },
        { ingredient_id: quem, geral_id: await idDe("tomate") },
      ]);
      expect(error).toBeNull();
    }));

  it("o mesmo par duas vezes bate na chave", () =>
    withDb(async (db) => {
      await semear();
      const quem = await idDe("queijo mussarela");
      const geral = await idDe("leite");
      const { error } = await db.from("conta_como").insert([
        { ingredient_id: quem, geral_id: geral },
        { ingredient_id: quem, geral_id: geral },
      ]);
      // 23505 = violação de unicidade, agora a chave primária no PAR.
      expect(error?.code).toBe("23505");
    }));
});

describe("fundir com conta_como", () => {
  // Era Review Focus 1 do plano dos pares, e a resposta VIROU com a 0023: os dois lados gerais
  // cabem, então a fusão junta em vez de escolher um e relatar descarte.
  it("lados gerais diferentes: os dois ficam, e nada é relatado", () =>
    withDb(async (db) => {
      await semear();
      const antigo = await idDe("queijo ralado");
      const vivo = await idDe("queijo mussarela");
      await db.from("conta_como").insert([
        { ingredient_id: antigo, geral_id: await idDe("leite") },
        { ingredient_id: vivo, geral_id: await idDe("tomate") },
      ]);
      const r = await fundirIngrediente(antigo, vivo);
      expect(r.geral).toEqual([]);
      expect(await geraisDe(vivo)).toEqual(["leite", "tomate"]);
    }));

  it("só o antigo tem lado geral: a linha migra, e o relatório não acusa perda", () =>
    withDb(async (db) => {
      await semear();
      const antigo = await idDe("queijo ralado");
      const vivo = await idDe("queijo mussarela");
      await db.from("conta_como").insert({ ingredient_id: antigo, geral_id: await idDe("leite") });
      const r = await fundirIngrediente(antigo, vivo);
      expect(r.geral).toEqual([]);
      expect(await geraisDe(vivo)).toEqual(["leite"]);
    }));

  it("mesmo lado geral nos dois: nada se perde e nada é relatado", () =>
    withDb(async (db) => {
      await semear();
      const antigo = await idDe("queijo ralado");
      const vivo = await idDe("queijo mussarela");
      const g = await idDe("leite");
      await db.from("conta_como").insert([
        { ingredient_id: antigo, geral_id: g },
        { ingredient_id: vivo, geral_id: g },
      ]);
      expect((await fundirIngrediente(antigo, vivo)).geral).toEqual([]);
      expect(await geraisDe(vivo)).toEqual(["leite"]);
    }));

  // Review Focus 2: sem isto o `check` aborta a transação inteira e a fusão falha.
  it("o antigo era o lado geral DO sobrevivente: a relação some em vez de virar auto-referência", () =>
    withDb(async (db) => {
      await semear();
      const antigo = await idDe("queijo ralado");
      const vivo = await idDe("queijo mussarela");
      await db.from("conta_como").insert({ ingredient_id: vivo, geral_id: antigo });
      await fundirIngrediente(antigo, vivo);
      expect(await geraisDe(vivo)).toEqual([]);
    }));

  it("o antigo era o lado geral de um TERCEIRO: o terceiro passa a apontar para o sobrevivente", () =>
    withDb(async (db) => {
      await semear();
      const antigo = await idDe("queijo ralado");
      const vivo = await idDe("queijo mussarela");
      const terceiro = await idDe("tomate");
      await db.from("conta_como").insert({ ingredient_id: terceiro, geral_id: antigo });
      await fundirIngrediente(antigo, vivo);
      expect(await geraisDe(terceiro)).toEqual(["queijo mussarela"]);
    }));

  // Anti-goal: a marcação da no-list NÃO atravessa a relação, em nenhum sentido. A implementação
  // não encosta em `no_list`, então este teste guarda contra a mudança FUTURA que encostasse.
  it("ligar um par não mexe na no-list de nenhum dos dois", () =>
    withDb(async (db) => {
      await semear();
      const carne = await idDe("bacon");
      const filho = await idDe("queijo mussarela");
      const antes = await db.from("no_list").select("ingredient_id");
      await db.from("conta_como").insert({ ingredient_id: filho, geral_id: carne });
      const depois = await db.from("no_list").select("ingredient_id");
      expect(depois.data).toEqual(antes.data);
    }));

  // C1 da revisão de 29/12/2026, reproduzido antes de consertar: o bloco que trata o antigo como
  // FILHO migrava `ingredient_id` sem olhar para QUEM era o lado geral. Quando era o próprio
  // sobrevivente, o update escrevia `(X, X)`, batia no check e abortava a fusão inteira — ela via
  // o nome da constraint do Postgres no aviso, e o renomear não acontecia.
  it("o antigo contando como o sobrevivente não aborta a fusão", () =>
    withDb(async (db) => {
      await semear();
      const antigo = await idDe("queijo ralado");
      const vivo = await idDe("queijo mussarela");
      await db.from("conta_como").insert({ ingredient_id: antigo, geral_id: vivo });
      await expect(fundirIngrediente(antigo, vivo)).resolves.toBeTruthy();
      // O par virou vazio na fusão (um ingrediente não conta como si mesmo), então some.
      expect(await geraisDe(vivo)).toEqual([]);
    }));

  // I5 da mesma revisão: a fusão é a SEGUNDA porta da relação, e escrevia um ciclo de dois que a
  // tela recusa. `/ajustes` ficava dizendo "B resolve C" e "C resolve B" ao mesmo tempo.
  it("a fusão não cria ciclo de dois", () =>
    withDb(async (db) => {
      await semear();
      const a = await idDe("queijo ralado");
      const b = await idDe("leite");
      const c = await idDe("queijo mussarela");
      await db.from("conta_como").insert([
        { ingredient_id: a, geral_id: b },
        { ingredient_id: b, geral_id: c },
      ]);
      await fundirIngrediente(a, c);
      const { data } = await db.from("conta_como").select("ingredient_id, geral_id");
      const ciclo = (data ?? []).some((x) =>
        (data ?? []).some((y) => x.ingredient_id === y.geral_id && x.geral_id === y.ingredient_id),
      );
      expect(ciclo).toBe(false);
    }));

  it("recusa duplicada não aborta a fusão", () =>
    withDb(async (db) => {
      await semear();
      const antigo = await idDe("queijo ralado");
      const vivo = await idDe("queijo mussarela");
      const g = await idDe("leite");
      await db.from("nao_conta_como").insert([
        { ingredient_id: antigo, geral_id: g },
        { ingredient_id: vivo, geral_id: g },
      ]);
      await expect(fundirIngrediente(antigo, vivo)).resolves.toBeTruthy();
    }));
});
