import { test, expect } from "@playwright/test";
import { FALHADA_NA_FILA, idDaReceita, JA_RECEITA, NA_FILA, porFila, SERVICE, SUPABASE } from "./cenario";
import { criarVigia } from "./vigia";

/**
 * A passada de navegador. Os testes de integração (Vitest) cobrem as ações do
 * servidor contra Postgres de verdade; o que falta é o clique: hidratação,
 * foco, datalist, e o caminho de cancelar o diálogo de ingrediente.
 *
 * Pré-requisitos: stack local do Supabase de pé, `.env.test` gerado
 * (`npm run test:env`), usuário confirmado com o e-mail da allowlist, e
 * algumas receitas no banco.
 */


test.describe.configure({ mode: "serial" });

/** Garante uma linha falhada na fila (a passada anterior pode tê-la retentado). */
async function garantirFalhada() {
  const url = FALHADA_NA_FILA;
  await fetch(`${SUPABASE}/rest/v1/import_queue?url=eq.${encodeURIComponent(url)}`, {
    method: "DELETE",
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
  });
  await fetch(`${SUPABASE}/rest/v1/import_queue`, {
    method: "POST",
    headers: {
      apikey: SERVICE,
      Authorization: `Bearer ${SERVICE}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      url,
      source: "instagram",
      status: "failed",
      error: "yt-dlp: vídeo privado ou removido",
    }),
  });
}

/** Apaga um ingrediente pelo nome, para a passada poder rodar de novo. */
async function apagarIngrediente(nome: string) {
  if (!SERVICE) return;
  await fetch(`${SUPABASE}/rest/v1/ingredients?canonical_name=eq.${encodeURIComponent(nome)}`, {
    method: "DELETE",
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
  });
}

const { vigiar, problemas } = criarVigia();

test.beforeAll(async () => {
  await apagarIngrediente("azeitona");
  // Os nomes que a passada CRIA renomeando: sem isto, uma passada interrompida no meio deixa
  // "azeitona preta" no banco e a seguinte funde em vez de renomear.
  await apagarIngrediente("azeitona preta");
  await apagarIngrediente("arroz branco");
});

test("home: as três faixas, busca e filtro por etiqueta", async ({ page }) => {
  vigiar(page);
  await page.goto("/");

  await expect(page.getByRole("heading", { name: /dá pra fazer agora/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /falta 1 coisa/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /falta 2 ou mais/i })).toBeVisible();

  // Uma receita cujos ingredientes estão todos na despensa ou nos básicos.
  await expect(page.getByRole("link", { name: /Omelete de queijo/ })).toBeVisible();

  // O cartão de quem só dá pra fazer por uma TROCA diz quantas são. Sem isto, "Você tem tudo"
  // em verde é a única coisa na tela, e ela escolhe a receita achando que tem o nome exato de
  // tudo — o preço que o desenho aceitou pagar, com esta linha como o troco.
  const arroz = page.locator("li.cartao").filter({ hasText: "Arroz de forno com queijo" });
  await expect(arroz).toContainText("1 troca de tipo");

  // E o cartão de quem só "tem tudo" porque o buraco está na no-list diz isso na própria frase:
  // ela não tem bacon, e "Você tem tudo" seco faria a lista de compras e a home se contradizerem.
  const carbonara = page.locator("li.cartao").filter({ hasText: "Carbonara de bacon" });
  await expect(carbonara).toContainText("contém bacon");
  await expect(carbonara).toContainText("Você tem tudo que usa");
  await expect(carbonara.getByText("Você tem tudo", { exact: true })).toHaveCount(0);

  await page.getByPlaceholder("Buscar pelo título").fill("omelete");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/q=omelete/);
  await expect(page.getByRole("link", { name: /Omelete de queijo/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Macarrão ao alho/ })).toHaveCount(0);

  // Busca sem acento tem de achar o mesmo: a normalização é o risco nº 1 da spec.
  await page.goto("/?q=macarrao");
  await expect(page.getByRole("link", { name: /Macarrão ao alho/ })).toBeVisible();

  await page.goto("/");
  // A etiqueta nova do catálogo: ela pediu "sobremesa" junto com as seções.
  await expect(page.getByRole("checkbox", { name: "sobremesa" })).toBeVisible();
  await page.getByRole("checkbox", { name: "café da manhã" }).check();
  await page.getByRole("button", { name: /filtrar|aplicar|buscar/i }).first().click();
  await expect(page.getByRole("link", { name: /Omelete de queijo/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Salada de grão-de-bico/ })).toHaveCount(0);
});

test("despensa: autofoco, datalist, adicionar, cancelar o diálogo, remover", async ({ page }) => {
  vigiar(page);
  await page.goto("/despensa");

  const campo = page.getByLabel("Ingrediente");

  // O campo recebe o foco na montagem (adicionar vários seguidos é o uso real).
  await expect(campo).toBeFocused();

  // O datalist do autocomplete está no DOM, com os nomes do banco.
  const opcoes = page.locator("datalist option");
  expect(await opcoes.count()).toBeGreaterThan(5);
  await expect(page.locator('datalist option[value="cebola"]')).toHaveCount(1);

  // Exato sem acento: "manjericao" tem de cair em "manjericão", sem perguntar nada.
  await campo.fill("manjericao");
  await page.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByText("manjericão", { exact: false }).first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Você quis dizer?" })).toHaveCount(0);
  // Campo limpo e com o foco de volta, para o próximo item.
  await expect(campo).toHaveValue("");
  await expect(campo).toBeFocused();

  // Só parecido: "azeitona" x "azeite" fica acima do piso de similaridade.
  await campo.fill("azeitona");
  await page.getByRole("button", { name: "Adicionar" }).click();
  const dialogo = page.getByRole("group", { name: "Você quis dizer?" });
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByRole("button", { name: /Sim, é azeite/ })).toBeVisible();
  await expect(dialogo.getByRole("button", { name: /Não, criar/ })).toBeVisible();

  // Cancelar: some o diálogo, o texto digitado continua lá, o foco volta.
  await dialogo.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(campo).toHaveValue("azeitona");
  await expect(campo).toBeFocused();
  // E nada foi gravado pelo caminho do cancelar.
  await expect(page.getByRole("button", { name: "Remover azeitona" })).toHaveCount(0);

  // De novo, agora criando mesmo.
  await page.getByRole("button", { name: "Adicionar" }).click();
  await expect(dialogo).toBeVisible();
  await dialogo.getByRole("button", { name: /Não, criar/ }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remover azeitona" })).toBeVisible();

  // A anotação de quantidade é editável na própria linha, sem redigitar o nome. `macarrão` entra
  // no cenário com quantity null, e `semear()` reaplica a despensa com merge-duplicates a cada
  // passada — então o valor escrito aqui não atrapalha a passada seguinte.
  const anotacao = page.getByLabel("Quantidade de macarrão", { exact: true });
  await anotacao.fill("1 pacote");
  await page.locator("li").filter({ has: anotacao }).getByRole("button", { name: "Salvar" }).click();
  await page.reload();
  await expect(page.getByLabel("Quantidade de macarrão", { exact: true })).toHaveValue("1 pacote");

  // Renomear vale em todo o app, e a tela diz o que aconteceu.
  const nome = page.getByLabel("Novo nome de azeitona", { exact: true });
  await nome.fill("azeitona preta");
  await page.locator("li").filter({ has: nome }).getByRole("button", { name: "Renomear" }).click();
  // Escopado em <main>: o indicador de dev do Next 16 e ele proprio um `role="status"`
  // (`<span role="status" data-indicator-status>Rendering...</span>`), e vive fora do <main>. Sem o
  // escopo, `getByRole("status")` acha dois e o modo estrito derruba o caso — medido aqui.
  await expect(page.locator("main").getByRole("status")).toContainText("azeitona preta");
  await expect(page.getByRole("button", { name: "Remover azeitona preta" })).toBeVisible();

  // E de volta, para a passada poder rodar de novo.
  await page.getByLabel("Novo nome de azeitona preta", { exact: true }).fill("azeitona");
  await page.locator("li").filter({ has: page.getByLabel("Novo nome de azeitona preta", { exact: true }) })
    .getByRole("button", { name: "Renomear" }).click();
  await expect(page.getByRole("button", { name: "Remover azeitona" })).toBeVisible();

  // Remover tira da lista.
  await page.getByRole("button", { name: "Remover azeitona" }).click();
  await expect(page.getByRole("button", { name: "Remover azeitona" })).toHaveCount(0);
  await page.getByRole("button", { name: "Remover manjericão" }).click();
  await expect(page.getByRole("button", { name: "Remover manjericão" })).toHaveCount(0);
});

test("ajustes: básicos presumidos e no-list", async ({ page }) => {
  vigiar(page);
  await page.goto("/ajustes");

  // As duas seções têm campo e botão com nomes próprios (leitor de tela não vê o título),
  // então cada um é achado na página inteira, sem escopo.
  await expect(page.getByLabel("Ingrediente presumido")).toHaveCount(1);
  await expect(page.getByLabel("Ingrediente da no-list")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Presumir" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Adicionar à no-list" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Adicionar", exact: true })).toHaveCount(0);

  const basicos = page.locator("section").filter({ hasText: "Básicos presumidos" });
  const noList = page.locator("section").filter({ hasText: "No-list" });

  await expect(basicos.getByRole("heading", { name: /Básicos presumidos/ })).toBeVisible();
  await expect(noList.getByRole("heading", { name: /No-list/ })).toBeVisible();
  await expect(noList.getByRole("button", { name: "Remover bacon" })).toBeVisible();

  // Tirar um básico e devolver: a tela tem de refletir as duas vezes.
  // O teste parte de qualquer estado (ele mexe no banco de verdade).
  const remover = basicos.getByRole("button", { name: "Remover orégano" });
  const campo = basicos.getByLabel("Ingrediente presumido");
  if ((await remover.count()) === 0) {
    await campo.fill("oregano");
    await basicos.getByRole("button", { name: "Presumir" }).click();
    await expect(remover).toBeVisible();
  }

  await remover.click();
  await expect(remover).toHaveCount(0);

  // Sem acento continua caindo no mesmo ingrediente, sem perguntar nada.
  await campo.fill("oregano");
  await basicos.getByRole("button", { name: "Presumir" }).click();
  await expect(basicos.getByRole("group", { name: "Você quis dizer?" })).toHaveCount(0);
  await expect(remover).toBeVisible();

  // Os pares que o app propõe: confirmar um vale em todo o app.
  const secao = page.locator("section").filter({
    has: page.getByRole("heading", { name: "O que resolve o quê", level: 2 }) });
  await expect(secao).toBeVisible();

  // O caminho que ela usa: o cartão que o app propõe, e o botão Resolve. Vem antes do formulário
  // à mão de propósito — é o clique que a tela oferece primeiro.
  const cartao = secao.locator("li.proposta").filter({ hasText: "queijo mussarela" }).first();
  await expect(cartao).toContainText("na sua cozinha, uma resolve a outra?");
  // Ela fica NESTA seção depois de clicar. A seção dos pares é a última da página: cada confirmação
  // devolvia a tela ao topo — por causa da navegação e do seletor lá em cima pedindo o foco ao
  // nascer — e ela tinha de rolar de volta a cada par.
  await cartao.scrollIntoViewIfNeeded();
  const rolagemAntes = await page.evaluate(() => window.scrollY);
  expect(rolagemAntes).toBeGreaterThan(100);
  await cartao.getByRole("button", { name: /^Resolve:/ }).click();
  await expect(page.locator("main").getByRole("status")).toContainText("queijo mussarela");
  const desfazer = secao.getByRole("button", { name: /^Desfazer queijo mussarela resolve/ });
  await expect(desfazer).toBeVisible();
  // E a tela não voltou ao topo: o que ela estava lendo continua à vista.
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await desfazer.click();
  await expect(desfazer).toHaveCount(0);

  await secao.getByLabel("Ingrediente", { exact: true }).fill("queijo mussarela");
  await secao.getByLabel("Resolve quando a receita pede", { exact: true }).fill("queijo");
  await secao.getByRole("button", { name: "Ligar" }).click();
  await expect(page.locator("main").getByRole("status")).toContainText("queijo");
  await expect(secao.getByRole("button", { name: "Desfazer queijo mussarela resolve queijo" }))
    .toBeVisible();

  // E desfazer volta ao estado anterior, para a passada rodar de novo.
  await secao.getByRole("button", { name: "Desfazer queijo mussarela resolve queijo" }).click();
  await expect(secao.getByRole("button", { name: "Desfazer queijo mussarela resolve queijo" }))
    .toHaveCount(0);
});

// ANTES do teste da receita com etiqueta, de propósito: é lá que ela batiza a receita sem nome pelo
// cartão da home, e depois disso não existe mais receita sem nome na passada. A passada é uma
// história em ordem, e esta cena vem antes daquela.
test("receita sem título: a faixa diz Sem título, e salvar o preparo não exige batizar", async ({ page }) => {
  // Direto pela URL, e não pelo cartão da home: este teste é da TELA DA RECEITA, e amarrá-lo ao
  // texto do cartão o faria quebrar por motivo alheio.
  await page.goto(`/receita/${await idDaReceita("https://vm.tiktok.com/ZMabcdef/")}`);

  await expect(page.getByRole("heading", { name: "Sem título", level: 1 })).toBeVisible();
  // O campo nasce VAZIO: hoje ele nasce com o link dentro, e ela tem de apagar antes de escrever.
  await expect(page.getByLabel("Título", { exact: true })).toHaveValue("");

  // A armadilha: `editarReceita` recusa título em branco. Salvar o preparo sem batizar tem de
  // gravar o preparo e deixar o título quieto, em vez de recusar o formulário inteiro.
  const preparo = page.getByLabel("Modo de preparo", { exact: true });
  await preparo.fill("Bater tudo e assar.");
  // O preenchimento tem de ter PEGADO antes do clique: em modo de desenvolvimento esta é a primeira
  // compilação de /receita/[id] na passada, e um fill feito antes da hidratação some quando o React
  // assume o formulário.
  await expect(preparo).toHaveValue("Bater tudo e assar.", { timeout: 20_000 });
  await page.getByRole("button", { name: "Salvar a receita" }).click();
  await expect(page.getByText("O título não pode ficar em branco")).toHaveCount(0);
  // Em modo de desenvolvimento esta é a primeira gravação em /receita/[id] da passada, e compilar a
  // server action leva mais do que os 5 s de uma asserção — o mesmo motivo do `waitForURL` no teste
  // seguinte. Provado em 30/12/2026: com o teste sozinho o banco mostra o preparo gravado e o título
  // intacto; o que falta é tempo, não gravação.
  await expect(page.getByLabel("Modo de preparo", { exact: true }))
    .toHaveValue("Bater tudo e assar.", { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Sem título", level: 1 })).toBeVisible();
});

test("receita: etiqueta, correção manual e transcrição colada", async ({ page }) => {
  vigiar(page);
  // Chega pela home, como ela chegaria. (Depois de uma transcrição colada a
  // receita sai do ranking; a seção "Precisam de você" é o que a mantém alcançável.)
  await page.goto("/");
  await page.getByRole("link", { name: "Arroz de forno com queijo" }).click();
  await expect(page.getByRole("heading", { name: "Arroz de forno com queijo", level: 1 })).toBeVisible();
  // A prova de origem tem de parecer link (o reset de CSS do template apagava o sublinhado).
  await expect(page.getByRole("link", { name: "Ver vídeo original" })).toHaveCSS("text-decoration-line", "underline");

  // O terceiro estado, ANTES de qualquer mutação desta passada: a receita pede `queijo parmesão`,
  // a despensa tem `queijo`, e o par semeado diz que um resolve o outro. A linha do ingrediente
  // tem de dizer QUAL item cobre — "Você tem" sozinho não responde o que ela vai pegar.
  const linhaParmesao = page.locator("li").filter({
    has: page.getByLabel("Texto de queijo parmesão", { exact: true }) });
  // O selo é o TERCEIRO estado, e não o mesmo "Você tem" verde do que ela tem pelo nome exato:
  // ela não tem queijo parmesão, tem queijo. Dizer "Você tem" ali é exagerar sobre a cozinha dela.
  await expect(linhaParmesao.locator(".selo")).toHaveText("Você tem queijo no lugar");
  await expect(linhaParmesao.getByText("Falta em casa")).toHaveCount(0);
  await expect(linhaParmesao.getByText("Você tem", { exact: true })).toHaveCount(0);

  // Ligar uma etiqueta à mão: o botão vira aria-pressed — E o que ela estava escrevendo continua
  // escrito. As etiquetas ficam logo abaixo do formulário de Título e Modo de preparo; enquanto
  // cada clique de etiqueta era uma navegação, os dois campos voltavam ao que estava gravado e o
  // texto ainda não salvo sumia.
  const preparoAntes = page.getByLabel("Modo de preparo", { exact: true });
  await expect(preparoAntes).toBeVisible();
  await preparoAntes.fill("Escrevendo isto antes de etiquetar.");
  await expect(preparoAntes).toHaveValue("Escrevendo isto antes de etiquetar.");
  const etiqueta = page.getByRole("button", { name: "janta" });
  const antes = await etiqueta.getAttribute("aria-pressed");
  await etiqueta.click();
  await expect(page.getByRole("button", { name: "janta" })).toHaveAttribute(
    "aria-pressed",
    antes === "true" ? "false" : "true",
  );
  // DEPOIS de a etiqueta ter virado, não antes: conferir cedo demais passa olhando o DOM velho.
  await expect(preparoAntes).toHaveValue("Escrevendo isto antes de etiquetar.");

  // Correção manual do texto de um ingrediente, e persiste depois do reload.
  // O nome acessível é sempre o do ingrediente, antes e depois de salvar.
  const campoQueijo = page.getByLabel("Texto de queijo", { exact: true });
  const valor = `200 g de queijo meia cura (${Date.now()})`;
  await campoQueijo.fill(valor);
  // Cada ingrediente é um formulário próprio: o Salvar tem de ser o da linha dele.
  await page.locator("li").filter({ has: campoQueijo }).getByRole("button", { name: "Salvar" }).click();
  // Duas afirmações diferentes, e as duas importam: esta diz que o redirect da action já volta com
  // o valor novo (sem ela, um `reload` disparado antes da resposta mediria o nada), e a de baixo
  // diz que o valor sobreviveu ao recarregar.
  await expect(campoQueijo).toHaveValue(valor);
  await page.reload();
  await expect(page.getByLabel("Texto de queijo", { exact: true })).toHaveValue(valor);

  // Salvar sem ter mexido em nada não pode gravar o nome canônico como se
  // fosse o texto da fonte (a regra que mais importa no projeto).
  const campoArroz = page.getByLabel("Texto de arroz", { exact: true });
  const antesArroz = await campoArroz.inputValue();
  await page.locator("li").filter({ has: campoArroz }).getByRole("button", { name: "Salvar" }).click();
  await page.reload();
  await expect(page.getByLabel("Texto de arroz", { exact: true })).toHaveValue(antesArroz);

  // O bloco de edição do texto da receita: um Salvar para os três campos. Vem ANTES de colar a
  // transcrição de propósito — depois de colar a receita fica `pending` e o bloco passa a exibir
  // o aviso de "ainda vai ser lida pelo worker", que é outro caso.
  // Esperar a hidratacao ANTES de preencher. Sem isto o `fill` do primeiro campo chega antes de o
  // React hidratar e a hidratacao o devolve ao valor inicial: na medicao, `servings` (preenchido
  // depois) era salvo e `instructions` (preenchido antes) voltava null — o banco mostrou
  // exatamente isso, com a receita ja carimbada.
  await page.waitForLoadState("networkidle");
  // Dois passos em duas linhas: o preparo so prova que virou lista se tiver mais de um passo.
  const passo1 = `Mistura e leva ao forno (${Date.now()}).`;
  const passo2 = "Espera esfriar antes de cortar.";
  const marca = `${passo1}\n${passo2}`;
  const preparo = page.getByLabel("Modo de preparo", { exact: true });
  await preparo.fill(marca);
  // E conferir que pegou, antes de enviar: o formulario so vale o que esta no DOM no submit.
  await expect(preparo).toHaveValue(marca);
  // "Porções" saiu do formulário: era uma caixa sem rótulo visível, acima do botão de salvar, que
  // não aparecia em tela nenhuma depois de preenchida (30/12/2026).
  await expect(page.getByLabel("Porções", { exact: true })).toHaveCount(0);
  // A receita nasce `incomplete` (tem ingredientes e nao tem preparo), entao o selo esta na tela.
  await expect(page.getByText("faltam quantidades")).toBeVisible();
  await page.getByRole("button", { name: "Salvar a receita" }).click();
  // Esperar o SELO SUMIR, e nao a rede assentar: `waitForLoadState("networkidle")` resolve antes
  // de o POST sequer sair, e o reload passa na frente da escrita — medido, com o dado chegando ao
  // banco depois de a pagina ja ter renderizado vazia. O selo sumir so acontece depois de a acao
  // ter gravado e recalculado, entao a espera e tambem a prova de que o recalculo funciona.
  await expect(page.getByText("faltam quantidades")).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Modo de preparo", { exact: true })).toHaveValue(marca);
  await expect(page.getByLabel("Título", { exact: true })).toHaveValue("Arroz de forno com queijo");
  // E os dois que ficaram têm rótulo VISÍVEL, não só para o leitor de tela: era a falta deles que
  // fazia o formulário parecer três caixas sem explicação.
  await expect(page.locator('form label[for="titulo-da-receita"]')).toBeVisible();
  await expect(page.locator('form label[for="modo-de-preparo"]')).toBeVisible();
  // E o que ela le na cozinha: uma linha por passo virou um item numerado por passo. O textarea
  // acima ja provou que o TEXTO voltou; isto prova que a TELA o quebrou.
  const modoDePreparo = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Modo de preparo", level: 2 }),
  });
  await expect(modoDePreparo.getByRole("listitem")).toHaveText([passo1, passo2]);

  // Renomear o ingrediente a partir da receita, e de volta (a passada roda de novo).
  const nomeArroz = page.getByLabel("Novo nome de arroz", { exact: true });
  await nomeArroz.fill("arroz branco");
  await page.locator("li").filter({ has: nomeArroz }).getByRole("button", { name: "Renomear" }).click();
  // Escopado em <main> pelo mesmo motivo da despensa: o indicador de dev do Next e um role=status.
  await expect(page.locator("main").getByRole("status")).toContainText("arroz branco");
  await expect(page.getByLabel("Texto de arroz branco", { exact: true })).toBeVisible();

  await page.getByLabel("Novo nome de arroz branco", { exact: true }).fill("arroz");
  await page.locator("li").filter({ has: page.getByLabel("Novo nome de arroz branco", { exact: true }) })
    .getByRole("button", { name: "Renomear" }).click();
  await expect(page.getByLabel("Texto de arroz", { exact: true })).toBeVisible();

  // Colar transcrição: vai para a fila do worker, não vira receita na hora.
  await page.getByLabel("Transcrição").fill("bate o ovo, mistura com o arroz, leva ao forno");
  await page.getByRole("button", { name: "Enviar transcrição" }).click();
  // O texto de ajuda da própria seção já diz "fila"; só o aviso de status prova que gravou.
  await expect(page.locator('p[role="status"]')).toContainText("Na fila de extração");

  // Agora ela está pending e fora do ranking: tem de continuar alcançável pela home,
  // na seção "Precisam de você", assim como a receita cujo download falhou.
  await page.goto("/");
  const precisam = page.locator("section").filter({ has: page.getByRole("heading", { name: /precisam de você/i }) });
  await expect(precisam).toBeVisible();
  // A receita sem nome: "Sem título" como link, o endereço como apoio, e UM link por cartão.
  await expect(precisam.getByRole("link", { name: "Sem título" })).toBeVisible();
  await expect(precisam.getByText("vm.tiktok.com/ZMabcdef")).toBeVisible();
  await expect(precisam.getByRole("link", { name: "https://vm.tiktok.com/ZMabcdef/" })).toHaveCount(0);

  // E ela batiza dali mesmo: o nome entra no lugar do endereço — e ela continua ONDE ESTAVA. Batizar
  // é o fluxo de quem tem várias receitas sem nome: voltar para a home crua desmarca o filtro e joga
  // a rolagem no topo a cada nome dado.
  await page.goto("/?etq=janta");
  const comFiltro = page.locator("section").filter({ has: page.getByRole("heading", { name: /precisam de você/i }) });
  await comFiltro.getByLabel("Dar um nome à receita de vm.tiktok.com/ZMabcdef").fill("Brigadeiro de colher");
  await comFiltro.getByRole("button", { name: "OK" }).first().click();
  await expect(page).toHaveURL(/etq=janta/);
  await page.goto("/");
  const precisamDepois = page.locator("section").filter({ has: page.getByRole("heading", { name: /precisam de você/i }) });
  await expect(precisamDepois.getByRole("link", { name: "Brigadeiro de colher" })).toBeVisible();
  await expect(precisamDepois.getByText("vm.tiktok.com/ZMabcdef")).toHaveCount(0);
  await precisam.getByRole("link", { name: "Arroz de forno com queijo" }).click();
  await expect(page.getByRole("heading", { name: "Arroz de forno com queijo", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver vídeo original" })).toBeVisible();
});

test("importar: colar links, repetidos, ignorados e retentar", async ({ page }) => {
  vigiar(page);
  await garantirFalhada();
  await page.goto("/importar");

  await expect(page.getByRole("heading", { name: "Pendentes", exact: false })).toBeVisible();
  // Este teste descreve a tela com o worker parado. Com ele ligado, o alerta abaixo some de
  // propósito (dizer "precisa rodar" com ele rodando seria mentira), e o teste falharia por um
  // motivo que não é o que ele nomeia. Então ele garante a própria pré-condição.
  test.skip(
    (await page.getByText("Está rodando.").count()) > 0,
    "o serviço está ligado; este teste descreve a tela com ele parado",
  );
  await expect(page.locator('p[role="alert"]').first()).toContainText(/worker precisa rodar/);

  const id = Date.now();
  const novo = `https://tiktok.com/@cozinha/video/${id}`; // forma canônica, a que a tela mostra
  await page.getByPlaceholder(/Cole aqui os links/).fill(
    [
      `https://www.tiktok.com/@cozinha/video/${id}/?is_from_webapp=1`, // variante: vira o `novo`
      NA_FILA.replace("https://", "https://www.") + "/", // já está na fila, em outra grafia
      JA_RECEITA.replace("https://", "http://www."), // já virou receita, em outra grafia
      "não é link nenhum",
      "https://tiktok.com.malicioso.test/@x/video/1", // host parecido
    ].join("\n"),
  );
  await page.getByRole("button", { name: "Enfileirar" }).click();

  await expect(page.locator('p[role="status"]')).toContainText("1 enfileirado");
  await expect(page.locator('p[role="status"]')).toContainText("2 repetidos");
  await expect(page.locator('p[role="status"]')).toContainText("2 ignorados");
  await expect(page.getByText("Ignorado: não é link nenhum")).toBeVisible();
  await expect(page.getByText(/Ignorado: https:\/\/tiktok\.com\.malicioso/)).toBeVisible();
  await expect(page.getByText(novo)).toBeVisible();

  // Colar de novo a mesma coisa não duplica.
  await page.getByPlaceholder(/Cole aqui os links/).fill(`${novo}/`);
  await page.getByRole("button", { name: "Enfileirar" }).click();
  await expect(page.locator('p[role="status"]')).toContainText("0 enfileirados");
  await expect(page.locator('p[role="status"]')).toContainText("1 repetido");
  expect(await page.getByText(novo).count()).toBe(1);

  // Retentar devolve a linha que falhou para pendente.
  await expect(page.getByRole("heading", { name: /Falharam/ })).toBeVisible();
  await page.getByRole("button", { name: "Tentar de novo" }).first().click();
  await expect(page.getByRole("heading", { name: /Falharam/ })).toHaveCount(0);
});

test("importar: o painel do worker diz o estado e oferece a ação certa", async ({ page }) => {
  vigiar(page);
  await page.goto("/importar");

  const painel = page.locator("section", { has: page.getByRole("heading", { name: "O worker" }) });
  await expect(painel).toBeVisible();

  // Os quatro estados são excludentes, e exatamente um aparece. Qual deles depende do systemd
  // desta máquina, então o teste não fixa um: fixa a coerência entre o texto e o botão.
  const textos = [
    { diz: /Está rodando\./, botao: "Desligar" },
    { diz: /Está parado\./, botao: "Ligar" },
    { diz: /tentou subir e morreu/, botao: "Tentar ligar de novo" },
    { diz: /ainda não foi instalado/, botao: null },
    { diz: /Não dá para saber nem controlar daqui/, botao: null },
  ];
  const presentes = [];
  for (const t of textos) if (await painel.getByText(t.diz).count()) presentes.push(t);
  expect(presentes).toHaveLength(1);
  if (presentes[0].botao) {
    await expect(painel.getByRole("button", { name: presentes[0].botao })).toBeVisible();
  } else {
    // nao-instalado e indisponivel não oferecem ação nenhuma: não há o que clicar que ajude.
    await expect(painel.getByRole("button")).toHaveCount(0);
  }

  // As contagens aparecem separadas, nunca como fração: a tabela guarda tudo que já passou pela
  // fila, então "6 de 94" seria verdade sobre a tabela e mentira sobre o lote de hoje.
  await expect(painel.getByText(/Já concluídos: \d+\. Esperando: \d+\./)).toBeVisible();
  await expect(painel.getByText(/\d+\s*\/\s*\d+/)).toHaveCount(0);

  // Nem clicar em Ligar nem clicar em Desligar entra aqui: ligar de verdade começa a importar os
  // links reais que estiverem na fila desta máquina. O caminho de escrita é exercitado contra o
  // systemd real pelos testes do módulo.
});

test("importar: worker rodado à mão não deixa a tela se contradizer", async ({ page }) => {
  vigiar(page);
  // Achado da revisão final (I5): o systemd não sabe de um worker rodado à mão no terminal, então
  // a tela dizia "Está parado." e "Processando agora: 1" lado a lado. O conserto não podia ser
  // palpite sobre PID — é dedução do que o banco já diz.
  const url = "https://instagram.com/p/ProcessandoAgora";
  const cab = {
    apikey: SERVICE,
    Authorization: `Bearer ${SERVICE}`,
    "Content-Type": "application/json",
    Prefer: "return=minimal",
  };
  const apagar = () =>
    fetch(`${SUPABASE}/rest/v1/import_queue?url=eq.${encodeURIComponent(url)}`, {
      method: "DELETE",
      headers: cab,
    });
  await apagar();
  await fetch(`${SUPABASE}/rest/v1/import_queue`, {
    method: "POST",
    headers: cab,
    body: JSON.stringify({ url, source: "instagram", status: "processing" }),
  });
  try {
    await page.goto("/importar");
    const painel = page.locator("section", { has: page.getByRole("heading", { name: "O worker" }) });
    test.skip(
      (await painel.getByText("Está rodando.").count()) > 0,
      "o serviço está ligado; este teste descreve o worker avulso, com o serviço parado",
    );
    await expect(painel.getByText(/provavelmente há um worker rodado à mão/)).toBeVisible();
    // E o alerta que manda ligar o worker tem de sumir: ele ESTÁ rodando, só que fora do systemd.
    await expect(page.getByText(/worker precisa rodar no seu computador/)).toHaveCount(0);
  } finally {
    await apagar();
  }
});


/**
 * A compra: as seções da despensa, a tela que diz o que comprar, e o par feito da linha do
 * faltante. Tudo isto nasceu do mesmo pedido dela, em 29/12/2026 — o porquê é a compra, e é por
 * isso que a seção mora no ingrediente e não na linha da despensa.
 */
test("despensa: separada por seção, e dá para tirar e repor a seção", async ({ page }) => {
  vigiar(page);
  await page.goto("/despensa");

  // O titulo da secao traz o nome como ela o cadastrou, em minuscula, mais a propria contagem.
  await expect(page.getByRole("heading", { name: /^geladeira \d+$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Sem seção \d+$/ })).toBeVisible();
  // O total continua: é o único número que responde "quanto eu tenho em casa".
  await expect(page.getByRole("heading", { name: /Em casa agora/ })).toBeVisible();

  const seletor = page.getByLabel("Seção de ovo");
  await expect(seletor).toHaveValue(/.+/);
  const geladeira = await seletor.inputValue();

  // Tirar a seção: a opção vazia grava `null`, e o ovo cai em "Sem seção".
  await seletor.selectOption("");
  await page.getByRole("listitem").filter({ hasText: "ovo" }).first()
    .getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByLabel("Seção de ovo")).toHaveValue("");

  // E repor, que é o caminho que ela usa de verdade.
  await page.getByLabel("Seção de ovo").selectOption(geladeira);
  await page.getByRole("listitem").filter({ hasText: "ovo" }).first()
    .getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByLabel("Seção de ovo")).toHaveValue(geladeira);
});

