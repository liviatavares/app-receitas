# Contrato do worker com a correção manual

Vale para o worker do plano 2 (extração). A app web grava o que está abaixo; o
worker precisa respeitar.

## Regras

- Numa receita com `recipes.manual_edit_at` preenchido, o worker **nunca apaga**
  linhas de `recipe_tags` ou `recipe_ingredients`.
- O worker **nunca sobrescreve** uma linha com `source = 'manual'`.
- Nessa receita ele só **preenche campos nulos** de linhas existentes. Pode
  **inserir** ingredientes (ou etiquetas) **somente se a receita não tem nenhuma
  linha** desse tipo; havendo alguma, não insere nada.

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

## Por quê

Uma linha apagada não registra intenção: se ela tirou uma etiqueta ou um
ingrediente, a re-extração o colocaria de volta sem ninguém notar, pois um
item removido é indistinguível de um nunca extraído; por isso, havendo linhas,
nada é inserido. O carimbo por
receita é o que diz ao worker que uma pessoa já curou esta receita; as suas
edições valem por inteiro.

## O que carimba

`manual_edit_at` é gravado por toda ação manual que muda algo: editar um
ingrediente (só se algo mudou de fato), remover, adicionar, e ligar ou desligar
uma etiqueta. Salvar sem alterar nada não carimba.

## A tensão: transcrição colada

`colarTranscricao` grava `raw_transcript` e volta `status` para `pending` de
propósito: é um **pedido** de extração (vídeo que o `yt-dlp` não alcança, ou só
com música). Essa receita pode ter `manual_edit_at` preenchido. A regra acima
resolve os dois casos: se a receita saiu vazia (download falhou), o worker
insere ingredientes a partir da transcrição; se ela já tem ingredientes e foi
curada, o worker só preenche nulos e não insere nada.
