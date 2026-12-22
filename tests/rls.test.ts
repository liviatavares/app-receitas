import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServiceClient } from "@/lib/supabase/db";
import { seedCenario, withDb } from "./helpers/db";

const url = process.env.SUPABASE_URL!;
const anonKey = process.env.SUPABASE_ANON_KEY!;

const EMAIL_PERMITIDO = "rls-permitido@exemplo.test";
const EMAIL_DE_FORA = "rls-de-fora@exemplo.test";
const SENHA = "senha-de-teste-123";

// Toda tabela do schema public. Se uma tabela nova aparecer sem entrar aqui, o
// teste "nenhuma tabela fica sem RLS" a pega.
const TABELAS = [
  "recipes", "ingredients", "ingredient_aliases", "recipe_ingredients", "pantry",
  "assumed_basics", "no_list", "tags", "recipe_tags", "import_queue", "app_allowlist",
];

const novoAnon = () => createClient(url, anonKey, { auth: { persistSession: false } });
const service = createServiceClient();

async function sessaoDe(email: string): Promise<SupabaseClient> {
  const criado = await service.auth.admin.createUser({ email, password: SENHA, email_confirm: true });
  // Se o usuário sobrou de uma execução interrompida, só entra.
  if (criado.error && !/already|registered/i.test(criado.error.message)) throw criado.error;
  const cliente = novoAnon();
  const { error } = await cliente.auth.signInWithPassword({ email, password: SENHA });
  if (error) throw error;
  return cliente;
}

async function apagarUsuario(email: string) {
  const { data } = await service.auth.admin.listUsers({ perPage: 200 });
  for (const u of data?.users ?? []) if (u.email === email) await service.auth.admin.deleteUser(u.id);
}

beforeAll(async () => {
  const { error } = await service.from("app_allowlist").upsert({ email: EMAIL_PERMITIDO });
  if (error) throw error;
});

afterAll(async () => {
  await service.from("app_allowlist").delete().eq("email", EMAIL_PERMITIDO);
  await apagarUsuario(EMAIL_PERMITIDO);
  await apagarUsuario(EMAIL_DE_FORA);
});

describe("RLS", () => {
  it("cliente anônimo não lê receita nenhuma", async () => {
    await withDb(async () => {
      await seedCenario();
      expect((await novoAnon().from("recipes").select()).data).toEqual([]);
    });
  });

  it("cliente anônimo não lê nenhuma tabela, nem a allowlist", async () => {
    await withDb(async () => {
      await seedCenario();
      const anon = novoAnon();
      for (const tabela of TABELAS) {
        const { data, error } = await anon.from(tabela).select();
        expect(error, tabela).toBeNull(); // tabela inexistente (typo) daria erro, não lista vazia
        expect(data, tabela).toEqual([]);
      }
    });
  });

  it("cliente anônimo não escreve", async () => {
    await withDb(async () => {
      const { error } = await novoAnon().from("recipes").insert({ source_url: "https://x.test/a", title: "invasora" });
      expect(error?.code).toBe("42501"); // violação de RLS
      const { data } = await service.from("recipes").select().eq("title", "invasora");
      expect(data).toEqual([]);
    });
  });

  it("service role lê tudo", async () => {
    await withDb(async () => {
      await seedCenario();
      expect((await service.from("recipes").select()).data!.length).toBeGreaterThan(0);
    });
  });

  it("sessão com e-mail da allowlist lê e escreve", async () => {
    await withDb(async () => {
      await seedCenario();
      const dona = await sessaoDe(EMAIL_PERMITIDO);
      expect((await dona.from("recipes").select()).data!.length).toBeGreaterThan(0);
      const { error } = await dona.from("tags").insert({ name: "tag da dona", kind: "style" });
      expect(error).toBeNull();
    });
  });

  // GoTrue local deixa qualquer e-mail se cadastrar; o que barra o intruso é a
  // policy. Então o que se prova é: uma sessão válida, de e-mail fora da
  // allowlist, não enxerga nem altera dado algum.
  it("e-mail fora da allowlist não vira sessão válida", async () => {
    await withDb(async () => {
      await seedCenario();
      const intruso = await sessaoDe(EMAIL_DE_FORA);
      expect((await intruso.auth.getUser()).data.user?.email).toBe(EMAIL_DE_FORA);
      for (const tabela of TABELAS) {
        const { data, error } = await intruso.from(tabela).select();
        expect(error, tabela).toBeNull();
        expect(data, tabela).toEqual([]);
      }
      const { error } = await intruso.from("recipes").insert({ source_url: "https://x.test/b", title: "intrusa" });
      expect(error?.code).toBe("42501");
      // Nem apagar: o delete não casa com nenhuma linha.
      await intruso.from("recipes").delete().not("id", "is", null);
      expect((await service.from("recipes").select()).data!.length).toBeGreaterThan(0);
    });
  });

  it("nenhuma tabela do schema public fica sem RLS", async () => {
    const { data, error } = await service.rpc("tables_without_rls");
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });
});

