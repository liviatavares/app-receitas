"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Sem sessão não há para onde navegar: some em /login.
const TELAS = [
  ["/", "Receitas"],
  ["/despensa", "Despensa"],
  ["/importar", "Importar"],
  ["/ajustes", "Ajustes"],
] as const;

export default function Nav() {
  const rota = usePathname();
  if (rota.startsWith("/login")) return null;
  return (
    <nav>
      {TELAS.map(([href, nome]) => (
        <Link key={href} href={href} aria-current={rota === href ? "page" : undefined}>
          {nome}
        </Link>
      ))}
    </nav>
  );
}
