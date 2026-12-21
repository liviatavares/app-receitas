# Design: catálogo de receitas salvas + despensa

Data: 2026-12-21
Status: aprovado para planejamento

## 1. Intenção e o porquê

A dona do projeto salva receitas no TikTok e no Instagram e não cozinha
quase nenhuma. Os salvos são um depósito: não dá para buscar, não dá para
filtrar, e muitas receitas só existem faladas no áudio do vídeo, sem texto
nenhum. O resultado prático é que, na hora de cozinhar, a pergunta "o que
eu faço com o que tem em casa?" não tem resposta, e ela acaba repetindo os
mesmos pratos.

O sistema existe para responder exatamente essa pergunta: dado o que há na
geladeira e nas gavetas agora, quais das receitas que ela já escolheu
salvar são executáveis hoje — e quais ficam a um item de distância, o que
vira lista de mercado.

É um app de uso pessoal, de uma única pessoa, vegetariana. Não é produto.

## 2. Objetivos

- Transformar um link de TikTok/Reel em uma receita estruturada
  (ingredientes item a item, modo de preparo, link da fonte), inclusive
  quando a receita só existe no áudio ou escrita sobre as imagens.
- Importar em lote uma lista de links escolhidos a dedo — 88 na primeira
  carga, colados de uma vez.
- Etiquetar receitas por refeição (café da manhã, almoço, janta, lanche) e
  por estilo (saudável, rápida, comfort), com correção manual.
- Manter uma despensa editável em segundos, quantidade opcional.
- Responder "dá pra fazer agora / falta 1 / falta 2". Uso principal no
  desktop, em casa; o site é responsívo para leitura no celular — a faixa
  "falta 1" é tela de supermercado.
- Fase 2: sugerir receitas vegetarianas parecidas, extraídas apenas de
  fontes reais.

## 3. Não-objetivos

- Multiusuário, contas de terceiros, convites, compartilhamento.
- App nativo. É site/PWA.
- Controle de estoque com baixa automática ao cozinhar.
- Planejamento semanal de cardápio.
- Triagem dentro do app. Ela filtra o que é receita **fora** do app, ao
  montar a lista de links (seção 7.1).
- Importar arquivo de export de plataforma (seção 5.2).
- Beleza visual. Funcional e legível basta — decisão explícita da dona.
- Integração com mercado, preço, nutrição ou calorias.

## 4. Anti-objetivos

Coisas que, se acontecerem, tornam o projeto um fracasso mesmo funcionando:

- **Receita inventada.** O LLM estrutura texto que já existe. Se a
  transcrição não disser a quantidade, o campo fica vazio e a receita é
  marcada como incompleta, com link para o vídeo. Nunca "1 xícara" por
  estimativa. Isso vale também para as sugestões da fase 2: toda receita
  sugerida tem URL de origem verificável.
- **Cadastro manual em massa.** Se a dona tiver que digitar 80 receitas ou
  etiquetar tudo à mão, o app morre na terceira semana. Importação e
  etiquetagem são automáticas por padrão.
- **Despensa que exige inventário completo.** Se for preciso cadastrar sal,
  vinagre e pimenta para destravar qualquer resultado, ninguém mantém.
- **Receita sugerida com ingrediente que ela não come ou não gosta.**

## 5. Restrições

### 5.1 Não existe API de posts salvos

Verificado em 2026-12-21:

- Instagram Platform expõe `saved_count` (quantas vezes um post *seu* foi
  salvo) e nenhum endpoint de coleções salvas. Permissões só alcançam dados
  criados pelo usuário que as concedeu.
- TikTok Display API tem apenas os escopos `user.info.basic` e `video.list`
  (vídeos públicos do próprio usuário). Favoritos existem só no Research
  API, de acesso acadêmico.
- Apps do tipo ReelMap funcionam por link colado ou por Share Extension do
  sistema operacional, não por API.

Consequência: "conectar a conta e puxar os salvos" está fora do escopo do
possível. As portas de entrada da seção 7.1 são a resposta.

