-- O terceiro estado da contagem de faltantes: "tem outro tipo".
--
-- Até aqui todo ingrediente obrigatório caía em dois baldes — tem ou falta — e o balde era
-- decidido por identidade EXATA. Com `conta_como`, a mesma pergunta tem três respostas:
--
-- 1. TEM — está na despensa ou nos básicos, OU algo que ela tem conta como o que a receita
--    pede. `batata inglesa` na despensa, a receita pede `batata`: ela tem batata. Este é o
--    defeito que começou tudo, e some sem deixar rastro na tela.
-- 2. TEM OUTRO TIPO — não é o caso (1), mas ela tem o lado geral do que a receita pede, ou um
--    irmão pelo mesmo lado geral. A receita pede `queijo parmesão`, ela tem `queijo ralado`:
--    dá pra fazer, mas não é a mesma coisa, e a tela DIZ qual ela vai usar.
-- 3. FALTA — o resto.
--
-- A decisão dela, aprovada em 29/12/2026: **"tem outro tipo" não conta como faltante**. Por isso
-- `missing_count` ignora o conjunto (2), e uma receita que só precisa de uma troca entra em "dá
-- pra fazer agora". O preço, dito na cara: enquanto ela não marcar que dois irmãos NÃO se
-- cobrem, uma troca que importasse de verdade (parmesão onde ralado não serve) também não
-- bloqueia. Ela preferiu assim porque a tela nomeia a troca — e cozinhar é dela, não do app.
--
-- Mudar o tipo de retorno não cabe em `create or replace`: derruba e recria, como em 0009.

-- Despensa e básicos presumidos são a mesma pergunta ("ela tem isso em casa?") e aparecem seis
-- vezes na classificação abaixo. Função em vez de join pelo mesmo motivo do `not exists` de
-- 0002: o ingrediente que está nas DUAS tabelas não pode ser contado duas vezes.
create function tem_em_casa(ing uuid) returns boolean
language sql stable as $$
  select exists (select 1 from pantry p where p.ingredient_id = ing)
      or exists (select 1 from assumed_basics b where b.ingredient_id = ing)
$$;

revoke execute on function tem_em_casa(uuid) from public, anon;
grant execute on function tem_em_casa(uuid) to authenticated, service_role;

drop function recipe_distances();

create function recipe_distances()
returns table (
  recipe_id uuid,
  title text,
  title_norm text,
  status recipe_status,
  tags text[],
  required_count int,
  missing_count int,
  missing_names text[],
  outro_tipo_count int,
  outro_tipo_names text[],
  no_list_hits text[]
)
language sql stable as $$
  select
    r.id,
    r.title,
    normalize_ingredient(r.title),
    r.status,
    coalesce(
      (select array_agg(t.name order by t.name)
         from recipe_tags rt join tags t on t.id = rt.tag_id
        where rt.recipe_id = r.id),
      '{}'::text[]),
    (select count(*)::int
       from recipe_ingredients ri
      where ri.recipe_id = r.id and not ri.optional),
    m.missing_count,
    m.missing_names,
    m.outro_tipo_count,
    m.outro_tipo_names,
    coalesce(
      (select array_agg(i.canonical_name order by i.canonical_name)
         from recipe_ingredients ri
         join ingredients i on i.id = ri.ingredient_id
         join no_list n on n.ingredient_id = ri.ingredient_id
        where ri.recipe_id = r.id),
      '{}'::text[])
  from recipes r
  cross join lateral (
    select
      count(*) filter (where c.classe = 'falta')::int as missing_count,
      coalesce(
        array_agg(c.nome order by c.nome) filter (where c.classe = 'falta'),
        '{}'::text[]) as missing_names,
      count(*) filter (where c.classe = 'outro')::int as outro_tipo_count,
      coalesce(
        array_agg(c.nome order by c.nome) filter (where c.classe = 'outro'),
        '{}'::text[]) as outro_tipo_names
    from (
      select
        i.canonical_name as nome,
        case
          -- (1) TEM: ela mesma, ou algo dela que conta como o que a receita pede.
          when tem_em_casa(ri.ingredient_id)
            or exists (
              select 1 from conta_como c
               where c.geral_id = ri.ingredient_id and tem_em_casa(c.ingredient_id)
            ) then 'tem'
          -- (2) TEM OUTRO TIPO: o lado geral do que a receita pede, ou um irmão por ele.
          when exists (
            select 1 from conta_como meu
             where meu.ingredient_id = ri.ingredient_id
               and (
                 tem_em_casa(meu.geral_id)
                 or exists (
                   select 1 from conta_como irmao
                    where irmao.geral_id = meu.geral_id
                      and irmao.ingredient_id <> ri.ingredient_id
                      and tem_em_casa(irmao.ingredient_id)
                 )
               )
          ) then 'outro'
          else 'falta'
        end as classe
      from recipe_ingredients ri
      join ingredients i on i.id = ri.ingredient_id
      where ri.recipe_id = r.id and not ri.optional
    ) c
  ) m
  order by r.title
$$;
