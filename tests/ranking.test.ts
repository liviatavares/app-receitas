import { describe, it, expect } from "vitest";
import { withDb, seedCenario, distances, byTitle } from "./helpers/db";
import { agruparPorDistancia, filtrar, precisamDeVoce, type Linha } from "@/lib/ranking";

const todosOsTitulos = (g: ReturnType<typeof agruparPorDistancia>) =>
  [...g.agora, ...g.falta1, ...g.falta2mais].map((r) => r.title);

describe("ranking por distância", () => {
  it("agrupa em agora / falta 1 / falta 2+", () =>
    withDb(async () => {
      await seedCenario();
      const g = agruparPorDistancia(await distances());
      expect(g.agora.map((r) => r.title)).toContain("Nhoque de abóbora");
      expect(g.falta1.map((r) => r.title)).toContain("Torta de palmito");
      expect(g.falta2mais.map((r) => r.title)).toContain("Curry de grão-de-bico");
    }));

  it("receita sem ingredientes não aparece como executável", () =>
    withDb(async () => {
      await seedCenario();
      const rows = await distances();
      // premissa: a receita vazia tem missing 0 e só o filtro de required_count a segura
      expect(byTitle(rows, "Receita vazia").missing_count).toBe(0);
      expect(byTitle(rows, "Receita vazia").required_count).toBe(0);
      const g = agruparPorDistancia(rows);
      expect(g.agora.map((r) => r.title)).not.toContain("Receita vazia");
      expect(todosOsTitulos(g)).not.toContain("Receita vazia");
    }));

  it("receita com status failed não entra no ranking", () =>
    withDb(async () => {
      await seedCenario();
      expect(todosOsTitulos(agruparPorDistancia(await distances()))).not.toContain("Receita quebrada");
    }));

  it("receita incomplete que tem ingredientes continua no ranking", () => {
    const base = {
      recipe_id: "x", title: "Parcial", title_norm: "parcial", tags: [],
      required_count: 2, missing_count: 0, missing_names: [], no_list_hits: [], nolist_names: [],
      outro_tipo_count: 0, outro_tipo_names: [],
    };
    const g = agruparPorDistancia([
      { ...base, status: "incomplete" },
      { ...base, recipe_id: "y", title: "Pendente", status: "pending" },
    ]);
    expect(g.agora.map((r) => r.title)).toEqual(["Parcial"]);
  });

  it("receita failed COM ingredientes também fica fora (o status sozinho a exclui)", () => {
    const base = {
      recipe_id: "f", title: "Quebrada com ingredientes", title_norm: "quebrada com ingredientes",
      tags: [], required_count: 2, missing_count: 0, missing_names: [], no_list_hits: [], nolist_names: [],
      outro_tipo_count: 0, outro_tipo_names: [],
    };
    const g = agruparPorDistancia([{ ...base, status: "failed" }]);
    expect(todosOsTitulos(g)).toEqual([]);
  });

  it("filtra por etiqueta", () =>
    withDb(async () => {
      await seedCenario();
      const rows = await distances();
      // tags vem populado pelo SQL; sem isso o filtro passaria por acaso no "not"
      expect(byTitle(rows, "Curry de grão-de-bico").tags).toEqual(expect.arrayContaining(["janta", "saudável"]));
      const r = filtrar(rows, { etiquetas: ["janta"] });
      expect(r.map((x) => x.title)).toContain("Curry de grão-de-bico");
      expect(r.map((x) => x.title)).not.toContain("Omelete de espinafre");
    }));

  it("filtra por várias etiquetas exigindo todas", () =>
    withDb(async () => {
      await seedCenario();
      expect(filtrar(await distances(), { etiquetas: ["janta", "saudável"] }).map((x) => x.title)).toEqual([
        "Curry de grão-de-bico",
      ]);
    }));

  it("busca por pedaço do título, ignorando acento", () =>
    withDb(async () => {
      await seedCenario();
      const rows = await distances();
      // title_norm tem de ter perdido o acento; se unaccent falhar, é aqui que grita
      expect(byTitle(rows, "Nhoque de abóbora").title_norm).toBe("nhoque de abobora");
      expect(filtrar(rows, { buscaNormalizada: "abobora" }).map((x) => x.title)).toEqual(["Nhoque de abóbora"]);
    }));
});

describe("precisamDeVoce: o que o ranking deixa de fora continua alcançável", () => {
  const base = {
    title: "x", title_norm: "x", tags: [], required_count: 2, missing_count: 0,
    missing_names: [], no_list_hits: [], nolist_names: [], outro_tipo_count: 0, outro_tipo_names: [],
  };
  const linha = (recipe_id: string, status: Linha["status"], required_count = 2): Linha =>
    ({ ...base, recipe_id, status, required_count });

  it("lista failed, pending, processing e complete/incomplete sem ingredientes; não lista o que está no ranking", () => {
    const rows = [
      linha("ok-complete", "complete"), linha("ok-incomplete", "incomplete"),
      linha("falhou", "failed", 0), linha("fila", "pending"), linha("extraindo", "processing"),
      linha("vazia-complete", "complete", 0), linha("vazia-incomplete", "incomplete", 0),
    ];
    expect(precisamDeVoce(rows).map((r) => r.recipe_id)).toEqual([
      "falhou", "fila", "extraindo", "vazia-complete", "vazia-incomplete",
    ]);
  });

  it("é o complemento exato do ranking: toda receita do banco aparece em um lado e só em um", () =>
    withDb(async () => {
      await seedCenario();
      const rows = await distances();
      const g = agruparPorDistancia(rows);
      const noRanking = [...g.agora, ...g.falta1, ...g.falta2mais].map((r) => r.recipe_id);
      const fora = precisamDeVoce(rows).map((r) => r.recipe_id);
      expect([...noRanking, ...fora].sort()).toEqual(rows.map((r) => r.recipe_id).sort());
      expect(fora.map((id) => rows.find((r) => r.recipe_id === id)!.title)).toEqual(
        expect.arrayContaining(["Receita vazia", "Receita quebrada"]),
      );
    }));
});
