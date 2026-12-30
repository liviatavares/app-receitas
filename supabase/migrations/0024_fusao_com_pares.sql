-- A fusão no mundo de muitos-para-um.
--
-- A 0023 fez a chave de `conta_como` ser o par inteiro: um ingrediente dela resolve várias
-- palavras. `fundir_ingrediente` ainda era do mundo antigo — lia "o lado geral do descartado" com
-- um `select ... into` (que com várias linhas escolhe uma qualquer e mente no relatório) e, quando
-- o sobrevivente já tinha par, APAGAVA todos os pares do antigo. Com a chave nova isso é perda de
-- dado: os pares cabem todos.
--
-- Migration PRÓPRIA, e não edição da 0020, pelo mesmo motivo de sempre: arquivo já aplicado não
-- roda de novo.
--
-- O corpo abaixo é o da 0020 palavra por palavra, exceto os dois blocos de `conta_como` e o
-- relatório:
--
-- * como FILHO (o antigo à esquerda): primeiro os pares que viram ciclo (o lado geral do antigo já
--   resolve o sobrevivente) — esses somem e ENTRAM no relatório, porque descarte silencioso é pior
--   que recusa; depois o par com o próprio sobrevivente, que viraria "conta como si mesmo"; depois
--   os que duplicariam linha que o sobrevivente já tem (nada se perde: ele já resolve aquilo); e só
--   então migra o RESTO, em vez de apagar tudo.
-- * como GERAL (o antigo à direita): sai o par cujo filho é o sobrevivente (auto-referência) e os
--   que duplicariam `(filho → sobrevivente)`; o resto migra. Nenhum desses é perda: a relação que
--   eles diziam já existe.
-- * o relatório troca `'geral'` de texto por ARRAY de texto, em ordem alfabética. `mensagemDeRenomear`
--   lê isso e diz "que o nome antigo resolvia …" com todos os nomes.
--
-- A fusão continua sem RECUSAR nada por causa de par: ela é a segunda porta desta relação, e quem
-- recusa é a primeira (`ligarPar`). Ver 0018.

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
  pares_descartados text[];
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

  -- Os pares descartados são lidos ANTES de qualquer mutação, como o resto do relatório. Só o
  -- ciclo é descarte de fato: duplicata e auto-referência não perdem relação nenhuma.
  select coalesce(array_agg(g.canonical_name order by g.canonical_name), '{}'::text[])
    into pares_descartados
    from public.conta_como ca
    join public.ingredients g on g.id = ca.geral_id
   where ca.ingredient_id = antigo
     and exists (select 1 from public.conta_como inv
                  where inv.ingredient_id = ca.geral_id and inv.geral_id = sobrevivente);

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

  -- `conta_como` como FILHO: o antigo à esquerda. Três saídas antes da migração, e o resto migra.
  --
  -- (a) o par vira ciclo: o lado geral do antigo já resolve o sobrevivente (`B conta como C` e
  --     migrar faria `C conta como B`). A tela recusa o ciclo na primeira porta; a fusão, que não
  --     pode recusar, descarta e RELATA — já lido em `pares_descartados` acima.
  delete from public.conta_como ca
   where ca.ingredient_id = antigo
     and exists (select 1 from public.conta_como inv
                  where inv.ingredient_id = ca.geral_id and inv.geral_id = sobrevivente);

  -- (b) o lado geral do antigo É o sobrevivente: o par vira vazio — ninguém conta como si mesmo —
  --     e some sem relatório, porque nada se perdeu: os dois agora são um ingrediente só. Migrar
  --     escrevia `(X, X)`, batia no check e ABORTAVA a fusão inteira (achado em 29/12/2026, num
  --     caminho que o próprio app abre: `candidatos_de_par` propõe `mussarela` × `queijo mussarela`).
  delete from public.conta_como where ingredient_id = antigo and geral_id = sobrevivente;

  -- (c) o sobrevivente já resolve aquilo: a linha do antigo duplicaria a dele. Some sem relatório —
  --     a relação continua valendo, só que pelo nome que fica. Era aqui que o mundo antigo apagava
  --     TODOS os pares do antigo, porque um ingrediente só podia ter um lado geral.
  delete from public.conta_como ca
   where ca.ingredient_id = antigo
     and exists (select 1 from public.conta_como cs
                  where cs.ingredient_id = sobrevivente and cs.geral_id = ca.geral_id);

  update public.conta_como set ingredient_id = sobrevivente where ingredient_id = antigo;

  -- `conta_como` como GERAL: o antigo à direita, e os filhos dele passam a apontar para o
  -- sobrevivente. Sai antes o par cujo filho É o sobrevivente (viraria auto-referência e violaria o
  -- check, abortando a transação) e os que duplicariam uma linha que já aponta para o sobrevivente.
  delete from public.conta_como where geral_id = antigo and ingredient_id = sobrevivente;

  delete from public.conta_como ca
   where ca.geral_id = antigo
     and exists (select 1 from public.conta_como cs
                  where cs.ingredient_id = ca.ingredient_id and cs.geral_id = sobrevivente);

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
                            'geral', to_jsonb(pares_descartados),
                            'secao', to_jsonb(secao_descartada));
end;
$$;