### 5.2 Os exports oficiais não servem

Onde o acervo realmente está: **TikTok**, cerca de 700 vídeos salvos, dos
quais 88 são de comida, já separados por coleções dentro do app.

O export oficial do TikTok (Perfil → Configurações → Conta → Baixar seus
dados) devolve os favoritos como lista de links com data, mas **achata as
coleções**: os 88 voltam misturados nos 700, sem o agrupamento que é
justamente o trabalho de curadoria já feito. Preparo leva dias e o link
expira em ~4.

O export do Instagram (`saved_posts.json`, `saved_collections.json`) tem o
mesmo problema de volume e um formato não documentado pela Meta.

Consequência: importar export sairia mais caro que o problema que resolve —
um parser defensivo por plataforma **mais** uma tela de triagem dentro do
app, para reconstruir uma filtragem que ela já tem pronta na coleção. A
decisão é não ler export nenhum: ela monta a lista de links do lado de fora
e cola (seção 7.1).

### 5.3 Download e formatos de mídia

Baixar a mídia de um post exige `yt-dlp` + `ffmpeg`, binários que não
cabem bem em função serverless, e as duas plataformas bloqueiam IP de
datacenter com frequência. Esta é a restrição que determina a arquitetura.

**Autenticação:** IP residencial resolve bloqueio por IP, não sessão. Parte
do conteúdo (perfil privado, só-para-seguidores) só baixa com os cookies da
conta dela, o que traz risco de restrição na conta. **Decisão da dona: o
worker não usa cookies.** Baixa o que é público; o que não for entra por
legenda colada à mão (seção 7.2).

**Formatos**, nas proporções reais dos 88 salvos:

- Vídeo com narração — a maioria. Transcrição resolve.
- **Slideshow de fotos**, não vídeo — uma parcela relevante. Não tem áudio
  para transcrever: a receita está escrita sobre as imagens. Exige OCR, e é
  por isso que o pipeline tem dois ramos (7.2).
- Vídeo só com música, sem fala — cerca de 5. O Whisper devolveria a letra
  da música. Decisão de quem escreveu o design: **OCR de frames de vídeo
  fica fora da v1**; 5 de 88 não paga o bloco de trabalho, e esses entram por
  legenda colada à mão.

### 5.4 Idioma

Áudio e legendas em português do Brasil. Modelo de transcrição e prompts de
extração precisam ser configurados para pt-BR.

### 5.5 Custo

Projeto pessoal de estudante. Custo mensal recorrente deve tender a zero;
transcrição local é preferível a transcrição paga.

### 5.6 Máquina do worker

O notebook que ela usa: Intel i5-1345U (12 threads), 15 GiB de RAM, sem GPU
dedicada (apenas Intel UHD integrada). Transcrição é **CPU-only**.

Decorrência dimensionada: `faster-whisper` **`small` com quantização int8**,
que nessa CPU roda várias vezes mais rápido que tempo real. Reels e TikToks
de receita têm 30 a 90 segundos; os 88 da primeira carga somam pouco mais de
uma hora de áudio, menos os slideshows, que não passam por transcrição
nenhuma. A primeira carga é uma sentada, não uma noite. Se a qualidade em
pt-BR decepcionar, subir para `medium` é trocar uma string — ao custo de
ficar perto de tempo real.

## 6. Abordagens consideradas

### A. Monolito TypeScript na Vercel

Tudo em funções serverless: download, transcrição por API paga, extração
por LLM. Um repo, um deploy.

Descartada: timeout de função, `ffmpeg` em serverless, e o IP da Vercel é
o primeiro a tomar bloqueio do Instagram. O tempo iria para briga de
infraestrutura.

### B. Vercel + worker Python hospedado (Fly/Railway)

Next.js na Vercel, worker em container, ambos no mesmo Postgres. Escala e
funciona sem a máquina da dona ligada.

Descartada por ora: custo recorrente e o mesmo problema de IP de
datacenter no download.

