import { config } from "dotenv";
import { defineConfig } from "@playwright/test";

// Mesmo arquivo que o Vitest usa: URL do Supabase, chaves e Mailpit. Depois do
// corte, ele aponta para a instalação de TESTE (`npm run db:test`), não para a de uso.
config({ path: ".env.test" });

// A passada de navegador sobe o seu próprio servidor, na 3100, com as variáveis
// do banco de teste. Nunca na 3000: lá mora o `next dev` de trabalho, que lê
// `.env.local` e escreve no banco de uso. Já aconteceu de a passada reaproveitar
// aquele servidor e testar o código da árvore errada, calada.
const PORTA = 3100;
const BASE = `http://localhost:${PORTA}`;

// Passada de navegador: cobre o que os testes de ação não alcançam — clique,
// hidratação, foco, datalist, e o caminho de cancelar o diálogo.
// Precisa da instalação de teste do Supabase de pé e de dados no banco.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  timeout: 30_000,
  use: {
    baseURL: BASE,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "login", testMatch: /login\.setup\.ts/ },
    {
      name: "passada",
      testMatch: "**/*.e2e.ts",
      dependencies: ["login"],
      // A sessão do login vale para a passada inteira.
      use: { storageState: "e2e/.auth/sessao.json" },
    },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORTA}`,
    url: `${BASE}/login`,
    // Nunca reaproveitar: um servidor já de pé na 3100 não é prova de que serve
    // este código, nem este banco.
    reuseExistingServer: false,
    // Primeira compilação num distDir frio: mais folga que os 60 s de antes.
    timeout: 120_000,
    // O Next lê `.env.local` sozinho, e `.env.local` aponta para o banco DELA.
    // O que já está em process.env tem precedência sobre os arquivos .env, então
    // é aqui que o servidor da passada aprende qual banco é o dele.
    env: {
      // Lock próprio: sem isto o Next recusa o segundo dev no mesmo diretório.
      NEXT_DIST_DIR: ".next-e2e",
      NEXT_PUBLIC_SUPABASE_URL: process.env.SUPABASE_URL ?? "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? "",
    },
  },
});
