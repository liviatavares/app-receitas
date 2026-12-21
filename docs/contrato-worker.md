# Contrato do worker com a correção manual

Vale para o worker do plano 2 (extração). A app web grava o que está abaixo; o
worker precisa respeitar.

## Regras

- Numa receita com `recipes.manual_edit_at` preenchido, o worker **nunca apaga
  nem re-insere** linhas de `recipe_tags` ou `recipe_ingredients`.
- O worker **nunca sobrescreve** uma linha com `source = 'manual'`.
- Nessa receita ele só pode **preencher campos que estão nulos**.

## Por quê

Uma linha apagada não registra intenção: se ela tirou uma etiqueta ou um
ingrediente, a re-extração o colocaria de volta sem ninguém notar. O carimbo por
receita é o que diz ao worker que uma pessoa já curou esta receita; as suas
edições valem por inteiro.

## O que carimba

`manual_edit_at` é gravado por toda ação manual que muda algo: editar um
ingrediente (só se algo mudou de fato), remover, adicionar, e ligar ou desligar
uma etiqueta. Salvar sem alterar nada não carimba.

## A tensão: transcrição colada

`colarTranscricao` grava `raw_transcript` e volta `status` para `pending` de
propósito: é um **pedido** de extração (vídeo que o `yt-dlp` não alcança, ou só
com música). Essa receita pode muito bem ter `manual_edit_at` preenchido também.
As duas regras convivem: o worker extrai a partir da transcrição, mas só
preenche o que está nulo e não toca em linhas `manual` nem apaga/re-insere nada.
Quem escrever o worker deve tratar esse caso explicitamente (`pending` +
`manual_edit_at` não nulo = extração aditiva).
