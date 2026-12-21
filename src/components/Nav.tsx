"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Sem sessão não há para onde navegar: some em /login.
export default function Nav() {
  if (usePathname().startsWith("/login")) return null;
  return (
    <nav style={{ display: "flex", gap: 16, padding: "8px 16px" }}>
      <Link href="/">Receitas</Link>
      <Link href="/despensa">Despensa</Link>
      <Link href="/importar">Importar</Link>
      <Link href="/ajustes">Ajustes</Link>
    </nav>
  );
}
