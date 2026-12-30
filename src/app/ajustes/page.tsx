import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/supabase/db";
import SeletorIngrediente, { type AcoesSeletor } from "@/components/SeletorIngrediente";
import RenomearIngrediente from "@/components/RenomearIngrediente";
import Par from "@/components/Par";
import {
  candidatosDePar,
  desligarPar,
  ligarPar,
  mensagemDePar,
  recusarPar,
  resolverExistente,
} from "@/lib/conta-como";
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

// As tres funcoes da secao "O que resolve o que". Revalidam TRES telas, nao duas: confirmar um par
// muda a contagem de faltantes, e e a home que mostra essa contagem.
//
// Ligar termina com aviso, e nao com URL limpa como tirar/recusar: o efeito dela acontece em telas
// que ela nao esta olhando (a home muda de faixa, a receita muda de selo). Tirar e recusar dizem o
// que fizeram sumindo a linha, na frente dela.
async function ligar(formData: FormData) {
  "use server";
  let mensagem: string;
  try {
    // O lado esquerdo é escolhido entre os que já existem, nunca criado: ver `resolverExistente`.
    const marcado = String(formData.get("ingredient_id") ?? "");
    const esquerdo = marcado
      ? { id: marcado, canonical_name: String(formData.get("rotulo") ?? "") }
      : await resolverExistente(String(formData.get("nome") ?? ""));
    const geral = await ligarPar(esquerdo.id, String(formData.get("geral") ?? ""));
    // O nome que a frase diz é o CANÔNICO, não o que ela digitou: digitar "Queijos" e ler
    // 'Agora "queijos" resolve …' seria o app falando de um ingrediente que não existe.
    const nome = esquerdo.canonical_name;
    mensagem = mensagemDePar(nome, geral);
  } catch (e) {
    mensagem = e instanceof Error ? e.message : String(e);
  }
  revalidatePath("/ajustes");
  revalidatePath("/");
  redirect(`/ajustes?aviso=${encodeURIComponent(mensagem)}`);
}

