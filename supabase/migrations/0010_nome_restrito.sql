-- Nomes que, ao nascerem como ingrediente, entram sozinhos na no-list.
--
-- A dona é vegetariana. Antes disto ela tinha de digitar frango, e depois salmão, e depois peito
-- de peru, um a um, à medida que tropeçava em cada um. A lista mora aqui, como DADO, porque a
-- regra que a usa é um trigger — e trigger de banco é a única costura que as duas portas de
-- criação de ingrediente atravessam (`worker/gravacao.py` em Python, `src/lib/ingredients.ts` em
-- TypeScript). Regra escrita duas vezes é regra que diverge em silêncio.
--
-- O CASAMENTO É EXATO sobre `normalize_ingredient`, nunca por semelhança nem por substring, e
-- isso foi medido em 28/12/2026 contra este banco:
--   similarity('carne de caju', 'carne')   = 0.50
--   similarity('carne de jaca', 'carne')   = 0.43
--   similarity('carne de soja', 'carne')   = 0.43
--   similarity('peito de frango','frango') = 0.44
--   similarity('carne moída',   'carne')   = 0.50
-- Todos acima do limiar 0.4 do projeto, e o prato vegetariano EMPATA com a carne moída: nenhum
-- limiar separa os dois. Substring tem o mesmo defeito, porque "carne de caju" contém "carne".
-- Marcar prato vegetariano como carne é pior que deixar um nome escapar: o que escapa ela corrige
-- em dois cliques; o falso positivo faz o app mentir sobre a comida dela.
--
-- O preço do casamento exato é que 'carne' NÃO pega 'carne moída', então os compostos estão
-- enumerados um a um. A lista é dela — ela revisou nome por nome em 28/12/2026, e decidiu os casos
-- de fronteira: caldo de carne, caldo de galinha e banha entram; gelatina e molho inglês não.
-- Nome novo é pedido novo.
--
-- `normalize_ingredient` corta o 's' final, então 'carnes' casa com 'carne' sem precisar de linha.

create table nome_restrito (
  nome text not null,
  -- Só 'carne' hoje. A coluna existe para lactose ou glúten entrarem sem estrutura nova, e isso
  -- é escolha de quem desenhou, não pedido da dona.
  motivo text not null default 'carne'
);

-- Duas grafias do mesmo nome seriam duas linhas sem efeito nenhum, e esconderiam um erro de
-- digitação na semeadura. Conferido antes de aplicar: os 80 nomes não colidem entre si.
create unique index nome_restrito_normalizado_key
  on nome_restrito (normalize_ingredient(nome));

insert into nome_restrito (nome) values
  -- boi e porco
  ('carne'),
  ('carne moída'),
  ('carne seca'),
  ('carne de sol'),
  ('charque'),
  ('jabá'),
  ('carne de panela'),
  ('bife'),
  ('picanha'),
  ('alcatra'),
  ('patinho'),
  ('coxão mole'),
  ('coxão duro'),
  ('acém'),
  ('músculo'),
  ('costela'),
  ('costelinha'),
  ('chã de dentro'),
  ('maminha'),
  ('fraldinha'),
  ('contrafilé'),
  ('filé mignon'),
  ('cupim'),
  ('lagarto'),
  ('pernil'),
  ('lombo'),
  ('copa lombo'),
  ('bisteca'),
  ('paleta'),
  -- aves
  ('frango'),
  ('peito de frango'),
  ('coxa de frango'),
  ('sobrecoxa'),
  ('asa de frango'),
  ('frango desfiado'),
  ('galinha'),
  ('peru'),
  ('peito de peru'),
  ('chester'),
  ('pato'),
  -- peixe e frutos do mar
  ('peixe'),
  ('filé de peixe'),
  ('salmão'),
  ('atum'),
  ('tilápia'),
  ('sardinha'),
  ('bacalhau'),
  ('merluza'),
  ('pescada'),
  ('cavala'),
  ('serra'),
  ('camarão'),
  ('lagosta'),
  ('caranguejo'),
  ('siri'),
  ('polvo'),
  ('lula'),
  ('sururu'),
  ('marisco'),
  -- embutidos e gorduras
  ('bacon'),
  ('presunto'),
  ('salame'),
  ('mortadela'),
  ('linguiça'),
  ('calabresa'),
  ('salsicha'),
  ('paio'),
  ('pepperoni'),
  ('chouriço'),
  ('toucinho'),
  ('banha'),
  -- vísceras
  ('fígado'),
  ('coração'),
  ('moela'),
  ('bucho'),
  ('dobradinha'),
  ('rim'),
  ('língua'),
  -- caldos
  ('caldo de carne'),
  ('caldo de galinha');

-- Semente, como `tags`: ninguém a lê pelo cliente, só o trigger (que é `security definer`).
-- RLS ligado e nenhuma policy é o que `tests/rls.test.ts` exige de toda tabela de `public`.
alter table nome_restrito enable row level security;
