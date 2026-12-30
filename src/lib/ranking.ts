export type Linha = {
  recipe_id: string;
  title: string;
  title_norm: string;
  status: "pending" | "processing" | "complete" | "incomplete" | "failed";
  tags: string[];
  required_count: number;
  missing_count: number;
  missing_names: string[];
  /**
   * O terceiro estado: obrigatórios que ela resolve com OUTRO tipo (o lado geral, ou um irmão
   * por ele). Não entram em `missing_count` — decisão dela, 29/12/2026 — e por isso a tela
   * precisa nomeá-los: é a única pista de que vai sair diferente.
   */
  outro_tipo_count: number;
  outro_tipo_names: string[];
  /** Ingredientes da receita (inclusive opcionais) que estão na no-list. */
  no_list_hits: string[];
  /**
   * Obrigatórios que estão na no-list e que ela NÃO tem. Saem de `missing_count` — ela não vai pôr
   * na receita de todo jeito —, e por isso existem em separado: sem esta lista a tela não
   * distingue "ela tem" de "está na no-list", porque os dois somem de `missing_names` igual.
   */
  nolist_names: string[];
};

export type Grupos = { agora: Linha[]; falta1: Linha[]; falta2mais: Linha[] };

/** Só complete/incomplete com ingrediente obrigatório entram no ranking. */
function rankeavel(r: Linha): boolean {
  return r.required_count > 0 && (r.status === "complete" || r.status === "incomplete");
}

/**
 * O complemento exato de `agruparPorDistancia`: as receitas que o ranking deixa de
 * fora (download falhou, extração vazia, voltou para a fila, ainda processando).
 * Existem no banco e só são alcançáveis por aqui; sem esta lista elas ficam
 * invisíveis, justamente as que pedem atenção dela (spec 4: receita não extraída
 * fica visivelmente incompleta, com link para o vídeo).
 */
export function precisamDeVoce(rows: Linha[]): Linha[] {
  return rows.filter((r) => !rankeavel(r));
}

/**
 * Agrupa por distância. Filtra ANTES de agrupar: receita sem ingrediente nenhum
 * tem missing_count 0 e apareceria em "dá pra fazer agora" sem que o sistema
 * saiba do que ela é feita. E só complete/incomplete entram; failed e pending não.
 */
export function agruparPorDistancia(rows: Linha[]): Grupos {
  const g: Grupos = { agora: [], falta1: [], falta2mais: [] };
  for (const r of rows) {
    if (!rankeavel(r)) continue;
    if (r.missing_count === 0) g.agora.push(r);
    else if (r.missing_count === 1) g.falta1.push(r);
    else g.falta2mais.push(r);
  }
  return g;
}

/**
 * Etiquetas em AND. `buscaNormalizada` já vem normalizada (a normalização vive só
 * no SQL, `normalize_ingredient`; a página normaliza o termo via RPC antes de chamar)
 * e é comparada como substring de `title_norm`.
 */
export function filtrar(
  rows: Linha[],
  { etiquetas = [], buscaNormalizada }: { etiquetas?: string[]; buscaNormalizada?: string },
): Linha[] {
  const termo = buscaNormalizada?.trim() ?? "";
  return rows.filter(
    (r) => etiquetas.every((e) => r.tags.includes(e)) && (termo === "" || r.title_norm.includes(termo)),
  );
}
