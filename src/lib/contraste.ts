/**
 * Contraste de cor pela WCAG 2, calculado sobre os tokens do guia.
 *
 * Existe para que a tabela de contraste do Figma seja teste e não promessa: é a única parte
 * do visual que se prova sem olhar. Quem lê a tela é alguém no mercado, com uma mão no celular.
 */

export type Tema = "claro" | "escuro";

const BLOCO: Record<Tema, RegExp> = {
  // O tema claro mora no primeiro bloco; o escuro, no seletor de atributo. A consulta de
  // prefers-color-scheme repete o escuro e fica de fora de propósito: é a mesma tabela.
  claro: /:root,\s*\[data-tema="claro"\]\s*\{([^}]*)\}/,
  escuro: /\[data-tema="escuro"\]\s*\{([^}]*)\}/,
};

/** As variáveis de cor de um tema, lidas do próprio arquivo que a página usa. */
export function lerTokens(css: string, tema: Tema): Map<string, string> {
  const bloco = css.match(BLOCO[tema]);
  if (!bloco) throw new Error(`lerTokens: não achei o bloco do tema ${tema} em tokens.css`);
  const tokens = new Map<string, string>();
  for (const [, nome, valor] of bloco[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(nome, valor.trim());
  }
  return tokens;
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
