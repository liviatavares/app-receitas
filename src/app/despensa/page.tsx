import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/supabase/db";
import SeletorIngrediente, { type AcoesSeletor } from "@/components/SeletorIngrediente";
import { adicionarItem, confirmarApelido, criarNovoIngrediente, removerItem } from "./actions";

export const dynamic = "force-dynamic";

// As actions de domínio não conhecem o Next (os testes as importam); a revalidação
// da página fica aqui, que só existe dentro de um request.
const acoes: AcoesSeletor = {
  async adicionar(nome, quantidade) {
    "use server";
    const r = await adicionarItem(nome, quantidade);
    revalidatePath("/despensa");
    return r;
  },
  async confirmarApelido(nome, ingredientId, quantidade) {
    "use server";
    const r = await confirmarApelido(nome, ingredientId, quantidade);
    revalidatePath("/despensa");
    return r;
  },
  async criarNovo(nome, quantidade) {
    "use server";
    const r = await criarNovoIngrediente(nome, quantidade);
    revalidatePath("/despensa");
    return r;
  },
};

async function remover(formData: FormData) {
  "use server";
  await removerItem(String(formData.get("ingredient_id")));
  revalidatePath("/despensa");
}

export default async function Despensa() {
  const db = getDb();
  const [itens, ingredientes] = await Promise.all([
    db.from("pantry").select("ingredient_id, quantity, ingredients(canonical_name)"),
    db.from("ingredients").select("canonical_name").order("canonical_name"),
  ]);
  if (itens.error) throw new Error(`despensa: ${itens.error.message}`);
  if (ingredientes.error) throw new Error(`ingredientes: ${ingredientes.error.message}`);

  const lista = (itens.data ?? [])
    .map((i) => ({
      id: i.ingredient_id as string,
      nome: (i.ingredients as unknown as { canonical_name: string }).canonical_name,
      anotacao: i.quantity as string | null,
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: 16 }}>
      <h1>Despensa</h1>
      <SeletorIngrediente
        acoes={acoes}
        sugestoes={(ingredientes.data ?? []).map((i) => i.canonical_name as string)}
        comQuantidade
      />
      <h2>No momento ({lista.length})</h2>
      {lista.length === 0 ? (
        <p>Nada por aqui ainda. Adicione o que tem em casa.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0 }}>
          {lista.map((i) => (
            <li key={i.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0" }}>
              <span>
                {i.nome}
                {i.anotacao && <small> ({i.anotacao})</small>}
              </span>
              <form action={remover}>
                <input type="hidden" name="ingredient_id" value={i.id} />
                <button type="submit" aria-label={`Remover ${i.nome}`}>
                  Remover
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
