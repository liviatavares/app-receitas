import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/supabase/db";
import SeletorIngrediente, { type AcoesSeletor } from "@/components/SeletorIngrediente";
import RenomearIngrediente from "@/components/RenomearIngrediente";
import { mensagemDeRenomear, renomearIngrediente } from "@/lib/renomear";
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

// Toda acao de formulario simples destas telas termina numa URL LIMPA, e manda a razao da recusa
// pelo mesmo canal do aviso em vez de virar tela de erro do Next. O aviso viaja na query, entao sem
// isto a frase de uma acao continuava na tela depois da seguinte: depois de uma fusao, a pagina
// ficava em "Descartei: a anotacao da despensa (...)" e ela salvava uma quantidade em OUTRA linha
// com aquela frase ainda ao lado, parecendo que o salvar jogou algo fora.
async function tirarBasico(formData: FormData) {
  "use server";
  try {
    await removerBasico(String(formData.get("ingredient_id")));
  } catch (e) {
    redirect(`/ajustes?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/ajustes");
  redirect("/ajustes");
}

async function tirarDaNoList(formData: FormData) {
  "use server";
  try {
    await removerNoList(String(formData.get("ingredient_id")));
  } catch (e) {
    redirect(`/ajustes?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/ajustes");
  redirect("/ajustes");
}

// UMA so funcao para as duas listas: renomear nao depende de qual lista mostrou o nome. Igual a da
// despensa, de proposito — as duas revalidam as tres telas porque o nome e um so em todas elas.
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
  revalidatePath("/despensa");
  revalidatePath("/ajustes");
  revalidatePath("/");
  redirect(`/ajustes?aviso=${encodeURIComponent(mensagem)}`);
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

// `Lista` fica funcao LOCAL deste arquivo: as duas listas daqui sao identicas, e a da despensa nao
// e (tem anotacao de quantidade). Extrair um componente de lista compartilhado seria abstrair por
// cima de duas coisas diferentes — o que de fato se compartilha e o formulario de renomear.
function Lista({
  itens,
  acao,
  renomear,
  vazio,
}: {
  itens: Item[];
  acao: (f: FormData) => Promise<void>;
  renomear: (f: FormData) => Promise<void>;
  vazio: string;
}) {
  if (itens.length === 0) return <p className="vazio">{vazio}</p>;
  return (
    <ul className="itens">
      {itens.map((i) => (
        <li key={i.id} className="item">
          <span className="nome-item">{i.nome}</span>
          <RenomearIngrediente id={i.id} nome={i.nome} acao={renomear} />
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

export default async function Ajustes({
  searchParams,
}: {
  searchParams: Promise<{ aviso?: string }>;
}) {
  const { aviso } = await searchParams;
  const [basicos, noList, ingredientes] = await Promise.all([
    ler("assumed_basics"),
    ler("no_list"),
    getDb().from("ingredients").select("canonical_name").order("canonical_name"),
  ]);
  if (ingredientes.error) throw new Error(`ingredientes: ${ingredientes.error.message}`);
  const sugestoes = (ingredientes.data ?? []).map((i) => i.canonical_name as string);

  return (
    <main data-pagina="ajustes">
      <header className="faixa">
        <h1>Ajustes</h1>
        <p>As duas listas que mudam como o app lê as suas receitas.</p>
      </header>
      {aviso && (
        <p role="status" className="aviso">
          {aviso}
        </p>
      )}

      <section className="painel">
        <h2>
          Básicos presumidos <span className="contagem">{basicos.length}</span>
        </h2>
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
        <Lista itens={basicos} acao={tirarBasico} renomear={renomear} vazio="Nenhum básico presumido." />
      </section>

      <section className="painel">
        <h2>
          No-list <span className="contagem">{noList.length}</span>
        </h2>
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
        <Lista itens={noList} acao={tirarDaNoList} renomear={renomear} vazio="A no-list está vazia." />
      </section>
    </main>
  );
}
