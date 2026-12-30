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
   │  catálogo            │          │  → whisper (local)  │
   │  caixa de links  ────┼──fila──▶ │  → LLM local extrai │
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

### Carne entra sozinha na no-list

Quem usa o app é vegetariana e guarda receita com carne de propósito, para
adaptar depois. Então a no-list ganha os nomes de carne **sozinha, na hora em
que o ingrediente nasce** — não é preciso digitar frango, e depois salmão, e
depois peito de peru, um a um, conforme eles aparecem.

A lista mora na tabela `nome_restrito`: **80 nomes**, revisados nome por nome
pela dona, de boi e porco a peixe, embutidos, vísceras e os caldos. Nome novo é
pedido novo. A regra é um **trigger do banco** (`ingredientes_restritos`),
porque o ingrediente nasce em duas portas e em duas linguagens — o worker, em
Python, e a tela, em TypeScript — e regra escrita duas vezes é regra que
diverge em silêncio.

**`carne de caju` e `carne de jaca` estão fora da lista de propósito**, e o
casamento é exato sobre `normalize_ingredient`, nunca por semelhança. Medido
neste banco: `carne de caju` × `carne` dá **0.50**, `carne de jaca` × `carne`
dá **0.43**, `carne de soja` dá **0.43** — todos acima do limiar 0.4 que o
projeto usa, e `carne moída` × `carne` dá os mesmos **0.50**. Ou seja: o prato
vegetariano **empata** com a carne moída, e nenhum limiar separa os dois.
Substring tem o mesmo defeito, porque "carne de caju" contém "carne". Deixar um
nome escapar custa dois cliques; marcar prato vegetariano como carne faz o app
mentir sobre a comida dela.

Tirar um nome da no-list é **definitivo**, e continua sendo depois que
renomear passou a disparar a regra (`0014`): o trigger de update só age quando o
nome **antigo** não casava com a lista. `proteína de soja` → `carne moída` entra
na no-list; `bacon` → `bacons` não ressuscita a marcação que ela tirou, porque
quem distingue "ela tirou" de "nunca entrou" é o nome antigo, não a ausência da
linha.

### Renomear vale em todo o app, e funde quando o nome já existe

O nome do ingrediente é um só, em todo lugar: renomear na despensa muda também
nas receitas, na no-list e nos presumidos. Não há cópia para desencontrar.

Salvar um nome que **já pertence a outro ingrediente** não dá erro: **funde** os
dois numa coisa só. Vale para o nome canônico e para apelido — `resolve_ingredient`
resolve nessa ordem —, e a colisão é pela forma normalizada, então `Azeites`
colide com `azeite`. Nome só **parecido** não é colisão e renomeia direto: aqui
não há "você quis dizer…?", porque ela está corrigindo um nome que já escolheu, e
perguntar a cada parecido tornaria a correção impossível.

Fundir sempre perde alguma coisa, e a tela **diz o quê** — descarte silencioso é
pior que recusa. Quando a mesma receita tem as duas linhas, sobrevive a linha
curada à mão (`manual`) e ela sobrevive **inteira**: misturar campos das duas
inventaria uma linha que ninguém escreveu. A marcação de no-list e de básico
presumido do nome antigo **não** é carregada junto, de propósito — carregar
marcaria prato vegetariano como carne, e em `assumed_basics` tiraria o
ingrediente da conta de faltantes de todas as receitas.

Na fusão **sobrevive o ingrediente do nome novo**, e nenhum `canonical_name`
muda. É por isso que a regra da carne não dispara ali: o nome que ela tirou da
no-list continua fora.

