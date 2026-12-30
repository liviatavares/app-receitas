-- A no-list fora do "falta X coisas", e a classificação de um pedido virando função própria.
--
-- Decisão dela em 29/12/2026, dita com o porquê junto: "se algum dos faltantes estiver na no-list
-- não adiciona ao 'falta x coisas', já que não vou botar na receita de todo jeito". Comprar
-- `frango` para uma receita de frango que ela não vai fazer com frango é trabalho à toa, e o
-- número "falta 3" que conta o frango é um número que mente sobre o que ela precisa comprar.
--
-- Duas mudanças, e a segunda é a razão de a primeira caber aqui:
--
-- 1. **A classificação sai de dentro de `recipe_distances()`** e vira `classe_do_ingrediente`. A
--    0022 (lista de compras) precisa exatamente da mesma pergunta, e duas cópias do mesmo `case`
--    discordariam no primeiro conserto — o cartão diria "falta 1" e a lista de compras mostraria
--    duas coisas. Os três primeiros ramos abaixo são os da 0017, palavra por palavra.
-- 2. **Um quarto ramo, `nolist`**, entre `outro` e `falta`. A ORDEM é a decisão: vem DEPOIS de
--    `tem` e de `outro`, então `cominho` na despensa continua sendo "você tem", e não "você não
--    usa". Só o que ela não tem E está na no-list sai da conta.
--
-- `recipe_distances()` ganha `nolist_names` junto. Sem essa coluna a tela da receita não consegue
-- distinguir "ela tem cominho" de "cominho está na no-list e ela não tem": os dois somem de
-- `missing_names` do mesmo jeito, e a linha do ingrediente mentiria num dos dois casos. Reimplementar
-- a distinção no TypeScript seria a duplicação que a mudança (1) existe para evitar, e chamar esta
-- função por ingrediente seria uma ida ao banco por linha da tela.
--
-- `no_list_hits` NÃO muda: continua listando todo ingrediente da receita que está na no-list,
-- opcional inclusive, tendo ela ou não. É o canal do aviso "contém frango", e há teste fixando
-- `avisosDaReceita(id) === avisosDeNomes(no_list_hits)` — tirar da contagem não é tirar da tela.
--
-- Mudar o tipo de retorno não cabe em `create or replace`: derruba e recria, como em 0009 e 0017.

create function classe_do_ingrediente(ing uuid) returns text
language sql stable as $$
  select case
    -- (1) TEM: ela mesma, ou algo dela que conta como o que a receita pede.
    when tem_em_casa(ing)
      or exists (
        select 1 from conta_como c
         where c.geral_id = ing and tem_em_casa(c.ingredient_id)
      ) then 'tem'
    -- (2) TEM OUTRO TIPO: o lado geral do que a receita pede, ou um irmão por ele.
    when exists (
      select 1 from conta_como meu
       where meu.ingredient_id = ing
         and (
           tem_em_casa(meu.geral_id)
           or exists (
             select 1 from conta_como irmao
              where irmao.geral_id = meu.geral_id
                and irmao.ingredient_id <> ing
                and tem_em_casa(irmao.ingredient_id)
           )
         )
    ) then 'outro'
    -- (3) NA NO-LIST e ela não tem: não conta como faltante, porque ela não vai pôr na receita.
    when exists (select 1 from no_list n where n.ingredient_id = ing) then 'nolist'
    else 'falta'
  end
$$;

revoke execute on function classe_do_ingrediente(uuid) from public, anon;
grant execute on function classe_do_ingrediente(uuid) to authenticated, service_role;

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
  no_list_hits text[],
  nolist_names text[]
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
      '{}'::text[]),
    m.nolist_names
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
        '{}'::text[]) as outro_tipo_names,
      coalesce(
        array_agg(c.nome order by c.nome) filter (where c.classe = 'nolist'),
        '{}'::text[]) as nolist_names
    from (
      select
        i.canonical_name as nome,
        classe_do_ingrediente(ri.ingredient_id) as classe
      from recipe_ingredients ri
      join ingredients i on i.id = ri.ingredient_id
      where ri.recipe_id = r.id and not ri.optional
    ) c
  ) m
  order by r.title
$$;

revoke execute on function recipe_distances() from public, anon;
grant execute on function recipe_distances() to authenticated, service_role;
