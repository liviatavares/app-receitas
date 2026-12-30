import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Icone from "@/components/Icone";
import { getDb } from "@/lib/supabase/db";
import { avisosDeNomes } from "@/lib/avisos";
import { agruparPorDistancia, filtrar, precisamDeVoce, type Linha } from "@/lib/ranking";
import { enderecoCurto, enderecosDasReceitas, semTitulo } from "@/lib/titulo";
import { editarReceita } from "@/app/receita/[id]/actions";

export const dynamic = "force-dynamic";

type Params = { etq?: string | string[]; q?: string; aviso?: string };

/**
 * Batizar uma receita sem nome pelo próprio cartão. Leva ao mesmo `editarReceita` da tela da
 * receita — nada de segundo caminho de gravação — e a recusa viaja pelo `?aviso=`, como em
 * `/ajustes`, em vez de virar tela de erro do Next.
 */
async function batizar(formData: FormData) {
  "use server";
  // Para ONDE ela volta. Batizar é o fluxo de quem tem várias receitas sem nome, e voltar para a
  // home crua desmarcava o filtro e jogava a rolagem no topo a cada nome dado — uma vez por receita.
  // O `redirect` em si fica: sem ele, um F5 depois de um POST pré-hidratação reenviaria o nome.
  //
  // A query é remontada SÓ com os parâmetros que a home conhece, em vez de reaproveitar o texto que
  // veio do campo oculto: um destino vindo do cliente, posto cru no `redirect`, é desvio aberto.
  const veio = new URLSearchParams(String(formData.get("volta") ?? ""));
  const limpa = new URLSearchParams();
  for (const etq of veio.getAll("etq")) limpa.append("etq", etq);
  const q = veio.get("q");
  if (q) limpa.set("q", q);
  const volta = (extra?: [string, string]) => {
    const p = new URLSearchParams(limpa);
    if (extra) p.set(extra[0], extra[1]);
    const texto = p.toString();
    return texto ? `/?${texto}` : "/";
  };

  try {
    await editarReceita(String(formData.get("recipe_id")), { title: String(formData.get("title") ?? "") });
  } catch (e) {
    redirect(volta(["aviso", (e as Error).message]));
  }
  revalidatePath("/");
  redirect(volta());
}

/**
 * O título do cartão, nas DUAS listas da home. Era markup repetido; virou um lugar só quando a
 * receita sem nome passou a ter endereço e campo de batizar — duas cópias discordariam no primeiro
 * conserto.
 *
 * UM link por cartão, sempre o do título: o clique mais frequente do app não pode sumir por falta
 * de nome, e o endereço é apoio para ela saber QUAL receita é — sem ele, dois cartões "Sem título"
 * são indistinguíveis.
 */
function TituloDoCartao({ recipeId, title, sourceUrl, volta }: {
  recipeId: string; title: string; sourceUrl: string | null | undefined; volta: string;
}) {
  // `null` é receita criada à mão, que nunca é "sem título"; `undefined` é endereço não lido ainda.
  const sem = !!sourceUrl && semTitulo({ title, source_url: sourceUrl });
  const endereco = sem ? enderecoCurto(sourceUrl!) : "";
  return (
    <>
      <h3 className="titulo-cartao">
        <Link href={`/receita/${recipeId}`}>{sem ? "Sem título" : title}</Link>
      </h3>
      {sem && (
        <>
          <p className="endereco-receita">{endereco}</p>
          <form action={batizar} className="batizar">
            <input type="hidden" name="recipe_id" value={recipeId} />
            <input type="hidden" name="volta" value={volta} />
            {/* `aria-label` com o endereço dentro: "dar um nome" sozinho se repetiria em cada
                cartão sem título, e a leitura de tela não diria qual receita é qual. */}
            <input name="title" required placeholder="dar um nome…"
              aria-label={`Dar um nome à receita de ${endereco}`} />
            <button type="submit">OK</button>
          </form>
        </>
      )}
    </>
  );
}

