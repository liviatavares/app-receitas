import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/supabase/db";
import Icone, { type NomeDeIcone } from "@/components/Icone";
import { enfileirar, retentar, retentarTodas, tirarDaFila } from "./actions";
import { criarReceita } from "@/app/receita/[id]/actions";
import { estadoDoWorker, ligarWorker, desligarWorker } from "@/lib/servico-worker";
import { contarFila } from "@/lib/fila";

export const dynamic = "force-dynamic";

type Params = { enf?: string; rep?: string; ign?: string | string[]; svc?: string; aviso?: string };

// As actions de domínio não conhecem o Next (os testes as importam); redirect e
// revalidação ficam aqui. O resultado do lote volta pela URL.
async function colar(formData: FormData) {
  "use server";
  const r = await enfileirar(String(formData.get("links") ?? ""));
  revalidatePath("/importar");
  const q = new URLSearchParams({ enf: String(r.enfileirados), rep: String(r.repetidos) });
  for (const i of r.ignorados) q.append("ign", i);
  redirect(`/importar?${q}`);
}

async function tentarDeNovo(formData: FormData) {
  "use server";
  await retentar(String(formData.get("id")));
  revalidatePath("/importar");
}

async function criarDoZero(formData: FormData) {
  "use server";
  let id: string;
  try {
    id = await criarReceita({
      titulo: String(formData.get("titulo") ?? ""),
      link: String(formData.get("link") ?? ""),
    });
  } catch (e) {
    redirect(`/importar?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/");
  revalidatePath("/importar");
  // Direto para a receita: é lá que ela continua (preparo, ingredientes, etiquetas), e voltar para
  // Importar deixaria a receita recém-criada invisível — a fila não a mostra, porque não passou
  // por ela.
  redirect(`/receita/${id}`);
}

async function tirar(formData: FormData) {
  "use server";
  let url: string;
  try {
    url = await tirarDaFila(String(formData.get("id")));
  } catch (e) {
    redirect(`/importar?aviso=${encodeURIComponent((e as Error).message)}`);
  }
  revalidatePath("/importar");
  // A url na mensagem: a fila tem dezenas de linhas parecidas, e "saiu da fila" sem dizer qual
  // deixaria ela conferindo a lista para saber se tirou a certa.
  redirect(`/importar?aviso=${encodeURIComponent(`${url} saiu da fila.`)}`);
}

async function tentarTodasDeNovo() {
  "use server";
  await retentarTodas();
  revalidatePath("/importar");
}

// Ligar e desligar passam pelo systemd, não por um processo filho desta página: um `next dev`
// que reinicia no meio de um lote de uma hora não pode levar o worker junto.
// O resultado vai na URL, como o do lote. Redireciona NOS DOIS casos de propósito: sem o
// redirecionamento do sucesso, o `?svc=` da tentativa anterior sobrevive ao re-render e o alerta
// vermelho fica na tela ao lado de "Está rodando.", até ela sair da página.
async function mudarServico(acao: () => Promise<{ ok: boolean; motivo?: string }>) {
  const r = await acao();
  revalidatePath("/importar");
  redirect(r.ok ? "/importar" : `/importar?svc=${encodeURIComponent(r.motivo ?? "")}`);
}

async function ligar() {
  "use server";
  await mudarServico(ligarWorker);
}

async function desligar() {
  "use server";
  await mudarServico(desligarWorker);
}

/** O selo do worker. Cada estado tem ícone, palavra e cor — nunca só cor. */
const SELO_WORKER: Record<string, { icone: NomeDeIcone; texto: string; classe: string }> = {
  rodando: { icone: "rodando", texto: "Ligado", classe: "pronta" },
  parado: { icone: "desligado", texto: "Desligado", classe: "falta" },
  falhou: { icone: "erro", texto: "Falhou", classe: "falta2" },
  "nao-instalado": { icone: "erro", texto: "Não instalado", classe: "falta" },
  indisponivel: { icone: "erro", texto: "Indisponível", classe: "falta" },
};

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

type Linha = { id: string; url: string; status: string; error: string | null };

function Grupo({ titulo, linhas, comRetentar, comTirar }: {
  titulo: string; linhas: Linha[]; comRetentar?: boolean; comTirar?: boolean;
}) {
  if (linhas.length === 0) return null;
  return (
    <section>
      <h3>{titulo} ({linhas.length})</h3>
      <ul>
        {linhas.map((l) => (
          <li key={l.id}>
            {l.url}
            {l.error && <div><small>Erro: {l.error}</small></div>}
            <div className="acoes-item">
              {comRetentar && (
                <form action={tentarDeNovo}>
                  <input type="hidden" name="id" value={l.id} />
                  <button type="submit"><Icone nome="troca" />Tentar de novo</button>
                </form>
              )}
              {/* `processing` não ganha o botão: o worker está com aquela linha na mão, e tirá-la
                  faria o processo escrever status numa linha que já não existe. */}
              {comTirar && (
                <form action={tirar}>
                  <input type="hidden" name="id" value={l.id} />
                  <button type="submit" className="destrutivo" aria-label={`Tirar da fila ${l.url}`}>
                    <Icone nome="remover" />Tirar da fila
                  </button>
                </form>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function Importar({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const { data, error } = await getDb()
    .from("import_queue")
    .select("id, url, status, error")
    .in("status", ["pending", "processing", "failed"])
    .order("created_at");
  if (error) throw new Error(`fila: ${error.message}`);
  const fila = (data ?? []) as Linha[];
  const de = (s: string) => fila.filter((l) => l.status === s);
  const pendentes = de("pending");
  const resumo = await contarFila(getDb());
  const servico = await estadoDoWorker();
  // O systemd não sabe de worker rodado à mão. Quando ele diz "parado" e há linha em
  // processamento, a tela deduz do banco em vez de se contradizer — e isso é leitura do banco,
  // não palpite sobre PID.
  const avulso = servico.estado !== "rodando" && resumo.processando > 0;

  const ignorados = [p.ign ?? []].flat();
  const teveLote = p.enf !== undefined && p.rep !== undefined;

  return (
    <main data-pagina="importar">
      {p.aviso && <p role="status" className="aviso">{p.aviso}</p>}
      <header className="faixa">
        <h1>Importar</h1>
        <p>Cole os links, ligue o worker, e as receitas aparecem na home sozinhas.</p>
      </header>

      <ol className="passos-importar">
        <li>Cole os links, um por linha.</li>
        {/* Ele se desliga sozinho ao fim da fila desde 30/12/2026: de pé o dia inteiro, segura
            ~5 GB e os quatro núcleos a cada extração, e foi o que travou a máquina dela. */}
        <li>Ligue o worker — ele baixa, lê cada vídeo e se desliga quando a fila acaba.</li>
        <li>A receita entra no catálogo e no ranking da despensa.</li>
      </ol>

      <section className="painel">
        <h2>Cole os links</h2>
        <form action={colar}>
        <textarea
          name="links"
          rows={16}
          required
          placeholder="Cole aqui os links do TikTok e do Instagram, um por linha"
        />
          <button type="submit">Enfileirar</button>
        </form>
      </section>

      <section className="painel">
        <h2>Ou crie uma receita do zero</h2>
        <p>
          <small>
            Para receita que não veio de vídeo — foto de livro, print, papel escrito à mão. Ela
            nasce só com o título; o resto (preparo, ingredientes, etiquetas) você escreve na tela
            da receita. O worker não entra nisso.
          </small>
        </p>
        <form action={criarDoZero} className="criar-receita">
          <label>
            Título da receita
            <input name="titulo" type="text" required placeholder="Torta de maçã da vó" />
          </label>
          <label>
            Link (opcional)
            <input name="link" type="text" placeholder="https://… — deixe em branco se veio de uma foto" />
          </label>
          <button type="submit"><Icone nome="salvar" />Criar receita</button>
        </form>
      </section>

      {teveLote && (
        <p role="status" className="aviso">
          {plural(Number(p.enf), "enfileirado", "enfileirados")}, {plural(Number(p.rep), "repetido", "repetidos")},{" "}
          {plural(ignorados.length, "ignorado", "ignorados")}
        </p>
      )}
      {ignorados.length > 0 && (
        <ul>
          {ignorados.map((i, n) => (
            <li key={n}>Ignorado: {i}</li>
          ))}
        </ul>
      )}

      {pendentes.length > 0 && servico.estado !== "rodando" && !avulso && (
        <p role="alert">
          O worker precisa rodar no seu computador para essas entrarem. Enquanto ele não rodar, as
          receitas abaixo não aparecem no catálogo. Consultar despensa e ranking funciona com o
          computador desligado; importar, não.
        </p>
      )}

      <section className="painel">
        <h2>
          O worker{" "}
          <span className={`selo estado-worker ${SELO_WORKER[servico.estado]?.classe ?? ""}`}>
            <Icone nome={SELO_WORKER[servico.estado]?.icone ?? "erro"} />{" "}
            {SELO_WORKER[servico.estado]?.texto ?? servico.estado}
          </span>
        </h2>
        {p.svc && <p role="alert">Não deu para mudar o serviço: {p.svc}</p>}
        {servico.estado === "rodando" && (
          <>
            <p>Está rodando.</p>
            <form action={desligar}>
              <button type="submit">Desligar</button>
            </form>
            {(resumo.pendentes > 0 || resumo.processando > 0) && (
              // A guarda não pode exigir `processando > 0`: o worker carrega o peso ANTES de
              // reivindicar qualquer linha (worker/__main__.py:169-171), então na janela de ~105 s
              // em que esta explicação serve, nada está `processing`. Nem `concluidos === 0`, que
              // mataria o texto para sempre depois da primeira receita — e os 105 s são de cada
              // partida.
              <p>
                Ele carrega o modelo antes da primeira receita — foram 105 s na última medição.
                Alguns minutos sem nada concluído, logo depois de ligar, é o normal, não travamento.
              </p>
            )}
          </>
        )}
        {servico.estado === "parado" && (
          <>
            <p>Está parado.</p>
            <form action={ligar}>
              <button type="submit">Ligar</button>
            </form>
            <p>
              <small>
                Se você já tiver rodado o worker à mão no terminal, não ligue aqui também: seriam
                dois, e a varredura de um devolve para a fila a linha que o outro está processando.
              </small>
            </p>
          </>
        )}
        {servico.estado === "falhou" && (
          <>
            <p role="alert">O serviço {servico.motivo}.</p>
            <p>
              O que foi, está no log: <code>journalctl --user -u receitas-worker -e</code>. Se você
              moveu a pasta do projeto, a unidade guarda o caminho antigo — rode{" "}
              <code>bash scripts/instalar-servico-worker.sh --forcar</code> e tente de novo.
            </p>
            <form action={ligar}>
              <button type="submit">Tentar ligar de novo</button>
            </form>
          </>
        )}
        {servico.estado === "nao-instalado" && (
          <p>
            O serviço ainda não foi instalado. No terminal, na pasta do projeto:{" "}
            <code>bash scripts/instalar-servico-worker.sh</code>
          </p>
        )}
        {servico.estado === "indisponivel" && (
          <p>Não dá para saber nem controlar daqui: {servico.motivo}</p>
        )}
        {avulso && (
          <p role="alert">
            O systemd diz que o serviço está parado, mas há {resumo.processando} em processamento:
            provavelmente há um worker rodado à mão no terminal. Não clique em Ligar enquanto isso —
            seriam dois.
          </p>
        )}
        <p>
          Já concluídos: {resumo.concluidos}. Esperando: {resumo.pendentes}. Processando agora:{" "}
          {resumo.processando}. Falharam: {resumo.falhados}.
        </p>
      </section>

      <h2>Fila</h2>
      {fila.length === 0 && <p className="vazio">A fila está vazia.</p>}
      <Grupo titulo="Pendentes" linhas={pendentes} comTirar />
      <Grupo titulo="Processando" linhas={de("processing")} />
      {de("failed").length > 1 && (
        // O caminho de volta da pior noite possível: com bloqueio de IP, os 88 links falham na
        // primeira tentativa, e recolar não adianta (a falha permanente já criou a linha na fila
        // e a receita, e `enfileirar` descarta as duas). Sem este botão, o que sobra é um
        // `UPDATE` no Supabase Studio ou 88 cliques.
        <form action={tentarTodasDeNovo}>
          <button type="submit">Tentar de novo todas as {de("failed").length} que falharam</button>
        </form>
      )}
      <Grupo titulo="Falharam" linhas={de("failed")} comRetentar comTirar />
    </main>
  );
}
