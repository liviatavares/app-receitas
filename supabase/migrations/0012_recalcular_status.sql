-- O selo "incompleta" tem duas portas: o worker (Python, ao importar) e a tela (TypeScript, quando
-- ela edita a receita à mão). Regra escrita duas vezes diverge em silêncio (a mesma lição de 0011),
-- então ela mora aqui, num lugar só, e as duas portas chamam.
--
-- `complete` com pelo menos um ingrediente e modo de preparo; senão `incomplete`. Sem ingrediente
-- nenhum vale o que o chamador pedir (`sem_ingredientes`): o worker pede `failed` quando a
-- extração não achou receita. Quantidade nula NÃO pesa: "sal a gosto" é receita correta.
--
-- `status <> 'pending'` é o guarda do segundo escritor: `pending` posto pelo app (veja
-- `colarTranscricao`) quer dizer "reprocesse com o texto novo", é intenção e não cache. Escrever
-- por cima dele faria nenhuma passada pegar a receita nunca mais. Quando o guarda barra, a função
-- devolve null.
create function recalcular_status(r uuid, sem_ingredientes recipe_status default 'incomplete')
returns recipe_status
language plpgsql
as $$
declare
  decidido recipe_status;
  gravado recipe_status;
begin
  if not exists (select 1 from public.recipe_ingredients where recipe_id = r) then
    decidido := sem_ingredientes;
  elsif exists (
    select 1 from public.recipes where id = r and btrim(coalesce(instructions, '')) <> ''
  ) then
    decidido := 'complete';
  else
    decidido := 'incomplete';
  end if;

  update public.recipes set status = decidido
   where id = r and status <> 'pending'
  returning status into gravado;

  return gravado;
end;
$$;

revoke execute on function recalcular_status(uuid, recipe_status) from public, anon;
grant execute on function recalcular_status(uuid, recipe_status) to authenticated, service_role;
