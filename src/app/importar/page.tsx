import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/supabase/db";
import { enfileirar, retentar, retentarTodas } from "./actions";
import { estadoDoWorker, ligarWorker, desligarWorker } from "@/lib/servico-worker";
import { resumoDaFila } from "@/lib/fila";

export const dynamic = "force-dynamic";

type Params = { enf?: string; rep?: string; ign?: string | string[]; svc?: string };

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

async function tentarTodasDeNovo() {
  "use server";
  await retentarTodas();
  revalidatePath("/importar");
}

// Ligar e desligar passam pelo systemd, não por um processo filho desta página: um `next dev`
// que reinicia no meio de um lote de uma hora não pode levar o worker junto.
async function ligar() {
  "use server";
  const r = await ligarWorker();
  revalidatePath("/importar");
  if (!r.ok) redirect(`/importar?svc=${encodeURIComponent(r.motivo)}`);
}

async function desligar() {
  "use server";
  const r = await desligarWorker();
  revalidatePath("/importar");
  if (!r.ok) redirect(`/importar?svc=${encodeURIComponent(r.motivo)}`);
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

type Linha = { id: string; url: string; status: string; error: string | null };

function Grupo({ titulo, linhas, comRetentar }: { titulo: string; linhas: Linha[]; comRetentar?: boolean }) {
  if (linhas.length === 0) return null;
  return (
    <section>
      <h3>{titulo} ({linhas.length})</h3>
      <ul>
        {linhas.map((l) => (
          <li key={l.id}>
            {l.url}
            {l.error && <div><small>Erro: {l.error}</small></div>}
            {comRetentar && (
              <form action={tentarDeNovo}>
                <input type="hidden" name="id" value={l.id} />
                <button type="submit">Tentar de novo</button>
              </form>
            )}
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
    .in("status", ["pending", "processing", "failed", "done"])
    .order("created_at");
  if (error) throw new Error(`fila: ${error.message}`);
  const fila = (data ?? []) as Linha[];
  const de = (s: string) => fila.filter((l) => l.status === s);
  const pendentes = de("pending");
  // `done` entra na consulta só para o resumo contar. A lista continua sendo das linhas vivas —
  // "a fila está vazia" tem de voltar a aparecer quando a última pendente for embora.
  const ativas = fila.filter((l) => l.status !== "done");
  const resumo = resumoDaFila(fila);
  const servico = await estadoDoWorker();

  const ignorados = [p.ign ?? []].flat();
  const teveLote = p.enf !== undefined && p.rep !== undefined;

  return (
    <main>
      <h1>Importar</h1>
      <form action={colar}>
        <textarea
          name="links"
          rows={16}
          required
          placeholder="Cole aqui os links do TikTok e do Instagram, um por linha"
        />
        <button type="submit">Enfileirar</button>
      </form>

      {teveLote && (
        <p role="status">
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

      {pendentes.length > 0 && servico.estado !== "rodando" && (
        <p role="alert">
          O worker precisa rodar no seu computador para essas entrarem. Enquanto ele não rodar, as
          receitas abaixo não aparecem no catálogo. Consultar despensa e ranking funciona com o
          computador desligado; importar, não.
        </p>
      )}

      <section>
        <h2>O worker</h2>
        {p.svc && <p role="alert">Não deu para mudar o serviço: {p.svc}</p>}
        {servico.estado === "rodando" && (
          <>
            <p>Está rodando.</p>
            <form action={desligar}>
              <button type="submit">Desligar</button>
            </form>
            {resumo.concluidos === 0 && resumo.processando > 0 && (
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
        <p>
          Já concluídos: {resumo.concluidos}. Esperando: {resumo.pendentes}. Processando agora:{" "}
          {resumo.processando}. Falharam: {resumo.falhados}.
        </p>
      </section>

      <h2>Fila</h2>
      {ativas.length === 0 && <p>A fila está vazia.</p>}
      <Grupo titulo="Pendentes" linhas={pendentes} />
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
      <Grupo titulo="Falharam" linhas={de("failed")} comRetentar />
    </main>
  );
}
