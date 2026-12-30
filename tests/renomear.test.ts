import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/supabase/db";
import { idDe, seedCenario, withDb } from "./helpers/db";
import { EMAIL_PERMITIDO, comAllowlist, sessaoDe } from "./helpers/sessao";
import { mensagemDeRenomear, renomearIngrediente } from "@/lib/renomear";
import { resolveIngredient } from "@/lib/ingredients";

const nomeDe = async (id: string) => {
  const { data } = await getDb().from("ingredients").select("canonical_name").eq("id", id).single();
  return (data as { canonical_name: string }).canonical_name;
};

describe("renomear ingrediente", () => {
  it("nome livre: renomeia, em minúsculas, e vale em todo lugar", () =>
    withDb(async () => {
      await seedCenario();
      const id = await idDe("tomate");
      expect(await renomearIngrediente(id, "  Tomate Italiano ")).toEqual(
        { tipo: "renomeado", nome: "tomate italiano", apelido: "tomate" });
      expect(await nomeDe(id)).toBe("tomate italiano");
    }));

  it("nome que já existe: funde, e o ingrediente que sobrevive é o do nome novo", () =>
    withDb(async (db) => {
      await seedCenario();
      await db.from("ingredients").insert({ canonical_name: "grão de bico" });
      const velho = await idDe("grão-de-bico");
      const novo = await idDe("grão de bico");
      const r = await renomearIngrediente(velho, "grão de bico");
      expect(r.tipo).toBe("fundido");
      expect(await nomeDe(novo)).toBe("grão de bico");
      const { count } = await db.from("ingredients")
        .select("*", { count: "exact", head: true }).eq("id", velho);
      expect(count).toBe(0);
    }));

  // A colisão é pela forma normalizada: caixa, acento e plural.
  it("colisão por forma normalizada também funde: 'Azeites' colide com 'azeite'", () =>
    withDb(async () => {
      await seedCenario();
      const id = await idDe("tomate");
      expect((await renomearIngrediente(id, "Azeites")).tipo).toBe("fundido");
    }));

  // Escolha dela, 29/12/2026. Sem isto, renomear "azetona" -> "azeitona" solta a palavra antiga: a
  // reimportacao daquela receita nao acha mais `azetona`, CRIA um ingrediente novo com o nome velho
  // e a correcao dela some — na receita que o worker ainda pode mexer, apagando a linha antes.
  //
  // A afirmacao e pela via que o WORKER usa (`resolveIngredient`), e nao pela tabela de apelidos:
  // o que interessa nao e que exista uma linha, e que a palavra velha caia no ingrediente certo.
  it("renomear deixa o nome antigo valendo, para a reimportação não desfazer a correção", () =>
    withDb(async () => {
      await seedCenario();
      const id = await idDe("tomate");
      await renomearIngrediente(id, "tomate italiano");
      expect(await resolveIngredient("tomate")).toEqual([
        { ingredient_id: id, canonical_name: "tomate italiano", similarity: 1 }]);
    }));

  // Corrigir acento NAO precisa de apelido: a forma normalizada nao mudou, entao a palavra velha ja
  // casa com o canonico novo. Guardar seria uma linha que nao decide nada.
  it("corrigir o acento não cria apelido, porque a palavra velha já casa", () =>
    withDb(async (db) => {
      await db.from("ingredients").insert({ canonical_name: "acucar mascavo" });
      const id = await idDe("acucar mascavo");
      await renomearIngrediente(id, "açúcar mascavo");
      const { count } = await db.from("ingredient_aliases")
        .select("*", { count: "exact", head: true }).eq("ingredient_id", id);
      expect(count).toBe(0);
      // E a palavra sem acento continua caindo nele, pela normalizacao.
      expect(await resolveIngredient("acucar mascavo")).toMatchObject([{ ingredient_id: id }]);
    }));

  // Review Focus 2: sem isto nasce um canônico que eclipsa o apelido sem erro nenhum.
  it("nome que hoje é apelido de outro ingrediente funde com o dono do apelido", () =>
    withDb(async (db) => {
      await seedCenario();
      const dono = await idDe("leite de coco");
      await db.from("ingredient_aliases").insert({ ingredient_id: dono, alias: "leite cco" });
      const outro = await idDe("tomate");
      const r = await renomearIngrediente(outro, "leite cco");
      expect(r).toMatchObject({ tipo: "fundido", nome: "leite de coco" });
      const { count } = await db.from("ingredients")
        .select("*", { count: "exact", head: true }).eq("canonical_name", "leite cco");
      expect(count).toBe(0);
    }));

  it("renomear para o próprio nome não muda nada e não funde", () =>
    withDb(async () => {
      await seedCenario();
      const id = await idDe("tomate");
      expect(await renomearIngrediente(id, "Tomate")).toEqual({ tipo: "sem_mudanca" });
      expect(await nomeDe(id)).toBe("tomate");
    }));

  // O plano tinha decidido que isto "nao muda nada", e naquele momento estava certo: apelido so
  // nascia do "voce quis dizer". Depois que renomear passou a DEIXAR o nome antigo como apelido
  // (escolha dela, 29/12/2026), aquela decisao tornava o renomear irreversivel — corrigiu `arroz`
  // para `arroz branco` e nao conseguia mais voltar, porque `arroz` agora e um dos nomes dele.
  // Entao renomear para um apelido dele mesmo passa a ser o que ela de fato pediu: trocar qual dos
  // nomes e o principal.
  it("renomear para um apelido dele mesmo troca qual nome é o principal", () =>
    withDb(async (db) => {
      await seedCenario();
      const id = await idDe("tomate");
      await db.from("ingredient_aliases").insert({ ingredient_id: id, alias: "tomatinho" });
      expect(await renomearIngrediente(id, "tomatinho")).toEqual(
        { tipo: "renomeado", nome: "tomatinho", apelido: "tomate" });
      expect(await nomeDe(id)).toBe("tomatinho");
      // E o apelido antigo some da lista: "tomatinho" nao e apelido de si mesmo.
      const { data } = await db.from("ingredient_aliases").select("alias").eq("ingredient_id", id);
      expect((data ?? []).map((a) => a.alias)).toEqual(["tomate"]);
    }));

  // Review Focus 1.
  it("nome vazio é recusado, e nada é escrito", () =>
    withDb(async () => {
      await seedCenario();
      const id = await idDe("tomate");
      await expect(renomearIngrediente(id, "   ")).rejects.toThrow();
      expect(await nomeDe(id)).toBe("tomate");
    }));

  // Achados da revisao de ramo inteiro.
  //
  // `normalize_ingredient` tira acento e plural, entao corrigir SO o acento nao muda a forma
  // normalizada: `resolveIngredient` devolve o proprio ingrediente com similarity 1, e sem comparar
  // com o `canonical_name` gravado a correcao era recusada com "Esse ja e o nome." — justo na
  // classe de estrago que motivou a feature, o nome que o modelo transcreveu errado.
  it("corrigir só o acento renomeia de verdade", () =>
    withDb(async (db) => {
      await db.from("ingredients").insert({ canonical_name: "acucar mascavo" });
      const id = await idDe("acucar mascavo");
      // `apelido: null` aqui NAO e detalhe: e a prova de que corrigir acento nao guarda apelido,
      // porque a palavra velha ja casa pela normalizacao.
      expect(await renomearIngrediente(id, "açúcar mascavo")).toEqual(
        { tipo: "renomeado", nome: "açúcar mascavo", apelido: null });
      expect(await nomeDe(id)).toBe("açúcar mascavo");
    }));

  // Uma palavra so, de proposito: `normalize_ingredient` tira o `s` FINAL da cadeia inteira, entao
  // "ovos caipiras" x "ovo caipiras" normalizam diferente e nem chegam a colidir.
  it("corrigir só o plural renomeia de verdade", () =>
    withDb(async (db) => {
      await db.from("ingredients").insert({ canonical_name: "jabuticabas" });
      const id = await idDe("jabuticabas");
      expect((await renomearIngrediente(id, "jabuticaba")).tipo).toBe("renomeado");
      expect(await nomeDe(id)).toBe("jabuticaba");
    }));

  // Um `update` que nao casa com nada NAO e erro no Postgres, entao dizer "Agora e X, em todo o
  // app" sobre zero linhas e mentir. Alcancavel de verdade: segunda aba, ou o botao voltar, sobre
  // uma linha cujo ingrediente uma fusao ja apagou.
  it("renomear ingrediente que não existe mais é recusado, em vez de dizer que renomeou", () =>
    withDb(async (db) => {
      await db.from("ingredients").insert({ canonical_name: "jerimum" });
      const id = await idDe("jerimum");
      await db.from("ingredients").delete().eq("id", id);
      await expect(renomearIngrediente(id, "abóbora cabotiá")).rejects.toThrow();
    }));

  // Nome só parecido NÃO é colisão: o índice único é sobre a forma normalizada exata.
  it("nome só parecido renomeia, sem perguntar nada", () =>
    withDb(async () => {
      await seedCenario();
      const id = await idDe("tomate");
      expect((await renomearIngrediente(id, "leite de vaca")).tipo).toBe("renomeado");
    }));
});

