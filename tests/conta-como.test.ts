import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/supabase/db";
import { idDe, seedCenario, seedParaPares, withDb } from "./helpers/db";
import {
  candidatosDePar,
  desligarPar,
  dizerQueResolve,
  ligarPar,
  mensagemDePar,
  opcoesDeParecido,
  opcoesDeParecidoEmLote,
  recusarPar,
  resolverExistente,
} from "@/lib/conta-como";

/**
 * Ligar, desligar, recusar e propor os pares de "uma resolve a outra".
 *
 * Os nomes vêm de `seedParaPares`: os casos reais medidos na base dela em 29/12/2026. O
 * cenário comum (`seedCenario`) não tem nenhum deles, e somá-los lá quebraria as listas
 * exatas de `ranking.test.ts`.
 */
const semear = async () => {
  await seedCenario();
  await seedParaPares();
};

/** Os lados gerais de um ingrediente, por nome e em ordem: desde a 0023 são vários. */
const geraisDe = async (ingredientId: string): Promise<string[]> => {
  const { data, error } = await getDb()
    .from("conta_como")
    .select("geral:ingredients!conta_como_geral_id_fkey(canonical_name)")
    .eq("ingredient_id", ingredientId);
  if (error) throw new Error(`geraisDe: ${error.message}`);
  return ((data ?? []) as unknown as { geral: { canonical_name: string } }[])
    .map((p) => p.geral.canonical_name)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
};

/** Põe o ingrediente na despensa: é de lá que sai o lado que ELA tem. */
const naDespensa = async (nome: string) => {
  const { error } = await getDb().from("pantry").insert({ ingredient_id: await idDe(nome) });
  if (error) throw new Error(`naDespensa(${nome}): ${error.message}`);
};

