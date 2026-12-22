-- no_list_hits: nomes dos ingredientes da receita que estão na no-list, para a home
-- montar os avisos ("contém coentro") sem uma ida ao banco por receita. Conta
-- também os opcionais, de propósito (mesma regra de src/lib/avisos.ts). Só marca;
-- nunca filtra nem reordena.
-- Mudar o tipo de retorno não cabe em `create or replace`: derruba e recria. A
-- função não tem dependentes; as colunas antigas e a ordem (por título) ficam.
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
      count(*)::int as missing_count,
      coalesce(array_agg(i.canonical_name order by i.canonical_name), '{}'::text[]) as missing_names
    from recipe_ingredients ri
    join ingredients i on i.id = ri.ingredient_id
    where ri.recipe_id = r.id
      and not ri.optional
      and not exists (select 1 from pantry p where p.ingredient_id = ri.ingredient_id)
      and not exists (select 1 from assumed_basics b where b.ingredient_id = ri.ingredient_id)
  ) m
  order by r.title
$$;
