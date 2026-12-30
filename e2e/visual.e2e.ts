import { expect, test, type Page } from "@playwright/test";
import { SERVICE, SUPABASE } from "./cenario";
import { criarVigia } from "./vigia";

/** Deixa uma receita sem nome por um instante, para a medida alcançar o cartão de batizar. */
async function porTitulo(url: string, titulo: string) {
  await fetch(`${SUPABASE}/rest/v1/recipes?source_url=eq.${encodeURIComponent(url)}`, {
    method: "PATCH",
    headers: {
      apikey: SERVICE, Authorization: `Bearer ${SERVICE}`,
      "Content-Type": "application/json", Prefer: "return=minimal",
    },
    body: JSON.stringify({ title: titulo }),
  });
}

/**
 * A cara do guia. Num trabalho de visual, o que se prova de verdade é menos do que parece:
 * o contraste é aritmética (tests/contraste.test.ts) e o resto é geometria — a barra está
 * embaixo, o nome não vaza do cartão, a página não rola de lado em 320 px. Esses testes pegam
 * o que estraga o uso, não o que estraga o gosto.
 */

// As telas desta etapa são as que mudaram, e eram justamente as que ninguém vigiava: o vigia do
// outro arquivo é de módulo e a conferência dele roda ANTES deste arquivo inteiro.
const { vigiar, problemas } = criarVigia();
test.beforeEach(({ page }) => vigiar(page));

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

  // As cinco abas cabem em 320 px, cada uma com pelo menos 40 px de alvo.
  for (const nome of ["Receitas", "Despensa", "Comprar", "Importar", "Ajustes"]) {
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
  // A receita sem nome da semeadura já foi batizada pela passada quando este arquivo roda, e sem um
  // cartão sem nome o campo de batizar nunca passa pela única rede do projeto contra estouro
  // horizontal e contra alvo de toque pequeno. Então a medida cria o seu, e devolve.
  const url = "https://instagram.com/reel/BBB222";
  await porTitulo(url, url);
  try {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    const faixa = (await page.locator(".faixa").boundingBox())!;
    expect(faixa.x).toBeGreaterThanOrEqual(0);
    expect(faixa.x + faixa.width).toBeLessThanOrEqual(321);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

    // O cartão sem nome: o campo e o OK cabem, e o alvo de toque é de verdade. Esta receita pode cair
    // num grupo recolhido, e medir uma caixa escondida mede zero — então os grupos abrem antes. Com
    // um CLIQUE, não mexendo no DOM: pôr `open` na marra antes da hidratação faz o React achar um
    // atributo que o render dele não produz, e isso aparece como erro de hidratação na passada de
    // console. O clique espera a página ficar interativa.
    for (const resumo of await page.locator("details:not([open]) > summary").all()) {
      await resumo.click();
    }
    const campo = page.getByLabel("Dar um nome à receita de instagram.com/reel/BBB222");
    const caixa = (await campo.boundingBox())!;
    expect(caixa.x + caixa.width).toBeLessThanOrEqual(321);
    expect(caixa.height).toBeGreaterThanOrEqual(40);
    const ok = (await page.getByRole("button", { name: "OK" }).first().boundingBox())!;
    expect(ok.x + ok.width).toBeLessThanOrEqual(321);
    expect(ok.height).toBeGreaterThanOrEqual(40);
  } finally {
    await porTitulo(url, "Salada de grão-de-bico");
  }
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
  // Dentro de uma secao: a despensa agora vem separada, e duas linhas de secoes diferentes
  // ficam uma embaixo da outra por desenho. O que o guia promete e a linha ao lado da linha.
  const itens = page.locator("main .secao").last().locator(".item");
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
  // "Falta 2 ou mais": com a no-list fora da conta, o cenario nao tem mais ninguem faltando 1 so.
  // O grupo nasce recolhido, entao o caminho da tela e abrir e so depois entrar na receita.
  const grupo = page.locator(".grupo", { hasText: "Falta 2 ou mais" });
  await grupo.getByRole("heading", { name: /Falta 2 ou mais/ }).click();
  await grupo.locator(".cartao a").first().click();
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

test("a escala tipográfica do guia está ligada: h1, h2 e abas têm tamanhos diferentes", async ({
  page,
}) => {
  const medir = (seletor: string) =>
    page.locator(seletor).first().evaluate((e) => {
      const s = getComputedStyle(e);
      return { tamanho: parseFloat(s.fontSize), familia: s.fontFamily, altura: s.lineHeight };
    });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const celular = await medir("main h1");
  expect(celular.tamanho).toBeCloseTo(28, 0); // --titulo-pagina-celular: 1.75rem
  expect(celular.familia).toMatch(/Gabarito/);
  expect(celular.altura).toBe("34px");

  const aba = await medir("nav a span");
  expect(aba.tamanho).toBeCloseTo(12, 0); // --texto-aba: 0.75rem
  expect(aba.familia).toMatch(/DM Sans/);

  await page.setViewportSize({ width: 1280, height: 900 });
  const computador = await medir("main h1");
  expect(computador.tamanho).toBeCloseTo(38, 0); // --titulo-pagina: 2.375rem
  expect(computador.familia).toMatch(/Gabarito/);

  // E a hierarquia existe: o título da página é maior que o da seção, que é maior que o corpo.
  const secao = await medir("main h2");
  const corpo = await medir("main .faixa p");
  expect(computador.tamanho).toBeGreaterThan(secao.tamanho);
  expect(secao.tamanho).toBeGreaterThan(corpo.tamanho);
});

test("busca e filtro de etiqueta viajam juntos, e dá pra buscar com o mouse", async ({ page }) => {
  await page.goto("/");
  const campo = page.getByLabel("Buscar pelo título");
  const pilula = page.locator(".pilula", { hasText: "janta" }).locator("input");

  // O caminho que perdia o que ela digitou: digitar, marcar e clicar em Filtrar.
  await campo.fill("macarrao");
  await pilula.check();
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page).toHaveURL(/q=macarrao/);
  await expect(page).toHaveURL(/etq=janta/);
  await expect(page.getByLabel("Buscar pelo título")).toHaveValue("macarrao");
  await expect(page.locator(".pilula", { hasText: "janta" }).locator("input")).toBeChecked();

  // E o contrário: marcar primeiro e enviar pela busca.
  await page.goto("/");
  await page.locator(".pilula", { hasText: "janta" }).locator("input").check();
  await page.getByLabel("Buscar pelo título").fill("macarrao");
  await page.getByRole("button", { name: "Buscar" }).click();
  await expect(page).toHaveURL(/q=macarrao/);
  await expect(page).toHaveURL(/etq=janta/);
});

