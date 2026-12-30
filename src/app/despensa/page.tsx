import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/supabase/db";
import SeletorIngrediente, { type AcoesSeletor } from "@/components/SeletorIngrediente";
import RenomearIngrediente from "@/components/RenomearIngrediente";
import Icone from "@/components/Icone";
import { mensagemDeRenomear, renomearIngrediente } from "@/lib/renomear";
import SelecionarSecao from "@/components/SelecionarSecao";
import { agruparPorSecao, definirSecao, listarSecoes } from "@/lib/secoes";
import { adicionarItem, confirmarApelido, criarNovoIngrediente, editarQuantidade, removerItem } from "./actions";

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

// Toda acao de formulario simples destas telas termina numa URL LIMPA, e manda a razao da recusa
// pelo mesmo canal do aviso em vez de virar tela de erro do Next. O aviso viaja na query, entao sem
// isto a frase de uma acao continuava na tela depois da seguinte: depois de uma fusao, a pagina
// ficava em "Descartei: a anotacao da despensa (...)" e ela salvava uma quantidade em OUTRA linha
// com aquela frase ainda ao lado, parecendo que o salvar jogou algo fora.
async function remover(formData: FormData) {
  "use server";
  try {
    await removerItem(String(formData.get("ingredient_id")));
  } catch (e) {
    redirect(`/despensa?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/despensa");
  redirect("/despensa");
}

async function salvarQuantidade(formData: FormData) {
  "use server";
  try {
    await editarQuantidade(
      String(formData.get("ingredient_id")),
      String(formData.get("quantidade") ?? "")
    );
  } catch (e) {
    redirect(`/despensa?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/despensa");
  redirect("/despensa");
}

// Onde a coisa fica guardada. Revalida /comprar tambem: a tela de compras mostra a secao de cada
// faltante, e um ingrediente recategorizado aqui muda de lugar la.
async function salvarSecao(formData: FormData) {
  "use server";
  const secao = String(formData.get("secao_id") ?? "");
  try {
    await definirSecao(String(formData.get("ingredient_id")), secao === "" ? null : secao);
  } catch (e) {
    redirect(`/despensa?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/despensa");
  revalidatePath("/comprar");
  redirect("/despensa");
}

// O nome do ingrediente e um so: renomear aqui muda tambem em /ajustes e nas receitas da home,
// entao as tres revalidam. Mandar o resultado pela URL, e nao devolve-lo, e o que permite este
// formulario ser de servidor: a mensagem sobrevive ao redirect sem estado de cliente nenhum.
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
  redirect(`/despensa?aviso=${encodeURIComponent(mensagem)}`);
}

export default async function Despensa({
  searchParams,
}: {
  searchParams: Promise<{ aviso?: string }>;
}) {
  const { aviso } = await searchParams;
  const db = getDb();
  const [itens, ingredientes, secoes] = await Promise.all([
    db.from("pantry").select("ingredient_id, quantity, ingredients(canonical_name, secao_id)"),
    db.from("ingredients").select("canonical_name").order("canonical_name"),
    listarSecoes(),
  ]);
  if (itens.error) throw new Error(`despensa: ${itens.error.message}`);
  if (ingredientes.error) throw new Error(`ingredientes: ${ingredientes.error.message}`);

  const lista = (itens.data ?? [])
    .map((i) => {
      const ing = i.ingredients as unknown as { canonical_name: string; secao_id: string | null };
      return {
        id: i.ingredient_id as string,
        nome: ing.canonical_name,
        anotacao: i.quantity as string | null,
        secaoId: ing.secao_id,
      };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const grupos = agruparPorSecao(lista, secoes);

  return (
    <main data-pagina="despensa">
      <header className="faixa">
        <h1>Despensa</h1>
        <p>O que você tem em casa agora. É esta lista que decide quais receitas dá pra fazer.</p>
      </header>
      {aviso && (
        <p role="status" className="aviso">
          {aviso}
        </p>
      )}
      <section className="painel">
        <h2>Guardar o que chegou</h2>
        <SeletorIngrediente
          acoes={acoes}
          sugestoes={(ingredientes.data ?? []).map((i) => i.canonical_name as string)}
          comQuantidade
        />
      </section>
      <section className="grupo">
        <h2>
          Em casa agora <span className="contagem">{lista.length}</span>
        </h2>
        {lista.length === 0 ? (
          <p className="vazio">Nada por aqui ainda. Guarde o que tem em casa.</p>
        ) : (
          /* Um bloco por secao, na ordem em que ela anda pela cozinha, com "Sem secao" por ultimo.
             O total acima fica: e o unico numero que responde "quanto eu tenho em casa". */
          grupos.map((g) => (
            <div key={g.secao?.id ?? "sem-secao"} className="secao">
              <h3>
                {g.secao?.nome ?? "Sem seção"} <span className="contagem">{g.itens.length}</span>
              </h3>
              <ul className="itens">
                {g.itens.map((i) => (
                  <li key={i.id} className="item">
                    {/* A anotacao nao aparece mais ao lado do nome: ela E o valor do campo abaixo.
                        Mostrar nos dois lugares faria a mesma coisa duas vezes, e a versao
                        so-leitura ficaria velha enquanto o campo estivesse preenchido com outra
                        coisa. */}
                    <span className="nome-item">{i.nome}</span>
                    <form action={salvarQuantidade}>
                      <input type="hidden" name="ingredient_id" value={i.id} />
                      <input
                        name="quantidade"
                        defaultValue={i.anotacao ?? ""}
                        placeholder="quanto tem"
                        aria-label={`Quantidade de ${i.nome}`}
                      />
                      <button type="submit"><Icone nome="salvar" />Salvar</button>
                    </form>
                    <SelecionarSecao
                      ingredientId={i.id}
                      nome={i.nome}
                      secaoId={i.secaoId}
                      secoes={secoes}
                      acao={salvarSecao}
                    />
                    <RenomearIngrediente id={i.id} nome={i.nome} acao={renomear} />
                    <form action={remover}>
                      <input type="hidden" name="ingredient_id" value={i.id} />
                      {/* `destrutivo`: a ÚNICA cor da linha. Guardá-la só para o que não dá
                          para desfazer é o que a faz querer dizer algo. */}
                      <button type="submit" className="destrutivo" aria-label={`Remover ${i.nome}`}>
                        <Icone nome="remover" />Remover
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </main>
  );
}