### C. Vercel + worker Python na máquina local, fila no Postgres — **escolhida**

O site (Vercel) nunca baixa nem transcreve nada: só enfileira. O worker
Python roda na máquina da dona, drena a fila, e grava as receitas prontas
no mesmo Postgres.

Por quê:

- IP residencial — o Instagram não bloqueia.
- Custo zero: transcrição local e ilimitada.
- A latência é aceitável porque importar receita não é operação
  interativa. Salva hoje, aparece quando o PC liga.
- O site inteiro (despensa, busca, ranking, lista de mercado) funciona
  sempre, independente do worker. Só a *importação* depende dele.
- É o mesmo container do B: migrar depois é trocar variável de ambiente,
  não reescrever.

Trade-off aceito: receita importada não aparece enquanto o worker não
rodar. A UI precisa deixar o estado visível ("3 na fila") em vez de
silenciar.

**O PC não precisa ficar ligado o tempo todo.** O worker só é necessário
para *importar*; consultar despensa, ranking e lista de falta funciona do
celular, do trabalho, de qualquer lugar, com o PC desligado. Na prática:
ela cola os links, o worker drena a fila na próxima vez que a máquina
estiver ligada, e dali em diante as receitas estão no banco para sempre.
Como a importação é em lote e rara (uma carga grande, depois alguns links
por semana), isso quase nunca é sentido.

## 7. Decisões

### 7.1 Portas de entrada

1. **Colar links em lote.** Uma caixa de texto, um link por linha. É a porta
   principal. A curadoria acontece fora do app: ela já sabe quais são as 88,
   e cola as 88.
2. **Colar um link avulso**, para o dia a dia.

São a mesma tela e o mesmo código — a segunda é uma lista de um item. Ambas
terminam em linhas na fila de importação, e nenhuma transcreve nada no
request. A porta aceita link de TikTok e de Instagram indiferentemente: quem
resolve a diferença é o `yt-dlp`, no worker.

Decisão da dona, e a economia mais barata deste design: **nada de triagem
dentro do app.** Filtrar 700 para 88 é trabalho que ela já fez ao organizar
as coleções; reconstruir isso em código custaria parser de export mais tela
de revisão em lote, para chegar no mesmo lugar.

**Fora da v1** (decisão de quem escreveu o design): `share_target` de PWA no
Android. Só se paga se o celular virar dispositivo principal de entrada, e
hoje o uso é no desktop, em casa. É uma entrada de manifest e uma rota —
barato de adicionar depois, quando e se fizer falta.

### 7.2 Pipeline de importação (worker)

```
fila (Postgres)
  → yt-dlp: resolve a URL, baixa a mídia e a legenda
  │
  ├─ vídeo     → ffmpeg: extrai áudio
  │               → faster-whisper (pt): transcreve
  │
  └─ slideshow → OCR das imagens
  │
  → LLM: estrutura (transcrição | texto do OCR) + legenda em receita
  → grava recipe + recipe_ingredients + recipe_tags
```

O ramo do slideshow não é um extra: boa parte dos salvos dela é carrossel de
fotos com a receita escrita por cima, e sem esse ramo essas receitas
nasceriam todas vazias. OCR de imagem estática e limpa é bem mais simples que
OCR de frame de vídeo — que fica de fora (5.3).

Quando a transcrição sai vazia ou é claramente letra de música, a receita não
vira lixo: cai em `incomplete` com o aviso de colar a legenda à mão.

Cada etapa é idempotente e registra o estado na própria linha da fila.
Falha não some: vira `failed` com a mensagem do erro, visível na UI, com
botão de retentar.

Quando o download falha de forma definitiva (vídeo removido, perfil privado,
sessão inválida), a receita não morre (decisão de quem escreveu o design): a
UI oferece colar a legenda ou a transcrição à mão, e o pipeline retoma a
partir da etapa de extração. Sem essa saída, qualquer receita que o `yt-dlp`
não alcance some do catálogo para sempre.

