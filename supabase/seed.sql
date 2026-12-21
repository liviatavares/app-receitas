-- Allowlist de desenvolvimento local. Troque pelo seu e-mail (minúsculas).
-- Em produção isto NÃO roda: veja "Quem pode entrar" no README.
insert into app_allowlist (email) values ('voce@exemplo.com') on conflict do nothing;
