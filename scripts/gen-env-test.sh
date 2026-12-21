#!/usr/bin/env bash
# Gera .env.test a partir do stack local do Supabase (`npx supabase start` antes).
set -euo pipefail
cd "$(dirname "$0")/.."
status="$(npx supabase status -o env 2>/dev/null)"
get() { printf '%s\n' "$status" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p"; }
cat > .env.test <<ENV
SUPABASE_URL=$(get API_URL)
SUPABASE_ANON_KEY=$(get ANON_KEY)
SUPABASE_SERVICE_ROLE_KEY=$(get SERVICE_ROLE_KEY)
MAILPIT_URL=$(get MAILPIT_URL)
ENV
echo ".env.test escrito."
