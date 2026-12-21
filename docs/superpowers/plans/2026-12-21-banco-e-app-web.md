# Banco e app web — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar o site utilizável — despensa, ranking "dá pra fazer agora / falta 1 / falta 2", catálogo de receitas e a caixa de colar links — com o banco que o worker vai preencher depois.

**Architecture:** Next.js (App Router) na Vercel, Postgres no Supabase, nada de backend Python aqui. O coração é uma função SQL (`recipe_distances`) que conta, por receita, quantos ingredientes faltam na despensa; a UI só agrupa o resultado. A normalização de nome de ingrediente mora **só** no SQL, para que importação e despensa nunca divirjam. A fila de importação é uma tabela que este plano apenas enche e mostra; quem drena é o worker (plano 2).

**Tech Stack:** TypeScript, Next.js App Router, Supabase (Postgres + Auth), Vitest com Postgres local via Supabase CLI, extensões `unaccent` e `pg_trgm`.

**Spec:** `docs/superpowers/specs/2026-12-21-receitas-despensa-design.md`

## Global Constraints

- Postgres relacional no Supabase, não banco de documentos (spec 7.9).
- TypeScript no app inteiro; nada de serviço Python neste plano (spec 7.10).
- Autenticação Supabase Auth por magic link, allowlist de **uma** conta, RLS ligado (spec 7.9).
- Normalização de texto de ingrediente: minúsculas, sem acento, sem plural simples (spec 7.4). Implementada **uma única vez**, em SQL.
- Quantidade na despensa é opcional e **não** entra no matching (spec 7.6).
- Básicos presumidos são lista nominal explícita, não categoria: sal, pimenta-do-reino, orégano, azeite, óleo, vinagre, açúcar, alho, cebola (spec 7.5).
- Etiquetas e ingredientes de receita carregam `source` (`auto` | `manual`); re-extração nunca sobrescreve `manual` (spec 7.8).
- Design funcional, sem esmero visual (spec 3). Responsivo para leitura no celular.
- Português do Brasil em toda a UI.

## Review Focus

- **Receita sem ingredientes** (extração falhou, `incomplete`): `missing_count = 0` a faria aparecer como "dá pra fazer agora". É o pior bug possível deste app. → Task 1.
- **Ingrediente opcional** ("opcional: salsinha"): não pode contar como faltante. → Task 1.
- **Mesmo ingrediente na despensa e nos básicos presumidos:** não pode contar duas vezes nem duplicar linha no resultado. → Task 1.
- **Link colado duas vezes**, ou já importado, ou com lixo de query (`?is_from_webapp=1`), ou encurtado (`vm.tiktok.com`): não pode virar receita duplicada. → Task 8.
- **Texto colado sujo**: linhas vazias, espaços, texto que não é URL no meio. Não pode enfileirar lixo nem abortar o lote inteiro. → Task 8.

---

### Task 1: Schema e a query de matching

**Files:**
- Create: `supabase/migrations/0001_schema.sql`
- Create: `supabase/migrations/0002_matching.sql`
- Create: `tests/helpers/db.ts`
- Test: `tests/matching.test.ts`

**Interfaces:**
- Consumes: nada.
- Produces: todas as tabelas da spec 7.11; a função SQL `normalize_ingredient(text) returns text`; a função SQL `recipe_distances()` que retorna `(recipe_id uuid, title text, status recipe_status, required_count int, missing_count int, missing_names text[])` — `title` e `status` vêm na própria função para a Task 6 filtrar e ordenar sem segundo round-trip; e os helpers de teste em `tests/helpers/db.ts`, usados por **todas** as tasks seguintes: `withDb(fn)` (cada teste numa transação revertida ao fim), `seedCenario()` (as receitas, despensa e etiquetas dos testes abaixo), `distances()` (chama a RPC), `byTitle(rows, titulo)` e `idDe(nomeCanonico)`.