describe("a carne no renomear", () => {
  const comSessao = (fn: (db: Awaited<ReturnType<typeof sessaoDe>>) => Promise<void>) => async () =>
    withDb(async () => comAllowlist(EMAIL_PERMITIDO, async () => fn(await sessaoDe(EMAIL_PERMITIDO))));

  const naNoList = async (db: Awaited<ReturnType<typeof sessaoDe>>, id: string) => {
    const { count } = await db.from("no_list").select("*", { count: "exact", head: true }).eq("ingredient_id", id);
    return count ?? 0;
  };

  it("renomear para um nome de carne põe na no-list, pela porta da tela", comSessao(async (db) => {
    const { data } = await db.from("ingredients").insert({ canonical_name: "proteína de soja" }).select("id").single();
    expect(await naNoList(db, data!.id)).toBe(0);
    await db.from("ingredients").update({ canonical_name: "carne moída" }).eq("id", data!.id);
    expect(await naNoList(db, data!.id)).toBe(1);
  }));

  // A escolha dela: tirar da no-list é definitivo. O nome antigo já casava, então
  // renomear dentro da lista não pode ressuscitar a marcação que ela tirou.
  it("se o nome antigo já casava, renomear não traz a marcação de volta", comSessao(async (db) => {
    const { data } = await db.from("ingredients").insert({ canonical_name: "bacon" }).select("id").single();
    expect(await naNoList(db, data!.id)).toBe(1);
    await db.from("no_list").delete().eq("ingredient_id", data!.id);
    await db.from("ingredients").update({ canonical_name: "bacons" }).eq("id", data!.id);
    expect(await naNoList(db, data!.id)).toBe(0);
  }));

  it("fundir não dispara a regra: o nome que ela tirou da no-list continua fora", comSessao(async (db) => {
    const { data: carne } = await db.from("ingredients").insert({ canonical_name: "frango" }).select("id").single();
    await db.from("no_list").delete().eq("ingredient_id", carne!.id);
    const { data: outro } = await db.from("ingredients").insert({ canonical_name: "tofu" }).select("id").single();
    const r = await renomearIngrediente(outro!.id, "frango");
    expect(r.tipo).toBe("fundido");
    expect(await naNoList(db, carne!.id)).toBe(0);
  }));
});

