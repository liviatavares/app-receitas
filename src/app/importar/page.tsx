import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/supabase/db";
import { enfileirar, retentar } from "./actions";

export const dynamic = "force-dynamic";

type Params = { enf?: string; rep?: string; ign?: string | string[] };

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

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

type Linha = { id: string; url: string; status: string; error: string | null };

function Grupo({ titulo, linhas, comRetentar }: { titulo: string; linhas: Linha[]; comRetentar?: boolean }) {
  if (linhas.length === 0) return null;
  return (
    <section>
      <h3>{titulo} ({linhas.length})</h3>
      <ul style={{ listStyle: "none", padding: 0 }}>
        {linhas.map((l) => (
          <li key={l.id} style={{ padding: "4px 0", wordBreak: "break-all" }}>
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
    .in("status", ["pending", "processing", "failed"])
    .order("created_at");
  if (error) throw new Error(`fila: ${error.message}`);
  const fila = (data ?? []) as Linha[];
  const de = (s: string) => fila.filter((l) => l.status === s);
  const pendentes = de("pending");

  const ignorados = [p.ign ?? []].flat();
  const teveLote = p.enf !== undefined && p.rep !== undefined;

  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: 16 }}>
      <h1>Importar</h1>
      <form action={colar}>
        <textarea
          name="links"
          rows={16}
          required
          placeholder="Cole aqui os links do TikTok e do Instagram, um por linha"
          style={{ width: "100%", boxSizing: "border-box" }}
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
            <li key={n} style={{ wordBreak: "break-all" }}>Ignorado: {i}</li>
          ))}
        </ul>
      )}

      {pendentes.length > 0 && (
        <p role="alert" style={{ border: "1px solid", padding: 8 }}>
          O worker precisa rodar no seu computador para essas entrarem. Enquanto ele não rodar, as
          receitas abaixo não aparecem no catálogo. Consultar despensa e ranking funciona com o
          computador desligado; importar, não.
        </p>
      )}

      <h2>Fila</h2>
      {fila.length === 0 && <p>A fila está vazia.</p>}
      <Grupo titulo="Pendentes" linhas={pendentes} />
      <Grupo titulo="Processando" linhas={de("processing")} />
      <Grupo titulo="Falharam" linhas={de("failed")} comRetentar />
    </main>
  );
}
