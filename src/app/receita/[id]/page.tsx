import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/supabase/db";
import { avisosDaReceita, substitutos, trocasDeNomes } from "@/lib/avisos";
import type { Linha } from "@/lib/ranking";
import Icone from "@/components/Icone";
import { passosDoPreparo } from "@/lib/passos";
import RenomearIngrediente from "@/components/RenomearIngrediente";
import { mensagemDeRenomear, renomearIngrediente } from "@/lib/renomear";
import SeletorIngrediente, { type AcoesSeletor } from "@/components/SeletorIngrediente";
import TenhoParecido from "@/components/TenhoParecido";
import { dizerQueResolve, opcoesDeParecidoEmLote } from "@/lib/conta-como";
import {
  adicionarIngrediente,
  alternarEtiqueta,
  colarTranscricao,
  confirmarApelidoNaReceita,
  criarNovoNaReceita,
  editarIngrediente,
  editarReceita,
  removerIngrediente,
  removerReceita,
} from "./actions";

import { semTitulo, tituloParaGravar, type ReceitaComEndereco } from "@/lib/titulo";

export const dynamic = "force-dynamic";

type Ingrediente = {
  ingredient_id: string;
  raw_text: string | null;
  quantity: number | null;
  unit: string | null;
  optional: boolean;
  ingredients: { canonical_name: string };
};

// O par feito daqui muda o que falta em TODA receita que pede aquilo, e aparece em /ajustes para
// ela desfazer. Mesma frase da outra tela: a relação não pode ser descrita de dois jeitos.
async function parecido(formData: FormData) {
  "use server";
  const id = String(formData.get("recipe_id") ?? "");
  let mensagem: string;
  try {
    mensagem = await dizerQueResolve(
      String(formData.get("ingredient_id")),
      String(formData.get("geral") ?? ""),
    );
  } catch (e) {
    mensagem = e instanceof Error ? e.message : String(e);
  }
  revalidatePath(`/receita/${id}`);
  revalidatePath("/");
  revalidatePath("/comprar");
  revalidatePath("/ajustes");
  redirect(`/receita/${id}?aviso=${encodeURIComponent(mensagem)}`);
}