describe("ligar par", () => {
  it("liga ao lado geral que já existe", () =>
    withDb(async () => {
      await semear();
      expect(await ligarPar(await idDe("queijo mussarela"), "Leite")).toBe("leite");
    }));

  // O pai do exemplo dela, `queijo`, NAO existe como ingrediente: medido em 29/12/2026.
  it("cria o lado geral quando ele não existe", () =>
    withDb(async (db) => {
      await semear();
      expect(await ligarPar(await idDe("queijo mussarela"), "queijo")).toBe("queijo");
      const { count } = await db.from("ingredients")
        .select("*", { count: "exact", head: true }).eq("canonical_name", "queijo");
      expect(count).toBe(1);
    }));

  it("nome do lado geral em branco é recusado", () =>
    withDb(async () => {
      await semear();
      await expect(ligarPar(await idDe("tomate"), "  ")).rejects.toThrow();
    }));

  it("contar como si mesmo é recusado", () =>
    withDb(async () => {
      await semear();
      await expect(ligarPar(await idDe("tomate"), "Tomates")).rejects.toThrow();
    }));

  // Review Focus 3.
  it("ciclo é recusado, com a razão dita", () =>
    withDb(async () => {
      await semear();
      await ligarPar(await idDe("queijo mussarela"), "leite");
      // A razão nomeia o par que já existe e a regra que ele obriga — nos dois guardas, porque
      // ciclo de dois é um caso particular de "este aqui já é lado geral de alguém".
      const erro = await ligarPar(await idDe("leite"), "queijo mussarela").catch((e: Error) => e);
      expect((erro as Error).message).toMatch(/um degrau só/);
      expect((erro as Error).message).toContain("queijo mussarela");
      expect((erro as Error).message).toContain("leite");
    }));

  // O pedido dela de 30/12/2026, que é o motivo da 0023: "eu quero que ovo resolva clara E gema,
  // mas quando boto um ele substitui pelo outro". Era o `upsert` por `ingredient_id`.
  it("ligar um segundo par não apaga o primeiro", () =>
    withDb(async (db) => {
      await semear();
      const ovo = await idDe("ovo");
      expect((await db.from("ingredients").insert({ canonical_name: "clara" })).error).toBeNull();

      await ligarPar(ovo, "gema");
      await ligarPar(ovo, "clara");

      expect(await geraisDe(ovo)).toEqual(["clara", "gema"]);
    }));

  it("ligar o mesmo par duas vezes é a mesma linha", () =>
    withDb(async () => {
      await semear();
      const ovo = await idDe("ovo");
      await ligarPar(ovo, "gema");
      await ligarPar(ovo, "gema");
      expect(await geraisDe(ovo)).toEqual(["gema"]);
    }));

  // I5 da revisão: a regra do desenho é "nenhum lado geral pode ser filho de alguém" — o guarda
  // olhava só o par inverso exato, então corrente de dois degraus e ciclo de três passavam.
  it("corrente de dois degraus é recusada: o lado geral não pode ser filho de ninguém", () =>
    withDb(async () => {
      await semear();
      await ligarPar(await idDe("queijo ralado"), "leite");
      await expect(ligarPar(await idDe("queijo mussarela"), "queijo ralado"))
        .rejects.toThrow(/já conta como/);
    }));

  it("quem já é lado geral de alguém não pode virar filho", () =>
    withDb(async () => {
      await semear();
      await ligarPar(await idDe("queijo ralado"), "leite");
      await expect(ligarPar(await idDe("leite"), "tomate")).rejects.toThrow(/já resolve/);
    }));

  // I6 da revisão: o formulário à mão criava os DOIS lados, sem a pergunta "você quis dizer?" que
  // toda outra porta deste app faz. Um erro de digitação à esquerda cunhava um ingrediente novo
  // para sempre, e ele passava a aparecer em todo autocompletar. O desenho só manda criar o lado
  // geral: o da esquerda ela escolhe entre os que já existem.
  it("nome que não existe à esquerda é recusado, em vez de virar ingrediente novo", () =>
    withDb(async (db) => {
      await semear();
      await expect(resolverExistente("batata ingelsa")).rejects.toThrow(/não existe/);
      const { count } = await db.from("ingredients")
        .select("*", { count: "exact", head: true }).eq("canonical_name", "batata ingelsa");
      expect(count).toBe(0);
    }));

  it("sem acento e com maiúscula ainda acha o que já existe", () =>
    withDb(async () => {
      await semear();
      expect((await resolverExistente("Batata Inglesa")).canonical_name).toBe("batata inglesa");
    }));

  // E o par recusado não deixa fantasma: o lado geral novo só nasce depois de o par ser aceito.
  it("par recusado não cria o lado geral que ela digitou", () =>
    withDb(async (db) => {
      await semear();
      await ligarPar(await idDe("queijo ralado"), "leite");
      await expect(ligarPar(await idDe("leite"), "nome que nunca existiu")).rejects.toThrow();
      const { count } = await db.from("ingredients")
        .select("*", { count: "exact", head: true }).eq("canonical_name", "nome que nunca existiu");
      expect(count).toBe(0);
    }));

  it("desligar apaga o par", () =>
    withDb(async () => {
      await semear();
      const filho = await idDe("queijo mussarela");
      await ligarPar(filho, "leite");
      await desligarPar(filho, await idDe("leite"));
      expect(await geraisDe(filho)).toEqual([]);
    }));

  // O anti-objetivo da spec: "Desfazer" não pode levar junto o que ela não apontou.
  it("desligar um par deixa o outro de pé", () =>
    withDb(async (db) => {
      await semear();
      const ovo = await idDe("ovo");
      expect((await db.from("ingredients").insert({ canonical_name: "clara" })).error).toBeNull();
      await ligarPar(ovo, "gema");
      await ligarPar(ovo, "clara");

      await desligarPar(ovo, await idDe("gema"));

      expect(await geraisDe(ovo)).toEqual(["clara"]);
    }));
});

