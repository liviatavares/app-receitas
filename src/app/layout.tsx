import type { Metadata } from "next";
import { DM_Sans, Gabarito } from "next/font/google";
import { cookies } from "next/headers";
import Nav from "@/components/Nav";
import { COOKIE_TEMA, temaDoCookie } from "@/lib/tema";
import "./globals.css";

// Gabarito nos títulos: amigável e firme. DM Sans no resto: limpa e fácil de ler em tamanho
// pequeno. As duas vêm do Google Fonts, e o guia escolheu as duas.
const titulo = Gabarito({ subsets: ["latin"], display: "swap", variable: "--fonte-titulo" });
const texto = DM_Sans({ subsets: ["latin"], display: "swap", variable: "--fonte-texto" });

export const metadata: Metadata = {
  title: "Receitas & Despensa",
  description: "Catálogo pessoal de receitas: o que dá pra cozinhar com o que tem na despensa.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Lido no servidor: a primeira pintura já vem na cor certa, sem piscar.
  const escolhido = temaDoCookie((await cookies()).get(COOKIE_TEMA)?.value);
  return (
    <html lang="pt-BR" data-tema={escolhido ?? undefined}>
      <body className={`${titulo.variable} ${texto.variable}`}>
        <Nav tema={escolhido} />
        {children}
      </body>
    </html>
  );
}
