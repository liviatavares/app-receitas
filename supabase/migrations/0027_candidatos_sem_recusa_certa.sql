-- A proposta que só sabia ser recusada.
--
-- A 0025 trocou a exclusão antiga por duas, e cobriu um lado só da chave: "fora quem já é lado
-- GERAL de alguém" olha o ingrediente que ELA TEM. Faltava a pergunta espelhada sobre a palavra
-- PEDIDA — e `ligarPar` tem os dois guardas. A revisão de 30/12/2026 reproduziu: `manteiga` na
-- despensa, o par `manteiga com sal → manteiga sem sal` gravado, uma receita pedindo
-- `manteiga com sal` → o cartão "manteiga e manteiga com sal — na sua cozinha, uma resolve a
-- outra?" aparecia, e clicar em **Resolve** batia em "já conta como…".
--
-- É o mesmo formato do achado I4 de 29/12/2026, do outro lado da chave: um cartão que só sabe
-- recusar é uma pergunta que o app já respondeu sozinho. O seletor "tenho parecido" espelha os DOIS
-- guardas desde a 0023; esta consulta espelhava um.
--
-- O resto do corpo é o da 0025 palavra por palavra.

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
     -- Quem já é LADO GERAL de alguém sai da lista inteira: aceitar faria corrente, e a relação é
     -- de um degrau só. Até a 0023 a exclusão era a oposta — quem já tinha par saía —, porque um
     -- ingrediente tinha um lado geral só; com a chave sendo o par inteiro, isso esconderia
     -- justamente o palpite que ela quer ("ovo" emparelhado com "gema" nunca mais seria proposto
     -- para "clara").
     and not exists (select 1 from conta_como c where c.geral_id = t.id)
     -- E a palavra PEDIDA não pode já resolver outra coisa: `ligarPar` recusa esse par com "já
     -- conta como…", porque o que resolve algo não é lado geral de ninguém. Espelho exato do
     -- guarda, do outro lado da chave.
     and not exists (select 1 from conta_como c where c.ingredient_id = p.id)
     -- E o par que já existe não é proposto de novo: por PAR, não pelo lado esquerdo.
     and not exists (
       select 1 from conta_como c where c.ingredient_id = t.id and c.geral_id = p.id
     )
     and not exists (
       select 1 from nao_conta_como r where r.ingredient_id = t.id and r.geral_id = p.id
     )
   order by 5 desc, t.canonical_name, p.canonical_name
$$;

revoke execute on function candidatos_de_par() from public, anon;
grant execute on function candidatos_de_par() to authenticated, service_role;
