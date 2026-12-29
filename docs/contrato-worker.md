# Contrato do worker com a correção manual

Vale para o worker do plano 2 (extração). A app web grava o que está abaixo; o
worker precisa respeitar.

**O worker existe.** Está em `worker/`, e este documento deixou de ser só promessa:
quem cumpre as regras daqui é `worker/gravacao.py` (`gravar` e `registrar_falha`),
chamado pelo laço em `worker/pipeline.py`; `worker/tests/test_gravacao.py` prova
cada uma delas contra o Postgres de verdade. As duas varreduras da próxima seção
são `drenar_uma_vez`, e como rodá-lo está na seção "O worker" do README.

## Duas filas, e o que o worker cria

O worker varre **duas** filas:

1. `import_queue` com `status = 'pending'`: links novos.
2. `recipes` com `status = 'pending' and transcript_pasted_at is not null`:
   receitas para as quais ela colou uma transcrição (`colarTranscricao`). Elas não
   têm linha pendente em `import_queue` (a delas está `done` ou `failed`), então
   sem esta segunda varredura a transcrição colada ficaria parada para sempre.

Quando o download de um link morre de vez, o worker **cria** a linha em
`recipes` (`source_url` = a URL da fila, `status = 'failed'`, e `title` = a
própria URL da fila, porque `title` é `not null` e é tudo que o worker tem
quando não há nada para extrair). É essa linha que dá a ela onde colar a
transcrição.

## Regras

- Numa receita com `recipes.manual_edit_at` preenchido, o worker **nunca apaga**
  linhas de `recipe_tags` ou `recipe_ingredients`.
- O worker **nunca sobrescreve** uma linha com `source = 'manual'`.
- Nessa receita ele só **preenche campos nulos** de linhas existentes, e **não
  insere** linhas novas, com uma exceção: se ela pediu extração nova depois da
  última correção, isto é, `manual_edit_at is null or transcript_pasted_at >
  manual_edit_at`, ele pode inserir ingredientes e etiquetas.
  A comparação é estritamente `>`: se os dois carimbos caírem no mesmo
  milissegundo, vale `false` e a inserção fica fechada. É a direção segura;
  não troque por `>=`.
- Se `transcript_pasted_at` está preenchido, `raw_transcript` é dela: o worker
  extrai a partir dele e **não o sobrescreve** com uma transcrição sua.

## Por quê

Uma linha apagada não registra intenção: se ela tirou uma etiqueta ou um
ingrediente, a re-extração o colocaria de volta sem ninguém notar, pois um
item removido é indistinguível de um nunca extraído. Por isso "a receita não tem
linha" **não** serve de licença para inserir: desligar a única etiqueta, ou
esvaziar a lista, também deixa a receita sem linha. O que registra intenção são
os dois carimbos por receita: `manual_edit_at` diz que uma pessoa curou, e
`transcript_pasted_at` diz que ela pediu extração nova. Vale o mais recente dos
dois. Remover algo depois de colar carimba `manual_edit_at` de novo e fecha a
exceção, então a extração não devolve o que ela acabou de tirar.

## `source_url`

O worker grava `recipes.source_url` **exatamente** como está em
`import_queue.url`: a forma canônica que a app calcula, `https://` + host em
minúsculas sem `www.` + caminho sem barra final, sem query nem fragmento
(`https://instagram.com/reel/XYZ`). O link `vm.tiktok.com` é a exceção: fica
literal, como veio. Nunca a URL crua colada, nunca a URL resolvida pelo
`yt-dlp`. A deduplicação da tela de importar compara por igualdade exata; um
`source_url` em outra forma deixa de casar e uma nova colagem duplica a
receita. Em particular, um link encurtado só é reconhecido se o worker gravar a
URL da fila como `source_url`, nunca a forma longa.

## O que carimba

`manual_edit_at` é gravado por toda ação manual que muda algo: editar um
ingrediente (só se algo mudou de fato), remover, adicionar, e ligar ou desligar
uma etiqueta. Salvar sem alterar nada não carimba.

## A tensão: transcrição colada

`colarTranscricao` grava `raw_transcript`, carimba `transcript_pasted_at` e volta
`status` para `pending` de propósito: é um **pedido** de extração (vídeo que o
`yt-dlp` não alcança, ou só com música). A receita pode já estar curada. A regra
acima resolve: o pedido é mais recente que a última correção, então a inserção
está liberada e o worker extrai do texto; se ela corrigir qualquer coisa depois,
`manual_edit_at` passa à frente e o worker volta a só preencher nulos. Nenhum
dos dois caminhos apaga ou sobrescreve o que é `manual`.

## `status` e campos da própria receita

- `status` é dado derivado: é recalculado pela função `recalcular_status` do banco (migration
  0012) a partir das linhas que de fato estão em `recipe_ingredients`, chamada pelo worker a cada
  gravação, também em receita curada e com a inserção fechada, **e por toda edição manual que
  carimba a receita** (`complete` só com pelo menos um ingrediente e modo de preparo). Quantidade
  nula não conta como incompleta: a regra nº 1 manda nular o que a fonte não disse, e sal a gosto
  é receita correta, não receita quebrada.
  `colarTranscricao` continua sendo a única tela que escreve `status` direto (volta a `pending`),
  e o guarda do `pending` vale para as duas portas: a função não toca receita `pending`.
- Em receita com `manual_edit_at`, `title`, `instructions`, `servings` e `caption` só são
  preenchidos se nulos (é a regra "só preenche campos nulos", com `status` como a única
  exceção, declarada acima). `title` igual à `source_url` conta como vazio: é o marcador que o
  worker grava ao criar a linha sem título, tanto em `registrar_falha` quanto em `gravar` quando
  `receita_encontrada` é falso. `registrar_falha` só escreve `title` ao criar.
- Em receita sem `manual_edit_at`, a extração nova sobrescreve `title`, `instructions`,
  `servings` e `caption` por inteiro (só com valor não nulo: extração que não trouxe o campo não
  o apaga). Sem curadoria não há intenção humana a proteger, e é o mesmo raciocínio da reextração
  das linhas, no bullet seguinte.
- Em receita sem `manual_edit_at`, a reextração apaga as linhas `source = 'auto'` de
  `recipe_ingredients` e `recipe_tags` antes de inserir: substitui o que o worker pôs, em vez de
  somar ao erro da extração anterior. Linha `manual` nunca é apagada, nem sem carimbo; em receita
  com `manual_edit_at` nada é apagado.
- O motivo da falha não tem coluna em `recipes`: fica em `import_queue.error`.
