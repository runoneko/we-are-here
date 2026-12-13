#!/usr/bin/env bash
# Starts everything the browser tests need (TEST ONLY): scratch DB with both migrations, seed, gateway, static server under the real CSP. Stops with: kill $(cat /tmp/wah_e2e.pids)
set -e
cd "$(dirname "$0")/.."
export WAH_PG=${WAH_PG:-postgres://postgres@localhost:5499/postgres?host=/tmp} DATABASE_URL=postgres://postgres@localhost:5499/wah_e2e?host=/tmp
npx tsx tests/db/setup.ts wah_e2e >/dev/null
npx tsx tests/seed.ts
VITE_SUPABASE_URL=http://127.0.0.1:54398 VITE_SUPABASE_ANON_KEY=anon-test-key VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA \
VITE_UMAMI_SRC=https://cloud.umami.is/script.js VITE_UMAMI_WEBSITE_ID=00000000-0000-4000-8000-000000000000 VITE_GOOGLE_SIGNIN=on VITE_E2E_HOOKS=1 npm run build >/dev/null
: > /tmp/wah_e2e.pids
(npx tsx tests/gateway.ts > /tmp/gateway.log 2>&1 & echo $! >> /tmp/wah_e2e.pids)
(npx tsx tests/serve.ts > /tmp/serve.log 2>&1 & echo $! >> /tmp/wah_e2e.pids)
sleep 3; curl -s -o /dev/null -w "static %{http_code}\n" http://127.0.0.1:4300/