**O nome antigo continua valendo**, como apelido do novo. Sem isso, renomear
soltava a palavra antiga: a reimportação daquela receita não achava mais
`azetona`, criava um ingrediente novo com o nome velho e desfazia a correção — na
receita que o worker ainda pode mexer, apagando a linha antes. O par duplicado
que a funcionalidade existe para matar, voltando pela porta da importação. O
preço, escolhido com os olhos abertos: a palavra velha fica presa ao nome novo, e
renomear `tomate` → `tomate italiano` faz uma receita futura que diga só "tomate"
cair no italiano. Esse defeito **aparece na tela**; o de não apelidar é calado.

Corrigir só o acento ou o plural **não** guarda apelido, porque a forma
normalizada não mudou e a palavra velha já casa. E renomear para um apelido do
próprio ingrediente **troca qual dos nomes é o principal** — é o desfazer natural
de um renomear anterior, sem o qual a correção não teria volta.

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
| **Worker de importação (Python)** — download, transcrição, extração por modelo local, laço das duas filas | ✅ |
| Sugestões de receitas parecidas | 🔜 fase 2 |

O worker (6 tasks, no mesmo regime) está de pé e testado contra o Postgres de
verdade, mas **ainda não rodou numa fila de links de verdade**: nenhum teste
baixa vídeo do TikTok, por decisão — o `yt-dlp` é exercitado contra saída
gravada. A primeira carga das 88 é também o primeiro contato dele com a
internet. Ver "O worker", abaixo. Receita continua podendo entrar à mão no
banco.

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

## O worker

O worker é a metade Python, e é quem esvazia a fila que `/importar` enche.
Para cada link ele baixa o que é público (`yt-dlp`, **sem cookies, nunca** —
nem os de um `yt-dlp.conf` seu: o worker chama com `--ignore-config`),
transcreve o áudio na própria máquina (Whisper `small`, CPU, int8), manda
transcrição e legenda para um modelo de linguagem que também roda na própria
máquina, e grava a receita — ingrediente por ingrediente — no mesmo Postgres
que o site lê. Nada sai da máquina a não ser o download do vídeo e a escrita
no banco.

### Instalar

Precisa de **Python 3.11+**, do **ffmpeg** do sistema (quem extrai o áudio do
vídeo) e de um compilador C — `llama-cpp-python` não tem wheel de CPU para o
Python 3.13 e compila do fonte na instalação, em uns 2 min e meio.

```bash
sudo apt install ffmpeg build-essential      # ou o equivalente da sua distro
python -m venv worker/.venv
worker/.venv/bin/pip install -r worker/requirements.txt
```

### Configurar

```bash
cp .env.worker.example .env.worker      # ignorado pelo git; nunca commite a chave real
```

| variável | o que é |
|---|---|
| `SUPABASE_URL` | o mesmo banco que o site usa (local: o que `npx supabase status` imprime) |
| `SUPABASE_SERVICE_ROLE_KEY` | a **service role**. Ela ignora o RLS: é segredo, e só existe aqui — não vai para a Vercel nem para o navegador. |
| `RECEITAS_MODELO_GGUF` | o caminho do arquivo `.gguf` do modelo que extrai a receita |

**O modelo de extração é local, e é o caminho padrão.** Não há chave de API a
configurar, e isso não é preferência: custo recorrente perto de zero é
requisito do projeto. O peso medido e escolhido é o
**Qwen3-4B-Instruct-2507 Q4_K_M** (2,5 GB), do repositório
[`unsloth/Qwen3-4B-Instruct-2507-GGUF`](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF)
no Hugging Face — o repositório oficial publica a variante híbrida, com
"thinking", que não serve aqui. Baixe o arquivo
`Qwen3-4B-Instruct-2507-Q4_K_M.gguf` para fora da árvore do repositório
(**nenhum `.gguf` entra no git**) e aponte a variável para ele:

```bash
mkdir -p ~/.cache/receitas-worker/modelos
# baixe Qwen3-4B-Instruct-2507-Q4_K_M.gguf para essa pasta, e no .env.worker:
#   RECEITAS_MODELO_GGUF=~/.cache/receitas-worker/modelos/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
```

