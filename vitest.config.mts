import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "src"),
      // `server-only` quebra fora do Next (sem a condição "react-server"): troca por um vazio.
      "server-only": resolve(import.meta.dirname, "tests/helpers/server-only-stub.ts"),
    },
  },
  test: {
    // Os testes batem em Postgres de verdade (stack local do Supabase), não em DOM.
    environment: "node",
    // Só os testes de integração; a passada de navegador roda no Playwright.
    include: ["tests/**/*.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 20_000,
    setupFiles: ["./tests/setup-env.ts"],
    // Copia o que a limpeza vai apagar, uma vez por rodada, antes do primeiro teste.
    globalSetup: ["./tests/global-setup.ts"],
    // Todos os testes compartilham o mesmo banco; arquivos em paralelo se pisariam.
    fileParallelism: false,
  },
});
