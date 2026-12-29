-- Conserto do que a revisão de ramo inteiro achou em 29/12/2026, no mesmo dia em que 0015 e 0016
-- entraram. Vem em migration PRÓPRIA, e não como edição daquelas, porque 0015 e 0016 já estavam
-- aplicadas no banco de uso quando a revisão voltou: editar um arquivo já aplicado não roda de
-- novo, e o banco dela ficaria com a versão quebrada para sempre.
--
-- Dois defeitos, os dois reproduzidos antes de consertar:
--
-- 1. `fundir_ingrediente` abortava a transação inteira quando o antigo contava como o
--    sobrevivente. Detalhe em (a), dentro da função.
-- 2. `candidatos_de_par` propunha o inverso de um par já confirmado — um cartão que só sabe
--    recusar, porque "Resolve" bate sempre no guarda de ciclo.

create or replace function fundir_ingrediente(antigo uuid, sobrevivente uuid)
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
  geral_descartado text;
  geral_ciclo text;
begin
  if antigo = sobrevivente then
    raise exception 'fundir_ingrediente: antigo e sobrevivente são o mesmo ingrediente (%)', antigo;
  end if;

  select canonical_name into nome_antigo from public.ingredients where id = antigo;
  if nome_antigo is null then
    raise exception 'fundir_ingrediente: o ingrediente % não existe', antigo;
  end if;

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

  -- O lado geral descartado é lido ANTES de qualquer mutação, como o resto do relatório, e só é
  -- descarte de fato quando o sobrevivente JÁ tem um e é outro: senão a linha do antigo migra.
  select g.canonical_name into geral_descartado
    from public.conta_como ca
    join public.ingredients g on g.id = ca.geral_id
   where ca.ingredient_id = antigo
     and exists (select 1 from public.conta_como cs
                  where cs.ingredient_id = sobrevivente and cs.geral_id <> ca.geral_id);

  if exists (select 1 from public.pantry where ingredient_id = sobrevivente) then
    select quantity into anotacao from public.pantry where ingredient_id = antigo;
    delete from public.pantry where ingredient_id = antigo;
  else
    update public.pantry set ingredient_id = sobrevivente, updated_at = now()
     where ingredient_id = antigo;
  end if;

  marcou_no_list := exists (select 1 from public.no_list where ingredient_id = antigo)
                and not exists (select 1 from public.no_list where ingredient_id = sobrevivente);
  marcou_basico := exists (select 1 from public.assumed_basics where ingredient_id = antigo)
               and not exists (select 1 from public.assumed_basics where ingredient_id = sobrevivente);

  delete from public.recipe_ingredients where id = any(perdedoras);
  update public.recipe_ingredients set ingredient_id = sobrevivente where ingredient_id = antigo;

  delete from public.ingredient_aliases a
   where a.ingredient_id = antigo
     and exists (select 1 from public.ingredient_aliases b
                  where b.ingredient_id = sobrevivente and b.alias = a.alias);
  update public.ingredient_aliases set ingredient_id = sobrevivente where ingredient_id = antigo;
  insert into public.ingredient_aliases (ingredient_id, alias) values (sobrevivente, nome_antigo)
    on conflict do nothing;

  -- A recusa: o par duplicado sai antes do update, pelo mesmo motivo que o apelido duplicado sai.
  -- A chave primária composta barraria a transação inteira.
  delete from public.nao_conta_como a
   where a.ingredient_id = antigo
     and exists (select 1 from public.nao_conta_como b
                  where b.ingredient_id = sobrevivente and b.geral_id = a.geral_id);
  update public.nao_conta_como set ingredient_id = sobrevivente where ingredient_id = antigo;
  -- E como GERAL: o mesmo, do outro lado da chave.
  delete from public.nao_conta_como a
   where a.geral_id = antigo
     and exists (select 1 from public.nao_conta_como b
                  where b.geral_id = sobrevivente and b.ingredient_id = a.ingredient_id);
  delete from public.nao_conta_como where geral_id = antigo and ingredient_id = sobrevivente;
  update public.nao_conta_como set geral_id = sobrevivente where geral_id = antigo;

  -- `conta_como` como FILHO. Duas saídas novas antes da antiga, as duas consertadas em
  -- 29/12/2026, depois de a revisão REPRODUZIR a primeira:
  --
  -- (a) o lado geral do antigo É o sobrevivente. O par vira vazio — ninguém conta como si mesmo —
  --     e some, sem relatório, porque nada se perdeu: os dois agora são um ingrediente só.
  --     Migrar escrevia `(X, X)`, batia no check e ABORTAVA a fusão inteira. Ela via
  --     "violates check constraint conta_como_nao_e_ele_mesmo" no aviso e o renomear não
  --     acontecia — num caminho que o próprio app abre, porque `candidatos_de_par` propõe
  --     `mussarela` × `queijo mussarela`, que o desenho manda resolver renomeando um no outro.
  delete from public.conta_como where ingredient_id = antigo and geral_id = sobrevivente;

  -- (b) migrar criaria o INVERSO de um par que já existe (`B conta como C` e `C conta como B`).
  --     A fusão é a segunda porta desta relação, e a tela recusa o ciclo na primeira; sem isto
  --     `/ajustes` ficava dizendo as duas frases ao mesmo tempo. Some, e entra no relatório,
  --     porque descarte silencioso é pior que recusa.
  select g.canonical_name into geral_ciclo
    from public.conta_como ca
    join public.ingredients g on g.id = ca.geral_id
   where ca.ingredient_id = antigo
     and exists (select 1 from public.conta_como inv
                  where inv.ingredient_id = ca.geral_id and inv.geral_id = sobrevivente);

  delete from public.conta_como ca
   where ca.ingredient_id = antigo
     and exists (select 1 from public.conta_como inv
                  where inv.ingredient_id = ca.geral_id and inv.geral_id = sobrevivente);

  geral_descartado := coalesce(geral_descartado, geral_ciclo);

  -- (c) o sobrevivente já tem lado geral: a linha do antigo é apagada (o relatório acima já a
  --     registrou quando era outro); senão migra, como a despensa migra.
  if exists (select 1 from public.conta_como where ingredient_id = sobrevivente) then
    delete from public.conta_como where ingredient_id = antigo;
  else
    update public.conta_como set ingredient_id = sobrevivente where ingredient_id = antigo;
  end if;

  -- `conta_como` como GERAL: os filhos do antigo passam a apontar para o sobrevivente. A linha
  -- cujo filho É o sobrevivente viraria auto-referência e violaria o `check`, abortando a
  -- transação inteira — ela sai antes. É o caso "o antigo era o lado geral do sobrevivente", e a
  -- relação some: o sobrevivente não pode contar como ele mesmo.
  delete from public.conta_como where geral_id = antigo and ingredient_id = sobrevivente;
  update public.conta_como set geral_id = sobrevivente where geral_id = antigo;

  delete from public.ingredients where id = antigo;

  return jsonb_build_object('receitas', receitas, 'anotacao', to_jsonb(anotacao),
                            'no_list', marcou_no_list, 'basico', marcou_basico,
                            'geral', to_jsonb(geral_descartado));
end;
$$;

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
     -- Quem já tem lado geral sai da lista inteira, não só do par: a relação é de profundidade 1
     -- com UM lado geral por ingrediente, então o segundo palpite não teria onde ser aceito.
     and not exists (select 1 from conta_como c where c.ingredient_id = t.id)
     and not exists (
       select 1 from nao_conta_como r where r.ingredient_id = t.id and r.geral_id = p.id
     )
     -- E o inverso de um par já confirmado sai também: se `p` já conta como `t`, a pergunta já
     -- foi respondida, no outro sentido. Sem isto o cartão voltava em toda visita e "Resolve"
     -- batia no guarda de ciclo — o app perguntando o que ele mesmo já respondeu.
     and not exists (
       select 1 from conta_como c2 where c2.ingredient_id = p.id and c2.geral_id = t.id
     )
   order by 5 desc, t.canonical_name, p.canonical_name
$$;