async function normalizar(termo: string): Promise<string> {
  const { data, error } = await getDb().rpc("normalize_ingredient", { t: termo });
  if (error) throw new Error(`normalize_ingredient: ${error.message}`);
  return (data ?? "") as string;
}

function motivo(r: Linha): string {
  if (r.status === "failed") return "não consegui extrair";
  if (r.status === "pending") return "na fila de extração";
  if (r.status === "processing") return "sendo extraída";
  return "sem ingredientes";
}

/**
 * O selo de situação. O guia é explícito: cor nunca aparece sozinha — sempre com ícone e texto.
 * É o que mantém a tela legível para quem não distingue verde de vermelho.
 */
function Selo({ linha }: { linha: Linha }) {
  if (linha.missing_count === 0) {
    /* Com um obrigatório na no-list, "Você tem tudo" seco mentiria: ela não TEM bacon, ela só não
       vai usá-lo. A frase diz o que é verdade — tudo que ela usa está em casa — e assim a home
       para de se contradizer com a lista de compras, que ignora a no-list pela mesma regra.
       O "contém bacon" acima não resolve isto: ele aparece igual quando ela tem o bacon. */
    const queUsa = linha.nolist_names.length > 0 ? " que usa" : "";
    return <p className="selo pronta"><Icone nome="confirma" /> Você tem tudo{queUsa}</p>;
  }
  const classe = linha.missing_count === 1 ? "falta" : "falta2";
  return (
    <p className={`selo ${classe}`}>
      <Icone nome="falta" /> Falta: {linha.missing_names.join(", ")}
    </p>
  );
}

function Cartao({ linha, endereco, volta }: {
  linha: Linha; endereco: string | null | undefined; volta: string;
}) {
  const avisos = avisosDeNomes(linha.no_list_hits);
  return (
    <li className="cartao">
      <TituloDoCartao recipeId={linha.recipe_id} title={linha.title} sourceUrl={endereco}
        volta={volta} />
      {linha.status === "incomplete" && <p className="apoio">receita incompleta</p>}
      {linha.tags.length > 0 && <p className="apoio">{linha.tags.join(", ")}</p>}
      {avisos.length > 0 && (
        <p className="selo nolist"><Icone nome="nolist" /> {avisos.join(", ")}</p>
      )}
      <Selo linha={linha} />
      {/* A troca não conta como faltante — decisão dela, 29/12/2026 — então o selo acima pode
          dizer "Você tem tudo" para uma receita que só sai com um substituto. Esta linha é o
          troco que o desenho prometeu: a home não nomeia a troca (é a receita que nomeia), mas
          diz que existe, para ela não escolher achando que tem o nome exato de tudo. */}
      {linha.outro_tipo_count > 0 && (
        <p className="apoio">
          {linha.outro_tipo_count} troca{linha.outro_tipo_count > 1 ? "s" : ""} de tipo
        </p>
      )}
    </li>
  );
}

