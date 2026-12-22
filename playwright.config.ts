import { config } from "dotenv";
import { defineConfig } from "@playwright/test";

// Mesmo arquivo que o Vitest usa: URL do Supabase, chaves e Mailpit.
config({ path: ".env.test" });

// Passada de navegador: cobre o que os testes de ação não alcançam — clique,
// hidratação, foco, datalist, e o caminho de cancelar o diálogo.
// Precisa da stack local do Supabase de pé e de dados no banco.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  timeout: 30_000,
  use: {
    baseURL: "http://localhost:3000",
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
    command: "npm run dev",
    url: "http://localhost:3000/login",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