Artefatos intermediários (vídeo, áudio) são descartados após a
transcrição. A transcrição bruta é guardada — é a prova de origem de cada
campo extraído e permite re-extrair sem rebaixar o vídeo.

### 7.3 Extração por LLM

- SDK oficial `anthropic` (Python), modelo `claude-opus-5-5`.
- Structured outputs via `output_config.format` com schema da receita, para
  a saída validar sozinha.
- Credencial: `ant auth login` na máquina da dona (ou `ANTHROPIC_API_KEY`).
- O prompt é de **extração, não de redação**: campo ausente na fonte volta
  nulo. A receita então nasce com `status = 'incomplete'` e a UI mostra
  "faltam quantidades — ver vídeo".
- A saída traz, por ingrediente, o texto original (`raw_text`, ex.: "200ml
  de leite de coco") e o nome canônico (`leite de coco`). O texto original
  é o que se mostra na tela; o canônico é o que casa com a despensa.
- **Fronteira no texto em prosa** (decisão de quem escreveu o design):
  narração de Reel é solta, então o modo de preparo pode virar passos
  imperativos enxutos. Reordenar, cortar repetição e enxugar é permitido;
  **acrescentar não é**. Nenhum passo, técnica, tempo ou temperatura que a
  fonte não disse entra no texto. Na dúvida entre inventar um passo e deixar
  o preparo curto demais, deixa curto.

### 7.4 Normalização de ingredientes

É o ponto de maior risco do projeto: "leite de coco", "200ml de leite de
côco" e "Leite de Coco" têm que ser o mesmo item, ou o matching mente.

- Tabela `ingredients` com nome canônico e tabela de apelidos, que cresce
  conforme as receitas entram.
- O LLM propõe o nome canônico; se já existir (direto ou por apelido),
  reaproveita o id. Se não, cria.
- Variedades colapsam no item base por padrão (cebola roxa → cebola),
  **exceto** quando a receita marcar o ingrediente como indispensável
  naquela forma. Decisão do builder: o limiar exato de colapso.
- Normalização de texto antes de comparar: minúsculas, sem acento, sem
  plural simples.

**Lado da despensa** (decisão de quem escreveu o design): o campo é de texto
livre com autocomplete sobre `ingredients`. Se o que ela digitar não casar com
nada conhecido, a tela pergunta "você quis dizer leite de coco?" com os
candidatos mais próximos; aceitar grava um apelido novo, recusar cria
ingrediente novo. Autocomplete puro seria mais simples, mas a impediria de
cadastrar o que nenhuma receita usa ainda; texto livre sem a pergunta faria
"leite de côco" digitado na despensa não casar com "leite de coco" extraído da
receita — o matching mentiria exatamente como esta seção teme.

### 7.5 Básicos presumidos

Lista curta e **explícita** de itens que o sistema assume que sempre
existem: sal, pimenta-do-reino, orégano, azeite, óleo, vinagre, açúcar,
alho, cebola. Editável pela dona.

A regra que importa: a lista é uma permissão nominal, não uma categoria.
Qualquer coisa fora dela conta como ingrediente de verdade. Assim za'atar,
cúrcuma, páprica defumada e missô caem fora do presumido automaticamente,
sem precisar de exceção cadastrada.

### 7.6 Matching e ranking

Para cada receita, conta-se quantos ingredientes **não** estão em (despensa
∪ básicos presumidos). Esse número é a distância. A home agrupa por
distância:

```
DÁ PRA FAZER AGORA (4)
  Nhoque de abóbora          ✓ tudo
  Omelete de espinafre       ✓ tudo

FALTA 1 COISA (7)
  Curry de grão-de-bico      falta: leite de coco
  Torta de palmito           falta: massa folhada

FALTA 2 (12)                                  [ver]
```

A faixa "falta 1" é a tela que se abre no supermercado, não em casa — ela é
a razão de existir do ranking, não um extra.

Quantidade na despensa é opcional e **não** entra no matching: ter o
ingrediente é ter. Quantidade é só anotação para a dona.

Isso é uma query SQL com `JOIN` e `COUNT`, e é a razão de o banco ser
relacional.

### 7.7 No-list

Lista de ingredientes que ela não quer comer. Dois pesos:

- Nas **sugestões** (fase 2): eliminatória. Receita com aquele ingrediente
  não aparece.
- Nas **receitas dela**: não esconde nada, só marca "contém coentro". Ela
  salvou sabendo; pode ser que troque ou omita.

### 7.8 Etiquetas e correção manual

Etiquetas saem automáticas da extração (refeição + estilo) e são
corrigíveis com um toque. Guarda-se a origem de cada etiqueta (`auto` ou
`manual`) para que uma re-extração não sobrescreva correção humana.

**Ingredientes também são editáveis à mão, com a mesma proteção** (decisão de
quem escreveu o design). É em ingrediente e quantidade que um erro de
extração estraga o matching, e a tabela `recipe_ingredients` por isso carrega
a mesma coluna `source`. Isso vai na v1 porque adicionar proveniência depois
é migração: bastaria uma re-extração para apagar a correção dela.

### 7.9 Banco e autenticação

- Postgres no Supabase. Decisão baseada na seção 7.6: o coração do app é
  interseção de conjuntos, que é SQL nativo. Em banco de documentos isso
  seria reimplementado na mão.
- Autenticação: Supabase Auth, magic link por e-mail, com allowlist de uma
  única conta. O site fica numa URL pública da Vercel; RLS ligado.
- O worker acessa o banco com service role, por fora do RLS.

### 7.10 Divisão de linguagem

- **Python só no pipeline**: download, transcrição, extração. É onde as
  bibliotecas vivem.
- **TypeScript no resto**: UI, despensa, matching, filtros, etiquetas — tudo
  query no Postgres a partir do Next.js.

Motivo: um serviço Python de matching significaria manter dois backends
para sempre, sem ganho.

### 7.11 Esboço do modelo de dados

```
recipes(id, source_url, source_platform, title, servings,
        instructions, status, raw_transcript, caption, created_at)
  status: pending | processing | complete | incomplete | failed

recipe_ingredients(recipe_id, ingredient_id, raw_text,
                   quantity, unit, optional, indispensable_form,
                   source)                        source: auto | manual

ingredients(id, canonical_name)
ingredient_aliases(ingredient_id, alias)

pantry(ingredient_id, quantity, unit, updated_at)
assumed_basics(ingredient_id)
no_list(ingredient_id)

tags(id, name, kind)            kind: meal | style
recipe_tags(recipe_id, tag_id, source)   source: auto | manual

import_queue(id, url, source, status, attempts, error, created_at)
```

## 8. Fase 2 — sugestões (fora do escopo da v1)

Registrado aqui para não se perder, e porque algumas decisões da v1
existem para sustentá-lo:

- Fontes: TudoGostoso, Panelinha, YouTube, Instagram, TikTok. Nada gerado
  por IA.
- Toda sugestão guarda URL de origem. Receita sem fonte verificável não
  entra.
- Filtros duros: vegetariana e no-list.
- "Parecida" ainda não está definido — provável ponto de partida é
  sobreposição de ingredientes com as receitas já salvas, mas isso precisa
  de uma conversa própria antes de ser construído.

## 9. Deixado para quem for construir

- Motor de OCR para o ramo de slideshow (Tesseract com `por` é o palpite
  óbvio; alternativa é mandar as imagens direto para o LLM com visão, o que
  troca custo por qualidade — medir num punhado de carrosséis reais antes de
  escolher).
- Se o worker sobe junto com a máquina (systemd user unit) ou é comando que
  ela roda. O palpite é subir junto: importação que acontece sozinha é o
  comportamento que a seção 6.C promete.
- Transporte da fila: polling simples no Postgres ou Supabase Realtime.
- Limiar de colapso de variedades de ingrediente (7.4).
- Esquema de retentativa e backoff do worker.
- Organização das pastas e ferramental de teste.
- Como o PWA sinaliza "worker offline" na UI.
