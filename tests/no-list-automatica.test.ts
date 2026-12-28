import { describe, expect, it } from "vitest";
import { withDb } from "./helpers/db";
import { EMAIL_PERMITIDO, comAllowlist, sessaoDe } from "./helpers/sessao";
import { criarNovoNoList } from "@/app/ajustes/actions";

/**
 * A dona é vegetariana e guarda receita com carne de propósito, para adaptar depois. Antes desta
 * camada ela digitava cada nome na no-list à mão, um por um, conforme tropeçava neles.
 *
 * Os testes usam uma SESSÃO DE VERDADE, não a service role, porque é essa a porta da tela — e foi
 * medido em 28/12/2026 que uma tabela com RLS ligado e nenhuma policy devolve zero linhas EM
 * SILÊNCIO, sem erro. Um trigger `security invoker` funcionaria pelo worker (service role) e não
 * faria nada pela tela, e um teste de service role não veria diferença nenhuma.
 */
const naNoList = async (db: Awaited<ReturnType<typeof sessaoDe>>, nome: string) => {
  const { data: ing, error: e1 } = await db.from("ingredients").select("id").eq("canonical_name", nome).single();
  if (e1) throw e1;
  const { count, error: e2 } = await db
    .from("no_list").select("*", { count: "exact", head: true }).eq("ingredient_id", ing.id);
  if (e2) throw e2;
  return count ?? 0;
};

const criando = (nome: string, fn: (n: number, db: Awaited<ReturnType<typeof sessaoDe>>) => void) => async () =>
  withDb(async () =>
    comAllowlist(EMAIL_PERMITIDO, async () => {
      const db = await sessaoDe(EMAIL_PERMITIDO);
      const { error } = await db.from("ingredients").insert({ canonical_name: nome });
      if (error) throw error;
      fn(await naNoList(db, nome), db);
    }),
  );

describe("carne entra sozinha na no-list", () => {
  it("ingrediente de carne criado pela tela entra na no-list sozinho",
    criando("bacon", (n) => expect(n).toBe(1)));

  // Semelhança mediu 0.50 contra 'carne' — acima do limiar 0.4 do projeto, e EMPATADA com
  // 'carne moída'. É por isso que o casamento é exato: nenhum limiar separa os dois.
  it("carne de caju NÃO entra na no-list",
    criando("carne de caju", (n) => expect(n).toBe(0)));

  it("carne de jaca NÃO entra na no-list",
    criando("carne de jaca", (n) => expect(n).toBe(0)));

  // `normalize_ingredient` corta o 's' final, então o plural casa sem precisar de linha na lista.
  it("plural casa: 'carnes' entra",
    criando("carnes", (n) => expect(n).toBe(1)));

  it("ingrediente comum não entra",
    criando("abobrinha", (n) => expect(n).toBe(0)));

  /**
   * A remoção é definitiva: o trigger é de `insert`, não de `update`, então tirar da no-list vale
   * para sempre. Se um dia ele virar `insert or update`, ou se alguém puser a regra numa passada
   * periódica, este teste cai — e cair é o certo, porque a escolha dela foi que tirar é tirar.
   */
  it("tirar da no-list é definitivo: nem um update na linha dela a traz de volta", async () =>
    withDb(async () =>
      comAllowlist(EMAIL_PERMITIDO, async () => {
        const db = await sessaoDe(EMAIL_PERMITIDO);
        const criar = async (nome: string) => {
          const { error } = await db.from("ingredients").insert({ canonical_name: nome });
          if (error) throw error;
        };
        await criar("bacon");
        expect(await naNoList(db, "bacon")).toBe(1);

        const { data: ing } = await db.from("ingredients").select("id").eq("canonical_name", "bacon").single();
        const { error } = await db.from("no_list").delete().eq("ingredient_id", ing!.id);
        if (error) throw error;
        expect(await naNoList(db, "bacon")).toBe(0);

        // Mexer NA PRÓPRIA LINHA do bacon é o que pega um trigger virado `insert or update`:
        // inserir outro ingrediente não dispara nada sobre o bacon, então sem este update o teste
        // passaria mesmo com a regra errada.
        const { error: eUp } = await db
          .from("ingredients").update({ canonical_name: "bacon" }).eq("id", ing!.id);
        if (eUp) throw eUp;
        expect(await naNoList(db, "bacon")).toBe(0);

        await criar("linguiça");
        expect(await naNoList(db, "linguiça")).toBe(1);
        expect(await naNoList(db, "bacon")).toBe(0);
      }),
    ));

  /**
   * O caminho que a revisão achou e que nenhum teste prendia: ela DIGITA "bacon" na tela da
   * no-list. O ingrediente nasce, o trigger já põe a linha em `no_list`, e aí a tela grava de
   * novo. Não estoura porque `actions.ts:19` usa `.upsert` — mas isso era verdade por sorte de um
   * `upsert` escrito antes desta camada existir. Trocar `.upsert` por `.insert` faria a tela dar
   * erro na cara dela ao digitar justo os nomes que esta camada existe para tratar.
   */
  it("digitar um nome de carne na tela da no-list não estoura, mesmo com o trigger na frente", async () =>
    withDb(async (db) => {
      const r = await criarNovoNoList("bacon");
      expect(r.ok).toBe(true);

      const { data: ing } = await db.from("ingredients").select("id").eq("canonical_name", "bacon").single();
      const { count } = await db
        .from("no_list").select("*", { count: "exact", head: true }).eq("ingredient_id", ing!.id);
      expect(count).toBe(1);
    }));
});