test("a 320 px, nenhum rótulo de aba quebra e nenhum título vaza da faixa", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");

  // Abas: os cinco rótulos cabem numa linha só, e por isso a barra tem a altura prometida.
  const alturas = await page.locator("nav a").evaluateAll((as) =>
    as.map((a) => a.getBoundingClientRect().height),
  );
  expect(alturas).toHaveLength(5);
  for (const h of alturas) expect(h).toBeLessThanOrEqual(56);
  expect(Math.max(...alturas) - Math.min(...alturas)).toBeLessThan(2);

  // Título com palavra longa na faixa: quebra dentro da caixa. Com `overflow-x: hidden` no
  // body, o que passa da borda não é alcançável por rolagem nenhuma — some de vez.
  await esperarHidratar(page);
  const vaza = await page.locator("main h1").first().evaluate((h) => {
    const antes = h.textContent;
    h.textContent = "Macarraoaoalhoeoleocombrocolisepimentacalabresa";
    const medida = h.scrollWidth - h.clientWidth;
    h.textContent = antes;  // devolve o texto: o que fica no DOM é o que o React espera achar
    return medida;
  });
  expect(vaza).toBeLessThanOrEqual(1);
});

test("no computador a faixa da receita não espreme o título em quatro colunas", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.locator(".cartao a").first().click();
  // `main .faixa` existe nas DUAS telas: sem esperar a URL, mede a faixa da home.
  await page.waitForURL(/\/receita\//);
  const faixa = page.locator("main .faixa");
  const titulo = (await faixa.locator("h1").boundingBox())!;
  const selo = (await faixa.locator(".selo").first().boundingBox())!;
  // O título ocupa a largura da faixa: o selo fica ABAIXO dele, não ao lado.
  const caixa = (await faixa.boundingBox())!;
  expect(titulo.width).toBeGreaterThan(caixa.width * 0.8);
  expect(selo.y).toBeGreaterThan(titulo.y + titulo.height - 1);
});

/**
 * Espera a hidratação terminar. Medida que MEXE no DOM precisa disto antes: escrever num nó que o
 * React ainda vai hidratar faz ele achar um texto que o render dele não produz, e isso vira
 * "Hydration failed" no console — foi o erro intermitente na home durante semanas.
 *
 * O sinal é o React ter encostado no nó: ao hidratar, ele pendura chaves `__react*` no elemento.
 * `.botao-tema` é componente de cliente e está em toda página, então serve de sentinela.
 */
async function esperarHidratar(page: Page) {
  await page.waitForFunction(() => {
    const b = document.querySelector(".botao-tema");
    return !!b && Object.keys(b).some((k) => k.startsWith("__react"));
  });
}

