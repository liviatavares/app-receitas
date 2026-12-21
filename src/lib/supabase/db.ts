import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente com service role: ignora RLS. Só para o servidor (server actions,
 * rotas) e para os testes. Nunca importar em código de navegador.
 */
export function createServiceClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY precisam estar definidas (veja .env.test.example).",
    );
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

/**
 * O cliente que o código de domínio deve usar. Sob teste (Vitest, sem request do
 * Next) devolve o service role. Em request real, a Task 3 passa a devolver o
 * cliente de sessão, depois que o RLS for ligado. Nada de `next/headers` no topo
 * deste módulo: ele estoura fora de um request.
 */
export function getDb(): SupabaseClient {
  return createServiceClient();
}
