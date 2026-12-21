-- Acesso: uma única conta, a da allowlist. Sem policy para `anon`: quem não
-- tem sessão não lê nem escreve nada. O worker usa service role, que ignora RLS.

-- Allowlist editável. RLS ligado e NENHUMA policy: ninguém a lê pelo PostgREST.
create table app_allowlist (email text primary key check (email = lower(email)));
alter table app_allowlist enable row level security;

-- Consulta a allowlist por dentro do banco. SECURITY DEFINER porque a subquery de
-- uma policy ainda passa pelo RLS de quem consulta, e `app_allowlist` não tem
-- policy: sem isto a allowlist apareceria sempre vazia e tudo seria negado.
create function is_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.app_allowlist
    where email = lower(auth.jwt() ->> 'email')
  );
$$;
revoke all on function is_allowed() from public, anon;
grant execute on function is_allowed() to authenticated;

-- Uma policy por tabela, só para `authenticated` e só se o e-mail estiver na allowlist.
alter table recipes enable row level security;
create policy dona_total on recipes for all to authenticated using (is_allowed()) with check (is_allowed());
alter table ingredients enable row level security;
create policy dona_total on ingredients for all to authenticated using (is_allowed()) with check (is_allowed());
alter table ingredient_aliases enable row level security;
create policy dona_total on ingredient_aliases for all to authenticated using (is_allowed()) with check (is_allowed());
alter table recipe_ingredients enable row level security;
create policy dona_total on recipe_ingredients for all to authenticated using (is_allowed()) with check (is_allowed());
alter table pantry enable row level security;
create policy dona_total on pantry for all to authenticated using (is_allowed()) with check (is_allowed());
alter table assumed_basics enable row level security;
create policy dona_total on assumed_basics for all to authenticated using (is_allowed()) with check (is_allowed());
alter table no_list enable row level security;
create policy dona_total on no_list for all to authenticated using (is_allowed()) with check (is_allowed());
alter table tags enable row level security;
create policy dona_total on tags for all to authenticated using (is_allowed()) with check (is_allowed());
alter table recipe_tags enable row level security;
create policy dona_total on recipe_tags for all to authenticated using (is_allowed()) with check (is_allowed());
alter table import_queue enable row level security;
create policy dona_total on import_queue for all to authenticated using (is_allowed()) with check (is_allowed());

-- Auditoria usada pelos testes: tabelas de `public` sem RLS. Só service role chama.
create function tables_without_rls() returns setof text
language sql stable security definer set search_path = '' as $$
  select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
$$;
revoke all on function tables_without_rls() from public, anon, authenticated;
grant execute on function tables_without_rls() to service_role;