test("comprar: a ordem, o comprei, e guardar em uma seção", async ({ page }) => {
  vigiar(page);
  await page.goto("/comprar");

  // A primeira receita da tela é a que falta menos: a ordem vem do banco, não da tela.
  const titulos = await page.getByRole("heading", { level: 2 }).allInnerTexts();
  expect(titulos.length).toBeGreaterThan(0);
  const faltas = titulos.map((t) => Number(t.match(/falta[m]? (\d+)/)?.[1] ?? 0));
  expect([...faltas]).toEqual([...faltas].sort((a, b) => a - b));

  // Categorizar no meio da compra: quem não tem seção mostra o seletor ali mesmo.
  await page.getByLabel("Seção de curry em pó").selectOption({ label: "armário" });
  await page.getByRole("listitem").filter({ hasText: "curry em pó" }).first()
    .getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "curry em pó" }).first())
    .toContainText("armário");

  // "Comprei" põe na despensa e tira da lista.
  await page.getByRole("button", { name: "Comprei curry em pó" }).click();
  await expect(page.getByRole("button", { name: "Comprei curry em pó" })).toHaveCount(0);
  await page.goto("/despensa");
  await expect(page.getByText("curry em pó", { exact: false }).first()).toBeVisible();

  // Desfaz, para a passada seguinte achar o cenário como o encontrou.
  const ings = await (await fetch(
    `${SUPABASE}/rest/v1/ingredients?select=id&canonical_name=eq.${encodeURIComponent("curry em pó")}`,
    { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } },
  )).json();
  await fetch(`${SUPABASE}/rest/v1/pantry?ingredient_id=eq.${ings[0].id}`, {
    method: "DELETE",
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
  });
});

