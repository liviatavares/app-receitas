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
      // A URL entra na mensagem porque o vigia é do ARQUIVO inteiro: sem ela, um erro só diz que
      // houve erro em alguma das vinte telas, e achar qual custa uma rodada por teste.
      page.on("console", (m) => {
        if (m.type() === "error") problemas.push(`console.error em ${page.url()}: ${m.text()}`);
      });
      page.on("pageerror", (e) => problemas.push(`pageerror em ${page.url()}: ${e.message}`));
    },
  };
}