- [ ] **Step 1: Inicializar o projeto**

```bash
npx create-next-app@latest . --ts --app --no-tailwind --eslint --src-dir --import-alias "@/*"
npm i @supabase/supabase-js @supabase/ssr
npm i -D vitest supabase
npx supabase init
```

Vitest configurado para rodar em Node (não jsdom): os testes deste plano batem em Postgres de verdade, porque o que precisa de prova é SQL, não render.

- [ ] **Step 2: Escrever o teste que falha**

```ts
// tests/matching.test.ts
describe("recipe_distances", () => {
  it("classifica receitas por quantos ingredientes faltam", async () => {
    // despensa: abóbora, espinafre, ovo
    // básicos presumidos (seed): sal, azeite, alho, cebola, ...
    // receita A: abóbora + sal            -> missing 0
    // receita B: grão-de-bico + leite de coco + alho -> missing 2
    const rows = await distances();
    expect(byTitle(rows, "Nhoque de abóbora").missing_count).toBe(0);
    expect(byTitle(rows, "Curry de grão-de-bico").missing_count).toBe(2);
    expect(byTitle(rows, "Curry de grão-de-bico").missing_names)
      .toEqual(["grão-de-bico", "leite de coco"]);
  });

  it("não conta ingrediente opcional como faltante", async () => {
    // receita: abóbora (obrigatório) + salsinha (optional = true), despensa só com abóbora
    expect(byTitle(rows, "Nhoque de abóbora").missing_count).toBe(0);
  });

  it("não conta duas vezes ingrediente que está na despensa e nos básicos", async () => {
    // alho na despensa E em assumed_basics
    expect(byTitle(rows, "Alho e óleo").missing_count).toBe(0);
    expect(byTitle(rows, "Alho e óleo").required_count).toBe(2);
  });

  it("reporta required_count 0 para receita sem ingredientes", async () => {
    // receita incompleta, nenhuma linha em recipe_ingredients
    const r = byTitle(rows, "Receita vazia");
    expect(r.required_count).toBe(0);
    expect(r.missing_count).toBe(0);
  });
});
```

O último teste trava o contrato que a Task 6 usa para **não** mostrar receita vazia como executável: quem filtra é a UI, por `required_count > 0`, e a função expõe o número em vez de esconder o caso.

- [ ] **Step 3: Rodar o teste e confirmar que falha**

Run: `npx supabase start && npx vitest run tests/matching.test.ts`
Expected: FAIL — relação `recipes` não existe.

- [ ] **Step 4: Escrever `supabase/migrations/0001_schema.sql`**

Todas as tabelas da spec 7.11, com: `create extension unaccent; create extension pg_trgm;`, ids `uuid default gen_random_uuid()`, `status` e `source` como enums Postgres (`recipe_status`, `provenance`, `tag_kind`), `recipe_ingredients.optional boolean not null default false`, FKs com `on delete cascade`, `unique (recipe_id, ingredient_id)`, `unique (ingredients.canonical_name)`, `unique (ingredient_aliases.alias)`, `unique (recipes.source_url)`. Seed dos 9 básicos presumidos (ingrediente + linha em `assumed_basics`) e das etiquetas da spec 2 (`meal`: café da manhã, almoço, janta, lanche; `style`: saudável, rápida, comfort).

- [ ] **Step 5: Escrever `supabase/migrations/0002_matching.sql`**

```sql
create function normalize_ingredient(t text) returns text language sql immutable as $$
  select regexp_replace(lower(unaccent(btrim(t))), 's$', '')
$$;
```

`recipe_distances()` como função SQL estável: para cada receita, `required_count` = ingredientes com `optional = false`; `missing_count` e `missing_names` = os que não estão em `pantry` **nem** em `assumed_basics`, agregados com `array_agg ... order by` para a ordem ser determinística. O não-contar-duas-vezes sai de graça se a condição for `not exists` em cada tabela, não um `join` — escrever assim.

