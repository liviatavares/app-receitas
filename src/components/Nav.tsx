"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import BotaoTema from "@/components/BotaoTema";
import Icone, { type NomeDeIcone } from "@/components/Icone";
import type { Tema } from "@/lib/tema";

// Sem sessão não há para onde navegar: some em /login.
// O terceiro item é a cor da página, que a faixa e a aba ativa leem como var(--pagina).
const TELAS = [
  ["/", "Receitas", "receitas"],
  ["/despensa", "Despensa", "despensa"],
  ["/comprar", "Comprar", "compras"],
  ["/importar", "Importar", "importar"],
  ["/ajustes", "Ajustes", "ajustes"],
] as const satisfies readonly (readonly [string, string, NomeDeIcone])[];

export default function Nav({ tema }: { tema: Tema | null }) {
  const rota = usePathname();
  if (rota.startsWith("/login")) return null;
  const atual = TELAS.find(([href]) => href === rota)?.[2];
  return (
    <nav data-pagina={atual}>
      <ul>
        {TELAS.map(([href, nome, pagina]) => (
          <li key={href}>
            <Link href={href} aria-current={rota === href ? "page" : undefined}>
              <Icone nome={pagina} />
              <span>{nome}</span>
            </Link>
          </li>
        ))}
      </ul>
      <BotaoTema escolhido={tema} />
    </nav>
  );
}