/** Mexe no título de uma receita direto no banco, e devolve como estava. */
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

// A terceira tela que mostra título de receita. Aqui ela não batiza — o campo vive na home e na
// receita —, mas o endereço aparece: sem ele, duas seções "Sem título" na lista de compras são
// indistinguíveis. A receita sem nome da semeadura não tem ingrediente nenhum e por isso nunca cai
// nesta tela, então o teste deixa uma receita COM faltante sem nome por um instante e devolve.
test("comprar: a receita sem nome diz Sem título, com o endereço embaixo", async ({ page }) => {
  vigiar(page);
  const url = "https://instagram.com/reel/BBB222";
  await porTitulo(url, url);
  try {
    await page.goto("/comprar");
    await expect(page.getByRole("link", { name: "Sem título" })).toBeVisible();
    await expect(page.getByText("instagram.com/reel/BBB222")).toBeVisible();
    await expect(page.getByRole("link", { name: url })).toHaveCount(0);
    // Um link por seção, o do título: o endereço é apoio.
    await expect(page.getByRole("link", { name: "instagram.com/reel/BBB222" })).toHaveCount(0);
  } finally {
    await porTitulo(url, "Salada de grão-de-bico");
  }
});

test("receita: a linha do faltante aceita 'tenho parecido', e a da no-list se explica", async ({ page }) => {
  vigiar(page);
  await page.goto("/");
  // "Falta 2 ou mais" nasce recolhido: o caminho da tela e abrir o grupo e so depois entrar.
  await page.getByRole("heading", { name: /Falta 2 ou mais/ }).click();
  await page.getByRole("link", { name: /Salada de grão-de-bico/ }).click();
  // Em modo de desenvolvimento esta e a primeira visita a /receita/[id] da passada, e compilar a
  // rota leva mais do que os 5 s de uma asserção: espera a navegacao em vez de esperar o texto.
  await page.waitForURL(/\/receita\//);

  // A linha da receita nao traz o nome como texto: desde o "tudo editavel" ele mora no campo. O
  // rotulo do campo e o unico jeito honesto de achar a linha de um ingrediente aqui.
  const linha = page.locator("li.ingrediente")
    .filter({ has: page.getByLabel("Texto de grão-de-bico") });
  await expect(linha).toContainText("Falta em casa");
  await page.getByLabel("O que resolve grão-de-bico").selectOption("arroz");
  await linha.getByRole("button", { name: "Tenho parecido" }).click();

  // `p[role="status"]`, e não o papel solto: em desenvolvimento o indicador "Rendering..." do
  // próprio Next também é um `status`, e o seletor do app é o que o resto desta passada usa.
  // A frase diz o par na direção de /ajustes: à esquerda o que ela tem.
  await expect(page.locator('p[role="status"]'))
    .toContainText('Agora "arroz" resolve "grão-de-bico"');
  // "Você tem arroz", e não "no lugar": com o par confirmado por ela, ela TEM — "no lugar" é a
  // frase do terceiro estado, para quando ela tem outro tipo da mesma coisa.
  await expect(page.locator("li.ingrediente")
    .filter({ has: page.getByLabel("Texto de grão-de-bico") }))
    .toContainText("Você tem arroz");

  // O defeito que ela relatou em 30/12/2026 — "manteiga com sal não aparece manteiga": o que já
  // tem par sumia de TODAS as listas de "tenho parecido", justo o que ela mais usa. `arroz` acabou
  // de ganhar um par e tem de continuar sendo oferecido na linha seguinte.
  const cenoura = page.locator("li.ingrediente")
    .filter({ has: page.getByLabel("Texto de cenoura") });
  await expect(cenoura).toContainText("Falta em casa");
  await page.getByLabel("O que resolve cenoura").selectOption("arroz");
  await cenoura.getByRole("button", { name: "Tenho parecido" }).click();
  await expect(page.locator("li.ingrediente")
    .filter({ has: page.getByLabel("Texto de cenoura") }))
    .toContainText("Você tem arroz");

  // Os dois pares aparecem em Ajustes, no cartão do que ELA TEM, e desfazer um deixa o outro de pé.
  await page.goto("/ajustes");
  const cartaoDoArroz = page.locator("li.item").filter({ hasText: "arroz resolve" });
  await expect(cartaoDoArroz).toContainText("cenoura");
  await expect(cartaoDoArroz).toContainText("grão-de-bico");
  await page.getByRole("button", { name: "Desfazer arroz resolve cenoura" }).click();
  await expect(page.getByRole("button", { name: "Desfazer arroz resolve cenoura" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Desfazer arroz resolve grão-de-bico" }))
    .toBeVisible();
  await page.getByRole("button", { name: "Desfazer arroz resolve grão-de-bico" }).click();
  await expect(page.getByRole("button", { name: "Desfazer arroz resolve grão-de-bico" }))
    .toHaveCount(0);

  // A no-list: `bacon` está nela e ela não tem. Não conta como faltante, e a linha diz por quê —
  // sem o selo, um ingrediente sem marca nenhuma pareceria esquecido pelo app.
  await page.goto("/");
  await page.getByRole("link", { name: /Carbonara de bacon/ }).click();
  await page.waitForURL(/\/receita\//);
  await expect(page.locator("li.ingrediente").filter({ has: page.getByLabel("Texto de bacon") }))
    .toContainText("Você não usa isso");
  await expect(page.locator(".selo.falta").first()).toHaveCount(0);
});

test("nav liga as cinco telas", async ({ page }) => {
  vigiar(page);
  await page.goto("/");
  for (const [nome, url] of [
    ["Despensa", /\/despensa$/],
    ["Comprar", /\/comprar$/],
    ["Importar", /\/importar$/],
    ["Ajustes", /\/ajustes$/],
    ["Receitas", /\/$/],
  ] as const) {
    await page.getByRole("link", { name: nome, exact: true }).click();
    await expect(page).toHaveURL(url);
  }
});

test("nenhum erro de console ou de hidratação na passada inteira", async () => {
  expect(problemas).toEqual([]);
});

test("importar: ela tira um link da fila, e o link volta a poder ser colado", async ({ page }) => {
  vigiar(page);
  // Sem isto, o único caminho de volta para um link que ela não quer mais era SQL no Studio:
  // `enfileirar` descarta link que já tem linha na fila, então o link ficava preso para sempre.
  const url = "https://tiktok.com/@c/video/para-tirar";
  await porFila(url, "failed", "yt-dlp: vídeo removido");
  await page.goto("/importar");

  const linha = page.locator("li").filter({ hasText: url });
  await expect(linha).toBeVisible();
  await linha.getByRole("button", { name: `Tirar da fila ${url}` }).click();

  await expect(page.locator("main").getByRole("status")).toContainText("saiu da fila");
  await expect(page.locator("li").filter({ hasText: url })).toHaveCount(0);

  // E o link volta: colá-lo de novo enfileira em vez de ser descartado como repetido.
  await page.getByRole("textbox", { name: /Cole aqui os links/ }).fill(url);
  await page.getByRole("button", { name: "Enfileirar" }).click();
  await expect(page.locator("li").filter({ hasText: url })).toBeVisible();
});

test("receita do zero: ela cria sem vídeo nenhum, edita e depois remove", async ({ page }) => {
  vigiar(page);
  // O caso dela: a receita veio de uma FOTO (print, página de livro), e não há mídia para o worker
  // baixar. Antes disto, toda receita precisava de um link e de uma passada do worker.
  await page.goto("/importar");
  await page.getByRole("textbox", { name: /Título da receita/ }).fill("Torta da foto do livro");
  await page.getByRole("button", { name: "Criar receita" }).click();

  // Cai direto na tela da receita, que é onde ela continua: título, preparo, ingredientes, etiquetas.
  await expect(page.getByRole("heading", { level: 1, name: "Torta da foto do livro" })).toBeVisible();
  // Sem link não há o que ver: o "Ver vídeo original" sairia apontando para lugar nenhum.
  await expect(page.getByRole("link", { name: "Ver vídeo original" })).toHaveCount(0);

  const preparo = page.getByRole("textbox", { name: "Modo de preparo" });
  await preparo.fill("Bate tudo. Assa por 40 minutos.");
  await page.getByRole("button", { name: "Salvar a receita" }).click();
  // No parágrafo do preparo, não no textarea: os dois mostram o mesmo texto, e é o parágrafo que
  // prova que a receita foi gravada e redesenhada. (Parágrafo e não `<li>`: um período por linha é
  // regra do worker; o que ela digita de uma vez continua sendo um parágrafo só.)
  await expect(page.getByRole("paragraph")
    .filter({ hasText: /^Bate tudo\. Assa por 40 minutos\.$/ })).toBeVisible();

  // E ela some de vez, com uma confirmação no meio: remover apaga ingredientes e etiquetas junto.
  await page.getByRole("button", { name: "Remover receita" }).click();
  await expect(page.getByText(/não dá para desfazer/i)).toBeVisible();
  await page.getByRole("button", { name: "Sim, remover" }).click();

  await expect(page).toHaveURL(/\/$|\/\?/);
  await expect(page.getByRole("status")).toContainText("Torta da foto do livro");
  await expect(page.getByRole("link", { name: /Torta da foto do livro/ })).toHaveCount(0);
});
