-- Renomear para um nome que já existe é renomear-E-fundir: toda tabela que aponta para um
-- ingrediente tem restrição de unicidade por (chave, ingredient_id), então duas linhas do mesmo
-- ingrediente na mesma receita (ou na despensa) não podem coexistir nem por um instante. Como a
-- ORDEM da deduplicação importa (apagar as perdedoras antes de mover as que ficam, senão a
-- unicidade barra o update) e nada pode ficar pela metade, isto é uma função, não um laço em
-- TypeScript: uma transação, tudo ou nada.
--
-- Ela devolve o RELATÓRIO do que foi descartado, montado ANTES de qualquer mutação — depois do
-- delete a informação já não existe, e descarte silencioso é pior que recusa.
--
-- Ela NUNCA lê `nome_restrito`. Sob RLS sem policy aquele select devolve zero linhas sem erro
-- (0011:8-12), ou seja: "não é carne" e "não posso ver" são indistinguíveis aqui. A regra da carne
-- é do trigger `security definer`, não desta função.
create function fundir_ingrediente(antigo uuid, sobrevivente uuid)
returns jsonb
language plpgsql
as $$
declare
  nome_antigo text;
  perdedoras uuid[];
  receitas jsonb;
  anotacao text;
  marcou_no_list boolean;
  marcou_basico boolean;
begin
  if antigo = sobrevivente then
    raise exception 'fundir_ingrediente: antigo e sobrevivente são o mesmo ingrediente (%)', antigo;
  end if;

  select canonical_name into nome_antigo from public.ingredients where id = antigo;
  if nome_antigo is null then
    raise exception 'fundir_ingrediente: o ingrediente % não existe', antigo;
  end if;

  -- Quem perde, em cada receita que tem as DUAS linhas. Em ordem: se exatamente uma é `manual`,
  -- a `auto` perde (contrato, linha 102) e a vencedora fica INTEIRA — nada de misturar campos das
  -- duas, que inventaria uma linha que ninguém escreveu. Senão perde a que tem menos campos com
  -- conteúdo. No empate, perde a de `id` maior: é arbitrário e determinístico de propósito, porque
  -- `recipe_ingredients` não tem carimbo de tempo nenhum e `id` é uuid aleatório — "no empate fica
  -- a mais antiga" não é construível com este esquema.
  with par as (
    select a.id as id_a, s.id as id_s, a.source as src_a, s.source as src_s,
           (case when a.raw_text is not null then 1 else 0 end
          + case when a.quantity is not null then 1 else 0 end
          + case when a.unit     is not null then 1 else 0 end) as cheios_a,
           (case when s.raw_text is not null then 1 else 0 end
          + case when s.quantity is not null then 1 else 0 end
          + case when s.unit     is not null then 1 else 0 end) as cheios_s
      from public.recipe_ingredients a
      join public.recipe_ingredients s
        on s.recipe_id = a.recipe_id and s.ingredient_id = sobrevivente
     where a.ingredient_id = antigo
  )
  select coalesce(array_agg(
           case
             when src_a = 'manual' and src_s <> 'manual' then id_s
             when src_s = 'manual' and src_a <> 'manual' then id_a
             when cheios_a < cheios_s then id_a
             when cheios_s < cheios_a then id_s
             when id_a > id_s then id_a
             else id_s
           end), '{}'::uuid[])
    into perdedoras
    from par;

  -- O relatório das perdedoras: que campos com conteúdo somem junto.
  select coalesce(jsonb_agg(jsonb_build_object('titulo', rec.title, 'campos', c.campos)
                            order by rec.title), '[]'::jsonb)
    into receitas
    from public.recipe_ingredients ri
    join public.recipes rec on rec.id = ri.recipe_id
    cross join lateral (
      select coalesce(jsonb_agg(nome order by ord), '[]'::jsonb) as campos
        from (          select 'raw_text' as nome, 1 as ord where ri.raw_text is not null
              union all select 'quantity',        2      where ri.quantity is not null
              union all select 'unit',            3      where ri.unit     is not null) t
    ) c
   where ri.id = any(perdedoras);

  -- A despensa vira uma linha só. A anotação da perdedora vai para o relatório: é texto livre
  -- escrito por ela ("meio pacote"), e sumir com isso calado é perder o que ela anotou.
  if exists (select 1 from public.pantry where ingredient_id = sobrevivente) then
    select quantity into anotacao from public.pantry where ingredient_id = antigo;
    delete from public.pantry where ingredient_id = antigo;
  else
    update public.pantry set ingredient_id = sobrevivente, updated_at = now()
     where ingredient_id = antigo;
  end if;

  -- no_list e assumed_basics NÃO se movem (decisão 2 do desenho): carregar a marcação junto
  -- marcaria prato vegetariano como carne, e em assumed_basics faria o ingrediente sumir da conta
  -- de faltantes de TODAS as receitas. Só é descarte de fato se o sobrevivente já não estava lá.
  marcou_no_list := exists (select 1 from public.no_list where ingredient_id = antigo)
                and not exists (select 1 from public.no_list where ingredient_id = sobrevivente);
  marcou_basico := exists (select 1 from public.assumed_basics where ingredient_id = antigo)
               and not exists (select 1 from public.assumed_basics where ingredient_id = sobrevivente);

  -- Agora muta. As perdedoras saem antes de as que ficam se mudarem, senão a unicidade
  -- (recipe_id, ingredient_id) barra o update.
  delete from public.recipe_ingredients where id = any(perdedoras);
  update public.recipe_ingredients set ingredient_id = sobrevivente where ingredient_id = antigo;

  -- Os apelidos do antigo já significam esta coisa, então migram. `ingredient_aliases.alias` é
  -- único no texto cru, então um apelido que o sobrevivente já tem faria o update abortar a
  -- transação inteira: o duplicado sai primeiro.
  delete from public.ingredient_aliases a
   where a.ingredient_id = antigo
     and exists (select 1 from public.ingredient_aliases b
                  where b.ingredient_id = sobrevivente and b.alias = a.alias);
  update public.ingredient_aliases set ingredient_id = sobrevivente where ingredient_id = antigo;
  -- E o nome antigo vira apelido, para que a próxima extração que o disser caia no sobrevivente.
  -- O `on conflict` importa porque o caso mais provável é o nome antigo JÁ ser apelido dele.
  insert into public.ingredient_aliases (ingredient_id, alias) values (sobrevivente, nome_antigo)
    on conflict do nothing;

  delete from public.ingredients where id = antigo;

  return jsonb_build_object('receitas', receitas, 'anotacao', to_jsonb(anotacao),
                            'no_list', marcou_no_list, 'basico', marcou_basico);
end;
$$;

revoke execute on function fundir_ingrediente(uuid, uuid) from public, anon;
grant execute on function fundir_ingrediente(uuid, uuid) to authenticated, service_role;
