-- Receita criada à mão pode não ter link nenhum.
--
-- O caso dela: a receita veio de uma FOTO (print, página de livro, papel da avó), não de um vídeo.
-- Não há o que o worker baixe, e não há url. Até aqui `source_url` era `not null unique`, então
-- toda receita precisava de um link — e inventar um (`manual:<uuid>`) obrigaria cada tela a
-- perguntar "este link é de verdade?" antes de mostrá-lo. Nulo diz a mesma coisa sem mentir.
--
-- A unicidade continua valendo para quem TEM link: é ela que faz o worker achar a receita do link
-- em vez de criar uma segunda. Índice único parcial faz exatamente isso — nulo não colide com
-- nulo, então quantas receitas à mão ela quiser.

alter table public.recipes alter column source_url drop not null;

alter table public.recipes drop constraint recipes_source_url_key;

create unique index recipes_source_url_key
  on public.recipes (source_url)
  where source_url is not null;
