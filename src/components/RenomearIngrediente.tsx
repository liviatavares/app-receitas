/**
 * O formulário de renomear, numa linha de lista. Componente de SERVIDOR, sem `"use client"`: como
 * o resto da edição de dado neste projeto, ele é um `<form>` que posta — sem estado de cliente não
 * há o que a hidratação possa desfazer.
 *
 * O rótulo carrega o nome atual (`Novo nome de azeitona`) porque a página mostra uma dessas por
 * ingrediente: sem o nome, seriam N campos chamados "Novo nome" e nem leitor de tela nem teste
 * saberiam qual é qual.
 *
 * Vive em `components/` porque três telas o usam — despensa, ajustes e a própria receita.
 */
import Icone from "@/components/Icone";

export default function RenomearIngrediente({
  id,
  nome,
  acao,
}: {
  id: string;
  nome: string;
  acao: (f: FormData) => Promise<void>;
}) {
  return (
    <form action={acao}>
      <input type="hidden" name="ingredient_id" value={id} />
      <input name="nome" defaultValue={nome} aria-label={`Novo nome de ${nome}`} />
      {/* Ícone junto do rótulo: a linha tem três botões parecidos, e a forma separa um do outro
          antes da leitura. O rótulo FICA — ícone sozinho não nomeia nada. */}
      <button type="submit"><Icone nome="lapis" />Renomear</button>
    </form>
  );
}
