import { execFile } from "node:child_process";

/** O nome da unidade. O instalador escreve `<UNIDADE>.service`; os dois têm que casar. */
export const UNIDADE = "receitas-worker";

/** Roda um comando e devolve o resultado SEM estourar em código diferente de zero: quem
 *  chama é que decide o que um código não-zero significa. */
export type Executar = (argv: string[]) => Promise<{ codigo: number; saida: string; erro: string }>;

export type EstadoDoWorker =
  | { estado: "rodando" }
  | { estado: "parado" }
  | { estado: "nao-instalado" }
  | { estado: "indisponivel"; motivo: string };

export type Resultado = { ok: true } | { ok: false; motivo: string };

const executarDeVerdade: Executar = (argv) =>
  new Promise((resolve) => {
    const [comando, ...resto] = argv;
    execFile(comando, resto, (erro, saida, saidaDeErro) => {
      // `erro.code` é o código de saída quando o processo rodou; quando nem rodou (ENOENT),
      // não há código e a mensagem do próprio erro é a única explicação que existe.
      const codigo = erro ? (typeof erro.code === "number" ? erro.code : 127) : 0;
      resolve({ codigo, saida, erro: saidaDeErro || (erro ? erro.message : "") });
    });
  });

/** Lê `chave=valor` por linha, como o `systemctl show` imprime. */
function propriedades(saida: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const linha of saida.split("\n")) {
    const i = linha.indexOf("=");
    if (i > 0) m.set(linha.slice(0, i), linha.slice(i + 1).trim());
  }
  return m;
}

/** Um comando só decide os três estados. `is-active` não serviria: ele responde `inactive`
 *  tanto para unidade parada quanto para unidade que nunca foi instalada, e é justo essa
 *  diferença que a tela precisa mostrar. */
export async function estadoDoWorker(executar: Executar = executarDeVerdade): Promise<EstadoDoWorker> {
  const r = await executar([
    "systemctl", "--user", "show", UNIDADE,
    "--property=LoadState", "--property=ActiveState",
  ]);
  if (r.codigo !== 0) return { estado: "indisponivel", motivo: r.erro.trim() };
  const p = propriedades(r.saida);
  const carga = p.get("LoadState");
  if (carga === "not-found") return { estado: "nao-instalado" };
  // Nem todo "não carregou" é "não instalado": `bad-setting` é unidade instalada que o systemd
  // recusou. Dizer "instale" nesse caso manda ela repetir o que já fez.
  if (carga !== "loaded") {
    return {
      estado: "indisponivel",
      motivo: `a unidade existe mas o systemd não a aceitou (LoadState=${carga ?? "ausente"})`,
    };
  }
  return p.get("ActiveState") === "active" ? { estado: "rodando" } : { estado: "parado" };
}

async function comandar(acao: "start" | "stop", executar: Executar): Promise<Resultado> {
  const r = await executar(["systemctl", "--user", acao, UNIDADE]);
  return r.codigo === 0 ? { ok: true } : { ok: false, motivo: r.erro.trim() };
}

/** Ligar é `start`, e `start` numa unidade já ativa não faz nada: é o systemd que garante
 *  "no máximo um worker", e por isso este módulo não tem trava própria. Dois cliques não
 *  fazem dois workers. */
export const ligarWorker = (executar: Executar = executarDeVerdade) => comandar("start", executar);

/** Desligar é `stop`, nunca `kill`: o worker trata a interrupção devolvendo a linha para a
 *  fila sem gastar tentativa, e é esse caminho que o sinal do `stop` aciona. */
export const desligarWorker = (executar: Executar = executarDeVerdade) => comandar("stop", executar);
