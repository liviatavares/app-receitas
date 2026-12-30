/**
 * Cenário da passada de navegador. Fica aqui e não no banco à mão porque a
 * suíte de integração (Vitest) limpa as tabelas a cada teste: rodar `npm test`
 * apaga qualquer coisa colocada na mão. Semear é idempotente.
 */

export const SUPABASE = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
export const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
export const EMAIL = "voce@exemplo.com";

export const VIDEO_INCOMPLETA = "https://tiktok.com/@cozinha/video/333";
export const NA_FILA = "https://tiktok.com/@cozinha/video/555";
export const JA_RECEITA = "https://tiktok.com/@cozinha/video/111";
export const FALHADA_NA_FILA = "https://instagram.com/reel/CCC333";

const cab = {
  apikey: SERVICE,
  Authorization: `Bearer ${SERVICE}`,
  "Content-Type": "application/json",
};

async function rest(metodo: string, caminho: string, corpo?: unknown, prefer = "return=representation") {
  const r = await fetch(`${SUPABASE}/rest/v1${caminho}`, {
    method: metodo,
    headers: { ...cab, Prefer: prefer },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  if (!r.ok) throw new Error(`${metodo} ${caminho}: ${r.status} ${await r.text()}`);
  const texto = await r.text();
  return texto ? JSON.parse(texto) : [];
}

const RECEITAS = [
  {
    url: JA_RECEITA, title: "Frango com curry e leite de coco", status: "complete", servings: 2,
    plat: "tiktok", inst: "Doura o frango, junta o curry, o leite de coco e cozinha 20 min.",
    ings: [["frango", "500 g de frango em cubos"], ["leite de coco", "1 vidro de leite de coco"],
           ["curry em pó", "1 colher de curry"], ["cebola", "1 cebola"], ["alho", "2 dentes de alho"]],
    tags: ["janta", "comfort"],
  },
  {
    url: "https://tiktok.com/@cozinha/video/222", title: "Macarrão ao alho e óleo",
    status: "complete", servings: 1, plat: "tiktok",
    inst: "Cozinha o macarrão, doura o alho no azeite, junta tudo.",
    ings: [["macarrão", "200 g de macarrão"], ["alho", "4 dentes de alho"], ["azeite", "azeite a gosto"]],
    tags: ["almoço", "rápida"],
  },
  {
    url: "https://instagram.com/reel/AAA111", title: "Omelete de queijo",
    status: "complete", servings: 1, plat: "instagram", inst: "Bate os ovos, põe o queijo, dobra.",
    ings: [["ovo", "3 ovos"], ["queijo", "queijo ralado"], ["sal", "sal"]],
    tags: ["café da manhã", "rápida"],
  },
  {
    url: VIDEO_INCOMPLETA, title: "Arroz de forno com queijo", status: "incomplete",
    servings: null, plat: "tiktok", inst: null,
    // `queijo parmesão` está aqui para o terceiro estado ter o que mostrar: a despensa tem
    // `queijo`, e o par semeado abaixo diz que parmesão conta como queijo.
    ings: [["arroz", "2 xícaras de arroz cozido"], ["queijo", null],
           ["queijo parmesão", "queijo parmesão ralado na hora"]],
    tags: ["almoço"],
  },
  {
    url: "https://instagram.com/reel/BBB222", title: "Salada de grão-de-bico",
    status: "complete", servings: 2, plat: "instagram", inst: "Mistura tudo e tempera.",
    ings: [["grão-de-bico", "1 lata de grão-de-bico"], ["tomate", "2 tomates"],
           ["cenoura", "1 cenoura ralada"], ["manjericão", "folhas de manjericão"]],
    tags: ["almoço", "saudável"],
  },
  {
    url: "https://tiktok.com/@cozinha/video/444", title: "Carbonara de bacon",
    status: "complete", servings: 2, plat: "tiktok", inst: "Macarrão, bacon, ovo e queijo.",
    ings: [["macarrão", "200 g"], ["bacon", "150 g de bacon"], ["ovo", "2 ovos"], ["queijo", "queijo"]],
    tags: ["janta", "comfort"],
  },
  {
    // Sem nome DE VERDADE: `title` igual ao `source_url`, que é o que o worker grava ao criar a
    // receita (`gravacao.py:171`). Antes o título vinha sem o `https://`, então `semTitulo` não
    // reconhecia o estado e a passada nunca exercitava a tela da receita sem nome.
    url: "https://vm.tiktok.com/ZMabcdef/", title: "https://vm.tiktok.com/ZMabcdef/", status: "failed",
    servings: null, plat: "tiktok", inst: null, ings: [], tags: [],
  },
] as const;

const DESPENSA: [string, string | null][] = [
  ["frango", "meio pacote"], ["arroz", "2 xícaras"], ["macarrão", null],
  ["ovo", "meia dúzia"], ["tomate", "3"], ["queijo", "um pedaço"],
  // Na despensa para o app PROPOR o par `queijo mussarela` × `queijo`: proposta precisa de um
  // lado que ela tem e outro que alguma receita pede. Sem isto a seção de Ajustes não tem nenhum
  // cartão, e o botão "Resolve" — o caminho que ela usa de verdade — fica sem teste.
  ["queijo mussarela", null],
];

const INGREDIENTES = ["frango", "arroz", "leite de coco", "curry em pó", "tomate", "queijo",
                      "macarrão", "ovo", "manjericão", "bacon", "cenoura", "grão-de-bico",
                      "queijo parmesão",
                      // O lado esquerdo do par escrito à mão, na tela de Ajustes. Declarado aqui
                      // de propósito: a tela recusa ligar um nome que não existe, então o teste
                      // criaria o ingrediente na primeira passada e o cenário passaria a diferir
                      // deste arquivo em toda passada seguinte.
                      "queijo mussarela"];

// As oito do catálogo: as sete da 0001 e `sobremesa`, que a 0019 acrescentou a pedido dela.
const ETIQUETAS = [
  { name: "café da manhã", kind: "meal" }, { name: "almoço", kind: "meal" },
  { name: "janta", kind: "meal" }, { name: "lanche", kind: "meal" },
  { name: "saudável", kind: "style" }, { name: "rápida", kind: "style" },
  { name: "comfort", kind: "style" }, { name: "sobremesa", kind: "meal" },
];

/**
 * O id da receita de um endereço. Existe para a passada poder abrir uma receita DIRETO, sem
 * depender de como a home a chama: o teste da tela da receita sem nome não pode quebrar porque o
 * cartão da home mudou de texto.
 */
export async function idDaReceita(url: string): Promise<string> {
  const linhas = await rest("GET", `/recipes?source_url=eq.${encodeURIComponent(url)}&select=id`);
  const id = (linhas as { id: string }[])[0]?.id;
  if (!id) throw new Error(`idDaReceita: nenhuma receita com source_url ${url}`);
  return id;
}

export async function semear() {
  if (!SERVICE) throw new Error("SUPABASE_SERVICE_ROLE_KEY ausente: rode `npm run test:env`.");

  // Quem pode entrar, e o usuário que recebe o link mágico.
  await rest("POST", "/app_allowlist?on_conflict=email", [{ email: EMAIL }],
    "return=minimal,resolution=ignore-duplicates");
  const usuarios = await (await fetch(`${SUPABASE}/auth/v1/admin/users`, { headers: cab })).json();
  if (!(usuarios.users ?? []).some((u: { email?: string }) => u.email === EMAIL)) {
    await fetch(`${SUPABASE}/auth/v1/admin/users`, {
      method: "POST", headers: cab, body: JSON.stringify({ email: EMAIL, email_confirm: true }),
    });
  }

  await rest("POST", "/ingredients?on_conflict=canonical_name",
    INGREDIENTES.map((canonical_name) => ({ canonical_name })),
    "return=minimal,resolution=ignore-duplicates");
  const ing: Record<string, string> = {};
  for (const r of await rest("GET", "/ingredients?select=id,canonical_name", undefined, ""))
    ing[r.canonical_name] = r.id;
  // As etiquetas do catálogo, garantidas como os ingredientes acima: a 0019 as semeia, mas uma
  // rodada do Vitest antes desta pode deixar o banco sem elas (vi `sobremesa` sumir assim em
  // 30/12/2026, e o teste da home quebrar sem nada a ver com a mudança em revisão). Semear aqui
  // tira a passada do navegador da dependência da ordem em que as suítes rodam.
  await rest("POST", "/tags?on_conflict=name", ETIQUETAS,
    "return=minimal,resolution=ignore-duplicates");
  const tag: Record<string, string> = {};
  for (const r of await rest("GET", "/tags?select=id,name", undefined, "")) tag[r.name] = r.id;

  // Receitas: apaga e refaz (cascata leva ingredientes e etiquetas junto).
  const urls = RECEITAS.map((r) => `"${r.url}"`).join(",");
  await rest("DELETE", `/recipes?source_url=in.(${urls})`, undefined, "return=minimal");
  for (const r of RECEITAS) {
    const [linha] = await rest("POST", "/recipes", [{
      source_url: r.url, title: r.title, status: r.status, servings: r.servings,
      instructions: r.inst, source_platform: r.plat,
    }]);
    if (r.ings.length > 0)
      await rest("POST", "/recipe_ingredients", r.ings.map(([n, t]) => ({
        recipe_id: linha.id, ingredient_id: ing[n], raw_text: t,
      })), "return=minimal");
    if (r.tags.length > 0)
      await rest("POST", "/recipe_tags", r.tags.map((t) => ({ recipe_id: linha.id, tag_id: tag[t] })),
        "return=minimal");
  }

  await rest("POST", "/pantry", DESPENSA.map(([n, quantity]) => ({ ingredient_id: ing[n], quantity })),
    "return=minimal,resolution=merge-duplicates");
  await rest("POST", "/no_list", [{ ingredient_id: ing["bacon"] }],
    "return=minimal,resolution=ignore-duplicates");

  // O par confirmado: `queijo parmesão` conta como `queijo`. Com `queijo` na despensa, a receita
  // que pede parmesão cai no terceiro estado — tem com o que fazer, só não o nome exato.
  // Só o par semeado sobrevive: uma passada que falhe no meio deixa para trás o par que ela criou
  // na tela, e aí o teste seguinte abre a receita já com "você tem X no lugar" em vez do faltante.
  await rest("DELETE", `/conta_como?ingredient_id=neq.${ing["queijo parmesão"]}`, undefined,
    "return=minimal");
  await rest("POST", "/conta_como?on_conflict=ingredient_id,geral_id",
    [{ ingredient_id: ing["queijo parmesão"], geral_id: ing["queijo"] }],
    "return=minimal,resolution=merge-duplicates");

  // Uma seção semeada, para a despensa ter um grupo além de "Sem seção" e a tela de compras ter uma
  // etiqueta de seção para mostrar. Quem categoriza é ela, pela tela — aqui é só o ponto de partida.
  const secoes: Record<string, string> = {};
  for (const r of await rest("GET", "/secoes?select=id,nome", undefined, "")) secoes[r.nome] = r.id;
  // Zera o que a passada anterior guardou: a tela de compras so oferece o seletor para quem esta
  // sem secao, entao uma secao esquecida de ontem faz o teste de hoje nao achar o controle.
  await rest("PATCH", "/ingredients?secao_id=not.is.null", { secao_id: null }, "return=minimal");
  await rest("PATCH", `/ingredients?id=eq.${ing["ovo"]}`, { secao_id: secoes["geladeira"] },
    "return=minimal");

  const naFila = [NA_FILA, "https://tiktok.com/@cozinha/video/666", FALHADA_NA_FILA]
    .map((u) => `"${u}"`).join(",");
  await rest("DELETE", `/import_queue?url=in.(${naFila})`, undefined, "return=minimal");
  await rest("POST", "/import_queue", [
    { url: NA_FILA, source: "tiktok", status: "pending", error: null },
    { url: "https://tiktok.com/@cozinha/video/666", source: "tiktok", status: "pending", error: null },
    { url: FALHADA_NA_FILA, source: "instagram", status: "failed",
      error: "yt-dlp: vídeo privado ou removido" },
  ], "return=minimal");
}

/** Planta um link na fila de importação, no status pedido. Para medidas que mexem na fila. */
export async function porFila(url: string, status: string, erro?: string) {
  await rest("POST", "/import_queue", { url, source: "tiktok", status, error: erro ?? null },
             "return=minimal");
}
