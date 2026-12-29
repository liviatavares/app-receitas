-- "Uma resolve a outra": a relação curada entre um ingrediente e o que ele resolve.
--
-- O app conta faltante por identidade EXATA de ingrediente. Ela põe `batata inglesa` na despensa,
-- a receita pede `batata`, e o app diz que falta batata. Medido na base dela em 29/12/2026: 17
-- faltantes têm algum parecido na despensa, e a maior semelhança trigrama da base (0,62) está
-- ERRADA enquanto a relação certa mais fraca (0,35) fica abaixo de `frango` × `morango`. Não
-- existe limiar que separe as duas coisas — mesmo formato do `carne de caju` × `carne`, que este
-- projeto já resolveu com lista exata. Por isso: tabela curada, confirmada por ela, nunca
-- inferida sozinha.
--
-- A relação é DIRIGIDA e de profundidade 1, com um lado geral por ingrediente. `conta_como` não é
-- apelido: apelido é o MESMO ingrediente com dois nomes e é simétrico; isto são dois ingredientes
-- diferentes, um dos quais resolve o outro na cozinha.
--
-- Uma tabela só serve aos dois casos dela porque a pergunta da tela é sobre o que resolve o quê,
-- e não sobre o que a coisa É: `batata inglesa` conta como `batata` (um é tipo do outro) e `gema`
-- conta como `ovo` (um é parte do outro). Uma segunda relação `parte_de` teria mecânica idêntica
-- e só mudaria a palavra na tela — e seria mais uma tabela para a fusão aprender.
create table conta_como (
  ingredient_id uuid primary key references ingredients (id) on delete cascade,
  geral_id uuid not null references ingredients (id) on delete cascade,
  criado_em timestamptz not null default now(),
  -- Sem isto, fundir um ingrediente com o próprio lado geral criaria `X conta como X`.
  constraint conta_como_nao_e_ele_mesmo check (ingredient_id <> geral_id)
);

-- A consulta do caso 2 ("a despensa tem o lado geral, ou outro que conta como ele") busca irmãos
-- pelo geral; a chave primária só indexa o outro lado.
create index conta_como_geral_id_idx on conta_como (geral_id);

-- A memória da recusa. Sem ela, o app propõe `azeitona` → `azeite` para sempre, e propor demais
-- (de propósito) só é barato se recusar for definitivo.
create table nao_conta_como (
  ingredient_id uuid references ingredients (id) on delete cascade,
  geral_id uuid references ingredients (id) on delete cascade,
  criado_em timestamptz not null default now(),
  primary key (ingredient_id, geral_id)
);

alter table conta_como enable row level security;
alter table nao_conta_como enable row level security;
create policy dona_total on conta_como for all to authenticated using (is_allowed()) with check (is_allowed());
create policy dona_total on nao_conta_como for all to authenticated using (is_allowed()) with check (is_allowed());

-- A fusão passa a conhecer as duas tabelas.
--
-- Com `on delete cascade`, fundir apagaria a relação em SILÊNCIO; e sem o cascade, a chave
-- primária em `ingredient_id` barraria a fusão quando os dois lados tivessem lado geral. Os três
-- casos precisam de decisão explícita, e dois deles entram no relatório — descarte silencioso é
-- pior que recusa, e esta tabela não é exceção.
--
-- O corpo abaixo é o da 0013 mais quatro blocos. A 0013 não se reescreve: já está aplicada.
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

  -- `conta_como` como FILHO: se o sobrevivente já tem lado geral, a linha do antigo é apagada
  -- (o relatório acima já a registrou quando era outro); senão migra, como a despensa migra.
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
