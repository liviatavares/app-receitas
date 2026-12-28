import { describe, it, expect } from "vitest";
import { resumoDaFila } from "@/lib/fila";

describe("resumoDaFila", () => {
  it("o resumo conta por status e o total é a fila inteira", () => {
    const linhas = [
      { status: "done" },
      { status: "done" },
      { status: "pending" },
      { status: "processing" },
      { status: "failed" },
    ];
    expect(resumoDaFila(linhas)).toEqual({
      concluidos: 2,
      pendentes: 1,
      processando: 1,
      falhados: 1,
      total: 5,
    });
  });

  it("fila vazia não divide por zero", () => {
    expect(resumoDaFila([])).toEqual({
      concluidos: 0,
      pendentes: 0,
      processando: 0,
      falhados: 0,
      total: 0,
    });
  });
});
