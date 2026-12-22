# Receitas & Despensa

Catálogo das receitas que eu salvei no TikTok e no Instagram, com uma
despensa editável e uma pergunta no centro de tudo:

> **o que eu consigo fazer agora, com o que tem em casa?**

Os salvos das redes são um depósito. Não dá para buscar, não dá para
filtrar, e muita receita só existe falada no áudio do vídeo. Este app pega
esses links, extrai a receita de verdade — ingrediente por ingrediente — e
cruza com o que está na geladeira. A resposta vem em faixas:

```
DÁ PRA FAZER AGORA (4)
  Nhoque de abóbora          ✓ tudo
  Omelete de espinafre       ✓ tudo

FALTA 1 COISA (7)
  Curry de grão-de-bico      falta: leite de coco
  Torta de palmito           falta: massa folhada

FALTA 2 (12)                                  [ver]

PRECISAM DE VOCÊ (3)
  vm.tiktok.com/ZMabcdef/    (download falhou)
  Arroz de forno             (na fila de extração)
```

A faixa **falta 1** é a tela que se abre no supermercado. É ela a razão de
o ranking existir.

A última faixa existe porque receita que não extraiu não pode sumir. Quando
o download falha, quando a extração volta vazia, ou quando você acabou de
colar uma transcrição, a receita fica sem ingrediente nenhum e não cabe em
nenhuma das três faixas de distância — mas é justamente ela que precisa de
você. Dali dá para abrir o vídeo original ou colar a transcrição à mão.

Uso pessoal, de uma pessoa só, vegetariana. Não é produto.

---

## Como funciona

Duas metades que se falam só pelo banco:

```
   ┌──────────────────────┐          ┌─────────────────────┐
   │  site (Next.js)      │          │  worker (Python)    │
   │  Vercel              │          │  roda na minha      │
   │                      │          │  máquina            │
   │  despensa            │          │                     │
   │  ranking / busca     │          │  yt-dlp → ffmpeg    │
   │  catálogo            │          │  → whisper / OCR    │
   │  caixa de links  ────┼──fila──▶ │  → LLM extrai       │
   └──────────┬───────────┘          └──────────┬──────────┘
              │                                 │
              └────────▶  Postgres (Supabase) ◀─┘
```

**O site nunca baixa nem transcreve nada.** Ele só enfileira links. Quem
baixa é o worker, na minha máquina, porque:

- IP residencial não toma bloqueio do Instagram; IP de datacenter toma.
- Transcrição local é de graça e ilimitada.
- `yt-dlp` e `ffmpeg` não cabem bem em função serverless.

**O PC não precisa ficar ligado.** O worker só é necessário para
*importar*. Consultar despensa, ranking e lista de falta funciona do
celular, com a máquina desligada — as receitas já estão no banco. Na
prática: colo os links, o worker drena a fila na próxima vez que eu ligar
o computador, e dali em diante está tudo lá.

### O coração é uma query SQL

Para cada receita, conta quantos ingredientes **não** estão em
`despensa ∪ básicos presumidos`. Esse número é a distância, e é o que
agrupa a home. É `JOIN` com `COUNT` — é por isso que o banco é relacional e
não de documentos.

### A regra que mais importa

**Nada de receita inventada.** O LLM estrutura texto que já existe; ele não
redige. Se a transcrição não disser a quantidade, o campo fica vazio e a
receita nasce `incomplete`, com link para o vídeo. Nunca "1 xícara" por
estimativa. Reordenar e enxugar o modo de preparo é permitido;
**acrescentar não é**.

---

## Estado

Construído em 8 tasks, cada uma provada por testes antes de entrar. O que
está de pé hoje:

| | |
|---|---|
| **Banco e matching** — schema, `recipe_distances()`, helpers de teste | ✅ |
| **Resolução de ingrediente** (exato / apelido / similaridade) | ✅ |
| **Autenticação e RLS** — magic link, allowlist, RLS em todas as tabelas | ✅ |
| **Despensa** — texto livre, autocomplete, "você quis dizer…?" | ✅ |
| **Básicos presumidos e no-list** — tela `/ajustes` | ✅ |
| **Home / ranking** — três faixas, filtros, busca | ✅ |
| **Detalhe da receita e correção manual** | ✅ |
| **Caixa de links e estado da fila** — tela `/importar` | ✅ |
| Worker de importação (Python) | 🔜 plano 2, ainda não começou |
| Sugestões de receitas parecidas | 🔜 fase 2 |

