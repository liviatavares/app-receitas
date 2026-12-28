import { describe, it, expect } from "vitest";
import {
  estadoDoWorker,
  ligarWorker,
  desligarWorker,
  type Executar,
} from "@/lib/servico-worker";

// O dublê devolve o que o `systemctl` devolveria. Nada aqui toca o systemd de verdade:
// o que estes testes travam é COMO o módulo lê a resposta e QUAL comando ele monta.
const fake = (codigo: number, saida: string, erro = ""): Executar =>
  async () => ({ codigo, saida, erro });
const mostra = (load: string, active: string) =>
  fake(0, `LoadState=${load}\nActiveState=${active}\n`);

describe("estadoDoWorker", () => {
  it("unidade que não existe é nao-instalado", async () => {
    expect(await estadoDoWorker(mostra("not-found", "inactive"))).toEqual({ estado: "nao-instalado" });
  });

  it("unidade carregada e ativa é rodando", async () => {
    expect(await estadoDoWorker(mostra("loaded", "active"))).toEqual({ estado: "rodando" });
  });

  it("unidade carregada e inativa é parado", async () => {
    expect(await estadoDoWorker(mostra("loaded", "inactive"))).toEqual({ estado: "parado" });
  });

  it("unidade carregada e falha é parado", async () => {
    expect(await estadoDoWorker(mostra("loaded", "failed"))).toEqual({ estado: "parado" });
  });

  it("unidade instalada mas com erro de sintaxe NÃO é nao-instalado", async () => {
    // Achado medindo de verdade na Task 2: `WorkingDirectory="/caminho com espaco"` faz o
    // systemd responder `LoadState=bad-setting`. Mapear isso para "ainda não foi instalado"
    // mandaria ela instalar de novo um serviço que JÁ está instalado e quebrado — a tela
    // afirmando o que não é, que é o anti-objetivo nº 1 do desenho.
    expect(await estadoDoWorker(mostra("bad-setting", "inactive"))).toEqual({
      estado: "indisponivel",
      motivo: "a unidade existe mas o systemd não a aceitou (LoadState=bad-setting)",
    });
  });

  it("systemctl que não roda vira indisponivel com o motivo", async () => {
    expect(await estadoDoWorker(fake(127, "", "systemctl: command not found"))).toEqual({
      estado: "indisponivel",
      motivo: "systemctl: command not found",
    });
  });
});

describe("ligar e desligar", () => {
  it("ligar que falha devolve o motivo, não ok", async () => {
    expect(
      await ligarWorker(fake(1, "", "Failed to start receitas-worker.service: Unit not found.")),
    ).toEqual({ ok: false, motivo: "Failed to start receitas-worker.service: Unit not found." });
  });

  it("ligar chama start com --user e a unidade, sem nada mais", async () => {
    let visto: string[] = [];
    await ligarWorker(async (argv) => {
      visto = argv;
      return { codigo: 0, saida: "", erro: "" };
    });
    expect(visto).toEqual(["systemctl", "--user", "start", "receitas-worker"]);
  });

  it("desligar chama stop, nunca kill", async () => {
    let visto: string[] = [];
    await desligarWorker(async (argv) => {
      visto = argv;
      return { codigo: 0, saida: "", erro: "" };
    });
    expect(visto).toEqual(["systemctl", "--user", "stop", "receitas-worker"]);
  });

  it("ligar duas vezes não liga dois: o segundo start é o mesmo no-op", async () => {
    // A garantia de processo único é do systemd, não deste módulo: `start` numa unidade já
    // ativa não faz nada. Se um dia alguém puser trava própria aqui, este teste diz que não
    // precisa — e o módulo não pode passar a decidir sozinho se liga ou não.
    const chamadas: string[][] = [];
    const exec: Executar = async (argv) => {
      chamadas.push(argv);
      return { codigo: 0, saida: "", erro: "" };
    };
    await ligarWorker(exec);
    await ligarWorker(exec);
    expect(chamadas).toEqual([
      ["systemctl", "--user", "start", "receitas-worker"],
      ["systemctl", "--user", "start", "receitas-worker"],
    ]);
  });
});
