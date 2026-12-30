import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Icone from "@/components/Icone";
import SelecionarSecao from "@/components/SelecionarSecao";
import TenhoParecido from "@/components/TenhoParecido";
import { listaDeCompras, totalDeCoisas } from "@/lib/compras";
import { dizerQueResolve, opcoesDeParecidoEmLote } from "@/lib/conta-como";
import { listarSecoes } from "@/lib/secoes";
import { enderecoCurto, enderecosDasReceitas, semTitulo } from "@/lib/titulo";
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
  // O endereço vem à parte: `lista_de_compras()` não devolve `source_url`, e `ReceitaDeCompra` não
  // ganha campo — misturar duas consultas dentro de `listaDeCompras` esconderia a segunda ida ao
  // banco. Aqui ela NÃO batiza: o campo de dar nome vive na home e na tela da receita.
  const [receitas, secoes, enderecos] = await Promise.all([
    listaDeCompras(), listarSecoes(), enderecosDasReceitas(),
  ]);

  // As opções de "tenho parecido" dependem do ingrediente, e o mesmo ingrediente aparece em várias
  // receitas: um lote só para a tela inteira, não uma consulta por linha.
  const opcoes = await opcoesDeParecidoEmLote(
    receitas.flatMap((r) => r.itens.map((i) => i.ingredientId)),
  );
  const total = totalDeCoisas(receitas);

  return (
    <main data-pagina="compras">
      <header className="faixa">
        <h1>Comprar</h1>
        {/* Com a lista vazia a faixa não diz nada: quem explica é o bloco abaixo, e as duas
            frases juntas eram a mesma coisa dita duas vezes, empilhada. */}
        {total > 0 && (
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
        receitas.map((r) => {
          const url = enderecos.get(r.recipeId) ?? null;
          const sem = semTitulo({ title: r.titulo, source_url: url });
          return (
          <section key={r.recipeId} className="grupo">
            <h2>
              <Link href={`/receita/${r.recipeId}`}>{sem ? "Sem título" : r.titulo}</Link>{" "}
              <span className="contagem">
                {r.faltam === 1 ? "falta 1" : `faltam ${r.faltam}`}
              </span>
            </h2>
            {/* O endereço embaixo, como apoio e não como link: sem ele, duas seções "Sem título"
                nesta lista são indistinguíveis — é o anti-objetivo do desenho. */}
            {sem && <p className="endereco-receita">{enderecoCurto(url!)}</p>}
            <ul className="itens">
              {r.itens.map((i) => (
                <li key={i.ingredientId} className="item">
                  <div className="linha-item">
                    <span className="nome-item">{i.nome}</span>
                    <form action={comprar} className="comprei">
                      <input type="hidden" name="ingredient_id" value={i.ingredientId} />
                      <button type="submit" aria-label={`Comprei ${i.nome}`}>
                        <Icone nome="confirma" /> Comprei
                      </button>
                    </form>
                  </div>
                  {/* Com seção, ela é só uma etiqueta; sem, vem o seletor — categorizar no meio da
                      compra é o momento mais natural de fazer isso, e é a única outra tela onde ela
                      pode. */}
                  {i.secao && <span className="apoio">{i.secao.nome}</span>}
                  <div className="acoes-item">
                    {!i.secao && (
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
                  </div>
                </li>
              ))}
            </ul>
          </section>
          );
        })
      )}
    </main>
  );
}
