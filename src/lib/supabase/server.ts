import { createServerClient as createSsrClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente autenticado pela sessão (cookies) de quem fez o request. Passa pelo RLS:
 * só a conta da allowlist lê e escreve. Para server components, server actions e
 * route handlers.
 *
 * Quando a lib grava cookie de sessão, entrega também cabeçalhos anti-cache
 * (`headers`); em route handler, passe `onHeaders` e aplique-os na resposta.
 *
 * `next/headers` é importado sob demanda, dentro dos callbacks de cookie, e não no
 * topo: assim o módulo continua importável fora de um request (Vitest), e o
 * cliente é síncrono, como `getDb()` precisa.
 */
export function createServerClient(opts: { onHeaders?: (headers: Record<string, string>) => void } = {}): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY precisam estar definidas (veja .env.local.example).");
  }
  return createSsrClient(url, key, {
    cookies: {
      async getAll() {
        const { cookies } = await import("next/headers");
        return (await cookies()).getAll();
      },
      async setAll(toSet, headers) {
        try {
          const { cookies } = await import("next/headers");
          const store = await cookies();
          toSet.forEach(({ name, value, options }) => store.set(name, value, options));
          opts.onHeaders?.(headers);
        } catch {
          // Server component não pode escrever cookie; o proxy já renova a sessão.
        }
      },
    },
  });
}
