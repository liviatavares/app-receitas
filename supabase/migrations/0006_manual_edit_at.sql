-- Sinal por receita de que uma pessoa já curou esta receita à mão. Remover uma
-- etiqueta ou um ingrediente apaga a linha e não deixa rastro; este carimbo é o
-- que avisa o worker (plano 2) de que ela não deve ser re-extraída por cima.
-- Contrato em docs/contrato-worker.md.
alter table recipes add column manual_edit_at timestamptz;
