import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contraste, lerBloco, lerTokens } from "@/lib/contraste";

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
  ["Faixa de Comprar", "--pagina-sobre", "--pagina-compras", 4.5],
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

/**
 * A tabela acima só vale se a tela usar os tokens que ela prova. Três pares nasceram provando
 * token que `globals.css` não usava em lugar nenhum (`--acao-principal`, `--acao-sobre`,
 * `--status-erro`): o par ficava verde e não protegia nada, enquanto o botão de verdade usava
 * outro par, não testado. Este teste é o que impede a tabela de descolar da tela de novo.
 */
describe("os pares provam o que a tela usa", () => {
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const nomes = [...new Set(PARES.flatMap(([, frente, fundo]) => [frente, fundo]))];
  it.each(nomes)("%s aparece em globals.css", (token) => {
    expect(css).toContain(`var(${token})`);
  });
});

/**
 * A paleta escura está escrita duas vezes: no seletor `[data-tema="escuro"]` e na consulta
 * `prefers-color-scheme`. É a SEGUNDA que serve quem nunca clicou no botão — o padrão de todo
 * mundo com o sistema no escuro, e justamente o caso que o desenho manda proteger. A tabela de
 * contraste lê só a primeira. Sem este teste, escurecer um fundo e esquecer a cópia deixa a
 * passada verde e quebra a legibilidade para a maioria.
 */
it("as duas cópias do tema escuro são idênticas", () => {
  const daConsulta = lerBloco(CSS, "consulta");
  const doSeletor = lerBloco(CSS, "escuro");
  expect(Object.fromEntries([...daConsulta].sort())).toEqual(
    Object.fromEntries([...doSeletor].sort()),
  );
});

/**
 * A regra que o README promete: cor literal só existe em `tokens.css`. Em `globals.css` ela
 * passaria despercebida — a sombra levou uma por três tarefas, escrita à mão porque o guia não
 * deu o valor do efeito. Comentários não contam: eles citam tokens para explicar o porquê.
 */
it("globals.css não escreve nenhuma cor literal", () => {
  const css = readFileSync("src/app/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // `rgb(var(--sombra-tinta) / 5%)` não é cor literal: é um token com opacidade. O que a regra
  // proíbe é o valor escrito aqui — hex, ou uma função de cor com números dentro.
  const literais = [
    ...(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []),
    ...[...css.matchAll(/\b(?:rgba?|hsla?)\(([^)]*)\)/g)]
      .filter(([, dentro]) => !dentro.includes("var("))
      .map(([tudo]) => tudo),
  ];
  expect(literais).toEqual([]);
});