- [ ] **Step 6: Rodar os testes e confirmar que passam**

Run: `npx vitest run tests/matching.test.ts`
Expected: PASS (4 testes)

- [ ] **Step 7: Commit**

```bash
git add . && git commit -m "feat: schema e funcao de matching por distancia"
```

---

### Task 2: Resolução de ingrediente por nome

**Files:**
- Create: `supabase/migrations/0003_resolve_ingredient.sql`
- Create: `src/lib/ingredients.ts`
- Test: `tests/ingredients.test.ts`

**Interfaces:**
- Consumes: `normalize_ingredient`, tabelas `ingredients` e `ingredient_aliases` (Task 1).
- Produces: função SQL `resolve_ingredient(text) returns table (ingredient_id uuid, canonical_name text, similarity real)` — devolve 0 linhas quando nada passa do limiar, 1 linha com `similarity = 1` em acerto exato ou por apelido, e até 5 candidatos ordenados por similaridade quando é aproximado. Em TypeScript: `resolveIngredient(name: string): Promise<IngredientMatch[]>` e `createIngredient(canonicalName: string): Promise<Ingredient>` e `addAlias(ingredientId: string, alias: string): Promise<void>`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
it("casa exato ignorando caixa e acento", async () => {
  // ingredients tem "leite de coco"
  const m = await resolveIngredient("Leite de Côco");
  expect(m[0].canonical_name).toBe("leite de coco");
  expect(m[0].similarity).toBe(1);
});

it("casa por apelido", async () => {
  await addAlias(idDe("grão-de-bico"), "grao de bico");
  expect((await resolveIngredient("grao de bico"))[0].canonical_name).toBe("grão-de-bico");
});

it("devolve candidatos para texto aproximado", async () => {
  const m = await resolveIngredient("leite cco");
  expect(m.map(x => x.canonical_name)).toContain("leite de coco");
  expect(m[0].similarity).toBeLessThan(1);
});

it("devolve vazio para texto sem nada parecido", async () => {
  expect(await resolveIngredient("zzzzparafuso")).toEqual([]);
});
```

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run tests/ingredients.test.ts`
Expected: FAIL — função `resolve_ingredient` não existe.

- [ ] **Step 3: Escrever `resolve_ingredient` em `supabase/migrations/0003_resolve_ingredient.sql`**

Ordem de tentativa: igualdade sobre `normalize_ingredient` em `ingredients`, depois em `ingredient_aliases`, depois `similarity()` de `pg_trgm` com limiar **0.4**, `limit 5`, `order by similarity desc`. Índice GIN `gin_trgm_ops` sobre `canonical_name`.

- [ ] **Step 4: Escrever `src/lib/ingredients.ts`**

Wrappers finos sobre a RPC e inserts. **Sem reimplementar normalização em TypeScript** — a spec 7.4 tem uma única definição e ela está no SQL; duplicar é o bug que esta task existe para evitar.

- [ ] **Step 5: Rodar e confirmar que passam**

Run: `npx vitest run tests/ingredients.test.ts`
Expected: PASS (4 testes)

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/0003_resolve_ingredient.sql src/lib/ingredients.ts tests/ingredients.test.ts
git commit -m "feat: resolucao de ingrediente por nome exato, apelido ou similaridade"
```

---

### Task 3: Autenticação e RLS

**Files:**
- Create: `supabase/migrations/0004_rls.sql`
- Create: `src/app/login/page.tsx`
- Create: `src/lib/supabase/{server,client,middleware}.ts`
- Create: `middleware.ts`
- Test: `tests/rls.test.ts`

**Interfaces:**
- Consumes: todas as tabelas (Task 1).
- Produces: `createServerClient()` (cliente autenticado para server components e actions) e `createServiceClient()` (service role, usado só nos testes e pelo worker do plano 2).

- [ ] **Step 1: Escrever o teste que falha**

```ts
it("cliente anônimo não lê receita nenhuma", async () => {
  expect((await anonClient.from("recipes").select()).data).toEqual([]);
});
it("service role lê tudo", async () => {
  expect((await serviceClient.from("recipes").select()).data!.length).toBeGreaterThan(0);
});
it("e-mail fora da allowlist não vira sessão válida", async () => { /* ... */ });
```

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run tests/rls.test.ts`
Expected: FAIL — cliente anônimo lê as linhas (RLS desligado).

