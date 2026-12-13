#!/usr/bin/env bash
# Runs every suite and writes docs/test-results-pass02.txt (the file shipped with the delivery is the output of this script).
cd "$(dirname "$0")/.."; OUT=${OUT:-docs/test-results-pass04-05.txt}
{ echo "# Pass 04–05 test run · $(date -u +%F\ %T) UTC · $(node -v) · $(psql --version | head -1)"; echo
  echo "## typecheck"; npx tsc --noEmit && echo OK
  echo; echo "## npm run contrast"; npm run -s contrast 2>&1
  echo; echo "## npm test (unit)"; npm test 2>&1 | grep -E "^(ok|not ok)|^# (tests|pass|fail)"
  echo; echo "## npm run test:db  (REAL Postgres 16: both migrations, real roles anon/authenticated/service_role; Cloudflare+Auth SIMULATED in turnstile.test.ts)"; npm run test:db 2>&1 | grep -E "^\s*(ok|not ok)|^# (tests|pass|fail)"
  echo; echo "## browser suites (Chromium; static server applies vercel.json headers incl. CSP; Supabase = tests/gateway.ts stand-in, Cloudflare and Umami SIMULATED)"
  bash tests/e2e_env.sh >/dev/null 2>&1
  echo "### e2e.py (functional, desktop + 390px mobile)"; python3 tests/e2e.py 2>&1 | grep -v agent-proxy | grep -vE "^(- cloud|If a host|Allowed|Use the Read|On the)"
  echo "### e2e_globe.py"; python3 tests/e2e_globe.py 2>&1 | grep -v agent-proxy | grep -vE "^(- cloud|If a host|Allowed|Use the Read|On the)"
  echo "### e2e_globe_geometry.py (antimeridian)"; python3 tests/e2e_globe_geometry.py 2>&1 | grep -v agent-proxy | grep -vE "^(- cloud|If a host|Allowed|Use the Read|On the)"
  echo "### e2e_auth_redirect.py (OAuth return domain)"; python3 tests/e2e_auth_redirect.py 2>&1 | grep -v agent-proxy | grep -vE "^(- cloud|If a host|Allowed|Use the Read|On the)"
  kill $(cat /tmp/wah_e2e.pids) 2>/dev/null; bash tests/e2e_env.sh >/dev/null 2>&1   # fresh database: the suites above change data
  echo "### e2e_security.py (pass 02)"; python3 tests/e2e_security.py 2>&1
  kill $(cat /tmp/wah_e2e.pids) 2>/dev/null; bash tests/e2e_env.sh >/dev/null 2>&1
  echo "### e2e_themes.py (Theme Engine)"; python3 tests/e2e_themes.py 2>&1 | grep -v agent-proxy | grep -vE "^(- cloud|If a host|Allowed|Use the Read|On the)"
  echo "### a11y.py (axe-core WCAG 2.2 A/AA + best-practice, 20 pages x 5 themes)"; python3 tests/a11y.py 2>&1
  kill $(cat /tmp/wah_e2e.pids) 2>/dev/null
} > "$OUT" 2>&1; echo finished >> "$OUT"