**Sem essa variável — ou com ela apontando para um arquivo que não existe, ou
para um `.gguf` que o llama.cpp não consegue carregar — o comando se recusa a
rodar.** É de propósito, e é a proteção mais importante
daqui: antes dela, um worker sem modelo baixava e transcrevia cada vídeo
(minutos de CPU por link) para só então chamar a API paga da Anthropic, que
está sem saldo. A fila inteira viraria "não consegui extrair" depois de horas
de trabalho. A checagem acontece **antes de o primeiro item ser
reivindicado**: nenhuma linha da fila é tocada, nenhuma tentativa é gasta. Ela
inclui **carregar o peso de verdade** — um download truncado passaria por uma
checagem que só olhasse se o arquivo existe, e aí cada link seria baixado e
transcrito antes de o modelo falhar.

Quem quiser deliberadamente usar a API da Anthropic pede por escrito
(`python -m worker --modelo anthropic`) e paga por isso. O silêncio nunca
leva à API paga.

#### O diretório de trabalho

É onde o áudio de cada vídeo é baixado antes de ser transcrito, e é apagado ao
fim de cada link. Fica em `~/.cache/receitas-worker` e não há variável para
trocá-lo — se precisar, é uma linha em `worker/config.py`.

**Antes de cada passada** o worker cria o diretório se não existir e prova que
consegue escrever nele, escrevendo um arquivo de 2 bytes e apagando. A checagem
é por passada e não só na partida porque, sob `--watch`, o diretório pode deixar
de ser gravável depois — e, sem ela, cada link viraria uma falha transitória,
três tentativas por link, a fila inteira em "não consegui extrair" sem um
download sequer ter sido tentado.

Não conseguindo escrever, o que acontece depende de quando:

- **na partida** (e numa passada avulsa) ele se recusa a rodar com saída 2, sem
  tocar na fila. É a recusa deliberada que o serviço systemd não reinicia;
- **no meio do `--watch`** ele registra `ERROR` no journal, pula aquela passada e
  continua de pé, esperando o dobro do intervalo a cada recusa seguida, até dez
  minutos, e voltando ao intervalo normal na primeira passada que der certo.
  Permissão mudada, disco cheio e mount que caiu são condições que voltam
  sozinhas; um serviço que morre calado, não — a fila continuaria inteira na tela
  de importar, com os pendentes pendentes, e nada avisando que ninguém está
  drenando. O recuo existe para o journal não virar uma linha a cada 30 s, que
  era exatamente o barulho que `RestartPreventExitStatus=2` evita.

### Rodar

Da **raiz do repositório** (é de lá que o pacote `worker` é encontrado):

```bash
worker/.venv/bin/python -m worker            # uma passada: drena as duas filas e sai
worker/.venv/bin/python -m worker --watch    # fica rodando, uma passada a cada 30 s
```

`--watch` sai limpo no Ctrl-C.

#### Ligar e desligar pela tela

A tela `/importar` mostra se o worker está rodando e tem botão para ligar e
desligar. Ela controla um serviço do systemd, e é preciso instalá-lo uma vez:

```bash
bash scripts/instalar-servico-worker.sh
```

O roteiro escreve `~/.config/systemd/user/receitas-worker.service` a partir do
modelo em `worker/receitas-worker.service.example`, preenchendo o caminho real
deste repositório. **Não copie o modelo à mão:** ele traz o marcador `@REPO@`, e
cada diretiva do systemd trata espaço no caminho de um jeito diferente — este
repositório mora em `.../segundo ano/...`, e `WorkingDirectory` com aspas é
recusado com `LoadState=bad-setting` enquanto `ExecStart` sem aspas quebra no
espaço. O roteiro acerta os três; a mão erra.

Enquanto o serviço não estiver instalado, a tela mostra o comando acima em vez
de um botão que não funcionaria.