- [ ] **Step 3: Escrever `0004_rls.sql` e o cliente Supabase**

`alter table ... enable row level security` em todas as tabelas; uma policy por tabela permitindo tudo a `auth.jwt() ->> 'email' = <e-mail da allowlist, de variável de ambiente lida na migration>`; nenhuma policy para `anon`. Login por magic link, com `emailRedirectTo` para a origem. `middleware.ts` redireciona para `/login` quem não tem sessão.

- [ ] **Step 4: Rodar e confirmar que passam**

Run: `npx vitest run tests/rls.test.ts`
Expected: PASS (3 testes)

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/0004_rls.sql src/lib/supabase src/app/login middleware.ts tests/rls.test.ts
git commit -m "feat: auth por magic link com allowlist e RLS"
```

---

### Task 4: Despensa

**Files:**
- Create: `src/app/despensa/page.tsx`
- Create: `src/app/despensa/actions.ts`
- Create: `src/components/SeletorIngrediente.tsx`
- Test: `tests/despensa.test.ts`

**Interfaces:**
- Consumes: `resolveIngredient`, `createIngredient`, `addAlias` (Task 2); `createServerClient` (Task 3).
- Produces: server actions `adicionarItem(nome: string, quantidade?: string)`, `confirmarApelido(nome: string, ingredientId: string)`, `criarNovoIngrediente(nome: string)`, `removerItem(ingredientId: string)`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
it("adiciona item que casa exato, sem perguntar nada", async () => {
  expect(await adicionarItem("Abóbora")).toEqual({ ok: true });
  expect(await itensDaDespensa()).toContainEqual(expect.objectContaining({ canonical_name: "abóbora" }));
});

it("pergunta quando o texto é aproximado", async () => {
  const r = await adicionarItem("leite cco");
  expect(r).toMatchObject({ ok: false, pergunta: "voce_quis_dizer" });
  expect(r.candidatos[0].canonical_name).toBe("leite de coco");
});

it("confirmar apelido grava o apelido e o item", async () => {
  await confirmarApelido("leite cco", idDe("leite de coco"));
  expect(await resolveIngredient("leite cco")).toMatchObject([{ similarity: 1 }]);
});

it("recusar cria ingrediente novo", async () => {
  await criarNovoIngrediente("zaatar");
  expect((await resolveIngredient("zaatar"))[0].similarity).toBe(1);
});

it("quantidade é opcional e não afeta o matching", async () => {
  await adicionarItem("tomate");                 // sem quantidade
  await adicionarItem("cebola roxa", "2 un");
  // ambos contam igual em recipe_distances
});
```

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run tests/despensa.test.ts`
Expected: FAIL — `adicionarItem` não existe.

- [ ] **Step 3: Implementar as actions em `src/app/despensa/actions.ts`**

`adicionarItem` chama `resolveIngredient`: 1 resultado com `similarity = 1` → insere direto; 1+ resultados abaixo de 1 → devolve `{ ok: false, pergunta: "voce_quis_dizer", candidatos }`; 0 resultados → cria ingrediente e insere. O fluxo de pergunta é o da spec 7.4.

- [ ] **Step 4: Rodar e confirmar que passam**

Run: `npx vitest run tests/despensa.test.ts`
Expected: PASS (5 testes)

- [ ] **Step 5: Escrever a tela `src/app/despensa/page.tsx` e `SeletorIngrediente.tsx`**

Campo de texto livre com autocomplete sobre `ingredients`, lista do que está na despensa com botão de remover, e o diálogo "você quis dizer…?" quando a action devolve `pergunta`. Quantidade é um campo secundário, opcional.

- [ ] **Step 6: Commit**

```bash
git add src/app/despensa src/components/SeletorIngrediente.tsx tests/despensa.test.ts
git commit -m "feat: despensa com texto livre, autocomplete e confirmacao de apelido"
```

---

### Task 5: Básicos presumidos e no-list

**Files:**
- Create: `src/app/ajustes/page.tsx`
- Create: `src/app/ajustes/actions.ts`
- Test: `tests/ajustes.test.ts`

**Interfaces:**
- Consumes: `SeletorIngrediente` (Task 4), `recipe_distances` (Task 1).
- Produces: actions `adicionarBasico`, `removerBasico`, `adicionarNoList`, `removerNoList`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
it("remover um básico faz ele voltar a contar como faltante", async () => {
  // receita exige alho; alho é básico presumido -> missing_count 0
  await removerBasico(idDe("alho"));
  expect(byTitle(await distances(), "Alho e óleo").missing_count).toBe(1);
});

it("tempero incomum não é presumido", async () => {
  // za'atar nunca entra em assumed_basics por conta própria
  expect(await ehBasico(idDe("zaatar"))).toBe(false);
});

it("no-list não esconde receita dela, só marca", async () => {
  await adicionarNoList(idDe("coentro"));
  const r = byTitle(await distances(), "Curry de grão-de-bico");
  expect(r).toBeDefined();                       // continua na lista
  expect(await avisosDaReceita(r.recipe_id)).toContain("contém coentro");
});
```

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run tests/ajustes.test.ts`
Expected: FAIL

- [ ] **Step 3: Implementar as actions e a função `avisosDaReceita(recipeId)`**

`avisosDaReceita` cruza `recipe_ingredients` com `no_list` e devolve `"contém <nome>"` por acerto. Spec 7.7: nas receitas dela, marca; não esconde.

- [ ] **Step 4: Rodar e confirmar que passam**

Run: `npx vitest run tests/ajustes.test.ts`
Expected: PASS (3 testes)

- [ ] **Step 5: Escrever a tela de ajustes**

Duas listas editáveis — básicos presumidos (já vem com os 9 do seed) e no-list — ambas usando `SeletorIngrediente`.

- [ ] **Step 6: Commit**

```bash
git add src/app/ajustes tests/ajustes.test.ts
git commit -m "feat: ajustes de basicos presumidos e no-list"
```

---

### Task 6: Home — ranking por distância

**Files:**
- Create: `src/app/page.tsx`
- Create: `src/lib/ranking.ts`
- Test: `tests/ranking.test.ts`

**Interfaces:**
- Consumes: `recipe_distances` (Task 1), `avisosDaReceita` (Task 5).
- Produces: `agruparPorDistancia(rows): { agora: Row[], falta1: Row[], falta2mais: Row[] }` e `filtrar(rows, { etiquetas?: string[], busca?: string }): Row[]`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
it("agrupa em agora / falta 1 / falta 2+", async () => {
  const g = agruparPorDistancia(await distances());
  expect(g.agora.map(r => r.title)).toContain("Nhoque de abóbora");
  expect(g.falta1.map(r => r.title)).toContain("Torta de palmito");
  expect(g.falta2mais.map(r => r.title)).toContain("Curry de grão-de-bico");
});

it("receita sem ingredientes não aparece como executável", async () => {
  const g = agruparPorDistancia(await distances());
  expect(g.agora.map(r => r.title)).not.toContain("Receita vazia");
});

it("receita com status failed não entra no ranking", async () => {
  expect(todosOsTitulos(agruparPorDistancia(await distances()))).not.toContain("Receita quebrada");
});

it("filtra por etiqueta", async () => {
  const r = filtrar(await distances(), { etiquetas: ["janta"] });
  expect(r.map(x => x.title)).toContain("Curry de grão-de-bico");
  expect(r.map(x => x.title)).not.toContain("Omelete de espinafre"); // café da manhã
});

it("filtra por várias etiquetas exigindo todas", async () => {
  expect(filtrar(await distances(), { etiquetas: ["janta", "saudável"] }).map(x => x.title))
    .toEqual(["Curry de grão-de-bico"]);
});

it("busca por pedaço do título, ignorando acento", async () => {
  expect(filtrar(await distances(), { busca: "abobora" }).map(x => x.title))
    .toContain("Nhoque de abóbora");
});
```