// O caminho que a dona usa todo dia: link mágico de verdade, pelo GoTrue local e
// pela caixa do Mailpit. Cobre a lista de redirect URLs de supabase/config.jsonc: se
// `/auth/callback` não estiver permitido, o GoTrue cai no site_url e não devolve `code`.
describe("login por link mágico", () => {
  const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";
  const REDIRECT = "http://localhost:3000/auth/callback";

  async function linkPara(email: string): Promise<string> {
    for (let i = 0; i < 30; i++) {
      const lista = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
      const msg = lista.messages?.[0];
      if (msg) {
        const { HTML, Text } = await (await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`)).json();
        const m = `${HTML}${Text}`.match(/https?:\/\/[^\s"'<>]*\/auth\/v1\/verify\?[^\s"'<>]+/);
        if (m) return m[0].replaceAll("&amp;", "&");
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error("e-mail do link mágico não chegou no Mailpit");
  }

  it("envia o link, o redirect é aceito, e a sessão resultante lê os dados", async () => {
    await fetch(`${MAILPIT}/api/v1/messages`, { method: "DELETE" });
    await service.auth.admin.createUser({ email: EMAIL_PERMITIDO, email_confirm: true });
    const mem = new Map<string, string>();
    const cliente = createClient(url, anonKey, {
      auth: {
        flowType: "pkce",
        persistSession: true,
        storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) },
      },
    });
    const { error } = await cliente.auth.signInWithOtp({
      email: EMAIL_PERMITIDO,
      options: { shouldCreateUser: false, emailRedirectTo: REDIRECT },
    });
    expect(error).toBeNull();

    const resp = await fetch(await linkPara(EMAIL_PERMITIDO), { redirect: "manual" });
    const destino = new URL(resp.headers.get("location")!);
    expect(`${destino.origin}${destino.pathname}`).toBe(REDIRECT); // não caiu no site_url
    const code = destino.searchParams.get("code");
    expect(code).toBeTruthy();

    const { data, error: erroTroca } = await cliente.auth.exchangeCodeForSession(code!);
    expect(erroTroca).toBeNull();
    expect(data.session?.user.email).toBe(EMAIL_PERMITIDO);

    await withDb(async () => {
      await seedCenario();
      expect((await cliente.from("recipes").select()).data!.length).toBeGreaterThan(0);
    });
  });

  it("e-mail que não existe não recebe link (shouldCreateUser: false)", async () => {
    const { error } = await novoAnon().auth.signInWithOtp({
      email: "ninguem-existe@exemplo.test",
      options: { shouldCreateUser: false, emailRedirectTo: REDIRECT },
    });
    expect(error).not.toBeNull();
  });

  // O parâmetro `shouldCreateUser: false` é escolha de quem chama; a chave anon é pública.
  // Quem fecha de verdade é `enable_signup: false` (no hospedado: Authentication > Providers).
  it("o servidor recusa cadastro direto, mesmo com shouldCreateUser: true e com signUp", async () => {
    const email = "intruso@exemplo.test";
    const otp = await novoAnon().auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    expect(otp.error).not.toBeNull();
    const up = await novoAnon().auth.signUp({ email, password: "uma-senha-qualquer-123" });
    expect(up.error).not.toBeNull();
    const { data } = await service.auth.admin.listUsers({ perPage: 200 });
    expect((data?.users ?? []).some((u) => u.email === email)).toBe(false);
  });
});