describe("propor candidatos", () => {
  it("propõe o par que a dona reclamou: batata inglesa na despensa, batata na receita", () =>
    withDb(async () => {
      await semear();
      await naDespensa("batata inglesa");
      const nomes = (await candidatosDePar()).map((c) => `${c.nome}->${c.geral}`);
      expect(nomes).toContain("batata inglesa->batata");
    }));

  // Review Focus 4.
  it("par recusado não volta a ser proposto", () =>
    withDb(async () => {
      await semear();
      await naDespensa("batata inglesa");
      const c = (await candidatosDePar()).find((x) => x.nome === "batata inglesa")!;
      await recusarPar(c.ingredient_id, c.geral_id);
      expect((await candidatosDePar()).some((x) => x.nome === "batata inglesa")).toBe(false);
    }));

  it("par que já existe não é proposto de novo", () =>
    withDb(async () => {
      await semear();
      await naDespensa("batata inglesa");
      await ligarPar(await idDe("batata inglesa"), "batata");
      expect((await candidatosDePar()).map((c) => `${c.nome}->${c.geral}`))
        .not.toContain("batata inglesa->batata");
    }));

  /**
   * Desde a 0023 um ingrediente dela resolve várias palavras, então ter par não pode mais tirar
   * ninguém da lista inteira — senão `ovo`, emparelhado com `gema`, nunca mais seria proposto para
   * `clara`: a queixa dela de 30/12/2026, só que do lado das sugestões.
   */
  const tambemPedido = async (nome: string, receita: string) => {
    const db = getDb();
    const { data } = await db.from("recipes").select("id").eq("title", receita);
    const { error } = await db.from("recipe_ingredients").insert({
      recipe_id: (data as { id: string }[])[0].id,
      ingredient_id: await idDe(nome),
      raw_text: nome,
    });
    if (error) throw new Error(`tambemPedido: ${error.message}`);
  };

  it("quem já tem um par continua sendo proposto para outra palavra", () =>
    withDb(async () => {
      await semear();
      await naDespensa("queijo mussarela");
      await tambemPedido("queijo ralado", "Esfirra caseira");
      await ligarPar(await idDe("queijo mussarela"), "queijo parmesão");

      expect((await candidatosDePar()).map((c) => `${c.nome}->${c.geral}`))
        .toContain("queijo mussarela->queijo ralado");
    }));

  it("quem já é lado geral de alguém não é proposto como filho", () =>
    withDb(async () => {
      await semear();
      await naDespensa("queijo mussarela");
      // `queijo ralado` resolve `queijo mussarela`: propor "mussarela resolve X" faria corrente.
      await ligarPar(await idDe("queijo ralado"), "queijo mussarela");

      expect((await candidatosDePar()).some((c) => c.nome === "queijo mussarela")).toBe(false);
    }));

  // O espelho do anterior, do outro lado da chave: a palavra PEDIDA já resolver outra coisa também
  // faz `ligarPar` recusar ("já conta como…"), então propor o par é uma pergunta já respondida.
  // O seletor da receita espelha os DOIS guardas; esta consulta espelhava um só.
  it("a palavra pedida que já resolve outra coisa não é proposta", () =>
    withDb(async () => {
      await semear();
      await naDespensa("queijo mussarela");
      await tambemPedido("queijo ralado", "Esfirra caseira");
      await ligarPar(await idDe("queijo ralado"), "queijo parmesão");

      expect((await candidatosDePar()).map((c) => c.geral)).not.toContain("queijo ralado");
    }));

  it("recusar um par não tira o ingrediente das propostas para outra palavra", () =>
    withDb(async () => {
      await semear();
      await naDespensa("queijo mussarela");
      await tambemPedido("queijo ralado", "Esfirra caseira");
      await recusarPar(await idDe("queijo mussarela"), await idDe("queijo parmesão"));

      const nomes = (await candidatosDePar()).map((c) => `${c.nome}->${c.geral}`);
      expect(nomes).not.toContain("queijo mussarela->queijo parmesão");
      expect(nomes).toContain("queijo mussarela->queijo ralado");
    }));

  // I4 da revisão: a exclusão olhava só se o lado ELA TEM já tinha par. O inverso de um par
  // confirmado continuava sendo proposto — e clicar em "Resolve" batia sempre no guarda de ciclo.
  // Um cartão que só sabe recusar é uma pergunta que o app já respondeu sozinho.
  it("o inverso de um par confirmado não é proposto", () =>
    withDb(async (db) => {
      await semear();
      await naDespensa("batata inglesa");
      await naDespensa("batata");
      // Os DOIS lados precisam ser pedidos por alguma receita, senão o inverso nem seria
      // candidato e o teste passaria sem provar nada.
      const { data } = await db.from("recipes").select("id").eq("title", "Torta de couve-flor");
      await db.from("recipe_ingredients").insert({
        recipe_id: (data as { id: string }[])[0].id,
        ingredient_id: await idDe("batata inglesa"),
        optional: false,
      });
      await ligarPar(await idDe("batata inglesa"), "batata");
      const nomes = (await candidatosDePar()).map((c) => `${c.nome}->${c.geral}`);
      expect(nomes).not.toContain("batata->batata inglesa");
    }));

  it("ordena por semelhança decrescente", () =>
    withDb(async () => {
      await semear();
      await naDespensa("batata inglesa");
      await naDespensa("leite desnatado");
      const s = (await candidatosDePar()).map((c) => c.semelhanca);
      expect(s).toEqual([...s].sort((a, b) => b - a));
    }));
});

