import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    // A passada de navegador compila no distDir dela (veja next.config.ts). É a
    // mesma saída de build do `.next`, e varrê-la enche a tela de erro em código
    // gerado.
    ".next-e2e/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // O venv do worker tem JS de terceiros dentro do `yt_dlp` (um solver de JS do YouTube),
    // e o aviso dele aparecia em todo `npx eslint`. Não é código nosso e não é TypeScript.
    "worker/.venv/**",
  ]),
]);

export default eslintConfig;
