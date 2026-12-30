import type { Secao } from "@/lib/secoes";

/**
 * Onde o ingrediente fica guardado. Vive em `components/` porque duas telas o usam: a despensa, em
 * toda linha, e o Comprar, na linha de quem ainda não tem seção — categorizar no meio da compra é
 * o momento mais natural de fazer isso.
 *
 * Formulário de servidor, sem estado de cliente: a opção vazia manda `""`, e quem recebe grava
 * `null`. É assim que ela tira um ingrediente de uma seção.
 */
export default function SelecionarSecao({
  ingredientId,
  nome,
  secaoId,
  secoes,
  acao,
}: {
  ingredientId: string;
  nome: string;
  secaoId: string | null;
  secoes: Secao[];
  acao: (formData: FormData) => Promise<void>;
}) {
  return (
    <form action={acao} className="guardar-em">
      <input type="hidden" name="ingredient_id" value={ingredientId} />
      <select name="secao_id" defaultValue={secaoId ?? ""} aria-label={`Seção de ${nome}`}>
        <option value="">sem seção</option>
        {secoes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.nome}
          </option>
        ))}
      </select>
      <button type="submit">Guardar</button>
    </form>
  );
}
