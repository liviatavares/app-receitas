/**
 * "Tenho parecido": na linha do que falta, dizer que uma coisa que ela tem resolve aquilo.
 *
 * Vive em `components/` porque duas telas o usam — a receita e o Comprar —, e é uma LISTA do que
 * ela tem, não um campo de texto: ela está olhando a receita, não lembrando nomes. As opções já
 * vêm filtradas (`opcoesDeParecido`); com nenhuma, não há controle, porque nenhuma escolha passaria.
 *
 * O par vai na MESMA direção do formulário de /ajustes: à esquerda o que ela tem. Era o contrário
 * até a 0023, obrigado pela chave antiga (o segundo "tenho ovo" substituía o par do primeiro); com
 * a chave sendo o par inteiro, as duas telas gravam a mesma coisa.
 */
export default function TenhoParecido({
  ingredientId,
  nome,
  opcoes,
  acao,
  recipeId,
}: {
  ingredientId: string;
  nome: string;
  opcoes: string[];
  acao: (formData: FormData) => Promise<void>;
  /** Só a tela da receita manda: é para onde a ação volta depois de gravar o par. */
  recipeId?: string;
}) {
  if (opcoes.length === 0) return null;
  return (
    <form action={acao} className="tenho-parecido">
      <input type="hidden" name="ingredient_id" value={ingredientId} />
      {recipeId && <input type="hidden" name="recipe_id" value={recipeId} />}
      <select name="geral" defaultValue="" aria-label={`O que resolve ${nome}`}>
        {/* Curto de propósito: ao lado do botão "Tenho parecido" esta opção repetia o rótulo e,
            num celular de 390, era ela quem definia a largura do seletor — a frase saía cortada
            no meio ("tenho parecido.") e parecia erro de digitação. */}
        <option value="" disabled>
          escolha…
        </option>
        {opcoes.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      <button type="submit">Tenho parecido</button>
    </form>
  );
}
