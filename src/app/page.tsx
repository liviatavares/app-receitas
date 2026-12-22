import Link from "next/link";
import { getDb } from "@/lib/supabase/db";
import { avisosDeNomes } from "@/lib/avisos";
import { agruparPorDistancia, filtrar, precisamDeVoce, type Linha } from "@/lib/ranking";

export const dynamic = "force-dynamic";

type Params = { etq?: string | string[]; q?: string };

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

function Faixa({ linhas, mostrarFalta }: { linhas: Linha[]; mostrarFalta: boolean }) {
  return (
    <ul>
      {linhas.map((r) => {
        const avisos = avisosDeNomes(r.no_list_hits);
        return (
        <li key={r.recipe_id}>
          <Link href={`/receita/${r.recipe_id}`}><strong>{r.title}</strong></Link>
          {r.status === "incomplete" && <small> (receita incompleta)</small>}
          {r.tags.length > 0 && <div><small>{r.tags.join(", ")}</small></div>}
          {mostrarFalta && r.missing_names.length > 0 && (
            <div className="falta">falta: {r.missing_names.join(", ")}</div>
          )}
          {!mostrarFalta && r.missing_count === 0 && <div><small>✓ tudo</small></div>}
          {avisos.length > 0 && <div><small>⚠ {avisos.join(", ")}</small></div>}
        </li>
        );
      })}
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

  const todas = (dist.data ?? []) as Linha[];
  const g = agruparPorDistancia(filtrar(todas, { etiquetas, buscaNormalizada: buscaNorm }));
  // Sem filtro de etiqueta: a receita que falhou não tem etiqueta e sumiria justo aqui.
  const atencao = precisamDeVoce(filtrar(todas, { buscaNormalizada: buscaNorm }));

  return (
    <main>
      <h1>Receitas</h1>
      <form method="get">
        <input
          type="search"
          name="q"
          defaultValue={busca}
          placeholder="Buscar pelo título"
          aria-label="Buscar pelo título"
        />
        <div className="etiquetas">
          {(tags.data ?? []).map((t) => (
            <label key={t.name}>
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
            <h2>FALTA 2 OU MAIS ({g.falta2mais.length})</h2> [ver]
          </summary>
          {g.falta2mais.length === 0 ? <p>Nada por enquanto.</p> : <Faixa linhas={g.falta2mais} mostrarFalta />}
        </details>
      </section>

      {atencao.length > 0 && (
        <section>
          <h2>PRECISAM DE VOCÊ ({atencao.length})</h2>
          <p><small>Receitas que ainda não têm ingredientes. Abra para ver o vídeo ou colar a transcrição.</small></p>
          <ul>
            {atencao.map((r) => (
              <li key={r.recipe_id}>
                <Link href={`/receita/${r.recipe_id}`}><strong>{r.title}</strong></Link>{" "}
                <small>({motivo(r)})</small>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
