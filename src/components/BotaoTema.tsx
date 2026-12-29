"use client";

import { useState, useSyncExternalStore } from "react";
import Icone from "@/components/Icone";
import { COOKIE_TEMA, outro, type Tema } from "@/lib/tema";

const CONSULTA = "(prefers-color-scheme: dark)";

/** O tema do sistema, como sistema externo: o React assina e reage se ela mudar com a aba aberta. */
function assinarSistema(avisar: () => void) {
  const mq = window.matchMedia(CONSULTA);
  mq.addEventListener("change", avisar);
  return () => mq.removeEventListener("change", avisar);
}

/**
 * O único componente de cliente que a etapa 1 acrescenta.
 *
 * Troca o atributo no <html> na hora e grava a escolha num cookie, que o layout lê no servidor
 * na próxima visita — é isso que evita a tela piscar branco antes de ficar escura.
 *
 * `escolhido` é null enquanto ninguém clicou. Aí o servidor não tem como saber o tema (quem
 * sabe é o sistema dela), e o valor do servidor é "claro" para casar com a primeira pintura.
 * Sem isto o botão prometeria "mudar para o escuro" numa tela que já está escura.
 *
 * É uma das duas exceções do guia a "ícone sempre com texto": quem nomeia é o aria-label.
 */
export default function BotaoTema({ escolhido }: { escolhido: Tema | null }) {
  const [escolha, setEscolha] = useState<Tema | null>(escolhido);
  const sistemaEscuro = useSyncExternalStore(
    assinarSistema,
    () => window.matchMedia(CONSULTA).matches,
    () => false,
  );

  const tema = escolha ?? (sistemaEscuro ? "escuro" : "claro");
  const proximo = outro(tema);

  return (
    <button
      type="button"
      className="botao-tema"
      aria-label={`Mudar para o tema ${proximo}`}
      onClick={() => {
        document.documentElement.dataset.tema = proximo;
        document.cookie = `${COOKIE_TEMA}=${proximo}; path=/; max-age=31536000; samesite=lax`;
        setEscolha(proximo);
      }}
    >
      <Icone nome={proximo} />
    </button>
  );
}
