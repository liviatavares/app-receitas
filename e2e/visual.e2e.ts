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

test("no celular a barra fica embaixo e não cobre a última linha", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/despensa");

  const barra = page.getByRole("navigation");
  const caixa = (await barra.boundingBox())!;
  // Embaixo, ao alcance do polegar.
  expect(caixa.y + caixa.height).toBeGreaterThanOrEqual(638);

  // As quatro abas cabem em 320 px, cada uma com pelo menos 40 px de alvo.
  for (const nome of ["Receitas", "Despensa", "Importar", "Ajustes"]) {
    const alvo = (await barra.getByRole("link", { name: nome }).boundingBox())!;
    expect(alvo.height, `alvo de ${nome}`).toBeGreaterThanOrEqual(40);
    expect(alvo.x + alvo.width, `${nome} vazando`).toBeLessThanOrEqual(321);
  }

  // A última linha da lista continua alcançável com a barra fixa por cima.
  const ultimo = page.locator("main li").last();
  await ultimo.scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 2000);
  const linha = (await ultimo.boundingBox())!;
  expect(linha.y + linha.height).toBeLessThanOrEqual(caixa.y + 1);
});

test("no computador a barra fica no topo e o item ativo usa a cor da página", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/despensa");

  const barra = page.getByRole("navigation");
  const caixa = (await barra.boundingBox())!;
  expect(caixa.y).toBeLessThan(40);

  const ativo = barra.getByRole("link", { name: "Despensa" });
  await expect(ativo).toHaveAttribute("aria-current", "page");
  expect(await ativo.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe("rgb(168, 213, 162)");
});

test("os três grupos têm contagem, e o grupo vazio se explica em vez de ficar em branco", async ({ page }) => {
  // Uma busca que não casa com nada esvazia os três de uma vez: é o jeito determinístico de
  // ver o estado vazio sem depender do que está na despensa hoje.
  await page.goto("/?q=zzznaoexisteestareceita");

  for (const nome of ["Dá pra fazer agora", "Falta 1 coisa", "Falta 2 ou mais"]) {
    const grupo = page.locator(".grupo", { hasText: nome });
    await expect(grupo.locator(".contagem")).toHaveText("0");
    await expect(grupo.locator(".vazio")).toContainText(/Nada por enquanto/);
  }
});

test("o selo de status nunca é só cor: tem ícone e texto", async ({ page }) => {
  await page.goto("/");
  const selos = await page.locator("main .selo").all();
  expect(selos.length).toBeGreaterThan(0);
  for (const selo of selos) {
    await expect(selo.locator("svg")).toHaveCount(1);
    // textContent, não innerText: os selos do grupo recolhido existem na marcação mas não
    // estão renderizados, e é a marcação que o guia exige ter ícone e texto.
    expect(((await selo.textContent()) ?? "").trim().length).toBeGreaterThan(0);
  }
});

test("a faixa e os cartões não estouram o celular de 320", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  const faixa = (await page.locator(".faixa").boundingBox())!;
  expect(faixa.x).toBeGreaterThanOrEqual(0);
  expect(faixa.x + faixa.width).toBeLessThanOrEqual(321);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("nome comprido na despensa não vaza do cartão nem empurra o lápis para fora", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/despensa");
  await page.getByLabel("Ingrediente").fill("fermento biológico seco para pães caseiros");
  await page.getByRole("button", { name: "Adicionar" }).click();
  const linha = page.locator(".item", { hasText: "fermento biológico seco" });
  await expect(linha).toHaveCount(1);
  const caixa = (await linha.boundingBox())!;
  const lapis = (await linha.getByRole("button", { name: /Renomear/ }).first().boundingBox())!;
  expect(lapis.x + lapis.width).toBeLessThanOrEqual(caixa.x + caixa.width + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
});

test("despensa e ajustes vestem a faixa e a cor da própria página", async ({ page }) => {
  for (const [rota, pagina] of [
    ["/despensa", "despensa"],
    ["/ajustes", "ajustes"],
  ] as const) {
    await page.goto(rota);
    const faixa = page.locator(`main[data-pagina="${pagina}"] .faixa`);
    await expect(faixa).toHaveCount(1);
    const cor = await faixa.evaluate((e) => getComputedStyle(e).backgroundColor);
    const daPagina = await faixa.evaluate(
      (e, p) => getComputedStyle(e).getPropertyValue(`--pagina-${p}`).trim(),
      pagina,
    );
    // O valor do token é hex e o computado é rgb(): comparo pelos três canais.
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(daPagina.slice(i, i + 2), 16));
    expect(cor.replace(/\s/g, "")).toBe(`rgb(${r},${g},${b})`);
  }
});

test("no computador as linhas da despensa ficam lado a lado, não numa coluna só", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/despensa");
  const itens = page.locator("main .item");
  expect(await itens.count()).toBeGreaterThan(1);
  const primeira = (await itens.nth(0).boundingBox())!;
  const segunda = (await itens.nth(1).boundingBox())!;
  expect(Math.abs(primeira.y - segunda.y)).toBeLessThan(2);
  expect(segunda.x).toBeGreaterThan(primeira.x);
});

test("a receita abre em duas colunas no computador e uma no celular", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.locator(".cartao a").first().click();
  const colunas = page.locator(".receita-corpo > .coluna");
  await expect(colunas).toHaveCount(2);
  const esquerda = (await colunas.nth(0).boundingBox())!;
  const direita = (await colunas.nth(1).boundingBox())!;
  expect(direita.x).toBeGreaterThan(esquerda.x + esquerda.width - 1);
  expect(Math.abs(esquerda.y - direita.y)).toBeLessThan(2);

  await page.setViewportSize({ width: 320, height: 640 });
  const baixo = (await colunas.nth(1).boundingBox())!;
  const cima = (await colunas.nth(0).boundingBox())!;
  expect(baixo.y).toBeGreaterThan(cima.y + cima.height - 1);
});

test("na receita, o ingrediente que falta se distingue do que tem, com ícone e texto", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator(".grupo", { hasText: "Falta 1 coisa" }).locator(".cartao a").first().click();
  const falta = page.locator(".ingrediente:has(.selo.falta)").first();
  await expect(falta).toHaveCount(1);
  await expect(falta.locator(".selo svg")).toHaveCount(1);
  await expect(falta.locator(".selo")).toContainText(/falta/i);
  // E o que ela TEM não fica igual ao que falta: o mesmo cartão traz o outro selo.
  await expect(page.locator(".ingrediente .selo.pronta").first()).toContainText(/tem/i);
});

test("no importar, o estado do worker vem com ícone e texto, não só cor", async ({ page }) => {
  await page.goto("/importar");
  const estado = page.locator("main[data-pagina='importar'] .selo.estado-worker");
  await expect(estado).toHaveCount(1);
  await expect(estado.locator("svg")).toHaveCount(1);
  await expect(estado).toContainText(/ligado|desligado|falhou|não instalado|indisponível/i);
});
