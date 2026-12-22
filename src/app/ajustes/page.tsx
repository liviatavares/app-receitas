import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/supabase/db";
import SeletorIngrediente, { type AcoesSeletor } from "@/components/SeletorIngrediente";
import {
  basicoAdicionarPorNome,
  confirmarApelidoBasico,
  confirmarApelidoNoList,
  criarNovoBasico,
  criarNovoNoList,
  noListAdicionarPorNome,
  removerBasico,
  removerNoList,
} from "./actions";

export const dynamic = "force-dynamic";

// As actions de domínio não conhecem o Next; a revalidação fica aqui.
function acoesDe(
  adicionar: (nome: string) => ReturnType<AcoesSeletor["adicionar"]>,
  apelido: (nome: string, id: string) => ReturnType<AcoesSeletor["confirmarApelido"]>,
  novo: (nome: string) => ReturnType<AcoesSeletor["criarNovo"]>,
): AcoesSeletor {
  return {
    async adicionar(nome) {
      "use server";
      const r = await adicionar(nome);
      revalidatePath("/ajustes");
      return r;
    },
    async confirmarApelido(nome, ingredientId) {
      "use server";
      const r = await apelido(nome, ingredientId);
      revalidatePath("/ajustes");
      return r;
    },
    async criarNovo(nome) {
      "use server";
      const r = await novo(nome);
      revalidatePath("/ajustes");
      return r;
    },
  };
}

async function tirarBasico(formData: FormData) {
  "use server";
  await removerBasico(String(formData.get("ingredient_id")));
  revalidatePath("/ajustes");
}

async function tirarDaNoList(formData: FormData) {
  "use server";
  await removerNoList(String(formData.get("ingredient_id")));
  revalidatePath("/ajustes");
}

type Item = { id: string; nome: string };

async function ler(tabela: "assumed_basics" | "no_list"): Promise<Item[]> {
  const { data, error } = await getDb().from(tabela).select("ingredient_id, ingredients(canonical_name)");
  if (error) throw new Error(`${tabela}: ${error.message}`);
  return (data ?? [])
    .map((i) => ({
      id: i.ingredient_id as string,
      nome: (i.ingredients as unknown as { canonical_name: string }).canonical_name,
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

function Lista({ itens, acao, vazio }: { itens: Item[]; acao: (f: FormData) => Promise<void>; vazio: string }) {
  if (itens.length === 0) return <p>{vazio}</p>;
  return (
    <ul style={{ listStyle: "none", padding: 0 }}>
      {itens.map((i) => (
        <li key={i.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0" }}>
          <span>{i.nome}</span>
          <form action={acao}>
            <input type="hidden" name="ingredient_id" value={i.id} />
            <button type="submit" aria-label={`Remover ${i.nome}`}>
              Remover
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}

export default async function Ajustes() {
  const [basicos, noList, ingredientes] = await Promise.all([
    ler("assumed_basics"),
    ler("no_list"),
    getDb().from("ingredients").select("canonical_name").order("canonical_name"),
  ]);
  if (ingredientes.error) throw new Error(`ingredientes: ${ingredientes.error.message}`);
  const sugestoes = (ingredientes.data ?? []).map((i) => i.canonical_name as string);

  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: 16 }}>
      <h1>Ajustes</h1>

      <section>
        <h2>Básicos presumidos ({basicos.length})</h2>
        <p>
          Coisas que o app trata como se sempre houvesse na cozinha: não contam como faltantes.
          É uma lista de nomes, não uma categoria: tirar um item daqui faz ele voltar a contar como faltante, a não ser que esteja na despensa.
        </p>
        <SeletorIngrediente
          acoes={acoesDe(basicoAdicionarPorNome, confirmarApelidoBasico, criarNovoBasico)}
          sugestoes={sugestoes}
          rotuloCampo="Ingrediente presumido"
          rotuloBotao="Presumir"
        />
        <Lista itens={basicos} acao={tirarBasico} vazio="Nenhum básico presumido." />
      </section>

      <section>
        <h2>No-list ({noList.length})</h2>
        <p>
          Coisas que você não quer comer. Nas suas receitas salvas elas só aparecem como aviso
          (&ldquo;contém coentro&rdquo;): a receita continua na lista.
        </p>
        <SeletorIngrediente
          acoes={acoesDe(noListAdicionarPorNome, confirmarApelidoNoList, criarNovoNoList)}
          sugestoes={sugestoes}
          rotuloCampo="Ingrediente da no-list"
          rotuloBotao="Adicionar à no-list"
        />
        <Lista itens={noList} acao={tirarDaNoList} vazio="A no-list está vazia." />
      </section>
    </main>
  );
}
