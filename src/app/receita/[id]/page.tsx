import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/supabase/db";
import { avisosDaReceita } from "@/lib/avisos";
import { passosDoPreparo } from "@/lib/passos";
import RenomearIngrediente from "@/components/RenomearIngrediente";
import { mensagemDeRenomear, renomearIngrediente } from "@/lib/renomear";
import SeletorIngrediente, { type AcoesSeletor } from "@/components/SeletorIngrediente";
import {
  adicionarIngrediente,
  alternarEtiqueta,
  colarTranscricao,
  confirmarApelidoNaReceita,
  criarNovoNaReceita,
  editarIngrediente,
  editarReceita,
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

export default async function Receita(
  { params, searchParams }: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ aviso?: string }>;
  },
) {
  const { id } = await params;
  const { aviso } = await searchParams;
  const caminho = `/receita/${id}`;
  const db = getDb();

  const { data: receita, error } = await db
    .from("recipes").select("id, title, source_url, instructions, servings, status").eq("id", id).maybeSingle();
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

  // Toda acao de formulario simples desta pagina termina numa URL LIMPA. O aviso viaja na query, e
  // sem isto a mensagem da acao ANTERIOR continua na tela depois da proxima, parecendo ter acabado
  // de acontecer. O caso caro e o da fusao ("Descartei: a anotacao da despensa..."), que reapareceria
  // depois de um salvar e faria parecer que o salvar jogou algo fora. Medido: foi assim que a
  // passada de navegador achou dois `p[role="status"]` na tela ao mesmo tempo.
  async function salvar(formData: FormData) {
    "use server";
    try {
      await editarIngrediente(id, String(formData.get("ingredient_id")), {
        raw_text: String(formData.get("raw_text") ?? ""),
        quantity: String(formData.get("quantity") ?? ""),
        unit: String(formData.get("unit") ?? ""),
        optional: formData.get("optional") === "on",
      });
    } catch (e) {
      // "Quantidade invalida: \"abc\"" chega como frase na tela, nao como tela de erro do Next.
      redirect(`${caminho}?aviso=${encodeURIComponent((e as Error).message)}`);
    }
    revalidatePath(caminho);
    redirect(caminho);
  }
  // Renomear mora aqui, e nao numa action de dominio, porque precisa do `caminho` desta receita
  // para o redirect. Revalida as quatro telas: o nome e um so em todas elas.
  async function renomear(formData: FormData) {
    "use server";
    let mensagem: string;
    try {
      const r = await renomearIngrediente(
        String(formData.get("ingredient_id")),
        String(formData.get("nome") ?? ""),
      );
      mensagem = mensagemDeRenomear(r);
    } catch (e) {
      mensagem = e instanceof Error ? e.message : String(e);
    }
    revalidatePath(caminho);
    revalidatePath("/despensa");
    revalidatePath("/ajustes");
    revalidatePath("/");
    redirect(`${caminho}?aviso=${encodeURIComponent(mensagem)}`);
  }

  async function salvarReceita(formData: FormData) {
    "use server";
    try {
      await editarReceita(id, {
        title: String(formData.get("title") ?? ""),
        instructions: String(formData.get("instructions") ?? ""),
        servings: String(formData.get("servings") ?? ""),
      });
    } catch (e) {
      // `redirect` lança, então tem de ficar fora do `try` — e o catch é o fora. É por aqui que
      // a razão da recusa chega à tela em vez de virar tela de erro do Next.
      redirect(`${caminho}?aviso=${encodeURIComponent((e as Error).message)}`);
    }
    revalidatePath(caminho);
    revalidatePath("/");
    redirect(caminho);
  }
  async function remover(formData: FormData) {
    "use server";
    await removerIngrediente(id, String(formData.get("ingredient_id")));
    revalidatePath(caminho);
    redirect(caminho);
  }
  async function alternar(formData: FormData) {
    "use server";
    await alternarEtiqueta(id, String(formData.get("tag_id")));
    revalidatePath(caminho);
    revalidatePath("/");
    redirect(caminho);
  }
  async function colar(formData: FormData) {
    "use server";
    await colarTranscricao(id, String(formData.get("texto") ?? ""));
    revalidatePath(caminho);
    revalidatePath("/");
    redirect(caminho);
  }

  const passos = passosDoPreparo(receita.instructions);

  return (
    <main>
      <p><Link href="/">← Receitas</Link></p>
      <h1>{receita.title}</h1>
      {aviso && <p role="status">{aviso}</p>}

      {/* Prova de origem de todo campo extraído: fica sempre visível. */}
      <p>
        <a href={receita.source_url} target="_blank" rel="noopener noreferrer">Ver vídeo original</a>
      </p>

      {receita.status === "incomplete" && <p role="status">⚠ faltam quantidades — ver vídeo</p>}
      {receita.status === "pending" && <p role="status">Na fila de extração.</p>}
      {avisos.length > 0 && <p>⚠ {avisos.join(", ")}</p>}

      {/* Volta a existir agora que ela mostra algo que o textarea nao mostra: os passos
          numerados. Em Task 2 eu a tinha tirado porque era o mesmo texto duas vezes. Fica ANTES do
          formulario: ler e o que se faz com a receita na cozinha, editar e o que se faz uma vez. */}
      {passos.length > 0 && (
        <section>
          <h2>Modo de preparo</h2>
          {/* Um passo so nao vira lista de um item: receita que veio como paragrafo unico (8 das 9
              dela, antes da regra do prompt) continua se lendo como paragrafo. */}
          {passos.length === 1 ? (
            <p>{passos[0]}</p>
          ) : (
            /* key por indice: a lista e so leitura e nasce inteira a cada requisicao — nao ha
               reordenar nem inserir no meio, que e quando o indice como key da problema. */
            <ol>{passos.map((passo, i) => <li key={i}>{passo}</li>)}</ol>
          )}
        </section>
      )}

      <section>
        <h2>Editar a receita</h2>
        {/* Sem `role="status"`: isto e orientacao estatica mostrada no carregamento, nao uma
            atualizacao de status. A pagina ja tem regiao viva (o selo e a fila), e duas delas
            tornam `p[role="status"]` ambiguo — foi assim que esta mudanca quebrou a passada de
            navegador que ja passava. */}
        {(receita.status === "pending" || receita.status === "processing" || lista.length === 0) && (
          <p>
            Esta receita ainda vai ser lida pelo worker. Se você salvar agora, ele passa a só
            preencher campo vazio e não insere mais nenhum ingrediente — cole a transcrição e
            espere a extração, ou salve sabendo disso.
          </p>
        )}
        <form action={salvarReceita}>
          <p>
            <input name="title" aria-label="Título" defaultValue={receita.title} required />
          </p>
          <p>
            <textarea name="instructions" aria-label="Modo de preparo" rows={8}
              defaultValue={receita.instructions ?? ""} />
            <small>Uma linha por passo: é por onde a lista acima é numerada.</small>
          </p>
          <p>
            <input name="servings" aria-label="Porções" inputMode="numeric"
              defaultValue={receita.servings ?? ""} />
          </p>
          <button type="submit">Salvar a receita</button>
        </form>
        <small>
          Campo que você deixar em branco volta a ficar vazio, e o worker pode preenchê-lo de novo
          numa próxima extração.
        </small>
      </section>

      <section>
        <h2>Etiquetas</h2>
        <div>
          {(todas.data ?? []).map((t) => (
            <form key={t.id} action={alternar} className="inline">
              <input type="hidden" name="tag_id" value={t.id} />
              <button type="submit" aria-pressed={ativas.has(t.id as string)}>
                {ativas.has(t.id as string) ? "✓ " : ""}{t.name}
              </button>
            </form>
          ))}
        </div>
      </section>

      <section>
        <h2>Ingredientes ({lista.length})</h2>
        <small>
          Corrigir um nome aqui vale em todo o app. Se o nome novo já existir, as duas viram uma.
        </small>
        {lista.length === 0 && <p>Nenhum ingrediente.</p>}
        <ul>
          {lista.map((i) => {
            return (
              <li key={i.ingredient_id}>
                <form action={salvar}>
                  <input type="hidden" name="ingredient_id" value={i.ingredient_id} />
                  <input
                    name="raw_text"
                    defaultValue={i.raw_text ?? ""}
                    placeholder={i.ingredients.canonical_name}
                    aria-label={`Texto de ${i.ingredients.canonical_name}`}
                  />
                  <input
                    name="quantity"
                    defaultValue={i.quantity ?? ""}
                    inputMode="decimal"
                    placeholder="qtd"
                    aria-label={`Quantidade de ${i.ingredients.canonical_name}`}
                    className="curto"
                  />
                  <input
                    name="unit"
                    defaultValue={i.unit ?? ""}
                    placeholder="unid."
                    aria-label={`Unidade de ${i.ingredients.canonical_name}`}
                    className="curto"
                  />
                  <label>
                    <input type="checkbox" name="optional" defaultChecked={i.optional} /> opcional
                  </label>
                  <button type="submit">Salvar</button>
                </form>
                <form action={remover}>
                  <input type="hidden" name="ingredient_id" value={i.ingredient_id} />
                  <button type="submit" aria-label={`Remover ${i.ingredients.canonical_name}`}>Remover</button>
                </form>
                {/* Formulario SEPARADO do de campos, de proposito: fundir troca o ingredient_id da
                    linha, e um submit so deixaria ambiguo em qual linha os campos deveriam cair. */}
                <RenomearIngrediente
                  id={i.ingredient_id}
                  nome={i.ingredients.canonical_name}
                  acao={renomear}
                />
              </li>
            );
          })}
        </ul>
        <h3>Adicionar ingrediente</h3>
        <SeletorIngrediente acoes={acoes} sugestoes={(ingredientes.data ?? []).map((i) => i.canonical_name as string)} />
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
          <textarea name="texto" rows={6} required aria-label="Transcrição" />
          <button type="submit">Enviar transcrição</button>
        </form>
      </section>
    </main>
  );
}
