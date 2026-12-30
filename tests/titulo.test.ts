import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/supabase/db";
import { seedCenario, withDb } from "./helpers/db";
import { enderecoCurto, enderecosDasReceitas, semTitulo, tituloParaGravar } from "@/lib/titulo";

describe("semTitulo", () => {
  it("a receita cujo título é o próprio endereço não tem nome", () =>
    expect(semTitulo({ title: "https://instagram.com/p/DdgwW6Kx5D3",
                       source_url: "https://instagram.com/p/DdgwW6Kx5D3" })).toBe(true));

  it("um nome de verdade não é endereço", () =>
    expect(semTitulo({ title: "Bolo de fubá", source_url: "https://instagram.com/p/X" })).toBe(false));

  // Ela colar OUTRA URL como nome é escolha dela: vira título, estranho mas título. Só o endereço
  // da própria receita significa "ainda sem nome" — é a comparação que o worker faz.
  it("outra URL no título é um nome, estranho mas nome", () =>
    expect(semTitulo({ title: "https://outro.com/x", source_url: "https://instagram.com/p/X" })).toBe(false));
});

describe("enderecoCurto", () => {
  it("tira o esquema e a barra final", () =>
    expect(enderecoCurto("https://instagram.com/p/DdgwW6Kx5D3/")).toBe("instagram.com/p/DdgwW6Kx5D3"));

  it("http também", () =>
    expect(enderecoCurto("http://vm.tiktok.com/ZMabcdef/")).toBe("vm.tiktok.com/ZMabcdef"));

  // Caixa e parâmetros ficam literais pelo mesmo motivo de `extrairLinks` (tests/links.test.ts):
  // o endereço é identidade, e normalizar identidade é perder a identidade.
  it("caixa e parâmetros ficam literais", () =>
    expect(enderecoCurto("https://tiktok.com/@rafatoulliee/video/7701380685822512405?x=1"))
      .toBe("tiktok.com/@rafatoulliee/video/7701380685822512405?x=1"));

  it("o que não é endereço volta como veio", () =>
    expect(enderecoCurto("Bolo de fubá")).toBe("Bolo de fubá"));
});

describe("tituloParaGravar", () => {
  const sem = { title: "https://instagram.com/p/X", source_url: "https://instagram.com/p/X" };
  const com = { title: "Bolo de fubá", source_url: "https://instagram.com/p/X" };

  it("o nome digitado vai, sem espaços nas pontas", () =>
    expect(tituloParaGravar("  Bolo de fubá  ", sem)).toBe("Bolo de fubá"));

  // `undefined` é "não toque na coluna": é a chave ausente que faz `editarReceita` deixar quieto,
  // e é o que permite ela salvar o modo de preparo antes de batizar a receita.
  it("vazio numa receita sem nome não toca na coluna", () =>
    expect(tituloParaGravar("", sem)).toBeUndefined());

  it("só espaços numa receita sem nome também não toca", () =>
    expect(tituloParaGravar("   ", sem)).toBeUndefined());

  // Na receita COM nome o branco segue chegando a `editarReceita`, que recusa com a razão. Apagar
  // um título de verdade em silêncio seria pior que recusar.
  it("vazio numa receita COM nome vai em branco, para editarReceita recusar", () =>
    expect(tituloParaGravar("", com)).toBe(""));
});

describe("enderecosDasReceitas", () => {
  it("devolve o endereço de cada receita, por id", () =>
    withDb(async () => {
      await seedCenario();
      const { data } = await getDb().from("recipes").select("id, source_url").limit(1).single();
      const mapa = await enderecosDasReceitas();
      expect(mapa.get(data!.id)).toBe(data!.source_url);
    }));
});
