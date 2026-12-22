-- Resolve texto livre para ingrediente. Ordem: nome canônico, apelido, similaridade.
-- Acerto exato ou por apelido: 1 linha com similarity = 1. Aproximado: até 5
-- candidatos. Nada acima do limiar: 0 linhas (a UI distingue os três casos).
-- Limiar 0.4, medido contra o seed (9 básicos + 10 ingredientes de seedCenario):
-- 'leite cco' x 'leite de coco' = 0.5; 'leite de vaca' x 'leite de coco' = 0.474 (aceitos);
-- 'queijo de coco' x 'leite de coco' = 0.381 e 'coco ralado' x 'leite de coco' = 0.238
-- (rejeitados); 'zzzzparafuso' = 0 contra todos. Os testes fixam os dois lados.
-- Os dois lados são normalizados com normalize_ingredient (única definição).
--
-- Sem índice trigram de propósito: a busca fuzzy compara similarity(...) >= 0.4 sobre
-- a forma normalizada, que nenhum índice GIN atende, e a tabela tem poucas centenas
-- de linhas. Se crescer a ponto de doer, a volta é o operador % com
-- pg_trgm.similarity_threshold e um índice de expressão, medido, não presumido.

-- Um nome normalizado = um ingrediente (spec 7.4). Também torna os acertos exato e
-- por nome canônico determinísticos.
-- REINDEX: o índice só é válido porque `normalize_ingredient` é declarada `immutable`
-- embora chame `unaccent`, que é `stable`. Se o dicionário do `unaccent` mudar (ou
-- a extensão for atualizada), as chaves já gravadas podem divergir da função:
-- rode `reindex index ingredients_normalized_name_key`.
create unique index ingredients_normalized_name_key
  on ingredients (normalize_ingredient(canonical_name));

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
