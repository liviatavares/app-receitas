import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Receitas & Despensa",
  description: "Catálogo pessoal de receitas: o que dá pra cozinhar com o que tem na despensa.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        <nav style={{ display: "flex", gap: 16, padding: "8px 16px" }}>
          <Link href="/">Receitas</Link>
          <Link href="/despensa">Despensa</Link>
          <Link href="/importar">Importar</Link>
          <Link href="/ajustes">Ajustes</Link>
        </nav>
        {children}
      </body>
    </html>
  );
}
