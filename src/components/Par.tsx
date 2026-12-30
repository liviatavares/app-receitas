/**
 * Um par confirmado, lido como frase: `queijo mussarela` **resolve** `queijo`.
 *
 * Componente de SERVIDOR, como `RenomearIngrediente`: é um `<form>` que posta, sem estado de
 * cliente que a hidratação possa desfazer.
 *
 * O `aria-label` carrega o PAR inteiro (`Desfazer ovo resolve gema`) porque um ingrediente dela
 * resolve várias palavras desde a 0023: "Desfazer ovo" com dois pares embaixo não diz qual é qual,
 * nem para quem ouve a tela nem para o teste. Mesma razão do rótulo de `RenomearIngrediente`.
 *
 * O formulário manda os DOIS lados: apagar por ingrediente levaria junto o par que ela não apontou.
 */
export default function Par({
  id,
  nome,
  geralId,
  geral,
  acao,
}: {
  id: string;
  nome: string;
  geralId: string;
  geral: string;
  acao: (f: FormData) => Promise<void>;
}) {
  return (
    <li className="item">
      <span className="nome-item">
        <strong>{nome}</strong> resolve <strong>{geral}</strong>
      </span>
      <form action={acao}>
        <input type="hidden" name="ingredient_id" value={id} />
        <input type="hidden" name="geral_id" value={geralId} />
        <button type="submit" aria-label={`Desfazer ${nome} resolve ${geral}`}>
          Desfazer
        </button>
      </form>
    </li>
  );
}
