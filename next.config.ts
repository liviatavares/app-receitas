import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A passada de navegador sobe o próprio servidor, na 3100, para não depender
  // do `next dev` de trabalho na 3000. Só que o Next anota em `<distDir>/dev/lock`
  // qual dev está de pé e recusa um segundo no mesmo diretório — o conflito é por
  // diretório, não por porta. Um distDir próprio dá a ela um lock próprio, e os
  // dois servidores convivem. Veja `webServer.env` em playwright.config.ts.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
};

export default nextConfig;