describe("mensagemDeRenomear", () => {
  const vazio = { receitas: [], anotacao: null, no_list: false, basico: false, geral: [], filho: [], secao: null };

  it("renomeado", () =>
    expect(mensagemDeRenomear({ tipo: "renomeado", nome: "farinha de trigo", apelido: null }))
      .toBe('Agora é "farinha de trigo", em todo o app.'));

  // O par que a fusão jogou fora. Ela refaz com um clique em Ajustes — mas só se souber QUAL era.
  it("fundido dizendo que o par do nome antigo se perdeu", () =>
    expect(mensagemDeRenomear({
      tipo: "fundido", nome: "queijo mussarela",
      descartado: { ...vazio, geral: ["leite"] },
    })).toBe('Juntei com "queijo mussarela". Descartei: que o nome antigo resolvia "leite".'));

  // Vários, desde a 0023: um ingrediente dela resolve quantas palavras forem precisas, e a fusão
  // pode jogar fora mais de um par de uma vez.
  it("fundido dizendo os dois pares que se perderam", () =>
    expect(mensagemDeRenomear({
      tipo: "fundido", nome: "ovo",
      descartado: { ...vazio, geral: ["clara", "gema"] },
    })).toBe('Juntei com "ovo". Descartei: que o nome antigo resolvia "clara" e "gema".'));

  // O par perdido do outro lado: quem se perdeu resolvia o nome antigo, e não o contrário. Dizer
  // "o nome antigo resolvia clara" seria mentira de direção, e ela refaria o par ao contrário.
  it("fundido dizendo o par em que o nome antigo era o lado geral", () =>
    expect(mensagemDeRenomear({
      tipo: "fundido", nome: "ovo",
      descartado: { ...vazio, filho: ["clara"] },
    })).toBe('Juntei com "ovo". Descartei: que "clara" resolvia o nome antigo.'));

  it("fundido dizendo os dois que resolviam o nome antigo", () =>
    expect(mensagemDeRenomear({
      tipo: "fundido", nome: "ovo",
      descartado: { ...vazio, filho: ["clara", "gema"] },
    })).toBe('Juntei com "ovo". Descartei: que "clara" e "gema" resolviam o nome antigo.'));

  // A seção é a última peça da lista: vem depois do par porque refazer um par é um clique em
  // Ajustes, e recategorizar é um clique na despensa — a ordem vai da perda mais cara para a mais
  // barata.
  it("fundido dizendo que a seção do nome antigo se perdeu", () =>
    expect(mensagemDeRenomear({
      tipo: "fundido", nome: "queijo mussarela",
      descartado: { ...vazio, secao: "armário" },
    })).toBe('Juntei com "queijo mussarela". Descartei: que o nome antigo ficava em "armário".'));

  it("fundido dizendo o par junto das outras perdas, nesta ordem", () =>
    expect(mensagemDeRenomear({
      tipo: "fundido", nome: "queijo mussarela",
      descartado: { ...vazio, anotacao: "meio pacote", no_list: true, geral: ["leite"], secao: "armário" },
    })).toBe('Juntei com "queijo mussarela". Descartei: a anotação da despensa ("meio pacote"); '
      + 'a marcação da no-list do nome antigo; que o nome antigo resolvia "leite"; '
      + 'que o nome antigo ficava em "armário".'));

  // Ela so pode tirar um apelido que ela sabe que existe. Sem esta frase, a escolha de 29/12/2026
  // (o nome antigo continua valendo) aconteceria sem ela ver — e foi justamente "o que falha
  // visivel e melhor que o que falha calado" que decidiu aquela escolha.
  it("renomeado dizendo que o nome antigo continua valendo", () =>
    expect(mensagemDeRenomear({ tipo: "renomeado", nome: "azeitona", apelido: "azetona" }))
      .toBe('Agora é "azeitona", em todo o app. "azetona" continua valendo para ele, '
        + "para uma reimportação não desfazer a correção."));

  it("sem mudança", () =>
    expect(mensagemDeRenomear({ tipo: "sem_mudanca" })).toBe("Esse já é o nome."));

  it("fundido sem perda", () =>
    expect(mensagemDeRenomear({ tipo: "fundido", nome: "azeite", descartado: vazio }))
      .toBe('Juntei com "azeite". Nada se perdeu.'));

  it("fundido com perda lista o que foi descartado", () =>
    expect(mensagemDeRenomear({
      tipo: "fundido", nome: "azeite",
      descartado: { receitas: [{ titulo: "Falafel", campos: ["raw_text", "quantity"] }],
        anotacao: "meio pacote", no_list: true, basico: false, geral: [], filho: [], secao: null },
    })).toBe(
      'Juntei com "azeite". Descartei: a anotação da despensa ("meio pacote"); ' +
      'em "Falafel", o texto e a quantidade da linha repetida; a marcação da no-list do nome antigo.'));
});
