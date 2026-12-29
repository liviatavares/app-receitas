-- Os pares que o app PROPÕE para ela confirmar em Ajustes.
--
-- O desenho decidiu que a curadoria é dela: nenhum par vale sem confirmação. O que sobra para o
-- app é a lista de palpites, e o palpite erra de propósito para os dois lados — propor demais é
-- barato (ela recusa, e `nao_conta_como` guarda a recusa), propor de menos esconde o defeito que
-- começou tudo (`batata inglesa` na despensa, a receita pedindo `batata`).
--
-- Por isso o limiar NÃO decide nada: 0,25 é baixo de propósito, metade do que `resolve_ingredient`
-- usa para sugerir (0,4). Medido na base dela em 29/12/2026: a maior semelhança trigrama (0,62)
-- está ERRADA e a relação certa mais fraca (0,35) fica abaixo de `frango` × `morango`. Nenhum
-- número separa as duas coisas; este só escolhe o que aparece na tela.
--
-- O segundo braço, palavra inteira contida, pega o que o trigrama não pega: `leite condensado`
-- × `leite` tem semelhança baixa (string longa contra curta) e é exatamente o caso dela. Comparar
-- conjuntos de palavras, e não texto, evita escapar regex de nome digitado por ela.
--
-- Os dois lados do par são lados diferentes da mesma queixa: `tem` é o que ELA tem (despensa ou
-- básico presumido), `pedido` é o que alguma receita pede como obrigatório. Propor par entre dois
-- que ela tem, ou entre dois que só as receitas pedem, não mudaria nenhuma contagem de faltante.
create function candidatos_de_par()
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
   order by 5 desc, t.canonical_name, p.canonical_name
$$;

revoke execute on function candidatos_de_par() from public, anon;
grant execute on function candidatos_de_par() to authenticated, service_role;