function Grupo({ nome, linhas, enderecos, volta, recolhivel = false }: {
  nome: string; linhas: Linha[]; enderecos: Map<string, string | null>; volta: string; recolhivel?: boolean;
}) {
  const miolo =
    linhas.length === 0
      ? <p className="vazio">Nada por enquanto. Quando a despensa tiver o que falta, a receita aparece aqui.</p>
      : <ul className="cartoes">{linhas.map((r) => (
          <Cartao key={r.recipe_id} linha={r} endereco={enderecos.get(r.recipe_id)} volta={volta} />
        ))}</ul>;

  const titulo = <>{nome} <span className="contagem">{linhas.length}</span></>;

  // "Falta 2 ou mais" nasce recolhido: é a lista mais comprida e a menos urgente.
  return (
    <section className="grupo">
      {recolhivel ? (
        <details>
          <summary><h2>{titulo}</h2></summary>
          {miolo}
        </details>
      ) : (
        <>
          <h2>{titulo}</h2>
          {miolo}
        </>
      )}
    </section>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const etiquetas = [p.etq ?? []].flat();
  const busca = (p.q ?? "").trim();

  const db = getDb();
  const [dist, tags, buscaNorm, enderecos] = await Promise.all([
    db.rpc("recipe_distances"),
    db.from("tags").select("name").order("name"),
    busca ? normalizar(busca) : Promise.resolve(""),
    // `recipe_distances()` não devolve `source_url`: uma consulta a mais para a tela inteira, e
    // não coluna nova na função — decisão de 30/12/2026, para uma mudança de apresentação não
    // custar migração de derruba-e-recria na base de uso.
    enderecosDasReceitas(),
  ]);
  if (dist.error) throw new Error(`recipe_distances: ${dist.error.message}`);
  if (tags.error) throw new Error(`tags: ${tags.error.message}`);

  // A query de onde ela está, para o batizar devolvê-la aqui em vez da home crua.
  const aqui = new URLSearchParams();
  for (const etq of etiquetas) aqui.append("etq", etq);
  if (busca) aqui.set("q", busca);
  const volta = aqui.toString();

  const todas = (dist.data ?? []) as Linha[];
  const g = agruparPorDistancia(filtrar(todas, { etiquetas, buscaNormalizada: buscaNorm }));
  // Sem filtro de etiqueta: a receita que falhou não tem etiqueta e sumiria justo aqui.
  const atencao = precisamDeVoce(filtrar(todas, { buscaNormalizada: buscaNorm }));

  return (
    <main data-pagina="receitas">
      {/* A recusa de `batizar` chega por aqui, no mesmo formato de `/ajustes` e da receita. */}
      {p.aviso && <p role="status" className="aviso">{p.aviso}</p>}
      {/* UM formulário só, envolvendo a faixa E as pílulas. Em dois formulários, cada um
          precisava carregar o parâmetro do outro como campo oculto — e o oculto só sabe o que
          está na URL, não o que ela acabou de digitar. Resultado: digitar "bolo", marcar "doce"
          e clicar em Filtrar devolvia a home filtrada por doce com a busca apagada. */}
      <form method="get">
        <header className="faixa">
          <div>
            <h1>Receitas</h1>
            <p>Veja o que dá pra fazer com o que você tem em casa.</p>
          </div>
          <div className="busca">
            <label className="campo-busca">
              <Icone nome="busca" />
              <input
                type="search"
                name="q"
                defaultValue={busca}
                placeholder="Buscar pelo título"
                aria-label="Buscar pelo título"
              />
            </label>
            {/* Com mouse, Enter não é caminho: o campo precisa de um botão ao lado. */}
            <button type="submit">Buscar</button>
          </div>
        </header>

        <div className="filtros">
          <div className="etiquetas">
            {(tags.data ?? []).map((t) => (
              <label key={t.name} className="pilula">
                <input type="checkbox" name="etq" value={t.name} defaultChecked={etiquetas.includes(t.name)} />
                <span>{t.name}</span>
              </label>
            ))}
          </div>
          <button type="submit">Filtrar</button>
          <Link href="/" className="acao-texto">Limpar</Link>
        </div>
      </form>

      <div className="grupos">
        <Grupo nome="Dá pra fazer agora" linhas={g.agora} enderecos={enderecos} volta={volta} />
        <Grupo nome="Falta 1 coisa" linhas={g.falta1} enderecos={enderecos} volta={volta} />
        <Grupo nome="Falta 2 ou mais" linhas={g.falta2mais} enderecos={enderecos} volta={volta} recolhivel />
      </div>

      {atencao.length > 0 && (
        <section className="grupo precisam">
          <h2>Precisam de você <span className="contagem">{atencao.length}</span></h2>
          <p className="apoio">
            Receitas que ainda não têm ingredientes. Abra para ver o vídeo ou colar a transcrição.
          </p>
          <ul className="cartoes">
            {atencao.map((r) => (
              <li key={r.recipe_id} className="cartao">
                <TituloDoCartao recipeId={r.recipe_id} title={r.title}
                  sourceUrl={enderecos.get(r.recipe_id)} volta={volta} />
                <p className="apoio">{motivo(r)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
