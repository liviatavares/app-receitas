-- Resolve texto livre para ingrediente. Ordem: nome canônico, apelido, similaridade.
-- Acerto exato ou por apelido: 1 linha com similarity = 1. Aproximado: até 5
-- candidatos. Nada acima do limiar: 0 linhas (a UI distingue os três casos).
-- Limiar 0.4 medido: similarity('leite cco','leite de coco') = 0.5 e
-- similarity('zzzzparafuso', <qualquer ingrediente do seed>) = 0.
-- Os dois lados são normalizados com normalize_ingredient (única definição).
create index ingredients_canonical_name_trgm
  on ingredients using gin (canonical_name extensions.gin_trgm_ops);

create function resolve_ingredient(t text)
returns table (ingredient_id uuid, canonical_name text, similarity real)
language plpgsql stable as $$
declare
  n text := normalize_ingredient(t);
begin
  return query
    select i.id, i.canonical_name, 1::real
      from ingredients i
     where normalize_ingredient(i.canonical_name) = n
     limit 1;
  if found then return; end if;

  return query
    select i.id, i.canonical_name, 1::real
      from ingredient_aliases a
      join ingredients i on i.id = a.ingredient_id
     where normalize_ingredient(a.alias) = n
     limit 1;
  if found then return; end if;

  return query
    select i.id, i.canonical_name, extensions.similarity(normalize_ingredient(i.canonical_name), n)
      from ingredients i
     where extensions.similarity(normalize_ingredient(i.canonical_name), n) >= 0.4
     order by 3 desc, i.canonical_name
     limit 5;
end
$$;
