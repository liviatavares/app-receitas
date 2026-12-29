import type { Page } from "@playwright/test";

/**
 * Vigia de console, compartilhado pelos dois arquivos da passada.
 *
 * Cada arquivo cria o SEU vigia: o array é de módulo e o Playwright pode rodar arquivos em
 * processos diferentes, então um array só não enxergaria o outro arquivo. A conferência mora
 * no último teste de cada arquivo.
 */
export function criarVigia() {
  const problemas: string[] = [];
  return {
    problemas,
    /** Liga a escuta numa página. É aqui que um erro de hidratação apareceria. */
    vigiar(page: Page) {
      page.on("console", (m) => {
        if (m.type() === "error") problemas.push(`console.error: ${m.text()}`);
      });
      page.on("pageerror", (e) => problemas.push(`pageerror: ${e.message}`));
    },
  };
}
