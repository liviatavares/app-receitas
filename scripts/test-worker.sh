#!/usr/bin/env bash
# A bateria do worker, contra o STACK DE TESTE — nunca contra o banco de uso.
#
# `worker/config.py` lê `.env.worker` e deixa o ambiente sobrepor. `.env.worker` aponta para o banco
# de uso (é com ele que o worker trabalha de verdade), então quem roda a bateria precisa trocar as
# duas variáveis. Sem esta troca, `conftest.reset()` apaga as receitas dela antes e depois de CADA
# teste: aconteceu em 30/12/2026, com 58 receitas, 40 itens de despensa e 48 pares.
#
# A recusa de `worker/tests/porta.py` é a rede embaixo disto: se as variáveis não chegarem, ou
# chegarem apontando para 54321, a bateria se recusa a rodar em vez de limpar o banco.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ ! -f .env.test ]; then
  echo "Falta .env.test. Rode: npm run db:test && npm run test:env" >&2
  exit 1
fi

# Só as duas variáveis que importam, lidas do .env.test (que `npm run test:env` gera apontando
# para o stack de teste).
SUPABASE_URL="$(grep -E '^SUPABASE_URL=' .env.test | cut -d= -f2-)"
SUPABASE_SERVICE_ROLE_KEY="$(grep -E '^SUPABASE_SERVICE_ROLE_KEY=' .env.test | cut -d= -f2-)"
export SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY

cd worker
exec python -m pytest "$@"
