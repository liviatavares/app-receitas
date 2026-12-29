import { expect, test } from "@playwright/test";

/**
 * A cara do guia. Num trabalho de visual, o que se prova de verdade é menos do que parece:
 * o contraste é aritmética (tests/contraste.test.ts) e o resto é geometria — a barra está
 * embaixo, o nome não vaza do cartão, a página não rola de lado em 320 px. Esses testes pegam
 * o que estraga o uso, não o que estraga o gosto.
 */

test("o tema escolhido sobrevive ao recarregar, e a página nasce na cor certa", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveAttribute("data-tema", "escuro");

  await page.getByRole("button", { name: /tema escuro/i }).click();
  await expect(page.locator("html")).toHaveAttribute("data-tema", "escuro");

  await page.reload();
  // Sem piscar: o atributo já vem do servidor, no primeiro HTML.
  await expect(page.locator("html")).toHaveAttribute("data-tema", "escuro");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe("rgb(15, 26, 20)");

  // Volta ao claro para não contaminar os testes seguintes.
  await page.getByRole("button", { name: /tema claro/i }).click();
  await expect(page.locator("html")).toHaveAttribute("data-tema", "claro");
});

test("sem cookie, quem manda é o sistema", async ({ browser }) => {
  const ctx = await browser.newContext({
    colorScheme: "dark",
    storageState: "e2e/.auth/sessao.json",
  });
  const p = await ctx.newPage();
  await p.goto("/");

  // Ninguém escolheu: o servidor não põe data-tema, e o prefers-color-scheme decide.
  await expect(p.locator("html")).not.toHaveAttribute("data-tema", /claro|escuro/);
  expect(await p.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe("rgb(15, 26, 20)");
  // E o botão não promete o que já está acontecendo.
  await expect(p.getByRole("button", { name: /tema claro/i })).toBeVisible();

  await ctx.close();
});
