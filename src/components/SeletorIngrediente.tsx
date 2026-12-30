"use client";

import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";

export type Candidato = { ingredient_id: string; canonical_name: string; similarity: number };

export type Resultado =
  | { ok: true }
  | { ok: false; pergunta: "voce_quis_dizer"; candidatos: Candidato[] };

/**
 * O que fazer com o ingrediente escolhido. O seletor não sabe onde ele vai parar
 * (despensa, básicos presumidos, no-list): quem usa passa as três ações.
 */
export type AcoesSeletor = {
  /** Texto digitado. Devolve a pergunta quando o texto é só parecido com algo. */
  adicionar: (nome: string, quantidade?: string) => Promise<Resultado>;
  /** "Sim, é este": grava o texto como apelido de `ingredientId`. */
  confirmarApelido: (nome: string, ingredientId: string, quantidade?: string) => Promise<Resultado>;
  /** "Não, é outro": cria um ingrediente novo com o texto. */
  criarNovo: (nome: string, quantidade?: string) => Promise<Resultado>;
};

export type SeletorIngredienteProps = {
  acoes: AcoesSeletor;
  /** Nomes para o autocomplete (datalist). */
  sugestoes: string[];
  /** Mostra o campo secundário de quantidade. Padrão: false. */
  comQuantidade?: boolean;
  rotuloBotao?: string;
  /** Texto do <label> do campo. Padrão: "Ingrediente". */
  rotuloCampo?: string;
  /**
   * Pedir o foco do campo assim que o componente nasce. Padrão: true, que é o certo na despensa,
   * onde o seletor é a primeira coisa da tela e adicionar vários itens seguidos é o uso.
   * Em `/ajustes` é false: lá o seletor fica no alto de uma página longa e TODA ação da página o
   * faz nascer de novo, então o foco automático arrastava a tela de volta ao topo enquanto ela
   * mexia nos pares lá embaixo.
   */
  focoAoMontar?: boolean;
};

type Pendente = { nome: string; quantidade?: string; candidatos: Candidato[] };

export default function SeletorIngrediente({
  acoes,
  sugestoes,
  comQuantidade = false,
  rotuloBotao = "Adicionar",
  rotuloCampo = "Ingrediente",
  focoAoMontar = true,
}: SeletorIngredienteProps) {
  const idLista = useId();
  const [nome, setNome] = useState("");
  const [quantidade, setQuantidade] = useState("");
  const [pendente, setPendente] = useState<Pendente | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, iniciar] = useTransition();
  const campo = useRef<HTMLInputElement>(null);

  // Adicionar vários itens seguidos é o uso real: devolve o foco ao campo quando
  // a gravação termina e não há pergunta aberta (o campo fica desabilitado antes).
  // Este efeito também dispara na montagem, e é por isso que `focoAoMontar` existe.
  useEffect(() => {
    if (!focoAoMontar) return;
    if (!ocupado && pendente === null) campo.current?.focus();
  }, [focoAoMontar, ocupado, pendente]);

  function terminar() {
    setNome("");
    setQuantidade("");
    setPendente(null);
  }

  function executar(fn: () => Promise<Resultado>, nomeDigitado: string, q?: string) {
    setErro(null);
    iniciar(async () => {
      try {
        const r = await fn();
        if (r.ok) terminar();
        else setPendente({ nome: nomeDigitado, quantidade: q, candidatos: r.candidatos });
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Algo deu errado.");
      }
    });
  }

  function enviar(ev: FormEvent) {
    ev.preventDefault();
    const n = nome.trim();
    if (!n) return;
    const q = comQuantidade ? quantidade.trim() || undefined : undefined;
    executar(() => acoes.adicionar(n, q), n, q);
  }

  return (
    <div>
      <form onSubmit={enviar}>
        <label htmlFor={`${idLista}-nome`}>{rotuloCampo}</label>
        <input
          id={`${idLista}-nome`}
          ref={campo}
          list={idLista}
          value={nome}
          onChange={(e) => setNome(e.target.value)}
          autoComplete="off"
          disabled={ocupado || pendente !== null}
        />
        <datalist id={idLista}>
          {sugestoes.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        {comQuantidade && (
          <>
            <label htmlFor={`${idLista}-qtd`}>Quantidade (opcional)</label>
            <input
              id={`${idLista}-qtd`}
              value={quantidade}
              onChange={(e) => setQuantidade(e.target.value)}
              placeholder="ex.: 2 un, meio pacote"
              disabled={ocupado || pendente !== null}
            />
          </>
        )}
        <button type="submit" disabled={ocupado || pendente !== null || !nome.trim()}>
          {rotuloBotao}
        </button>
      </form>

      {pendente && (
        <section role="group" aria-label="Você quis dizer?">
          <p>
            Você digitou <strong>&ldquo;{pendente.nome}&rdquo;</strong>. Isso é o mesmo que:
          </p>
          <ul>
            {pendente.candidatos.map((c) => (
              <li key={c.ingredient_id}>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() =>
                    executar(
                      () => acoes.confirmarApelido(pendente.nome, c.ingredient_id, pendente.quantidade),
                      pendente.nome,
                      pendente.quantidade,
                    )
                  }
                >
                  Sim, é {c.canonical_name}
                </button>
              </li>
            ))}
            <li>
              {/* Mesmo peso visual das opções acima: criar novo não pode ser a saída escondida. */}
              <button
                type="button"
                disabled={ocupado}
                onClick={() =>
                  executar(
                    () => acoes.criarNovo(pendente.nome, pendente.quantidade),
                    pendente.nome,
                    pendente.quantidade,
                  )
                }
              >
                Não, criar &ldquo;{pendente.nome}&rdquo; mesmo
              </button>
            </li>
          </ul>
          <button type="button" disabled={ocupado} onClick={() => setPendente(null)}>
            Cancelar
          </button>
        </section>
      )}

      {erro && <p role="alert">{erro}</p>}
    </div>
  );
}
