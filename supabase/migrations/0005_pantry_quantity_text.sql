-- Quantidade na despensa é anotação em texto livre ("2 un", "meio pacote") e não
-- entra no matching (spec 7.6). Uma coluna de texto é a forma honesta; `unit` some.
-- recipe_ingredients.quantity/unit continuam numérico + unidade (valores estruturados).
alter table pantry drop column unit;
alter table pantry alter column quantity type text using quantity::text;