Filtrar por etiqueta é objetivo da spec (seção 2) e é o que torna o catálogo
navegável quando as 88 receitas estiverem lá; busca por título é o atalho
para quando ela já sabe o que quer.

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run tests/ranking.test.ts`
Expected: FAIL

- [ ] **Step 3: Implementar `agruparPorDistancia` e `filtrar` em `src/lib/ranking.ts`**

`agruparPorDistancia` filtra `required_count > 0` e `status in ('complete','incomplete')`, depois agrupa por `missing_count` (0 / 1 / 2+). O filtro de `required_count` é o que impede o bug da Review Focus. `filtrar` aplica etiquetas em AND e busca por `title` normalizado — a mesma normalização do SQL, via RPC, sem cópia em TypeScript.

- [ ] **Step 4: Rodar e confirmar que passam**

Run: `npx vitest run tests/ranking.test.ts`
Expected: PASS (6 testes)

- [ ] **Step 5: Escrever a home**

Três seções no formato do esboço da spec 7.6: título da receita, etiquetas, e `falta: <nomes>` na faixa do "falta 1". "Falta 2+" começa recolhida. Aviso de no-list aparece na linha da receita. Acima das seções, os filtros de etiqueta e o campo de busca. Responsivo: uma coluna no celular.

- [ ] **Step 6: Commit**

```bash
git add src/app/page.tsx src/lib/ranking.ts tests/ranking.test.ts
git commit -m "feat: home com ranking por distancia"
```

---

### Task 7: Receita — detalhe e correção manual

**Files:**
- Create: `src/app/receita/[id]/page.tsx`
- Create: `src/app/receita/[id]/actions.ts`
- Test: `tests/receita.test.ts`

**Interfaces:**
- Consumes: `resolveIngredient` (Task 2), `avisosDaReceita` (Task 5).
- Produces: actions `editarIngrediente(recipeId, ingredientId, campos)`, `removerIngrediente`, `adicionarIngrediente`, `alternarEtiqueta(recipeId, tagId)`, `colarTranscricao(recipeId, texto)`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
it("editar ingrediente marca source=manual", async () => {
  await editarIngrediente(r, i, { quantity: "200", unit: "ml" });
  expect(await sourceDe(r, i)).toBe("manual");
});

it("alternar etiqueta marca source=manual", async () => {
  await alternarEtiqueta(r, idDaTag("janta"));
  expect(await sourceDaTag(r, idDaTag("janta"))).toBe("manual");
});

it("colar transcrição à mão põe a receita de volta na fila de extração", async () => {
  await colarTranscricao(r, "bate tudo no liquidificador...");
  expect(await statusDaReceita(r)).toBe("pending");
  expect(await transcricaoDe(r)).toContain("liquidificador");
});
```

