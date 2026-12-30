-- A lista do que comprar.
--
-- `recipe_distances()` já sabe o que falta, mas devolve NOMES. A tela de compras precisa do id de
-- cada faltante: para saber em que seção aquilo fica, e para o botão "comprei" pôr a coisa certa na
-- despensa. Remontar nome → ingrediente no TypeScript é exatamente o remendo que gerou os defeitos
-- de dezembro ("leite morno" contando como faltante com leite na despensa, "tomate cereja" não
-- casando com "tomate"): aqui o id vem do banco, pronto.
--
-- Uma linha por (receita, faltante). O mesmo ingrediente aparece em cada receita que o pede — a
-- tela é por receita, e é assim que ela decide o que vale comprar. Quem conta coisas distintas é
-- quem desenha.
--
-- Três filtros, e nenhum é detalhe:
--
-- 1. `classe_do_ingrediente(...) = 'falta'` — a MESMA pergunta que alimenta o cartão da home (0021).
--    O que ela cobre com um par, e o que está na no-list, não vira compra.
-- 2. `not ri.optional` — opcional nunca foi faltante neste app.
-- 3. `r.status in ('complete','incomplete')` — a regra de `rankeavel()` em src/lib/ranking.ts.
--    Colar transcrição devolve a receita para `pending` SEM apagar os ingredientes dela, então
--    existe receita pendente com faltantes. Sem este filtro, a tela de compras mandaria comprar
--    para uma receita que a home acabou de pôr em "Precisam de você", dizendo que ela ainda não tem
--    ingredientes — as duas telas discordando, que é o que este trabalho inteiro existe para evitar.

create function lista_de_compras()
returns table (
  recipe_id uuid,
  title text,
  missing_count int,
  ingredient_id uuid,
  nome text,
  secao_id uuid,
  secao text,
  secao_ordem int
)
language sql stable as $$
  with faltas as (
    select ri.recipe_id, ri.ingredient_id
      from recipe_ingredients ri
      join recipes r on r.id = ri.recipe_id
     where not ri.optional
       and r.status in ('complete', 'incomplete')
       and classe_do_ingrediente(ri.ingredient_id) = 'falta'
  )
  select
    f.recipe_id,
    r.title,
    (select count(*)::int from faltas f2 where f2.recipe_id = f.recipe_id),
    f.ingredient_id,
    i.canonical_name,
    s.id,
    s.nome,
    s.ordem
  from faltas f
  join recipes r on r.id = f.recipe_id
  join ingredients i on i.id = f.ingredient_id
  left join secoes s on s.id = i.secao_id
  -- Sem seção por último: o `coalesce` põe quem não tem no fim da receita, em vez de na frente,
  -- que é onde um `null` cairia por padrão numa ordenação crescente.
  order by (select count(*) from faltas f2 where f2.recipe_id = f.recipe_id),
           r.title,
           coalesce(s.ordem, 2147483647),
           i.canonical_name
$$;

revoke execute on function lista_de_compras() from public, anon;
grant execute on function lista_de_compras() to authenticated, service_role;