/**
 * As opções que a tela oferece quando ela diz "tenho parecido" na linha de um faltante.
 *
 * A lista sai FILTRADA pelas mesmas travas de `ligarPar`. Oferecer uma opção que o app já sabe que
 * vai recusar é cruel com quem está de pé no mercado: a recusa em `?aviso=` continua valendo como
 * rede, mas não como primeira linha de defesa.
 */
describe("opcoesDeParecido", () => {
  it("junta despensa e básicos, em ordem, sem repetir", () =>
    withDb(async (db) => {
      await seedCenario();
      await db.from("assumed_basics").insert({ ingredient_id: await idDe("ovo") });
      const nomes = await opcoesDeParecido(await idDe("massa folhada"));
      expect(nomes).toEqual([...nomes].sort((a, b) => a.localeCompare(b, "pt-BR")));
      expect(nomes.filter((n) => n === "ovo")).toHaveLength(1);
    }));

  // O defeito dela, de 30/12/2026: "manteiga com sal não aparece manteiga". `manteiga` já resolvia
  // `manteiga sem sal`, e o filtro antigo escondia da lista tudo que já tinha par — ou seja, o que
  // ela mais usa. Aqui: `batata inglesa` tem par e continua sendo oferecida.
  it("oferece o que ela tem mesmo que já tenha par", () =>
    withDb(async (db) => {
      await seedParaPares();
      await db.from("pantry").insert({ ingredient_id: await idDe("batata inglesa") });
      await ligarPar(await idDe("batata inglesa"), "batata");
      expect(await opcoesDeParecido(await idDe("queijo parmesão"))).toContain("batata inglesa");
    }));

  it("não oferece quem já é lado geral de alguém", () =>
    withDb(async (db) => {
      await seedParaPares();
      await db.from("pantry").insert([
        { ingredient_id: await idDe("batata inglesa") },
        { ingredient_id: await idDe("batata") },
      ]);
      await ligarPar(await idDe("batata inglesa"), "batata");
      // `batata` está na despensa, então apareceria na lista; sai por ser lado geral de alguém —
      // escolhê-la faria corrente, e a guarda recusaria.
      expect(await opcoesDeParecido(await idDe("queijo parmesão"))).not.toContain("batata");
    }));

  it("não oferece nada quando o próprio pedido já resolve outra coisa", () =>
    withDb(async (db) => {
      await seedParaPares();
      await db.from("pantry").insert({ ingredient_id: await idDe("batata inglesa") });
      await ligarPar(await idDe("batata inglesa"), "batata");
      // Pedir "batata inglesa" numa receita: ela já resolve `batata`, então nenhuma escolha
      // passaria a guarda do degrau e a tela não desenha controle nenhum.
      expect(await opcoesDeParecido(await idDe("batata inglesa"))).toEqual([]);
    }));

  it("em lote: cada id recebe a mesma lista que receberia sozinho", () =>
    withDb(async (db) => {
      await seedParaPares();
      await db.from("pantry").insert({ ingredient_id: await idDe("batata inglesa") });
      await ligarPar(await idDe("batata inglesa"), "batata");
      const parmesao = await idDe("queijo parmesão");
      const batata = await idDe("batata");
      const ovo = await idDe("ovo");

      const lote = await opcoesDeParecidoEmLote([parmesao, batata, ovo, parmesao]);

      expect([...lote.keys()].sort()).toEqual([parmesao, batata, ovo].sort());
      expect(lote.get(parmesao)).toEqual(await opcoesDeParecido(parmesao));
      expect(lote.get(ovo)).toEqual(await opcoesDeParecido(ovo));
      expect(lote.get(batata)).toEqual(await opcoesDeParecido(batata));
    }));

  it("não oferece o próprio ingrediente", () =>
    withDb(async () => {
      await seedCenario();
      expect(await opcoesDeParecido(await idDe("ovo"))).not.toContain("ovo");
    }));
});