**O serviço drena e sai.** O `ExecStart` roda `python -m worker` SEM `--watch`:
uma passada já esvazia as duas filas, e sair é o que devolve os ~5 GB e os
quatro núcleos que cada extração ocupa — de pé o dia inteiro, o worker travou a
máquina com 11 links na fila (30/12/2026). Com `Restart=on-failure`, sair com 0
não religa nada; sair com 1 (banco fora, por exemplo) religa em 60 s e a fila
drena sozinha quando o banco voltar. Link colado depois do fim da passada espera
o próximo "Ligar" na tela — que é um clique. Quem quiser o comportamento antigo
põe `--watch` de volta na unidade instalada, sabendo o preço.

**O que isso não resolve:** serviço de **usuário** só roda enquanto você está
logada. Se a ideia for deixar a fila drenando de madrugada com a sessão
fechada, falta `loginctl enable-linger $USER` — que não está habilitado por
padrão, de propósito, porque é uma mudança na sua conta e não no projeto.

O log ao vivo:

```bash
journalctl --user -u receitas-worker -f
```

Rodar à mão continua valendo quando há poucos links — **mas nunca com o serviço ligado ao mesmo
tempo.** Seriam dois workers, e a varredura de abandonadas de um devolve para a fila a linha que o
outro está processando (o estrago está descrito em `worker/db.py:128-138`, inclusive o pior caso: o
Ctrl-C de um virando reprocessamento no outro). A tela não tem como enxergar um worker rodado à
mão — ela pergunta ao systemd, que não sabe desse processo —, então quem garante o "um de cada vez"
nesse caminho é você. Quando a tela diz "parado" e mostra linhas em processamento, é exatamente
isso que está acontecendo, e ela avisa.

**A primeira execução baixa o modelo do Whisper** (`small`, 460 MB medidos, uma
vez só, para `~/.cache/huggingface`). Antes dela, o `.gguf` da extração já
tem de estar no disco — esse ninguém baixa por você.

### O que ele faz com a fila

Uma passada pega uma linha por vez, marca `processing` e, no fim, fecha a linha
num de três estados:

- **`done`** — a receita entrou. Ela nasce `complete` se tem pelo menos um
  ingrediente e um modo de preparo; senão, `incomplete`, e a home mostra
  *(receita incompleta)* ao lado do nome.
- **`failed` de vez** — perfil privado, vídeo removido, link que exige login,
  transmissão ao vivo, vídeo maior que 15 min, slideshow do TikTok (o `yt-dlp`
  só entrega o áudio desses) e **bloqueio de IP pelo TikTok**. O erro fica na linha da fila, a tela de importar
  o mostra, e **a receita é criada mesmo assim**, com `failed`, justamente para
  você poder abrir e colar a transcrição à mão. No site ela aparece como "não
  consegui extrair".
- **de volta para `pending`** — timeout, rede, erro de runtime do modelo. Conta
  uma tentativa; na terceira a linha fecha como `failed` (e a receita também é
  criada, pelo mesmo motivo). Cada passada toca cada linha no máximo uma vez,
  então são três passadas, não três tentativas seguidas.

O botão *Tentar de novo* da tela de importar **não zera o contador**: uma linha
que já gastou as três e é retentada tem **uma** tentativa, não três. Se ela
falhar de novo por motivo transitório, volta direto para `failed`.

Erro que não melhora na segunda vez — schema, credencial, cobrança, bloqueio de
IP — fecha na primeira, sem gastar as três tentativas em download e CPU.

**Se TODOS os links falharem**, é quase certo que seja bloqueio de IP e não
receita quebrada: o erro de cada linha, na tela de importar, vai dizer
`Your IP address is blocked from accessing this post`. O TikTok já respondeu
isso nesta máquina (22/12 e 27/12). Não há o que consertar no worker — é
esperar, ou trocar de rede, e então mandar de novo.

