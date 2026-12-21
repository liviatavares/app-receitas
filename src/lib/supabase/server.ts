import { createServerClient as createSsrClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente autenticado pela sessão (cookies) de quem fez o request. Passa pelo RLS:
 * só a conta da allowlist lê e escreve. Para server components, server actions e
 * route handlers.
 *
 * `next/headers` é importado sob demanda, dentro dos callbacks de cookie, e não no
 * topo: assim o módulo continua importável fora de um request (Vitest), e o
 * cliente é síncrono, como `getDb()` precisa.
 */
export function createServerClient(): SupabaseClient {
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
      async setAll(toSet) {
        try {
          const { cookies } = await import("next/headers");
          const store = await cookies();
          toSet.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Server component não pode escrever cookie; o proxy já renova a sessão.
        }
      },
    },
  });
}
