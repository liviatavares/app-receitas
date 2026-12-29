/**
 * Um par confirmado, lido como frase: `queijo mussarela` **resolve** `queijo`.
 *
 * Componente de SERVIDOR, como `RenomearIngrediente`: é um `<form>` que posta, sem estado de
 * cliente que a hidratação possa desfazer.
 *
 * O `aria-label` carrega o nome (`Desfazer queijo mussarela`) porque a tela mostra um desses por
 * par: sem o nome seriam N botões chamados "Desfazer", e nem leitor de tela nem teste saberiam
 * qual é qual. Mesma razão do rótulo de `RenomearIngrediente`.
 */
export default function Par({
  id,
  nome,
  geral,
  acao,
}: {
  id: string;
  nome: string;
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
        <button type="submit" aria-label={`Desfazer ${nome}`}>
          Desfazer
        </button>
      </form>
    </li>
  );
}