Enquanto o worker não existe, as receitas entram à mão no banco — o site
inteiro já funciona em cima delas.

> ✅ quer dizer: implementado, revisado e com testes passando contra
> Postgres de verdade. As telas ainda têm uma passada de navegador
> pendente — os testes cobrem as ações do servidor, não o clique.

---

## Rodando

Precisa de **Node 20+**, **Docker** (o Postgres local sobe em container) e
nada mais. Não precisa de `psql` instalado.

```bash
npm install
npx supabase start      # sobe Postgres + Auth locais; na 1ª vez baixa as imagens
npm run dev             # http://localhost:3000
```

`npx supabase start` imprime no fim as URLs e chaves do stack local,
inclusive o **Studio** (`http://127.0.0.1:54323`), que é onde dá para olhar
e editar as tabelas na mão.

Para derrubar tudo: `npx supabase stop`.

### Levando o banco para o Supabase hospedado

As migrations de `supabase/migrations/` não chegam sozinhas ao projeto
hospedado (e o `seed.sql` não roda lá). Uma vez por projeto, e de novo a cada
migration nova:

```bash
npx supabase link --project-ref SEU-REF   # pede a senha do banco
npx supabase db push                      # aplica as migrations pendentes, em ordem
```

Sem isso não há tabela nenhuma para a allowlist, o usuário e as redirect URLs
(seção abaixo) apontarem.

### Variáveis de ambiente

O app lê a URL e as chaves do Supabase do ambiente. Para desenvolvimento
local, o que `npx supabase start` imprimiu; em produção, as do projeto na
Vercel. O arquivo `.env.test`, usado só pelos testes, é **gerado** — não
escreva à mão:

```bash
npm run test:env        # lê `supabase status` e escreve .env.test
```

### Entrar no site e trocar o e-mail permitido

O login é por **link mágico**: digita o e-mail em `/login` e abre o link
que chega na caixa de entrada. Em desenvolvimento local o e-mail não sai de
verdade; ele cai no Mailpit, em `http://127.0.0.1:54324`.

Só **um e-mail** enxerga dados. Ele fica na tabela `app_allowlist` (que
nenhum cliente consegue ler). Qualquer outro e-mail pode até receber um
link e abrir uma sessão, mas o banco devolve tudo vazio, porque o RLS só
libera as linhas para quem está na allowlist.

Para trocar o e-mail permitido:

- **Local:** edite o `insert` em `supabase/seed.sql` e rode
  `npx supabase db reset` (isso apaga os dados locais e reaplica
  migrations e seed).
- **Produção:** o `seed.sql` não roda lá. No SQL Editor do painel do
  Supabase:

  ```sql
  insert into app_allowlist (email) values ('seu@email.com');
  delete from app_allowlist where email = 'email-antigo@exemplo.com';
  ```

  Sempre em minúsculas.

O site **não cria contas**: o link só é enviado para um e-mail que já
existe em Authentication > Users. Crie o seu uma vez (local: Studio em
`http://127.0.0.1:54323`; produção: painel do Supabase), com o mesmo e-mail
da allowlist e "Auto Confirm User" marcado.

**Em produção, desligue o cadastro.** No painel do Supabase, em
Authentication > Providers > Email, desmarque *Allow new users to sign up*
(no local isso já é `enable_signup: false` em `supabase/config.jsonc`). A
chave anon vai no bundle público, então sem isso qualquer um pode chamar
`/auth/v1/otp` ou `/auth/v1/signup` direto e fazer o seu projeto mandar
e-mail para endereços arbitrários e encher `auth.users`. Nenhum dado
vaza (o RLS nega toda sessão fora da allowlist), mas é cota e reputação de
envio.

**Em produção**, no painel do Supabase (Authentication > URL Configuration),
ponha o endereço da Vercel em *Site URL* e adicione
`https://SEU-APP.vercel.app/**` em *Redirect URLs*. Sem isso o link do
e-mail volta para o endereço errado e o login parece quebrado. Local, as
URLs de `http://localhost:3000` e `http://127.0.0.1:3000` já estão em
`supabase/config.jsonc` (mudou? `npx supabase stop && npx supabase start`).

