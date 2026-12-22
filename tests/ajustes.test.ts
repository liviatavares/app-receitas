import { describe, it, expect } from "vitest";
import { withDb, seedCenario, distances, byTitle, idDe } from "./helpers/db";
import { getDb } from "@/lib/supabase/db";
import { createIngredient } from "@/lib/ingredients";
import { avisosDaReceita, avisosDeNomes } from "@/lib/avisos";
import {
  adicionarBasico,
  adicionarNoList,
  confirmarApelidoBasico,
  criarNovoBasico,
  ehBasico,
  noListAdicionarPorNome,
  removerBasico,
  removerNoList,
  basicoAdicionarPorNome,
} from "@/app/ajustes/actions";

async function idsNaNoList() {
  const { data, error } = await getDb().from("no_list").select("ingredient_id");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.ingredient_id as string);
}

describe("ajustes", () => {
  it("remover um básico faz ele voltar a contar como faltante", () =>
    withDb(async () => {
      await seedCenario();
      // alho está na despensa (não conta de qualquer jeito); óleo só é coberto por ser básico.
      expect(byTitle(await distances(), "Alho e óleo").missing_count).toBe(0);
      await removerBasico(await idDe("óleo"));
      expect(byTitle(await distances(), "Alho e óleo").missing_count).toBe(1);
    }));

  it("adicionar um básico de volta o torna presumido de novo", () =>
    withDb(async () => {
      await seedCenario();
      const oleo = await idDe("óleo");
      await removerBasico(oleo);
      expect(await ehBasico(oleo)).toBe(false);
      expect(byTitle(await distances(), "Alho e óleo").missing_count).toBe(1);
      await adicionarBasico(oleo);
      await adicionarBasico(oleo); // idempotente
      expect(await ehBasico(oleo)).toBe(true);
      expect(byTitle(await distances(), "Alho e óleo").missing_count).toBe(0);
    }));

  it("tempero incomum não é presumido", () =>
    withDb(async () => {
      const zaatar = await createIngredient("zaatar");
      expect(await ehBasico(zaatar.id)).toBe(false);
      expect(await ehBasico(await idDe("sal"))).toBe(true);
    }));

  it("no-list não esconde receita dela, só marca", () =>
    withDb(async () => {
      await seedCenario();
      const antes = (await distances()).map((r) => r.title);
      await adicionarNoList(await idDe("coentro"));
      const depois = await distances();
      expect(depois.map((r) => r.title)).toEqual(antes);
      const r = byTitle(depois, "Curry de grão-de-bico");
      expect(r.missing_count).toBe(2); // coentro é opcional: não conta como faltante
      expect(await avisosDaReceita(r.recipe_id)).toEqual(["contém coentro"]);
    }));

  it("avisos: vazio sem no-list, e some ao remover da no-list", () =>
    withDb(async () => {
      await seedCenario();
      const id = byTitle(await distances(), "Curry de grão-de-bico").recipe_id;
      expect(await avisosDaReceita(id)).toEqual([]);
      const coentro = await idDe("coentro");
      await adicionarNoList(coentro);
      await adicionarNoList(await idDe("alho"));
      expect(await avisosDaReceita(id)).toEqual(["contém alho", "contém coentro"]);
      await removerNoList(coentro);
      expect(await avisosDaReceita(id)).toEqual(["contém alho"]);
    }));

  it("no_list_hits de recipe_distances dá os mesmos avisos que avisosDaReceita (a home não faz uma consulta por receita)", () =>
    withDb(async () => {
      await seedCenario();
      const antes = await distances();
      expect(antes.every((r) => r.no_list_hits.length === 0)).toBe(true);
      await adicionarNoList(await idDe("coentro")); // opcional no curry: também conta
      await adicionarNoList(await idDe("alho"));
      const rows = await distances();
      for (const r of rows) {
        expect(avisosDeNomes(r.no_list_hits)).toEqual(await avisosDaReceita(r.recipe_id));
      }
      expect(byTitle(rows, "Curry de grão-de-bico").no_list_hits).toEqual(["alho", "coentro"]);
      expect(rows.some((r) => r.no_list_hits.length === 0)).toBe(true); // quem não tem fica com {}
    }));

  it("por nome: exato grava, aproximado pergunta sem gravar, novo é criado", () =>
    withDb(async () => {
      await seedCenario();
      expect(await noListAdicionarPorNome("Coentro")).toEqual({ ok: true });
      expect(await idsNaNoList()).toEqual([await idDe("coentro")]);

      const r = await noListAdicionarPorNome("leite cco");
      expect(r).toMatchObject({ ok: false, pergunta: "voce_quis_dizer" });
      expect(await idsNaNoList()).toHaveLength(1);

      expect(await noListAdicionarPorNome("jiló")).toEqual({ ok: true });
      expect(await idsNaNoList()).toHaveLength(2);
    }));

  it("básicos por nome: apelido confirmado e criar novo", () =>
    withDb(async () => {
      await seedCenario();
      const sal = await idDe("sal");
      await getDb().from("assumed_basics").delete().eq("ingredient_id", sal);
      expect(await confirmarApelidoBasico("sal grosso", sal)).toEqual({ ok: true });
      expect(await ehBasico(sal)).toBe(true);
      expect(await basicoAdicionarPorNome("sal grosso")).toEqual({ ok: true });

      expect(await criarNovoBasico("Louro")).toEqual({ ok: true });
      expect(await ehBasico(await idDe("louro"))).toBe(true);
    }));
});
