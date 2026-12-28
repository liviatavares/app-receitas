-- O nome restrito entra na no-list sozinho, na hora em que o ingrediente nasce.
--
-- Mora num TRIGGER porque o ingrediente nasce em DUAS portas, em duas linguagens:
-- `worker/gravacao.py` (Python, service role) e `src/lib/ingredients.ts` (TypeScript, sessão da
-- tela). Regra escrita duas vezes é regra que diverge em silêncio — e o silêncio é o problema,
-- porque a falha aqui não dá erro: só deixa de aparecer uma etiqueta.
--
-- `security definer` não é zelo: `no_list` tem RLS, e foi MEDIDO em 28/12/2026 que uma escrita
-- barrada por policy devolve zero linhas SEM ERRO. Um trigger `security invoker` funcionaria pela
-- porta do worker e não faria nada pela porta da tela, calado. `set search_path = ''` vem junto
-- porque `security definer` sem ele é um buraco conhecido do Postgres, e obriga cada nome a vir
-- qualificado com `public.`.
--
-- A lista está na `0010`. Esta migration é separada da 0010 porque a 0010 já tinha sido aplicada
-- quando o trigger foi escrito, e migration aplicada não roda de novo (e `db reset` apagaria os
-- dados de uso).

create or replace function restringir_ingrediente_novo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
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

-- `after insert`, e só de insert: tirar da no-list é definitivo. Se isto virasse `insert or
-- update`, um nome que ela tirou voltaria sozinho na próxima vez que o ingrediente fosse mexido,
-- e ela teria de tirar de novo, para sempre.
create trigger ingredientes_restritos
  after insert on ingredients
  for each row
  execute function restringir_ingrediente_novo();

-- Passada única nos que já existem. Conferido em 28/12/2026: nenhum dos 46 ingredientes do banco
-- dela casa com a lista, então o esperado é zero linha. É seguro barato, não entrega.
insert into no_list (ingredient_id)
select i.id
  from ingredients i
 where exists (
   select 1 from nome_restrito r
    where normalize_ingredient(r.nome) = normalize_ingredient(i.canonical_name)
 )
on conflict do nothing;