Variáveis do site: copie `.env.local.example` para `.env.local` e preencha
com `npx supabase status -o env`. O site usa só a chave anon e a sessão; não ponha a service role
na Vercel.

### Colando os links

Em `/importar` tem uma caixa de texto. Cole os links **um por linha** —
pode colar os 88 de uma vez. Ao enfileirar, o site responde com três
números: quantos entraram, quantos eram repetidos e quantas linhas foram
ignoradas (cada linha ignorada aparece listada, para você ver o que não
passou).

O que ele faz com cada linha:

- **Normaliza antes de comparar.** Link de TikTok ou Instagram vira
  `https://` + host sem `www.` + caminho sem barra final, sem query nem
  fragmento. `.../video/123?is_from_webapp=1`, `http://www.../video/123/`
  e `https://.../video/123` são o mesmo link. Exceção: no encurtado
  `vm.tiktok.com` o caminho inteiro é a identidade, e ele fica como veio —
  quem descobre o destino é o `yt-dlp`, no worker.
- **Descarta o que não é link dos dois hosts.** Linha em branco some;
  qualquer outra coisa volta na lista de ignorados, inclusive endereços
  parecidos como `tiktok.com.algumacoisa.com`.
- **Não enfileira o que já existe** — nem o que já virou receita, nem o
  que já está na fila. Esses contam como repetidos.
- **Colar duas vezes não duplica.** A fila tem índice único na URL, então
  mesmo duas submissões ao mesmo tempo (um duplo clique no botão, ou
  perder a paciência e colar de novo) não criam linha repetida, e nenhuma
  das duas aborta o lote inteiro.

Embaixo da caixa fica o estado da fila, em três grupos: **pendentes**
(esperando o worker), **processando** e **falharam**. As que falharam
mostram o erro e têm um botão *Tentar de novo*, que devolve a linha para
pendente — o worker pega na próxima rodada. Só linha que falhou volta;
clicar não mexe em nada que esteja processando.

Enquanto houver pendente, a tela avisa que **o worker precisa rodar no seu
computador** para essas receitas entrarem no catálogo. Isso é o desenho,
não uma falha: consultar despensa e ranking funciona com o computador
desligado; importar, não.

---

## Desenvolvimento

### Rodar os testes

Os testes batem em **Postgres de verdade**, não em mock. É deliberado: o que
precisa de prova neste projeto é SQL — a função de matching é a regra de
negócio inteira, e um mock dela não provaria nada.

```bash
npx supabase start      # uma vez por sessão
npm run test:env        # gera .env.test com as chaves do stack local
npm test                # vitest, uma passada
```

Depois de mexer em qualquer migration:

```bash
npx supabase db reset   # derruba, recria e reaplica tudo, com o seed
```

Esquecer o `db reset` é a causa mais comum de teste que falha dizendo que
uma tabela ou coluna não existe.

### A passada de navegador

O `npm test` cobre as ações do servidor; o que ele não alcança é o clique.
A passada de navegador roda num Chromium headless, pelo Playwright, e
cobre o que nenhum teste de ação consegue: hidratação, foco, o dropdown do
datalist, o caminho de **cancelar** o diálogo de "você quis dizer…?", e o
login inteiro pelo link mágico — é o único jeito de exercitar o PKCE de
ponta a ponta, porque o verificador é gravado no navegador quando o link é
pedido e só o mesmo navegador consegue trocar o código por sessão depois.

```bash
npx playwright install chromium   # uma vez, baixa o navegador (~130 MB)
npm run test:navegador
```

Ela sobe o `next dev` sozinha se não houver um de pé, e semeia o próprio
cenário (receitas, despensa, no-list e fila) em `e2e/cenario.ts`. Isso não é
capricho: **o `npm test` limpa as tabelas a cada teste**, então qualquer dado
posto à mão some na próxima rodada da suíte de integração. Por isso a passada
é repetível em qualquer ordem — inclusive logo depois de um `npm test`.

Um teste no fim falha se tiver aparecido qualquer `console.error` ou exceção
de página durante a passada inteira: é ali que um erro de hidratação apareceria.

### Como os testes isolam o banco

`withDb()`, em `tests/helpers/db.ts`, **não** é transação — `supabase-js`
fala HTTP com o PostgREST e não sustenta transação entre chamadas. O que ele
faz é limpar as tabelas de dados antes e depois de cada teste, preservando o
que veio do seed das migrations (os 9 básicos presumidos e as etiquetas).
O contrato é só esse: cada teste começa de um estado conhecido. Os testes
rodam em série, porque compartilham o mesmo banco.

