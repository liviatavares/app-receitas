import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Icone from "@/components/Icone";
import SelecionarSecao from "@/components/SelecionarSecao";
import TenhoParecido from "@/components/TenhoParecido";
import { listaDeCompras, totalDeCoisas } from "@/lib/compras";
import { dizerQueResolve, opcoesDeParecido } from "@/lib/conta-como";
import { listarSecoes } from "@/lib/secoes";
import { guardarIngredienteEm, marcarComprado } from "./actions";

export const dynamic = "force-dynamic";

// Toda ação desta tela termina em URL limpa, e manda a razão da recusa pelo mesmo canal do aviso,
// como na despensa e nos ajustes: sem isso a frase de uma ação continuaria na tela depois da
// seguinte, parecendo que a última foi que a causou.
async function comprar(formData: FormData) {
  "use server";
  try {
    await marcarComprado(String(formData.get("ingredient_id")));
  } catch (e) {
    redirect(`/comprar?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  // A despensa ganhou o item, e a home pode ter mudado de grupo: as três revalidam.
  revalidatePath("/comprar");
  revalidatePath("/despensa");
  revalidatePath("/");
  redirect("/comprar");
}

async function guardarEm(formData: FormData) {
  "use server";
  const secao = String(formData.get("secao_id") ?? "");
  try {
    await guardarIngredienteEm(String(formData.get("ingredient_id")), secao === "" ? null : secao);
  } catch (e) {
    redirect(`/comprar?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/comprar");
  revalidatePath("/despensa");
  redirect("/comprar");
}

async function parecido(formData: FormData) {
  "use server";
  let mensagem: string;
  try {
    mensagem = await dizerQueResolve(
      String(formData.get("ingredient_id")),
      String(formData.get("geral") ?? ""),
    );
  } catch (e) {
    mensagem = e instanceof Error ? e.message : String(e);
  }
  // O par muda o que falta em TODA receita que pede aquilo, e aparece em /ajustes para desfazer.
  revalidatePath("/comprar");
  revalidatePath("/");
  revalidatePath("/ajustes");
  redirect(`/comprar?aviso=${encodeURIComponent(mensagem)}`);
}

export default async function Comprar({
  searchParams,
}: {
  searchParams: Promise<{ aviso?: string }>;
}) {
  const { aviso } = await searchParams;
  const [receitas, secoes] = await Promise.all([listaDeCompras(), listarSecoes()]);

  // As opções de "tenho parecido" dependem do ingrediente, e o mesmo ingrediente aparece em várias
  // receitas: uma consulta por ingrediente DISTINTO, não por linha da tela.
  const ids = [...new Set(receitas.flatMap((r) => r.itens.map((i) => i.ingredientId)))];
  const opcoes = new Map(
    await Promise.all(ids.map(async (id) => [id, await opcoesDeParecido(id)] as const)),
  );
  const total = totalDeCoisas(receitas);

  return (
    <main data-pagina="compras">
      <header className="faixa">
        <h1>Comprar</h1>
        {total === 0 ? (
          <p>Tudo que as suas receitas pedem você tem.</p>
        ) : (
          <p>
            {total} {total === 1 ? "coisa" : "coisas"}, em {receitas.length}{" "}
            {receitas.length === 1 ? "receita" : "receitas"}. Começa pelas de cima: são as que estão
            mais perto de dar.
          </p>
        )}
      </header>
      {aviso && (
        <p role="status" className="aviso">
          {aviso}
        </p>
      )}
      {receitas.length === 0 ? (
        <p className="vazio">Nada a comprar: tudo que as suas receitas pedem você tem.</p>
      ) : (
        receitas.map((r) => (
          <section key={r.recipeId} className="grupo">
            <h2>
              <Link href={`/receita/${r.recipeId}`}>{r.titulo}</Link>{" "}
              <span className="contagem">
                {r.faltam === 1 ? "falta 1" : `faltam ${r.faltam}`}
              </span>
            </h2>
            <ul className="itens">
              {r.itens.map((i) => (
                <li key={i.ingredientId} className="item">
                  <form action={comprar}>
                    <input type="hidden" name="ingredient_id" value={i.ingredientId} />
                    <button type="submit" aria-label={`Comprei ${i.nome}`}>
                      <Icone nome="confirma" /> comprei
                    </button>
                  </form>
                  <span className="nome-item">{i.nome}</span>
                  {/* Com seção, ela é só uma etiqueta; sem, vem o seletor — categorizar no meio da
                      compra é o momento mais natural de fazer isso, e é a única outra tela onde ela
                      pode. */}
                  {i.secao ? (
                    <span className="apoio">{i.secao.nome}</span>
                  ) : (
                    <SelecionarSecao
                      ingredientId={i.ingredientId}
                      nome={i.nome}
                      secaoId={null}
                      secoes={secoes}
                      acao={guardarEm}
                    />
                  )}
                  <TenhoParecido
                    ingredientId={i.ingredientId}
                    nome={i.nome}
                    opcoes={opcoes.get(i.ingredientId) ?? []}
                    acao={parecido}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </main>
  );
}
