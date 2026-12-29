/**
 * Contraste de cor pela WCAG 2, calculado sobre os tokens do guia.
 *
 * Existe para que a tabela de contraste do Figma seja teste e não promessa: é a única parte
 * do visual que se prova sem olhar. Quem lê a tela é alguém no mercado, com uma mão no celular.
 */

export type Tema = "claro" | "escuro";

/** Os três blocos de cor do arquivo. `consulta` é o que serve quem nunca clicou no botão. */
export type Bloco = "claro" | "escuro" | "consulta";

const BLOCO: Record<Bloco, RegExp> = {
  claro: /:root,\s*\[data-tema="claro"\]\s*\{([^}]*)\}/,
  escuro: /\[data-tema="escuro"\]\s*\{([^}]*)\}/,
  consulta:
    /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-tema="claro"\]\)\s*\{([^}]*)\}/,
};

/** As variáveis escritas DENTRO de um bloco, sem herança. */
export function lerBloco(css: string, bloco: Bloco): Map<string, string> {
  const achado = css.match(BLOCO[bloco]);
  if (!achado) throw new Error(`lerBloco: não achei o bloco ${bloco} em tokens.css`);
  const tokens = new Map<string, string>();
  for (const [, nome, valor] of achado[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(nome, valor.trim());
  }
  return tokens;
}

/**
 * As variáveis que VALEM num tema — resolvidas como o navegador resolve: o bloco do tema por
 * cima do `:root`. É o que permite a cor de página existir num lugar só: ela é igual nos dois
 * temas, então herda, em vez de ser repetida em três blocos que alguém teria de manter iguais.
 */
export function lerTokens(css: string, tema: Tema): Map<string, string> {
  const base = lerBloco(css, "claro");
  if (tema === "claro") return base;
  for (const [nome, valor] of lerBloco(css, "escuro")) base.set(nome, valor);
  return base;
}

function canal(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminancia(cor: string): number {
  const hex = cor.trim().replace("#", "");
  const largo = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(largo)) throw new Error(`cor que não entendo: ${cor}`);
  const [r, g, b] = [0, 2, 4].map((i) => canal(parseInt(largo.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A razão de contraste entre duas cores, de 1 (iguais) a 21 (preto no branco). */
export function contraste(corA: string, corB: string): number {
  const [a, b] = [luminancia(corA), luminancia(corB)];
  const [claro, escuro] = a > b ? [a, b] : [b, a];
  return (claro + 0.05) / (escuro + 0.05);
}