`seedCenario()` monta o cenário de receitas que **todos** os testes do
projeto usam — Nhoque de abóbora, Curry de grão-de-bico, Torta de palmito e
companhia, com números esperados de `missing_count` que os testes de várias
tasks conferem. Mexer nele quebra teste longe daqui; mexa com intenção.

### Fluxo de trabalho

TDD, em passos pequenos, com commit frequente: escreve o teste, vê falhar
pelo motivo certo, implementa, vê passar, commita. O
[plano](docs/superpowers/plans/2026-12-21-banco-e-app-web.md) traz, por
task, os arquivos e os testes exatos.

### Mapa das pastas

```
src/app/          telas e server actions (uma pasta por rota)
src/lib/          domínio: ingredientes, ranking, avisos
src/lib/supabase/ clientes do banco — veja getDb() abaixo
src/proxy.ts      manda para /login quem não tem sessão (no Next 16, `middleware` virou `proxy`)
supabase/migrations/  o schema, em ordem numérica
tests/            os testes, e tests/helpers/db.ts
docs/             design e plano
```

### Duas regras que o código assume

**1. A normalização de ingrediente existe uma vez só, em SQL.**
`normalize_ingredient()` (minúsculas, sem acento, sem plural simples) é a
razão de "leite de côco" digitado na despensa casar com "leite de coco"
extraído da receita. Reimplementá-la em TypeScript cria duas definições que
divergem no primeiro caso estranho — e aí o matching mente, que é o pior
jeito deste app falhar. Precisa normalizar no front? Chame a função do
banco.

**2. Todo acesso ao banco passa por `getDb()`**, em
`src/lib/supabase/db.ts`. Dentro de um request do Next ele devolve o cliente
com a sessão da dona (sujeito ao RLS); dentro do Vitest, o service role.
É isso que permite um teste chamar `await adicionarItem("Abóbora")`
direto, sem simular request nenhum. Não crie cliente Supabase por conta
própria, e não importe `next/headers` no topo de um módulo que um teste
precise importar.

---

## Decisões, e por quê

As duas fontes de verdade deste projeto:

- **[Design](docs/superpowers/specs/2026-12-21-receitas-despensa-design.md)** —
  o porquê, os objetivos, e principalmente os *anti-objetivos*: as coisas
  que, se acontecerem, tornam o projeto um fracasso mesmo funcionando.
- **[Plano de implementação](docs/superpowers/plans/2026-12-21-banco-e-app-web.md)** —
  as 8 tasks do app web, cada uma com os testes que a provam.

Decisões que economizam perguntas:

| Decisão | Por quê |
|---|---|
| Não existe "conectar minha conta e puxar os salvos" | O Instagram não expõe coleções salvas em API nenhuma, e o TikTok só expõe favoritos no Research API, de acesso acadêmico. Apps que parecem fazer isso funcionam por link colado. |
| Não leio o export oficial da plataforma | O export do TikTok achata as coleções: meus 88 de comida voltam misturados nos ~700, sem a curadoria que eu já fiz. Um parser por plataforma mais uma tela de triagem custaria mais do que colar os links. |
| Colo os links em lote, um por linha | A filtragem acontece fora do app. Eu já sei quais são as 88. |
| Quantidade na despensa não entra no matching | Ter o ingrediente é ter. Quantidade é anotação minha. |
| Básicos presumidos são uma lista nominal, não uma categoria | Sal, azeite, alho e cebola o sistema assume. Za'atar, cúrcuma e missô não — e eles caem fora automaticamente, sem exceção cadastrada. |
| O worker não usa os cookies da minha conta | Baixar com sessão logada traz risco de restrição na conta. Baixa o que é público; o resto entra por legenda colada à mão. |
| Correção manual nunca é sobrescrita | Cada ingrediente e cada etiqueta guarda se veio do LLM (`auto`) ou de mim (`manual`). Uma re-extração não apaga o que eu corrigi. |
| Sem esmero visual | Decisão explícita. Funcional e legível basta. |

### Fora do escopo, de propósito

Multiusuário, app nativo, baixa automática de estoque ao cozinhar,
planejamento semanal de cardápio, preço, nutrição, caloria, e triagem de
receita dentro do app.
