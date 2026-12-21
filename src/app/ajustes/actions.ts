"use server";

// Sem `next/*` aqui (os testes importam este módulo); a revalidação fica em page.tsx.
import { getDb } from "@/lib/supabase/db";
import {
  adicionarPorNome,
  confirmarComApelido,
  criarEGravar,
  type Gravar,
  type ResultadoAdicao,
} from "@/lib/adicionar";

export type { ResultadoAdicao };

type Tabela = "assumed_basics" | "no_list";

function gravarEm(tabela: Tabela, rotulo: string): Gravar {
  return async (ingredientId) => {
    const { error } = await getDb().from(tabela).upsert({ ingredient_id: ingredientId });
    if (error) throw new Error(`Não consegui salvar em ${rotulo}: ${error.message}`);
  };
}

async function tirarDe(tabela: Tabela, rotulo: string, ingredientId: string): Promise<void> {
  const { error } = await getDb().from(tabela).delete().eq("ingredient_id", ingredientId);
  if (error) throw new Error(`Não consegui remover de ${rotulo}: ${error.message}`);
}

const noBasicos = gravarEm("assumed_basics", "básicos presumidos");
const naNoList = gravarEm("no_list", "no-list");

// Básicos presumidos: lista nominal. Não há "é tempero" em lugar nenhum.
export async function adicionarBasico(ingredientId: string): Promise<void> {
  return noBasicos(ingredientId);
}
export async function removerBasico(ingredientId: string): Promise<void> {
  return tirarDe("assumed_basics", "básicos presumidos", ingredientId);
}

export async function ehBasico(ingredientId: string): Promise<boolean> {
  const { data, error } = await getDb()
    .from("assumed_basics").select("ingredient_id").eq("ingredient_id", ingredientId).maybeSingle();
  if (error) throw new Error(`ehBasico: ${error.message}`);
  return data !== null;
}

// No-list: nas receitas dela só marca (ver src/lib/avisos.ts).
export async function adicionarNoList(ingredientId: string): Promise<void> {
  return naNoList(ingredientId);
}
export async function removerNoList(ingredientId: string): Promise<void> {
  return tirarDe("no_list", "no-list", ingredientId);
}

// Versões por texto digitado, usadas pelo SeletorIngrediente.
export async function basicoAdicionarPorNome(nome: string): Promise<ResultadoAdicao> {
  return adicionarPorNome(nome, noBasicos);
}
export async function confirmarApelidoBasico(nome: string, ingredientId: string): Promise<ResultadoAdicao> {
  return confirmarComApelido(nome, ingredientId, noBasicos);
}
export async function criarNovoBasico(nome: string): Promise<ResultadoAdicao> {
  return criarEGravar(nome, noBasicos);
}

export async function noListAdicionarPorNome(nome: string): Promise<ResultadoAdicao> {
  return adicionarPorNome(nome, naNoList);
}
export async function confirmarApelidoNoList(nome: string, ingredientId: string): Promise<ResultadoAdicao> {
  return confirmarComApelido(nome, ingredientId, naNoList);
}
export async function criarNovoNoList(nome: string): Promise<ResultadoAdicao> {
  return criarEGravar(nome, naNoList);
}