async function desfazerPar(formData: FormData) {
  "use server";
  try {
    // Os dois lados, e a ação RECUSA quando falta o geral: desfazer só o que ela apontou. Com
    // `ovo` resolvendo `clara` e `gema`, apagar por ingrediente levaria o par que ela não tocou.
    const esquerdo = String(formData.get("ingredient_id") ?? "");
    const geral = String(formData.get("geral_id") ?? "");
    if (!esquerdo || !geral) throw new Error("desfazer par: falta um dos dois lados.");
    await desligarPar(esquerdo, geral);
  } catch (e) {
    redirect(`/ajustes?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/ajustes");
  revalidatePath("/");
  redirect("/ajustes");
}

async function naoResolve(formData: FormData) {
  "use server";
  try {
    await recusarPar(
      String(formData.get("ingredient_id")),
      String(formData.get("geral_id")),
    );
  } catch (e) {
    redirect(`/ajustes?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/ajustes");
  redirect("/ajustes");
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

type ParSalvo = { id: string; nome: string; geralId: string; geral: string };

// As duas pontas sao a MESMA tabela, entao cada lado precisa dizer por qual chave estrangeira
// entrou: sem os nomes das constraints o PostgREST nao sabe qual `ingredients` e qual.
async function lerPares(): Promise<ParSalvo[]> {
  const { data, error } = await getDb()
    .from("conta_como")
    .select(
      "ingredient_id, geral_id, " +
        "filho:ingredients!conta_como_ingredient_id_fkey(canonical_name), " +
        "geral:ingredients!conta_como_geral_id_fkey(canonical_name)",
    );
  if (error) throw new Error(`conta_como: ${error.message}`);
  // O `select` montado por concatenação não é literal, e sem literal o cliente não deriva o tipo
  // do embed; a forma está logo acima, na própria consulta.
  type Linha = {
    ingredient_id: string;
    geral_id: string;
    filho: { canonical_name: string };
    geral: { canonical_name: string };
  };
  // Dois nomes na ordenação porque um ingrediente dela tem vários pares desde a 0023: sem o
  // segundo critério, `ovo resolve clara` e `ovo resolve gema` trocariam de lugar entre carregadas.
  return ((data ?? []) as unknown as Linha[])
    .map((p) => ({
      id: p.ingredient_id,
      nome: p.filho.canonical_name,
      geralId: p.geral_id,
      geral: p.geral.canonical_name,
    }))
    .sort((a, b) =>
      a.nome.localeCompare(b.nome, "pt-BR") || a.geral.localeCompare(b.geral, "pt-BR"));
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
  const [basicos, noList, ingredientes, pares, propostos] = await Promise.all([
    ler("assumed_basics"),
    ler("no_list"),
    getDb().from("ingredients").select("canonical_name").order("canonical_name"),
    lerPares(),
    candidatosDePar(),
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

      <section className="painel">
        <h2>
          O que resolve o quê <span className="contagem">{pares.length}</span>
        </h2>
        <p>
          Pares que valem na <em>sua</em> cozinha: quando você tem um, o app para de dizer que
          falta o outro. Não é apelido — apelido é o mesmo ingrediente com dois nomes. Aqui são
          dois ingredientes diferentes, e um deles resolve o outro.
        </p>

        {pares.length === 0 ? (
          <p className="vazio">Nenhum par ainda.</p>
        ) : (
          <ul className="itens">
            {pares.map((p) => (
              <Par
                key={`${p.id}-${p.geralId}`}
                id={p.id}
                nome={p.nome}
                geralId={p.geralId}
                geral={p.geral}
                acao={desfazerPar}
              />
            ))}
          </ul>
        )}

        {propostos.length > 0 && (
          <ul className="itens">
            {propostos.map((c) => (
              <li key={`${c.ingredient_id}-${c.geral_id}`} className="proposta">
                <p>
                  <strong>{c.nome}</strong> e <strong>{c.geral}</strong> — na sua cozinha, uma
                  resolve a outra?
                </p>
                {/* As DUAS consequências, porque são as duas regras que um clique liga. Dizer
                    só uma esconde dela que a relação vale nos dois sentidos — e é o sentido
                    calado que depois a surpreende numa receita que ela nem estava olhando. */}
                <p className="consequencia">
                  Confirmando: a receita que pede <strong>{c.geral}</strong> passa a dizer que
                  você tem <strong>{c.nome}</strong>, em vez de dizer que falta — e a que pede{" "}
                  <strong>{c.nome}</strong> fica resolvida se você tiver só{" "}
                  <strong>{c.geral}</strong>.
                </p>
                <div className="respostas">
                  <form action={ligar}>
                    <input type="hidden" name="ingredient_id" value={c.ingredient_id} />
                    <input type="hidden" name="geral" value={c.geral} />
                    <input type="hidden" name="rotulo" value={c.nome} />
                    <button type="submit" aria-label={`Resolve: ${c.nome} e ${c.geral}`}>
                      Resolve
                    </button>
                  </form>
                  <form action={naoResolve}>
                    <input type="hidden" name="ingredient_id" value={c.ingredient_id} />
                    <input type="hidden" name="geral_id" value={c.geral_id} />
                    <button type="submit" aria-label={`Não resolve: ${c.nome} e ${c.geral}`}>
                      Não resolve
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}

        <form action={ligar} className="par-a-mao">
          <label>
            Ingrediente
            <input name="nome" list="ingredientes-do-par" required />
          </label>
          <label>
            Resolve quando a receita pede
            <input name="geral" list="ingredientes-do-par" required />
          </label>
          <datalist id="ingredientes-do-par">
            {sugestoes.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <button type="submit">Ligar</button>
        </form>
      </section>
    </main>
  );
}
