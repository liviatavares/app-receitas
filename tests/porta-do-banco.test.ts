import { describe, expect, it } from "vitest";
import { portaDeTeste, PORTA_DE_USO } from "./helpers/porta";

/**
 * A trava que faltava, escrita depois de ela custar os dados dela.
 *
 * Em 29/12/2026 um `.env.test` ANTIGO sobreviveu num worktree criado antes da separação dos
 * bancos: apontava para `127.0.0.1:54321`, o banco de USO. Quatro passadas de `vitest` depois,
 * `reset()` tinha apagado 12 receitas, 28 itens de despensa, 11 apelidos e a fila inteira. A
 * salvaguarda tornou aquilo reversível e a restauração devolveu tudo — mas reversível não é o
 * mesmo que impossível, e o custo de descobrir pelo caminho é alto demais.
 *
 * A porta é o único sinal confiável: a URL do stack de teste tem a porta +1000 da de uso, e um
 * `.env.test` velho sempre mostra a de uso. Esta trava roda ANTES de qualquer teste tocar o banco.
 */
describe("a porta do banco dos testes", () => {
  it("o ambiente carregado não é o banco de uso", () => {
    expect(portaDeTeste(process.env.SUPABASE_URL)).not.toBe(PORTA_DE_USO);
  });

  it("reconhece o banco de uso pela porta, e recusa", () => {
    expect(() => portaDeTeste("http://127.0.0.1:54321")).toThrowError(/banco de uso/);
    expect(() => portaDeTeste("http://localhost:54321")).toThrowError(/banco de uso/);
  });

  it("aceita o banco de teste", () => {
    expect(portaDeTeste("http://127.0.0.1:55321")).toBe(55321);
  });

  it("recusa URL ausente ou sem porta, em vez de deixar passar calada", () => {
    expect(() => portaDeTeste(undefined)).toThrowError(/SUPABASE_URL/);
    expect(() => portaDeTeste("http://127.0.0.1")).toThrowError(/porta/);
  });
});
