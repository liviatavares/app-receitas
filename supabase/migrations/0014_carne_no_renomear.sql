-- A regra da carne passa a valer também quando o nome MUDA, não só quando o ingrediente nasce.
--
-- Por que precisa: renomear é uma porta nova pela qual um nome de carne aparece. "proteína de soja"
-- virar "carne moída" é exatamente o caso que a 0011 cobriria se o ingrediente nascesse com esse
-- nome — e não cobria, porque o trigger dela é `after insert` e só.
--
-- Por que a 0011 era só de insert: tirar da no-list é definitivo, escolha dela. Um trigger
-- `insert or update` faria a marcação que ela tirou voltar sozinha na próxima vez que o ingrediente
-- fosse mexido, para sempre. Esta migration mantém essa propriedade pelo outro lado: a guarda
-- abaixo.

create or replace function restringir_ingrediente_novo()
returns trigger
language plpgsql
security definer      -- `no_list` tem RLS, e foi MEDIDO que escrita barrada por policy devolve
set search_path = ''  -- zero linhas SEM ERRO: invoker funcionaria pelo worker e calaria pela tela.
as $$
begin
  -- A guarda: se o nome ANTIGO já casava com a lista, esta linha já teve sua chance de entrar na
  -- no-list, e se hoje não está lá é porque ela TIROU. Renomear dentro da lista ("bacon" ->
  -- "bacons", "carne moída" -> "carne moida") não ressuscita o que ela tirou.
  --
  -- A alternativa seria olhar se a linha já está em `no_list` — e essa seria a errada, porque não
  -- distingue "ela tirou" de "nunca entrou". Quem distingue é o nome antigo.
  if tg_op = 'UPDATE' and exists (
    select 1 from public.nome_restrito r
     where public.normalize_ingredient(r.nome) = public.normalize_ingredient(old.canonical_name)
  ) then
    return new;
  end if;

  insert into public.no_list (ingredient_id)
  select new.id
   where exists (
     select 1 from public.nome_restrito r
      where public.normalize_ingredient(r.nome) = public.normalize_ingredient(new.canonical_name)
   )
  on conflict do nothing;
  return new;
end;
$$;

revoke execute on function restringir_ingrediente_novo() from public, anon;

-- Trigger NOVO, e o de insert da 0011 fica como está: migration aplicada não se reescreve.
--
-- Dois triggers em vez de um `after insert or update` porque a cláusula `when` abaixo referencia
-- `old`, e `old` não existe num trigger que também cobre `insert` — o Postgres recusa.
--
-- O `when` não é economia: é ele que mantém `tests/no-list-automatica.test.ts:77` verde ("nem um
-- update na linha dela a traz de volta"). `update ... set canonical_name = 'bacon'` sobre quem já
-- se chama 'bacon' não é distinto, então o trigger nem roda — e qualquer update em OUTRA coluna
-- tampouco, porque `of canonical_name` já o restringe.
create trigger ingredientes_restritos_renomeados
  after update of canonical_name on ingredients
  for each row
  when (old.canonical_name is distinct from new.canonical_name)
  execute function restringir_ingrediente_novo();
