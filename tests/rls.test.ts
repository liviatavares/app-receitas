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
        const { data } = await anon.from(tabela).select();
        expect(data ?? [], tabela).toEqual([]);
      }
    });
  });

  it("cliente anônimo não escreve", async () => {
    await withDb(async () => {
      const { error } = await novoAnon().from("recipes").insert({ source_url: "https://x.test/a", title: "invasora" });
      expect(error).not.toBeNull();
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
        const { data } = await intruso.from(tabela).select();
        expect(data ?? [], tabela).toEqual([]);
      }
      const { error } = await intruso.from("recipes").insert({ source_url: "https://x.test/b", title: "intrusa" });
      expect(error).not.toBeNull();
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
