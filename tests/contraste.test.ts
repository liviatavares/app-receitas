import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contraste, lerTokens } from "@/lib/contraste";

/**
 * A tabela de contraste do guia do Figma, virada teste. É a única parte do visual que se prova
 * sem olhar: aritmética sobre os tokens. Falha sozinha se alguém escurecer um fundo.
 *
 * Mínimos da WCAG AA: 4,5:1 para texto; 3:1 para contorno de campo e de foco.
 */
const CSS = readFileSync("src/app/tokens.css", "utf8");

const PARES: [string, string, string, number][] = [
  ["Texto principal na página", "--texto-principal", "--fundo-pagina", 4.5],
  ["Texto secundário na página", "--texto-secundario", "--fundo-pagina", 4.5],
  ["Texto secundário no cartão", "--texto-secundario", "--fundo-superficie", 4.5],
  ["Faixa de Receitas", "--pagina-sobre", "--pagina-receitas", 4.5],
  ["Faixa de Despensa", "--pagina-sobre", "--pagina-despensa", 4.5],
  ["Faixa de Importar", "--pagina-sobre", "--pagina-importar", 4.5],
  ["Faixa de Ajustes", "--pagina-sobre", "--pagina-ajustes", 4.5],
  ["Botão primário", "--acao-sobre", "--acao-principal", 4.5],
  ["Filtro ligado", "--acao-texto", "--acao-sutil", 4.5],
  ["Dá pra fazer", "--status-pronta-texto", "--status-pronta-fundo", 4.5],
  ["Falta 1 coisa", "--status-falta-texto", "--status-falta-fundo", 4.5],
  ["Falta 2 ou mais", "--status-falta2-texto", "--status-falta2-fundo", 4.5],
  ["Aviso da no-list no cartão", "--status-nolist-texto", "--status-nolist-fundo", 4.5],
  ["Texto principal no painel da no-list", "--texto-principal", "--status-nolist-fundo", 4.5],
  ["Erro de campo na página", "--status-erro", "--fundo-pagina", 4.5],
  ["Contorno de campo", "--borda-campo", "--fundo-superficie", 3],
  ["Foco na página", "--borda-foco", "--fundo-pagina", 3],
];

describe.each(["claro", "escuro"] as const)("tema %s", (tema) => {
  const tokens = lerTokens(CSS, tema);
  it.each(PARES)("%s", (_nome, frente, fundo, minimo) => {
    const a = tokens.get(frente);
    const b = tokens.get(fundo);
    expect(a, `falta ${frente} no tema ${tema}`).toBeDefined();
    expect(b, `falta ${fundo} no tema ${tema}`).toBeDefined();
    expect(contraste(a!, b!)).toBeGreaterThanOrEqual(minimo);
  });
});

it("todo token que o guia nomeia existe nos dois temas", () => {
  const claro = [...lerTokens(CSS, "claro").keys()].sort();
  const escuro = [...lerTokens(CSS, "escuro").keys()].sort();
  expect(escuro).toEqual(claro);
});
