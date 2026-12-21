-- Garantia contra link duplicado na fila (duplo clique, segunda colagem durante a primeira).
alter table import_queue add constraint import_queue_url_key unique (url);
