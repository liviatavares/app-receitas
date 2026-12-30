-- As propostas de par no mundo de muitos-para-um.
--
-- A 0016 excluía da lista inteira quem já tivesse par: fazia sentido quando um ingrediente tinha UM
-- lado geral só — o segundo palpite não teria onde ser aceito. Depois da 0023 essa exclusão vira o
-- próprio defeito que ela relatou: `ovo` emparelhado com `gema` nunca mais seria proposto para
-- `clara`.
--
-- Troca por duas: fora quem já é lado GERAL de alguém (aceitar faria corrente, e a relação é de um
-- degrau), e fora o par que já existe — por par, não pelo lado esquerdo. A exclusão de
-- `nao_conta_como` já era por par e fica como está: recusar "ovo resolve clara" não pode esconder
-- "ovo resolve gema".
--
-- O resto do corpo é o da 0016 palavra por palavra.

create or replace function candidatos_de_par()
returns table (
  ingredient_id uuid,
  nome text,
  geral_id uuid,
  geral text,
  semelhanca real
)
language sql stable as $$
  with tem as (
    select i.id, i.canonical_name, normalize_ingredient(i.canonical_name) as n
      from ingredients i
     where exists (select 1 from pantry p where p.ingredient_id = i.id)
        or exists (select 1 from assumed_basics b where b.ingredient_id = i.id)
  ),
  pedido as (
    select distinct i.id, i.canonical_name, normalize_ingredient(i.canonical_name) as n
      from ingredients i
      join recipe_ingredients ri on ri.ingredient_id = i.id and not ri.optional
  )
  select t.id, t.canonical_name, p.id, p.canonical_name,
         extensions.similarity(t.n, p.n)
    from tem t
    join pedido p on p.id <> t.id
   where (
       extensions.similarity(t.n, p.n) > 0.25
       or string_to_array(t.n, ' ') @> string_to_array(p.n, ' ')
       or string_to_array(p.n, ' ') @> string_to_array(t.n, ' ')
     )
     -- Quem já é LADO GERAL de alguém sai da lista inteira: aceitar faria corrente, e a relação é
     -- de um degrau só. Até a 0023 a exclusão era a oposta — quem já tinha par saía —, porque um
     -- ingrediente tinha um lado geral só; com a chave sendo o par inteiro, isso esconderia
     -- justamente o palpite que ela quer ("ovo" emparelhado com "gema" nunca mais seria proposto
     -- para "clara").
     and not exists (select 1 from conta_como c where c.geral_id = t.id)
     -- E o par que já existe não é proposto de novo: por PAR, não pelo lado esquerdo.
     and not exists (
       select 1 from conta_como c where c.ingredient_id = t.id and c.geral_id = p.id
     )
     and not exists (
       select 1 from nao_conta_como r where r.ingredient_id = t.id and r.geral_id = p.id
     )
   order by 5 desc, t.canonical_name, p.canonical_name
$$;

revoke execute on function candidatos_de_par() from public, anon;
grant execute on function candidatos_de_par() to authenticated, service_role;
