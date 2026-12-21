-- Schema da spec 7.11.
create extension if not exists unaccent with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create type recipe_status as enum ('pending', 'processing', 'complete', 'incomplete', 'failed');
create type provenance as enum ('auto', 'manual');
create type tag_kind as enum ('meal', 'style');
create type queue_status as enum ('pending', 'processing', 'done', 'failed');

create table recipes (
  id uuid primary key default gen_random_uuid(),
  source_url text not null unique,
  source_platform text,
  title text not null,
  servings int,
  instructions text,
  status recipe_status not null default 'pending',
  raw_transcript text,
  caption text,
  created_at timestamptz not null default now()
);

create table ingredients (
  id uuid primary key default gen_random_uuid(),
  canonical_name text not null unique
);

create table ingredient_aliases (
  id uuid primary key default gen_random_uuid(),
  ingredient_id uuid not null references ingredients(id) on delete cascade,
  alias text not null unique
);

create table recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  ingredient_id uuid not null references ingredients(id) on delete cascade,
  raw_text text,
  quantity numeric,
  unit text,
  optional boolean not null default false,
  indispensable_form boolean not null default false,
  source provenance not null default 'auto',
  unique (recipe_id, ingredient_id)
);

create table pantry (
  ingredient_id uuid primary key references ingredients(id) on delete cascade,
  quantity numeric,
  unit text,
  updated_at timestamptz not null default now()
);

create table assumed_basics (
  ingredient_id uuid primary key references ingredients(id) on delete cascade
);

create table no_list (
  ingredient_id uuid primary key references ingredients(id) on delete cascade
);

create table tags (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kind tag_kind not null
);

create table recipe_tags (
  recipe_id uuid not null references recipes(id) on delete cascade,
  tag_id uuid not null references tags(id) on delete cascade,
  source provenance not null default 'auto',
  primary key (recipe_id, tag_id)
);

create table import_queue (
  id uuid primary key default gen_random_uuid(),
  url text not null,
  source text,
  status queue_status not null default 'pending',
  attempts int not null default 0,
  error text,
  created_at timestamptz not null default now()
);

create index recipe_ingredients_ingredient_idx on recipe_ingredients (ingredient_id);
create index recipe_tags_tag_idx on recipe_tags (tag_id);

-- Seed: 9 básicos presumidos.
insert into ingredients (canonical_name) values
  ('sal'), ('pimenta-do-reino'), ('orégano'), ('azeite'), ('óleo'),
  ('vinagre'), ('açúcar'), ('alho'), ('cebola');

insert into assumed_basics (ingredient_id)
  select id from ingredients;

-- Seed: etiquetas da spec 2.
insert into tags (name, kind) values
  ('café da manhã', 'meal'), ('almoço', 'meal'), ('janta', 'meal'), ('lanche', 'meal'),
  ('saudável', 'style'), ('rápida', 'style'), ('comfort', 'style');
