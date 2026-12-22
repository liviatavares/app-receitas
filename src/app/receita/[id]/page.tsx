import Link from "next/link";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/supabase/db";
import { avisosDaReceita } from "@/lib/avisos";
import SeletorIngrediente, { type AcoesSeletor } from "@/components/SeletorIngrediente";
import {
  adicionarIngrediente,
  alternarEtiqueta,
  colarTranscricao,
  confirmarApelidoNaReceita,
  criarNovoNaReceita,
  editarIngrediente,
  removerIngrediente,
} from "./actions";

export const dynamic = "force-dynamic";

type Ingrediente = {
  ingredient_id: string;
  raw_text: string | null;
  quantity: number | null;
  unit: string | null;
  optional: boolean;
  ingredients: { canonical_name: string };
};

export default async function Receita({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const caminho = `/receita/${id}`;
  const db = getDb();

  const { data: receita, error } = await db
    .from("recipes").select("id, title, source_url, instructions, status").eq("id", id).maybeSingle();
  if (error) throw new Error(`receita: ${error.message}`);
  if (!receita) notFound();

  const [itens, todas, ligadas, ingredientes, avisos] = await Promise.all([
    db.from("recipe_ingredients")
      .select("ingredient_id, raw_text, quantity, unit, optional, ingredients(canonical_name)")
      .eq("recipe_id", id),
    db.from("tags").select("id, name").order("name"),
    db.from("recipe_tags").select("tag_id").eq("recipe_id", id),
    db.from("ingredients").select("canonical_name").order("canonical_name"),
    avisosDaReceita(id),
  ]);
  for (const r of [itens, todas, ligadas, ingredientes]) if (r.error) throw new Error(`receita: ${r.error.message}`);

  const lista = ((itens.data ?? []) as unknown as Ingrediente[]).sort((a, b) =>
    a.ingredients.canonical_name.localeCompare(b.ingredients.canonical_name, "pt-BR"),
  );
  const ativas = new Set((ligadas.data ?? []).map((t) => t.tag_id as string));

  // As actions de domínio não conhecem o Next (os testes as importam); a
  // revalidação fica aqui, dentro de um request.
  const acoes: AcoesSeletor = {
    async adicionar(nome) {
      "use server";
      const r = await adicionarIngrediente(id, nome);
      revalidatePath(caminho);
      return r;
    },
    async confirmarApelido(nome, ingredientId) {
      "use server";
      const r = await confirmarApelidoNaReceita(id, nome, ingredientId);
      revalidatePath(caminho);
      return r;
    },
    async criarNovo(nome) {
      "use server";
      const r = await criarNovoNaReceita(id, nome);
      revalidatePath(caminho);
      return r;
    },
  };

  async function salvar(formData: FormData) {
    "use server";
    await editarIngrediente(id, String(formData.get("ingredient_id")), {
      raw_text: String(formData.get("raw_text") ?? ""),
      quantity: String(formData.get("quantity") ?? ""),
      unit: String(formData.get("unit") ?? ""),
      optional: formData.get("optional") === "on",
    });
    revalidatePath(caminho);
  }
  async function remover(formData: FormData) {
    "use server";
    await removerIngrediente(id, String(formData.get("ingredient_id")));
    revalidatePath(caminho);
  }
  async function alternar(formData: FormData) {
    "use server";
    await alternarEtiqueta(id, String(formData.get("tag_id")));
    revalidatePath(caminho);
    revalidatePath("/");
  }
  async function colar(formData: FormData) {
    "use server";
    await colarTranscricao(id, String(formData.get("texto") ?? ""));
    revalidatePath(caminho);
    revalidatePath("/");
  }

  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: 16 }}>
      <p><Link href="/">← Receitas</Link></p>
      <h1>{receita.title}</h1>

      {/* Prova de origem de todo campo extraído: fica sempre visível. */}
      <p>
        <a href={receita.source_url} target="_blank" rel="noopener noreferrer">Ver vídeo original</a>
      </p>

      {receita.status === "incomplete" && <p role="status">⚠ faltam quantidades — ver vídeo</p>}
      {receita.status === "pending" && <p role="status">Na fila de extração.</p>}
      {avisos.length > 0 && <p>⚠ {avisos.join(", ")}</p>}

      <section>
        <h2>Etiquetas</h2>
        <div>
          {(todas.data ?? []).map((t) => (
            <form key={t.id} action={alternar} style={{ display: "inline" }}>
              <input type="hidden" name="tag_id" value={t.id} />
              <button type="submit" aria-pressed={ativas.has(t.id as string)} style={{ margin: "0 8px 8px 0", padding: 8 }}>
                {ativas.has(t.id as string) ? "✓ " : ""}{t.name}
              </button>
            </form>
          ))}
        </div>
      </section>

      <section>
        <h2>Ingredientes ({lista.length})</h2>
        {lista.length === 0 && <p>Nenhum ingrediente.</p>}
        <ul style={{ listStyle: "none", padding: 0 }}>
          {lista.map((i) => {
            return (
              <li key={i.ingredient_id} style={{ padding: "8px 0", borderBottom: "1px solid #8884" }}>
                <form action={salvar}>
                  <input type="hidden" name="ingredient_id" value={i.ingredient_id} />
                  <input
                    name="raw_text"
                    defaultValue={i.raw_text ?? ""}
                    placeholder={i.ingredients.canonical_name}
                    aria-label={`Texto de ${i.ingredients.canonical_name}`}
                    style={{ width: "100%", padding: 8, boxSizing: "border-box" }}
                  />
                  <input
                    name="quantity"
                    defaultValue={i.quantity ?? ""}
                    inputMode="decimal"
                    placeholder="qtd"
                    aria-label={`Quantidade de ${i.ingredients.canonical_name}`}
                    style={{ width: "5em", padding: 8, margin: "4px 4px 0 0" }}
                  />
                  <input
                    name="unit"
                    defaultValue={i.unit ?? ""}
                    placeholder="unid."
                    aria-label={`Unidade de ${i.ingredients.canonical_name}`}
                    style={{ width: "5em", padding: 8, margin: "4px 4px 0 0" }}
                  />
                  <label style={{ marginRight: 8 }}>
                    <input type="checkbox" name="optional" defaultChecked={i.optional} /> opcional
                  </label>
                  <button type="submit">Salvar</button>
                </form>
                <form action={remover}>
                  <input type="hidden" name="ingredient_id" value={i.ingredient_id} />
                  <button type="submit" aria-label={`Remover ${i.ingredients.canonical_name}`}>Remover</button>
                </form>
              </li>
            );
          })}
        </ul>
        <h3>Adicionar ingrediente</h3>
        <SeletorIngrediente acoes={acoes} sugestoes={(ingredientes.data ?? []).map((i) => i.canonical_name as string)} />
      </section>

      <section>
        <h2>Modo de preparo</h2>
        {receita.instructions ? (
          <p style={{ whiteSpace: "pre-wrap" }}>{receita.instructions}</p>
        ) : (
          <p>Sem modo de preparo extraído.</p>
        )}
      </section>

      <section>
        <h2>Colar transcrição</h2>
        <p>
          <small>
            Para vídeo que o download não alcança ou só com música. Ao enviar, a receita volta para a fila e é
            extraída de novo a partir deste texto.
          </small>
        </p>
        <form action={colar}>
          <textarea name="texto" rows={6} required aria-label="Transcrição" style={{ width: "100%", boxSizing: "border-box" }} />
          <button type="submit">Enviar transcrição</button>
        </form>
      </section>
    </main>
  );
}