O terceiro teste é a saída da spec 7.2 para o que o `yt-dlp` não alcança e para os ~5 vídeos só-com-música: a receita volta para `pending` e o worker (plano 2) retoma da etapa de extração, sem rebaixar mídia.

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run tests/receita.test.ts`
Expected: FAIL

- [ ] **Step 3: Implementar as actions**

Toda escrita manual grava `source = 'manual'` na linha afetada. `colarTranscricao` escreve `raw_transcript` e volta `status` para `pending`.

- [ ] **Step 4: Rodar e confirmar que passam**

Run: `npx vitest run tests/receita.test.ts`
Expected: PASS (3 testes)

- [ ] **Step 5: Escrever a tela de detalhe**

Ingredientes editáveis linha a linha (mostrando `raw_text`), modo de preparo, etiquetas clicáveis, link para o vídeo original sempre visível, aviso "faltam quantidades — ver vídeo" quando `status = 'incomplete'`, e a caixa de colar transcrição à mão.

- [ ] **Step 6: Commit**

```bash
git add src/app/receita tests/receita.test.ts
git commit -m "feat: detalhe da receita com correcao manual e transcricao colada"
```

---

### Task 8: Caixa de links e estado da fila

**Files:**
- Create: `src/app/importar/page.tsx`
- Create: `src/app/importar/actions.ts`
- Create: `src/lib/links.ts`
- Test: `tests/links.test.ts`

**Interfaces:**
- Consumes: tabela `import_queue` e `recipes.source_url` (Task 1).
- Produces: `extrairLinks(texto: string): string[]` (normalizados e deduplicados) e a action `enfileirar(texto: string): Promise<{ enfileirados: number, repetidos: number, ignorados: string[] }>`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
it("extrai um link por linha e ignora lixo", () => {
  expect(extrairLinks(`
    https://www.tiktok.com/@a/video/123

    isso não é link
    https://www.instagram.com/reel/XYZ/
  `)).toEqual([
    "https://www.tiktok.com/@a/video/123",
    "https://www.instagram.com/reel/XYZ/",
  ]);
});

it("normaliza query de rastreamento antes de comparar", () => {
  expect(extrairLinks(
    "https://www.tiktok.com/@a/video/123?is_from_webapp=1&sender_device=pc\n" +
    "https://www.tiktok.com/@a/video/123"
  )).toHaveLength(1);
});

it("mantém link encurtado como está", () => {
  expect(extrairLinks("https://vm.tiktok.com/ZMabc/")).toEqual(["https://vm.tiktok.com/ZMabc/"]);
});

it("não enfileira link que já virou receita", async () => {
  const r = await enfileirar("https://www.tiktok.com/@a/video/123");
  expect(r).toMatchObject({ enfileirados: 0, repetidos: 1 });
});

it("enfileira 88 links num lote só", async () => {
  expect((await enfileirar(oitentaEOitoLinks)).enfileirados).toBe(88);
});
```