/** Contraste WCAG 2 entre duas cores `rgb(r, g, b)` computadas pelo navegador. */
function contrasteRgb(a: string, b: string): number {
  const luz = (cor: string) => {
    const [r, g, bl] = cor.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number);
    const c = [r, g, bl].map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [x, y] = [luz(a), luz(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test("no tema escuro o anel de foco continua visível dentro da faixa", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.locator(".cartao a").first().click();
  await page.waitForURL(/\/receita\//);

  for (const seletor of [".volta a", ".faixa .acao-texto"]) {
    const alvo = page.locator(seletor).first();
    await alvo.focus();
    const { anel, fundo } = await alvo.evaluate((e) => ({
      anel: getComputedStyle(e).outlineColor,
      fundo: getComputedStyle(e.closest(".faixa")!).backgroundColor,
    }));
    // 3:1 é o mínimo do 1.4.11 da WCAG para componente de interface.
    expect(contrasteRgb(anel, fundo), `anel de ${seletor}: ${anel} sobre ${fundo}`).toBeGreaterThan(
      3,
    );
  }

  // E o campo de busca da home, que marca o foco pela borda e não pelo outline.
  await page.goto("/");
  await page.getByLabel("Buscar pelo título").focus();
  const campo = await page.locator(".campo-busca").evaluate((e) => ({
    borda: getComputedStyle(e).borderTopColor,
    fundo: getComputedStyle(e.closest(".faixa")!).backgroundColor,
  }));
  expect(contrasteRgb(campo.borda, campo.fundo)).toBeGreaterThan(3);
});

test("o link que abre a receita é um alvo de toque de verdade", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  // O clique mais frequente do app. O guia exige 40 px para alvo de toque, e este era o único
  // controle da home que não cumpria: 24 px, a altura da linha de texto.
  const alturas = await page.locator(".titulo-cartao a").evaluateAll((as) =>
    as.map((a) => a.getBoundingClientRect().height),
  );
  expect(alturas.length).toBeGreaterThan(0);
  for (const h of alturas) expect(h).toBeGreaterThanOrEqual(40);
});

test("nenhum erro de console ou de hidratação nas telas novas", async () => {
  expect(problemas).toEqual([]);
});

test("sob o mouse, o texto do botão de linha não some no próprio hover", async ({ page }) => {
  // `button[type="submit"]:hover` pinta o fundo com --acao-hover e é mais específico que
  // `li button[type="submit"]`, que tinha posto a tinta em --texto-principal. Resultado: verde
  // escuro sobre verde escuro no tema claro, e branco sobre amarelo claro no escuro — o rótulo
  // sumia justamente enquanto ela mirava o botão.
  for (const tema of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: tema });
    await page.goto("/despensa");
    const botao = page.getByRole("button", { name: "Salvar" }).first();
    await botao.hover();
    const cores = await botao.evaluate((e) => ({
      tinta: getComputedStyle(e).color,
      fundo: getComputedStyle(e).backgroundColor,
    }));
    // 4.5:1 é o mínimo da WCAG 1.4.3 para texto — e o rótulo de um botão é texto.
    expect(
      contrasteRgb(cores.tinta, cores.fundo),
      `tema ${tema}: ${cores.tinta} sobre ${cores.fundo}`,
    ).toBeGreaterThanOrEqual(4.5);
  }
});

test("na linha da despensa, os três botões se distinguem antes de ler", async ({ page }) => {
  // Eram três retângulos idênticos lado a lado (Salvar, Renomear, Remover) e ela tinha de ler
  // cada um para saber qual era qual. Cada um ganhou ícone, e só o Remover muda de cor: cor é
  // para o que não dá para desfazer, e guardá-la só para isso é o que a faz querer dizer algo.
  await page.goto("/despensa");
  const linha = page.locator("li.item").first();

  for (const nome of [/^Salvar/, /^Renomear/, /^Remover/]) {
    const botao = linha.getByRole("button", { name: nome }).first();
    await expect(botao.locator("svg")).toHaveCount(1);
  }

  const salvar = linha.getByRole("button", { name: /^Salvar/ }).first();
  const remover = linha.getByRole("button", { name: /^Remover/ }).first();
  const cores = async (l: typeof salvar) =>
    l.evaluate((e) => ({ tinta: getComputedStyle(e).color, borda: getComputedStyle(e).borderTopColor }));
  const a = await cores(salvar);
  const b = await cores(remover);
  expect(b.tinta, "o Remover não veste a mesma tinta do Salvar").not.toBe(a.tinta);
  expect(b.borda, "nem a mesma borda").not.toBe(a.borda);
  // E a tinta do Remover continua legível sobre o fundo dele.
  const fundo = await remover.evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(contrasteRgb(b.tinta, fundo), `${b.tinta} sobre ${fundo}`).toBeGreaterThanOrEqual(4.5);
});

test("o formulário de criar receita não encolhe o campo para o tamanho do rótulo", async ({
  page,
}) => {
  // `label` nasce `inline-block`: sem o grid, o rótulo encolhe para o texto e o campo —
  // `width: 100%` DO RÓTULO — encolhe junto, virando uma caixinha de "Link (opcional)".
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto("/importar");
  const form = page.locator("form.criar-receita");
  const painel = page.locator("section.painel").filter({ hasText: "Ou crie uma receita do zero" });
  const largura = (await painel.boundingBox())!.width;
  for (const nome of [/Título da receita/, /Link \(opcional\)/]) {
    const campo = (await form.getByRole("textbox", { name: nome }).boundingBox())!;
    expect(campo.width).toBeGreaterThan(largura * 0.8);
  }
});
