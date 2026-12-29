/**
 * O tema é escolha dela, guardada num cookie e lida no servidor — por isso a primeira pintura
 * já vem na cor certa, sem piscar branco antes de ficar escura.
 *
 * Sem cookie não há escolha: quem manda é o sistema, pelo prefers-color-scheme em tokens.css.
 */

export const COOKIE_TEMA = "tema";
export type Tema = "claro" | "escuro";

/** O tema escolhido, ou null quando ninguém escolheu (ou o cookie veio estragado). */
export function temaDoCookie(valor: string | undefined): Tema | null {
  return valor === "claro" || valor === "escuro" ? valor : null;
}

export const outro = (t: Tema): Tema => (t === "claro" ? "escuro" : "claro");
