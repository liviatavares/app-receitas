-- Normalização de ingrediente: definida UMA vez, aqui. Nada de cópia em TypeScript.
create function normalize_ingredient(t text) returns text
language sql immutable as $$
  select regexp_replace(lower(extensions.unaccent(btrim(t))), 's$', '')
$$;

-- Distância de cada receita até "dá pra fazer agora".
-- required_count: ingredientes obrigatórios. missing_*: obrigatórios que não estão
-- na despensa nem nos básicos presumidos (not exists em cada tabela, sem join,
-- para o ingrediente presente nas duas não ser contado duas vezes).
-- Receita sem ingredientes volta com required_count = 0 e missing_count = 0; quem
-- a esconde do ranking é a UI, por required_count > 0.
create function recipe_distances()
returns table (
  recipe_id uuid,
  title text,
  title_norm text,
  status recipe_status,
  tags text[],
  required_count int,
  missing_count int,
  missing_names text[]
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
    m.missing_names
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
