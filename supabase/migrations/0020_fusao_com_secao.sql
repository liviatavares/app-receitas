-- A fusão aprende a seção da despensa.
--
-- `fundir_ingrediente` move despensa, receitas, no-list, básicos e os pares do antigo para o
-- sobrevivente, e relata o que não coube. A 0019 deu ao ingrediente uma seção — e, sem esta
-- migration, a fusão apagaria essa seção em silêncio, junto com a linha do antigo.
--
-- Migration PRÓPRIA, e não edição da 0019, pelo mesmo motivo que a 0018 não editou a 0015: um
-- arquivo já aplicado não roda de novo.
--
-- O corpo abaixo é o da 0018 palavra por palavra, exceto: a variável `secao_descartada`, o bloco
-- da herança antes de apagar o antigo, e a chave 'secao' no relatório.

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
  secao_descartada text;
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

  -- A SEÇÃO (geladeira, armário): trabalho dela, ingrediente por ingrediente, pela tela. Sem este
  -- bloco a fusão a apagava em silêncio junto com a linha do antigo — o mesmo descarte que a 0018
  -- consertou para o lado geral. O sobrevivente herda quando não tem seção nenhuma; quando os dois
  -- têm e diferem, fica a dele e a do antigo vira relatório, para ela poder recategorizar sabendo
  -- onde aquilo ficava.
  select a.nome into secao_descartada
    from public.ingredients i
    join public.secoes a on a.id = i.secao_id
   where i.id = antigo
     and exists (select 1 from public.ingredients s
                  where s.id = sobrevivente and s.secao_id is not null and s.secao_id <> i.secao_id);

  update public.ingredients s
     set secao_id = (select i.secao_id from public.ingredients i where i.id = antigo)
   where s.id = sobrevivente and s.secao_id is null;

  delete from public.ingredients where id = antigo;

  return jsonb_build_object('receitas', receitas, 'anotacao', to_jsonb(anotacao),
                            'no_list', marcou_no_list, 'basico', marcou_basico,
                            'geral', to_jsonb(geral_descartado),
                            'secao', to_jsonb(secao_descartada));
end;
$$;