**E mandar de novo é um botão.** Com mais de uma linha falhada a tela mostra
*Tentar de novo todas as N que falharam*, que devolve todas para pendente de uma
vez. Colar os links outra vez **não** resolve, porque a tela não enfileira link
que já tem receita (e a falha permanente cria a receita, de propósito, para você
poder colar a transcrição) — e *Tentar de novo* sozinho é um `<form>` por linha,
ou seja 88 cliques.

O botão de lote só mexe em `failed` (`processing` e `done` ficam onde estão) e
limpa o `error` junto, que não é enfeite: a tela mostra `Erro: ...` sem olhar o
status, então sem isso as 88 voltariam a pendentes ainda exibindo o erro antigo.
O mesmo, pelo Studio, se um dia a tela estiver fora do ar:

```sql
update import_queue set status = 'pending', error = null where status = 'failed';
```

(Quem for mexer nisso: `recipes` é o **segundo** guarda da recolagem. O primeiro
é a própria linha falhada, que continua em `import_queue`, e atrás dos dois há a
unique em `url`. Limpar `recipes` não destrava a recolagem.)

Mesmo assim o bloqueio fecha a linha já na primeira tentativa em vez de gastar
três: descobrir em minutos, com a explicação na tela, vale mais do que três
tentativas que não têm como dar certo.

Depois da fila dos links, a mesma passada drena a **segunda fila**: as receitas
em que você colou a transcrição à mão. Essas não baixam nem transcrevem nada —
o texto já está no banco.

Se uma passada morrer no meio, a linha que estava sendo processada **volta para
a fila** — e isso importa porque linha parada em "processando" é a única que a
tela não consegue mover: o botão *Tentar de novo* só alcança as que falharam.
São dois caminhos:

- **`Ctrl-C`** devolve a linha na hora e **não gasta tentativa**. Interromper
  uma carga de horas é esperado, não é erro.
- **Qualquer outra morte** (o banco caiu bem na hora de fechar a linha, por
  exemplo) deixa a linha parada, e o começo da passada seguinte a devolve para
  a fila, com as tentativas que ela já tinha. Um erro que só uma linha dispara
  não derruba a passada: aquela linha é marcada como falha e as outras seguem.

