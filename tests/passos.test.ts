import { describe, expect, it } from "vitest";
import { passosDoPreparo } from "@/lib/passos";

describe("passos do modo de preparo", () => {
  it("uma linha por passo", () => {
    expect(passosDoPreparo("Bata os ovos.\nLeve ao forno.")).toEqual([
      "Bata os ovos.", "Leve ao forno."]);
  });

  it("um parágrafo sem quebra é um passo só", () => {
    expect(passosDoPreparo("Bata os ovos e leve ao forno.")).toEqual([
      "Bata os ovos e leve ao forno."]);
  });

  it("sem modo de preparo, nenhum passo", () => {
    expect(passosDoPreparo(null)).toEqual([]);
    expect(passosDoPreparo("")).toEqual([]);
    expect(passosDoPreparo("   \n  \n ")).toEqual([]);
  });

  it("linha em branco no meio não vira passo vazio, e a sobra some", () => {
    expect(passosDoPreparo("  Bata os ovos.  \n\n\n  Leve ao forno.  \n")).toEqual([
      "Bata os ovos.", "Leve ao forno."]);
  });

  // O pudim dela ja esta no banco assim: o modelo numerou sozinho, antes de a regra existir.
  // Sem tirar o marcador, a tela numera por cima e sai "1. 1. Prepare a calda".
  it("tira o número que o modelo pôs, porque quem numera é a tela", () => {
    expect(passosDoPreparo("1. Prepare a calda.\n2) Separe as gemas.")).toEqual([
      "Prepare a calda.", "Separe as gemas."]);
  });

  it("tira marcador de lista também", () => {
    expect(passosDoPreparo("- Bata os ovos.\n• Leve ao forno.\n* Sirva.")).toEqual([
      "Bata os ovos.", "Leve ao forno.", "Sirva."]);
  });

  // "1.5 xicaras" comeca com digito e ponto e NAO e um marcador: o passo perderia a medida.
  it("não confunde número do passo com número da receita", () => {
    expect(passosDoPreparo("1.5 xícaras de farinha vão na tigela.")).toEqual([
      "1.5 xícaras de farinha vão na tigela."]);
    expect(passosDoPreparo("180 °C por 40 minutos.")).toEqual(["180 °C por 40 minutos."]);
  });

  it("linha que é só marcador não vira passo", () => {
    expect(passosDoPreparo("1.\nBata os ovos.")).toEqual(["Bata os ovos."]);
  });

  it("quebra de linha do Windows conta igual", () => {
    expect(passosDoPreparo("Bata os ovos.\r\nLeve ao forno.")).toEqual([
      "Bata os ovos.", "Leve ao forno."]);
  });
});
