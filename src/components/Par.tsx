import type { IngredienteComPares } from "@/lib/conta-como";

/**
 * Tudo que UM ingrediente dela resolve, lido como frase: `ovo` **resolve** `clara`, `gema`.
 *
 * Agrupado por quem ela tem porque desde a 0023 um ingrediente resolve várias palavras — soltos,
 * `ovo` apareceria três vezes na lista como se fossem três assuntos diferentes.
 *
 * Componente de SERVIDOR, como `RenomearIngrediente`: são `<form>`s que postam, sem estado de
 * cliente que a hidratação possa desfazer.
 *
 * O `aria-label` carrega o PAR inteiro (`Desfazer ovo resolve gema`): com dois pares embaixo do
 * mesmo nome, "Desfazer ovo" não diz qual é qual, nem para quem ouve a tela nem para o teste. E o
 * formulário manda os DOIS lados — apagar por ingrediente levaria junto o par que ela não apontou.
 */
export default function Par({
  grupo,
  acao,
}: {
  grupo: IngredienteComPares;
  acao: (f: FormData) => Promise<void>;
}) {
  return (
    <li className="item">
      <span className="nome-item">
        <strong>{grupo.nome}</strong> resolve
      </span>
      <ul className="pares-do-item">
        {grupo.resolve.map((par) => (
          <li key={par.geralId}>
            <span>{par.geral}</span>
            <form action={acao}>
              <input type="hidden" name="ingredient_id" value={grupo.id} />
              <input type="hidden" name="geral_id" value={par.geralId} />
              <button
                type="submit"
                aria-label={`Desfazer ${grupo.nome} resolve ${par.geral}`}
              >
                Desfazer
              </button>
            </form>
          </li>
        ))}
      </ul>
    </li>
  );
}