O link encurtado fica como está de propósito: quem resolve o destino é o `yt-dlp` no worker, e tentar expandir aqui colocaria rede na request.

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `npx vitest run tests/links.test.ts`
Expected: FAIL — `extrairLinks` não existe.

- [ ] **Step 3: Implementar `src/lib/links.ts`**

Quebra por linha, descarta o que não parseia como URL de host `tiktok.com`, `vm.tiktok.com` ou `instagram.com` (devolvendo os descartados em `ignorados`, para a UI mostrar), remove query e fragmento **exceto** em host encurtado, e deduplica. `enfileirar` compara contra `recipes.source_url` e contra `import_queue` antes de inserir.

- [ ] **Step 4: Rodar e confirmar que passam**

Run: `npx vitest run tests/links.test.ts`
Expected: PASS (5 testes)

- [ ] **Step 5: Escrever a tela de importar**

Um `textarea` grande, o resultado do lote ("88 enfileirados, 3 repetidos, 1 ignorado"), e a lista da fila por estado — pendente, processando, falhou (com a mensagem e botão de retentar). Um aviso fixo quando há pendentes: "o worker precisa rodar no seu computador para essas entrarem", que é como a spec 6.C pede para não silenciar a espera.

- [ ] **Step 6: Commit**

```bash
git add src/app/importar src/lib/links.ts tests/links.test.ts
git commit -m "feat: caixa de colar links em lote e estado da fila"
```