describe("mensagemDePar", () => {
  it("é a mesma frase em todas as telas", () => {
    expect(mensagemDePar("gema", "ovo")).toContain('Agora "gema" resolve "ovo"');
  });
});

describe("a chave é o par inteiro", () => {
  /**
   * O defeito que originou a 0023, nas palavras dela: "quando boto um ele substitui pelo outro na
   * tabela do que resolve o que". Escrito DIRETO na tabela de propósito: esta prova é da chave, e
   * `ligarPar` só deixa de sobrescrever na task da biblioteca.
   */
  it("dois pares com o mesmo lado esquerdo convivem", () =>
    withDb(async (db) => {
      await semear();
      const { error: erroClara } = await db.from("ingredients").insert({ canonical_name: "clara" });
      expect(erroClara).toBeNull();
      const ovo = await idDe("ovo");

      const primeiro = await db.from("conta_como")
        .insert({ ingredient_id: ovo, geral_id: await idDe("gema") });
      expect(primeiro.error).toBeNull();
      const segundo = await db.from("conta_como")
        .insert({ ingredient_id: ovo, geral_id: await idDe("clara") });
      expect(segundo.error).toBeNull();

      const { data } = await db.from("conta_como").select("geral_id").eq("ingredient_id", ovo);
      expect(data).toHaveLength(2);
    }));

  it("o mesmo par duas vezes continua sendo recusado pela chave", () =>
    withDb(async (db) => {
      await semear();
      const ovo = await idDe("ovo");
      const gema = await idDe("gema");
      expect((await db.from("conta_como").insert({ ingredient_id: ovo, geral_id: gema })).error)
        .toBeNull();
      expect((await db.from("conta_como").insert({ ingredient_id: ovo, geral_id: gema })).error)
        .not.toBeNull();
    }));
});

describe("dizerQueResolve", () => {
  // As duas telas gravam na MESMA direção desde a 0023: à esquerda o que ela tem. Antes a linha do
  // faltante gravava ao contrário, e era a chave antiga que obrigava.
  it("grava na direção de /ajustes: à esquerda o que ela tem", () =>
    withDb(async () => {
      await semear();   // `ovo` já está na despensa pelo cenário comum.

      await dizerQueResolve(await idDe("gema"), "ovo");

      expect(await geraisDe(await idDe("ovo"))).toEqual(["gema"]);
      expect(await geraisDe(await idDe("gema"))).toEqual([]);
    }));

  it("diz a frase única, nomeando os dois lados", async () =>
    withDb(async () => {
      await semear();
      const frase = await dizerQueResolve(await idDe("gema"), "ovo");
      expect(frase).toContain('Agora "ovo" resolve "gema"');
    }));
});
