# SECURITY-AUDIT-PASS04-05

Scope: the new attack surface added by migration 0003, the `community-media` Edge Function and the new pages. Pass 02 protections (RLS forced, explicit grants, Turnstile tickets, locks, audit log, invite hashing, auth redirect hardening) are kept; CSP, RLS and Turnstile were **not weakened** (one CSP addition below).

**What was actually tested:** a real PostgreSQL 16 with the real migrations and roles `anon`/`authenticated`/`service_role` (84 DB tests); the Edge Function handlers run in Node with real PNG/JPEG codecs; browser suites run Chromium against a local stand-in for PostgREST. **Simulated:** Supabase Auth, Cloudflare Turnstile, Umami, Storage, Google OAuth. **Not tested:** real Supabase (hosted), real Cloudflare, Safari/iOS, production.

## New surfaces and controls
| Surface | Risk | Control | Evidence |
|---|---|---|---|
| Directory search (dynamic SQL) | SQL injection | bind parameters only; three fixed ORDER BY strings; input normalised and length-capped | `pass04.test.ts` (search/filters/typo, hostile input) |
| Private links | leak via list/card/meta/analytics | never in public JSON; only `hiddenLinks` count; `community_cards` and search never return them; analytics path anonymised | DB tests + `e2e.py`/`e2e_security.py` |
| Claims | self-approval, race, evidence leak | staff-only decision, row locks (concurrent approvals → one owner), evidence returned only to reviewers and the claimant's own record | `pass04.test.ts` claims incl. concurrency/privacy |
| Listed communities | fake verification | `LISTED_NOT_VERIFIABLE` | tests |
| Corrections / removal | spam | Turnstile ticket per action (`claim`, `request`, `artist` added), per-user rate limits | tests, `turnstile.test.ts` |
| Artist requests | spam / junk catalogue | moderated; nothing is written to `fandom.artists` until a staff decision | tests |
| Favorites | cross-user leakage, silent import | RLS forced + RPC scoped to `auth.uid()`; import is an explicit call; visitors' list stays in the browser | tests, `e2e.py` |
| Images | SVG/script upload, EXIF/GPS leak, decompression bomb, oversized | PNG/JPEG magic bytes only; header dimensions checked before decode; ≤ 2 MB, ≤ 12 MP; resize + re-encode strips metadata; random object path; staff-only commit; private bucket; serving requires published+public | `tests/unit/communityMedia.test.ts` (10 tests, real codecs) |
| Image serving | enumeration of unpublished communities | uniform 404; `nosniff`; sandbox CSP; 300 s cache | unit tests |
| Duplicate detection | wrongful auto-merge | suggestion only; never merges | tests |
| Moderator actions | self-review | `SELF_REVIEW` (managed groups) | tests |
| Rollback | data loss | refuses while new data exists unless an explicit confirmation setting is set | migration test 8 |

## Changes to security headers
`vercel.json` `img-src` now also allows `https://*.supabase.co` (community images are served by the Edge Function on the project domain). This is a deliberate, narrow widening; if images are later proxied through the app's own domain it can be removed. No other CSP directive changed.

## Residual risks (not fixed — decide before launch)
1. Removed members are not banned and can re-request.
2. Event URLs accept any `https` host.
3. Slug lookups are an existence oracle for unpublished slugs (404 is uniform, but creation reveals taken slugs).
4. An invitation link opened in a different browser than the email's is lost.
5. Audit-log retention is documented but **no schedule is configured**.
6. The user must add the four origins to Supabase → Authentication → URL Configuration → Redirect URLs. This could not be verified from here; the Site URL and Google credentials were not changed.
7. Images are served via an Edge Function: privacy-correct, but each view is an invocation (cost/latency).
8. Prerender/OG/sitemap pending (SEO, not security).
9. Facets and country counts are O(N) (~130–180 ms at 50k synthetic).
10. Text search worst case ≈ 0.5 s at 50k synthetic rows.
11. The Edge Function was tested in Node, not on the Deno runtime; deploy to a preview first.