Diretório de trabalho sem permissão não entra nessa lista porque nem chega lá:
antes de cada passada o worker escreve um arquivo de 2 bytes ali e o apaga, e se
isso falhar ele recusa a passada inteira — saindo com 2 na partida, ou pulando a
passada e registrando `ERROR` no meio do `--watch` (ver "O diretório de
trabalho", acima). O que
essa sonda prova é que **dá para escrever** — não que há espaço para o lote.
Disco que enche no meio da passada ainda gasta a tentativa da linha da vez.

A pasta que cada linha usa dentro do diretório de trabalho
(`~/.cache/receitas-worker`) é apagada ao fim da linha, inclusive quando ela
falha: o áudio baixado é lixo e a próxima tentativa não aproveita nada dele.

**O que você corrigiu à mão nunca é sobrescrito.** Numa receita com
`manual_edit_at`, o worker só preenche campo vazio e nunca apaga linha sua —
o contrato inteiro está em `docs/contrato-worker.md`.

### O que esperar de ver

O log sai no terminal (no systemd, `journalctl --user -u receitas-worker -f`),
uma linha por receita, assim:

```
.../video/1: 7 ingrediente(s); imagens não lidas: 0; quantidades zeradas: frango;
             unidades zeradas: (nenhuma); porção zerada: sim
.../video/1: o guarda zerou frango; o modelo dissera quantity=500.0 unit=g raw_text='500 g de frango'
```

"Zerada" aqui é o guarda funcionando, não defeito: quantidade, unidade e
porção que a fonte não sustenta viram vazio em vez de virarem invenção (é a
regra que mais importa, lá em cima). A segunda linha diz o que o modelo tinha
respondido antes de o guarda apagar — é o que permite, depois da primeira
fila de verdade, saber se ele está apagando demais. Receita sem quantidade
nenhuma continua `complete`: "sal a gosto" é receita correta.

Se uma receita de carrossel vier magra, a explicação costuma ser
`imagens não lidas: N` — o modelo local só lê texto, então carrossel sem
legenda não tem de onde extrair, e o jeito é colar a transcrição.

### Quanto tempo leva

Medido na bateria da Task 4b (50 execuções, com o peso carregado uma vez e
reaproveitado): **média de 50 s por receita com ingredientes**, mediana 49 s,
máximo 82 s. O que piora esse número não é máquina livre contra máquina
ocupada, são duas outras coisas:

- **o carregamento do peso**, que um processo novo paga na primeira receita —
  105 s numa medição isolada. O comando carrega o modelo na partida, antes de
  tocar na fila, justamente para que isso aconteça uma vez e não por receita;
- **carga concorrente**: com a máquina em carga ~12 (Chrome aberto em
  paralelo), as extrações foram de 105 a 210 s, média ~155.

Daí a faixa honesta para **as 88 de uma vez, só de extração: de 1,2 h a 3,8 h**
— 88 × 50 s no ritmo da bateria (máquina compartilhada, carga ~10) e 88 × 155 s
no ritmo medido sob carga pesada (~12, com o navegador aberto). Nenhuma das
duas medições é de máquina parada, e as que existem com a máquina livre (147,
180 e 197 s) são de execuções isoladas, em que o número está confundido com o
carregamento do peso: não há medição limpa desse caso. Isso não quer dizer que
máquina parada possa ser pior — as duas medições da faixa são de máquina
compartilhada, então ela é piso, não incógnita. No pior
caso individual medido (210 s) seriam 5,1 h. A transcrição vem por cima: o
único número medido dela é 5 s para um áudio de 3,8 s, e vídeo de verdade ainda
não foi cronometrado.

(O `task-4b-report.md` cita "1,2 a 4,3 h"; o teto de lá sai de uma média de
~175 s que esta seção não usa mais, porque a medição que a sustentava era de
execuções isoladas e não da bateria.)

Ou seja: é lote para deixar rodando, não coisa de esperar na tela — e vale
rodar com o computador parado, não enquanto você usa. Depois da primeira
carga, cada link novo é um minuto ou dois.

### O que ele ainda erra

Está medido, e vale saber antes de confiar nos números da tela: o modelo local
**inventa porção** quando a fonte não diz (e o guarda apaga, daí o
`porção zerada: sim`), lê o artigo "um" como quantidade 1 ("um leite de coco,
uns duzentos ml" vira 1 em vez de 200 ml) e às vezes escolhe etiqueta por
conta própria. Ingredientes, nomes e "isto não é receita" ele acerta nas
amostras medidas. Os detalhes, com texto real, estão no relatório da Task 4b.

---

## Desenvolvimento

### Rodar os testes

Os testes batem em **Postgres de verdade**, não em mock. É deliberado: o que
precisa de prova neste projeto é SQL — a função de matching é a regra de
negócio inteira, e um mock dela não provaria nada.

```bash
npm run db:test         # sobe a instalação de TESTE (uma vez por sessão)
npm run test:env        # gera .env.test com as chaves dela
npm test                # vitest, uma passada
```

Depois de mexer em qualquer migration:

```bash
npx supabase db reset --workdir supabase-test   # recria o banco de TESTE
npx supabase migration up --local               # aplica as novas no de uso
```

Esquecer isso é a causa mais comum de teste que falha dizendo que uma tabela
ou coluna não existe. Repare na diferença entre as duas linhas: `db reset`
derruba e recria, e é seguro **só** no banco de teste; no banco de uso ele
apagaria tudo, e lá se aplica migration com `migration up`.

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

Ela sobe **o próprio** `next dev`, na porta 3100 e apontado para o banco de
teste — nunca reaproveita o da 3000, que é o seu, e semeia o próprio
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

**O banco dos testes não é mais o banco de uso.** Até 29/12/2026 era: `.env.test` e
`.env.worker` apontavam os dois para `127.0.0.1:54321`, e o stack local era um só. Isso custou
os links enfileirados e a despensa inteira **duas vezes** — bastou um `npx vitest run`. Agora há
duas instalações do Supabase, lado a lado:

| | de uso | de teste |
|---|---|---|
| configuração | `supabase/config.jsonc` | `supabase-test/supabase/config.jsonc` |
| comandos | `npx supabase …` | `npx supabase … --workdir supabase-test` |
| API / banco | 54321 / 54322 | 55321 / 55322 |
| Studio / Mailpit | 54323 / 54324 | 55323 / 55324 |
| link mágico volta para | porta 3000 | porta 3100 |
| quem aponta para ela | `.env.local`, `.env.worker` | `.env.test` |

As **migrations são as mesmas**: `supabase-test/supabase/migrations` é um symlink para
`supabase/migrations`. Migration se escreve uma vez e se aplica duas; duas cópias divergiriam em
silêncio. O mesmo vale para `seed.sql`.

As duas juntas custam memória. A de teste sobe sob demanda (`npm run db:test`) e desce com
`npm run db:test:stop`; se a máquina apertar, é ela que se desliga.

A suíte ainda grava, **uma vez por rodada, antes do primeiro teste**, uma cópia de tudo que a limpeza vai apagar
(`tests/helpers/salvaguarda.ts`, chamada de `tests/global-setup.ts`). O arquivo sai em
`tests/.backup-banco/<data>.json`, fora do git, e o caminho aparece no começo da rodada. Depois
do corte ela copia o banco de teste, o que é inútil — e fica, porque é barata e porque o dia em
que alguém reapontar `.env.test` por engano, aquela cópia é a última rede.

`seedCenario()` monta o cenário de receitas que **todos** os testes do
projeto usam — Nhoque de abóbora, Curry de grão-de-bico, Torta de palmito e
companhia, com números esperados de `missing_count` que os testes de várias
tasks conferem. Mexer nele quebra teste longe daqui; mexa com intenção.

### Fluxo de trabalho

TDD, em passos pequenos, com commit frequente: escreve o teste, vê falhar
pelo motivo certo, implementa, vê passar, commita. O plano de
implementação, com os arquivos e os testes exatos de cada task, fica fora do
versionamento (`docs/superpowers/`, no `.gitignore`).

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

O documento de design (o porquê, os objetivos e principalmente os
*anti-objetivos* — as coisas que, se acontecerem, tornam o projeto um fracasso
mesmo funcionando) e o plano das 8 tasks moram em `docs/superpowers/`, fora do
versionamento. O que eles decidiram e que importa para quem lê o código está
aqui neste README e nos comentários das migrations.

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
| O visual vem de um guia, não de gosto do dia | As cores, os espaços, os raios e a escala tipográfica saem do guia de estilos no Figma e viram variáveis em `src/app/tokens.css`. Nenhuma cor literal entra em `globals.css`: o que não está no guia não entra na tela. |
| Contraste é teste, não conferência a olho | `tests/contraste.test.ts` lê os tokens dos dois temas e calcula o contraste de 17 pares (texto sobre fundo, selo sobre selo, tinta sobre a cor da página). Mudar uma cor e quebrar a legibilidade falha a passada. |
| Cor nunca aparece sozinha | Todo selo de situação tem ícone e texto além da cor — na home, na receita e no estado do worker. É o que mantém a tela legível para quem não distingue verde de vermelho. |

### Fora do escopo, de propósito

Multiusuário, app nativo, baixa automática de estoque ao cozinhar,
planejamento semanal de cardápio, preço, nutrição, caloria, e triagem de
receita dentro do app.
