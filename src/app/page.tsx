import Link from "next/link";
import { getDb } from "@/lib/supabase/db";
import { avisosDaReceita } from "@/lib/avisos";
import { agruparPorDistancia, filtrar, type Linha } from "@/lib/ranking";

export const dynamic = "force-dynamic";

type Params = { etq?: string | string[]; q?: string };

async function normalizar(termo: string): Promise<string> {
  const { data, error } = await getDb().rpc("normalize_ingredient", { t: termo });
  if (error) throw new Error(`normalize_ingredient: ${error.message}`);
  return (data ?? "") as string;
}

async function Faixa({ linhas, mostrarFalta }: { linhas: Linha[]; mostrarFalta: boolean }) {
  const avisos = await Promise.all(linhas.map((r) => avisosDaReceita(r.recipe_id)));
  return (
    <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
      {linhas.map((r, i) => (
        <li key={r.recipe_id} style={{ padding: "8px 0", borderBottom: "1px solid #8884" }}>
          <Link href={`/receita/${r.recipe_id}`}><strong>{r.title}</strong></Link>
          {r.status === "incomplete" && <small> (receita incompleta)</small>}
          {r.tags.length > 0 && <div><small>{r.tags.join(", ")}</small></div>}
          {mostrarFalta && r.missing_names.length > 0 && (
            <div style={{ fontSize: "1.1em" }}>falta: {r.missing_names.join(", ")}</div>
          )}
          {!mostrarFalta && r.missing_count === 0 && <div><small>✓ tudo</small></div>}
          {avisos[i].length > 0 && <div><small>⚠ {avisos[i].join(", ")}</small></div>}
        </li>
      ))}
    </ul>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const etiquetas = [p.etq ?? []].flat();
  const busca = (p.q ?? "").trim();

  const db = getDb();
  const [dist, tags, buscaNorm] = await Promise.all([
    db.rpc("recipe_distances"),
    db.from("tags").select("name").order("name"),
    busca ? normalizar(busca) : Promise.resolve(""),
  ]);
  if (dist.error) throw new Error(`recipe_distances: ${dist.error.message}`);
  if (tags.error) throw new Error(`tags: ${tags.error.message}`);

  const g = agruparPorDistancia(filtrar((dist.data ?? []) as Linha[], { etiquetas, buscaNormalizada: buscaNorm }));

  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: 16 }}>
      <h1>Receitas</h1>
      <form method="get" style={{ marginBottom: 16 }}>
        <input
          type="search"
          name="q"
          defaultValue={busca}
          placeholder="Buscar pelo título"
          aria-label="Buscar pelo título"
          style={{ width: "100%", padding: 8, boxSizing: "border-box" }}
        />
        <div style={{ margin: "8px 0" }}>
          {(tags.data ?? []).map((t) => (
            <label key={t.name} style={{ marginRight: 12, whiteSpace: "nowrap" }}>
              <input type="checkbox" name="etq" value={t.name} defaultChecked={etiquetas.includes(t.name)} /> {t.name}
            </label>
          ))}
        </div>
        <button type="submit">Filtrar</button> <Link href="/">Limpar</Link>
      </form>

      <section>
        <h2>DÁ PRA FAZER AGORA ({g.agora.length})</h2>
        {g.agora.length === 0 ? <p>Nada por enquanto.</p> : <Faixa linhas={g.agora} mostrarFalta={false} />}
      </section>

      <section>
        <h2>FALTA 1 COISA ({g.falta1.length})</h2>
        {g.falta1.length === 0 ? <p>Nada por enquanto.</p> : <Faixa linhas={g.falta1} mostrarFalta />}
      </section>

      <section>
        <details>
          <summary>
            <h2 style={{ display: "inline" }}>FALTA 2 OU MAIS ({g.falta2mais.length})</h2> [ver]
          </summary>
          {g.falta2mais.length === 0 ? <p>Nada por enquanto.</p> : <Faixa linhas={g.falta2mais} mostrarFalta />}
        </details>
      </section>
    </main>
  );
}