export default async function Receita(
  { params, searchParams }: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ aviso?: string; remover?: string }>;
  },
) {
  const { id } = await params;
  const { aviso, remover: confirmando } = await searchParams;
  const caminho = `/receita/${id}`;
  const db = getDb();

  const { data: receita, error } = await db
    .from("recipes").select("id, title, source_url, instructions, status").eq("id", id).maybeSingle();
  if (error) throw new Error(`receita: ${error.message}`);
  if (!receita) notFound();
  // O par que decide "esta receita ainda não tem nome", num `const` próprio: dentro das server
  // actions abaixo o fechamento não carrega a garantia do `notFound()` acima, e `tsc` volta a ver
  // `receita` como possivelmente nula.
  const comEndereco: ReceitaComEndereco = { title: receita.title, source_url: receita.source_url };

  const [itens, todas, ligadas, ingredientes, avisos, dist] = await Promise.all([
    db.from("recipe_ingredients")
      .select("ingredient_id, raw_text, quantity, unit, optional, ingredients(canonical_name)")
      .eq("recipe_id", id),
    db.from("tags").select("id, name").order("name"),
    db.from("recipe_tags").select("tag_id").eq("recipe_id", id),
    db.from("ingredients").select("canonical_name").order("canonical_name"),
    avisosDaReceita(id),
    db.rpc("recipe_distances"),
  ]);
  for (const r of [itens, todas, ligadas, ingredientes, dist]) if (r.error) throw new Error(`receita: ${r.error.message}`);

  // Quem falta vem da MESMA função que alimenta a home: se a receita calculasse por conta
  // própria, o cartão poderia dizer "falta leite" e a receita dizer que você tem.
  const linha = ((dist.data ?? []) as Linha[]).find((r) => r.recipe_id === id);
  const faltantes = new Set(linha?.missing_names ?? []);
  // Os que não contam como faltantes porque ela não usa aquilo. Vêm em coluna PRÓPRIA do banco, e
  // não de `no_list_hits`: aquela lista inclui o que ela tem, e a linha de `cominho` na despensa
  // diria "você não usa" em vez de "você tem".
  const naNoList = new Set(linha?.nolist_names ?? []);
  // Só os faltantes ganham o controle: é na linha deles que ela discorda do app. Um lote só para a
  // receita inteira — as listas que a resposta usa são as mesmas para todos eles.
  const idDoFaltante = new Map(
    [...faltantes].map((nome) => [
      nome,
      ((itens.data ?? []) as unknown as Ingrediente[])
        .find((i) => i.ingredients.canonical_name === nome)?.ingredient_id,
    ]),
  );
  const porId = await opcoesDeParecidoEmLote(
    [...idDoFaltante.values()].filter((id): id is string => id !== undefined),
  );
  const parecidos = new Map(
    [...idDoFaltante].map(([nome, id]) => [nome, (id && porId.get(id)) || []]),
  );
  const lista = ((itens.data ?? []) as unknown as Ingrediente[]).sort((a, b) =>
    a.ingredients.canonical_name.localeCompare(b.ingredients.canonical_name, "pt-BR"),
  );

  // Quem cobre cada linha que ela não tem pelo nome exato. Por ingrediente, porque é na linha do
  // ingrediente que ela olha quando está de pé na cozinha. Os três conjuntos vão juntos porque o
  // par resolve nos dois sentidos e só um deles vira "outro tipo" no banco.
  const cobertoPor = new Map(
    (
      await trocasDeNomes(
        linha?.outro_tipo_names ?? [],
        linha ? lista.map((i) => i.ingredients.canonical_name) : [],
        linha?.missing_names ?? [],
      )
    ).map((t) => [t.pede, t]),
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
      // Sem `servings`: o campo saiu do formulário (30/12/2026) e mandar "" aqui APAGARIA o que o
      // worker extraiu. A chave ausente é o que faz `editarReceita` não tocar na coluna.
      // `tituloParaGravar` devolve `undefined` quando ela salva uma receita SEM nome deixando o
      // campo vazio: a chave ausente faz `editarReceita` não tocar na coluna, do mesmo jeito que
      // `servings` acima. Sem isso, o guarda de título em branco recusaria o formulário inteiro e
      // o modo de preparo não entraria.
      const titulo = tituloParaGravar(String(formData.get("title") ?? ""), comEndereco);
      await editarReceita(id, {
        ...(titulo === undefined ? {} : { title: titulo }),
        instructions: String(formData.get("instructions") ?? ""),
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
    // SEM `redirect` aqui, de propósito. As etiquetas ficam logo abaixo do formulário de Título e
    // Modo de preparo, e um `redirect` — mesmo para esta mesma página — faz o roteador trocar a
    // árvore da rota: os campos voltam ao que está gravado e o que ela digitou e ainda não salvou
    // se perde. Medido: com o `redirect`, o texto digitado era apagado pelo clique na etiqueta;
    // sem ele, a revalidação redesenha no lugar e o que está no campo continua lá.
    // O `redirect` segue nas outras ações por causa do reenvio num F5 depois de um POST feito antes
    // da hidratação. Aqui o preço era perder trabalho dela a cada etiqueta, e o reenvio de um
    // alternar apenas religa o que ela acabou de desligar, à vista dela.
  }
  async function pedirParaRemover() {
    "use server";
    // Não apaga nada: só abre a confirmação, que é uma tela e não um `confirm()` do navegador.
    redirect(`${caminho}?remover=1`);
  }
  async function apagarReceita() {
    "use server";
    const nome = await removerReceita(id);
    revalidatePath("/");
    revalidatePath("/comprar");
    revalidatePath("/importar");
    // Para a home, e não de volta para esta tela: a receita já não existe, e ficar aqui daria 404.
    redirect(`/?aviso=${encodeURIComponent(`"${nome}" foi removida.`)}`);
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
    <main data-pagina="receitas">
      <header className="faixa">
        <p className="volta">
          <Link href="/">
            <Icone nome="voltar" /> Receitas
          </Link>
        </p>
        {/* Sem nome, a faixa diz "Sem título" em vez do endereço: não é link vazando, é título
            que falta. O endereço fica no cartão da home, que é por onde ela chega aqui. */}
        <h1>{semTitulo(receita) ? "Sem título" : receita.title}</h1>
        {/* O selo da faixa diz o mesmo que o cartão da home dizia — ela chegou aqui por ele. */}
        {linha &&
          (linha.missing_count === 0 ? (
            <p className="selo pronta">
              <Icone nome="confirma" /> Você tem tudo
              {linha.nolist_names.length > 0 ? " que usa" : ""}
            </p>
          ) : (
            <p className={`selo ${linha.missing_count === 1 ? "falta" : "falta2"}`}>
              <Icone nome="falta" /> Falta: {linha.missing_names.join(", ")}
            </p>
          ))}
        {/* Prova de origem de todo campo extraído: fica sempre visível — quando existe. Receita
            criada à mão veio de uma foto, e um link para lugar nenhum não é prova de nada. */}
        {receita.source_url && (
          <p>
            <a
              className="acao-texto"
              href={receita.source_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Ver vídeo original
            </a>
          </p>
        )}
      </header>
      {aviso && (
        <p role="status" className="aviso">
          {aviso}
        </p>
      )}

      {receita.status === "incomplete" && (
        <p role="status" className="selo falta">
          {/* "ver vídeo" só quando há vídeo: a receita criada à mão nasce `incomplete` (não tem
              ingrediente nenhum ainda) e mandá-la ver um vídeo que não existe seria mentira. */}
          <Icone nome="falta" /> faltam quantidades{receita.source_url ? " — ver vídeo" : ""}
        </p>
      )}
      {receita.status === "pending" && (
        <p role="status" className="selo">
          <Icone nome="rodando" /> Na fila de extração.
        </p>
      )}
      {avisos.length > 0 && (
        <p className="selo nolist">
          <Icone nome="nolist" /> {avisos.join(", ")}
        </p>
      )}

      <div className="receita-corpo">
        <div className="coluna">

      <section>
        <h2>
          Ingredientes <span className="contagem">{lista.length}</span>
        </h2>
        <small>
          Corrigir um nome aqui vale em todo o app. Se o nome novo já existir, as duas viram uma.
        </small>
        {lista.length === 0 && (
          <p className="vazio">Nenhum ingrediente. O worker ainda não leu este vídeo.</p>
        )}
        <ul>
          {lista.map((i) => {
            const nome = i.ingredients.canonical_name;
            return (
              <li key={i.ingredient_id} className="ingrediente">
                {/* Só quando a receita ENTRA no ranking: fora dele `faltantes` é vazio, e um
                    "Você tem" em cima de receita não extraída seria mentira, não ausência. */}
                {/* Três estados, e o do meio é um SELO próprio, não o verde do que ela tem com
                    o nome exato: ela não tem queijo parmesão, tem queijo. Dizer "Você tem" ali
                    exagera sobre a cozinha dela, que é o defeito que esta relação veio consertar.
                    Nenhum deles é `role="status"`: é estado da página no carregamento, não
                    atualização — a mesma razão que fez o aviso do bloco de edição virar `<p>`. */}
                {linha &&
                  (faltantes.has(nome) ? (
                    <>
                      <p className="selo falta">
                        <Icone nome="falta" /> Falta em casa
                      </p>
                      <TenhoParecido
                        ingredientId={i.ingredient_id}
                        nome={nome}
                        opcoes={parecidos.get(nome) ?? []}
                        acao={parecido}
                        recipeId={id}
                      />
                    </>
                  ) : cobertoPor.get(nome)?.por === "par" ? (
                    /* Ela TEM: algo da casa resolve o que a receita pede, e o par diz isso. O selo
                       é o mesmo de "você tem" porque é o que é — o nome do substituto está ali só
                       para ela saber o que pegar. Era aqui que o app dizia "no lugar", que é a
                       frase do terceiro estado e sugeria um arranjo. */
                    <p className="selo pronta">
                      <Icone nome="confirma" /> Você tem {substitutos(cobertoPor.get(nome)!.tem)}
                    </p>
                  ) : cobertoPor.has(nome) ? (
                    /* O terceiro estado, que continua existindo: ela tem OUTRO TIPO da mesma
                       coisa — pede parmesão, tem queijo. */
                    <p className="selo troca">
                      <Icone nome="troca" /> Você tem {substitutos(cobertoPor.get(nome)!.tem)} no lugar
                    </p>
                  ) : naNoList.has(nome) ? (
                    /* Sem este selo a linha ficaria MUDA: desde 0021 o que está na no-list e ela
                       não tem não é faltante nem "tem", e um ingrediente sem selo nenhum pareceria
                       esquecido pelo app. A contagem ignora; a tela diz por quê. */
                    <p className="selo nolist">
                      <Icone nome="nolist" /> Você não usa isso
                    </p>
                  ) : (
                    <p className="selo pronta">
                      <Icone nome="confirma" /> Você tem
                    </p>
                  ))}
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

        </div>

        <div className="coluna">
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
        {/* Rótulo VISÍVEL, não só `aria-label`: eram três caixas sem explicação, e ela perguntou
            para que servia a de baixo. "Porções" saiu de vez — nenhuma tela mostrava o número
            depois de preenchido, e nenhuma das 19 receitas dela tinha um. A coluna e o worker
            ficam: no dia em que o número aparecer em algum lugar, o campo volta com rótulo. */}
        <form action={salvarReceita}>
          {/* `htmlFor` + `id`, e não o rótulo envolvendo o campo: o conteúdo de um `<textarea>` fica
              DENTRO dele no HTML, então um rótulo que o envolve passa a ter "Modo de preparo" mais
              o texto da receita como seu próprio texto — a passada de navegador parou de achar o
              campo assim que a receita teve preparo salvo. É também o padrão do resto do app
              (login, seletor de ingrediente), e o CSS de `label` foi escrito para ele. */}
          <p>
            <label htmlFor="titulo-da-receita">Título</label>
            {/* Numa receita sem nome o campo nasce VAZIO — nascer com o link dentro obriga ela a
                apagar antes de escrever — e sem `required`, senão o navegador barra o Salvar e ela
                não consegue corrigir o modo de preparo antes de batizar. Com nome, `required` fica:
                apagar um título de verdade tem de ser recusado com a razão. */}
            <input id="titulo-da-receita" name="title"
              defaultValue={semTitulo(receita) ? "" : receita.title}
              placeholder={semTitulo(receita) ? "dar um nome…" : undefined}
              required={!semTitulo(receita)} />
          </p>
          <p>
            <label htmlFor="modo-de-preparo">Modo de preparo</label>
            <textarea id="modo-de-preparo" name="instructions" rows={8}
              defaultValue={receita.instructions ?? ""} />
            <small>Uma linha por passo: é por onde a lista acima é numerada.</small>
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

      <section>
        <h2>Remover receita</h2>
        {/* Confirmação em dois passos, pela query e não por `confirm()` do navegador: a tela
            inteira é renderizada no servidor, e este é o único jeito de ela LER o que vai perder
            antes de concordar. O primeiro botão não apaga nada — só pede a tela de confirmação. */}
        {confirmando ? (
          <>
            <p>
              Remover <strong>{semTitulo(comEndereco) ? "esta receita sem título" : receita.title}</strong>{" "}
              apaga também os ingredientes e as etiquetas dela, e não dá para desfazer.
              {receita.source_url && " O link volta a poder ser colado em Importar."}
            </p>
            <div className="acoes-item">
              <form action={apagarReceita}>
                <button type="submit" className="destrutivo">
                  <Icone nome="remover" />Sim, remover
                </button>
              </form>
              <Link className="acao-texto" href={caminho}>Não, deixa como está</Link>
            </div>
          </>
        ) : (
          <form action={pedirParaRemover}>
            {/* Botão, e não link: é o par do "Sim, remover" que vem a seguir, e um link aqui
                sairia com cara e leitura de navegação em vez de ação. */}
            <button type="submit" className="destrutivo">
              <Icone nome="remover" />Remover receita
            </button>
          </form>
        )}
      </section>
        </div>
      </div>
    </main>
  );
}
