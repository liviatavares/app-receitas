-- As seções da despensa (geladeira, armário) e a etiqueta "sobremesa".
--
-- Pedido dela em 29/12/2026, com o porquê dito na mesma frase: "me ajuda a organizar melhor as
-- compras depois". Esse porquê decide as duas escolhas que o desenho fixou:
--
-- 1. **A seção mora no INGREDIENTE, não na linha da despensa.** Lido ao pé da letra, "separações
--    da despensa" poria `secao_id` em `pantry`. Mas o que se compra justamente NÃO está na
--    despensa: os faltantes ficariam sem seção nenhuma, que é o caso que a tela de compras existe
--    para servir.
-- 2. **Tabela, não coluna com valores fixos.** `check (secao in ('geladeira','armário'))` seria
--    menos código, mas um "freezer" depois viraria migração, e as duas telas precisam de uma
--    ORDEM de exibição que a coluna não guarda. Com a tabela, uma seção nova é um insert.
--
-- Não há tela para criar ou apagar seção: as duas vêm semeadas, e quem categoriza é ela, pela
-- despensa e pela tela de compras.

create table secoes (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  ordem int not null
);

insert into secoes (nome, ordem) values ('geladeira', 1), ('armário', 2);

-- `on delete set null`: apagar uma seção não pode levar ingrediente junto. O ingrediente é a
-- coisa; a seção é só onde ela fica guardada.
alter table ingredients add column secao_id uuid references secoes(id) on delete set null;
create index ingredients_secao_id_idx on ingredients (secao_id);

alter table secoes enable row level security;
create policy dona_total on secoes for all to authenticated using (is_allowed()) with check (is_allowed());

-- "Sem seção" é a AUSÊNCIA de `secao_id`, e não uma linha em `secoes`: assim nenhuma tela precisa
-- tratar uma seção que não se pode renomear nem apagar.

-- A etiqueta nova é de refeição, como café da manhã e janta, e não de estilo como "rápida":
-- sobremesa é um momento da refeição, não um jeito de cozinhar.
insert into tags (name, kind) values ('sobremesa', 'meal');
