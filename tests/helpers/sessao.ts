import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/db";

/**
 * Uma sessão de verdade, como a da tela: cliente anônimo + login, sujeito a RLS.
 *
 * Mora aqui, e não em `rls.test.ts`, porque importar de um arquivo `*.test.ts` **executa os testes
 * dele junto** — a suíte de RLS rodaria de carona dentro de cada arquivo que precisasse da sessão.
 */
const SENHA = "senha-de-teste-123";
export const EMAIL_PERMITIDO = "rls-permitido@exemplo.test";

const service = createServiceClient();

export const novoAnon = () =>
  createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

export async function sessaoDe(email: string): Promise<SupabaseClient> {
  const criado = await service.auth.admin.createUser({ email, password: SENHA, email_confirm: true });
  // Se o usuário sobrou de uma execução interrompida, só entra.
  if (criado.error && !/already|registered/i.test(criado.error.message)) throw criado.error;
  const cliente = novoAnon();
  const { error } = await cliente.auth.signInWithPassword({ email, password: SENHA });
  if (error) throw error;
  return cliente;
}

export async function apagarUsuario(email: string) {
  const { data } = await service.auth.admin.listUsers({ perPage: 200 });
  for (const u of data?.users ?? []) if (u.email === email) await service.auth.admin.deleteUser(u.id);
}

/** Põe o e-mail na allowlist e tira depois; sem isso as policies negam tudo. */
export async function comAllowlist<T>(email: string, fn: () => Promise<T>): Promise<T> {
  const { error } = await service.from("app_allowlist").upsert({ email });
  if (error) throw error;
  try {
    return await fn();
  } finally {
    await service.from("app_allowlist").delete().eq("email", email);
  }
}
