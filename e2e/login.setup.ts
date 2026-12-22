import { test as setup, expect } from "@playwright/test";
import { EMAIL, semear } from "./cenario";

/**
 * Faz o login de verdade pelo link mágico e guarda a sessão para os outros
 * testes. É o único caminho que exercita o PKCE inteiro: o verificador é
 * gravado pelo cliente no navegador quando o link é pedido, e só o mesmo
 * navegador consegue trocar o código por sessão depois.
 */

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";
export const SESSAO = "e2e/.auth/sessao.json";

setup("login por link mágico", async ({ page }) => {
  // A suíte de integração limpa o banco; o cenário é semeado aqui.
  await semear();

  await fetch(`${MAILPIT}/api/v1/messages`, { method: "DELETE" });

  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  // A nav não aparece no login: não há para onde navegar nem sessão para isso.
  await expect(page.getByRole("link", { name: "Despensa" })).toHaveCount(0);

  await page.getByLabel("Seu e-mail").fill(EMAIL);
  await page.getByRole("button", { name: /enviar/i }).click();

  let link = "";
  await expect
    .poll(
      async () => {
        const { messages = [] } = await (await fetch(`${MAILPIT}/api/v1/messages?limit=5`)).json();
        if (messages.length === 0) return "";
        const m = await (await fetch(`${MAILPIT}/api/v1/message/${messages[0].ID}`)).json();
        link = (`${m.HTML ?? ""}${m.Text ?? ""}`.match(
          /https?:\/\/[^"'\s<>]*\/auth\/v1\/verify\?[^"'\s<>]+/,
        ) ?? [""])[0].replace(/&amp;/g, "&");
        return link;
      },
      { timeout: 15_000, message: "o link mágico não chegou no Mailpit" },
    )
    .not.toBe("");

  await page.goto(link);
  await expect(page).toHaveURL("http://localhost:3000/");
  await expect(page.getByRole("heading", { name: "Receitas", level: 1 })).toBeVisible();

  await page.context().storageState({ path: SESSAO });
});
