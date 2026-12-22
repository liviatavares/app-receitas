import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "./server";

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
 * O cliente que o código de domínio deve usar. Sob Vitest devolve o service role
 * (fixtures e resets precisam passar por fora do RLS). Em qualquer outro caso, ou
 * seja, num request do Next, devolve o cliente de sessão, que obedece ao RLS.
 * Falha fechado: fora do Vitest nunca cai em service role.
 */
export function getDb(): SupabaseClient {
  // Três travas: Vitest só roda com NODE_ENV=test, e nunca em deploy (Vercel).
  if (process.env.VITEST && process.env.NODE_ENV === "test" && !process.env.VERCEL) return createServiceClient();
  return createServerClient();
}
