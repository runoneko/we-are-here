# We Are Here · Security audit, Pass 02

Date: 2026-12-13 · Scope: migration `0001`, the 27 SECURITY DEFINER functions, the frontend, auth callbacks, analytics, anti-bot.
Method: read every function; wrote regression tests first and ran them **against 0001 only** (`docs/audit-evidence-base.txt`: 5 real failures there, the rest of the findings are hardening); fixed in migration `0002`; re-ran everything.
Not touched: Millennium Lights, `concert.*`, production, `fandom.artists`.

## Findings

| ID | Sev. | Finding (in 0001) | Fix | Test |
|---|---|---|---|---|
| F-01 | Medium | Supabase's default privileges gave `anon`/`authenticated` direct EXECUTE on every public function; `revoke … from public` does not remove them. `anon` could execute all 27 (they rejected it internally; defense in depth was missing). | Explicit revoke/grant lists per function. | pass02 #1 (failed on 0001) |
| F-03 | Medium | Rate limits raced: 30 parallel join requests → 25 stored (limit 20); 10 parallel creations → 10 (limit 3); reports 20 (limit 10); events 38 (limit 30); same slug → raw unique-key error. Invite `max_uses` was already safe. | Per-user advisory lock, then per-community row lock (fixed order). | concurrency ×5 (failed on 0001) |
| F-05 | Medium | No anti-bot on create / join / report. | Turnstile: Edge Function + one-time tickets enforced **in the database** (see below). | turnstile.test (15) |
| F-06 | Medium | A verified community could change name/description/rules/city/links and keep the "Verified" badge (scam vector). | Badge removed, `verification_lapsed_at` set, shown in review queue. | pass02 |
| F-07 | Low | Bidi / zero-width / control characters accepted in names (spoofing). | `community.clean()` + check constraints. ZWJ/ZWNJ and LRM/RLM stay allowed for Persian, Indic scripts and emoji. | pass02 (failed on 0001) |
| F-08 | Medium | Moderators received auth user ids of members. | Opaque `members.ref`; functions take `p_member`. | pass02 |
| F-09 | **High** | An owner deleting their data could hand the community to a plain member (an attacker joins an open group, waits). | Only admin/moderator inherit, else archived. | pass02 (failed on 0001) |
| F-10 | Medium | Deleting an `auth.users` row left ownerless communities. | BEFORE DELETE trigger → `handover`, wrapped so it can never block deletion; `ownerless` list in review queue. A race (transfer ‖ delete → 0 owners) found by the tests was fixed. | pass02, concurrency |
| F-11 | Medium | "Delete my data" left join requests (free text), report authorship and creator references. | Removed or nulled. | pass02 (failed on 0001) |
| F-12 | Low | Suspended/archived communities could still be edited and served links. | Frozen (`SUSPENDED`/`ARCHIVED`); no links for non-staff. | pass02 |
| F-13 | Low | `community_decide` answered NOT_FOUND before authenticating. | `need_user()` first. | pass02 (failed on 0001) |
| F-14 | — | Invites: expired, revoked, exhausted, wrong community and guessed tokens are refused. No issue. | — | pass02 (passes on both) |
| F-15 | Low | Audit log stored raw client JSON. | Field names only, size-checked. | pass02 |
| F-16 | Info | Staff could not see links of a community under review. | Review queue shows them (needed to catch scams). Legal drafts say so. | pass02 |
| F-20 | Medium | Invitation tokens and auth codes in the URL reached Umami, history, Referer. | `boot.ts` scrubbing, `#invite=` fragment, manual sanitized analytics. | e2e_security |
| F-21 | Low | A profile or list of the previous account could briefly show after switching user. | Profile bound to user id; overlay keyed by account. | e2e_security |
| F-22 | Low | No CSP; raw errors shown; endless "Loading…" if Supabase is down; no retry. | CSP without `unsafe-inline`/`unsafe-eval`, timeouts, retry. | e2e_security |
| F-23 | Info | Pasting an invite link into an already open tab only changes the fragment. | `hashchange` handler. | e2e |

## Turnstile design
1. Browser gets a widget token (site key public).
2. `POST /functions/v1/turnstile {token, action}` with the user's session. The function checks the session with Supabase Auth (guest sessions refused), calls Cloudflare **siteverify** with the secret (checks `success`, `action`, optional hostname; fails closed with 503 on outage) and calls `community_captcha_issue` with the service role.
3. The database stores only hashes: the Cloudflare token hash is unique (a token can be exchanged once even if Cloudflare accepts it twice), 20 tickets per user per 10 min, TTL 5 min. A ticket is 48 hex chars, single use, bound to user + action.
4. `community_create / join / report` consume the ticket. Calling the RPC directly with the anon key and a valid login but no ticket fails with `CAPTCHA_REQUIRED`. A rejected request (e.g. invalid slug) does not burn the ticket. Joining with a valid invite needs no ticket.
5. `community.settings.captcha_required` is true by default; a missing row or any value but the JSON `false` means required. For local testing set it to false.
No secret is in the frontend; the secret and service role exist only as Edge Function secrets.

## Residual risks (not fixed, decide before launch)
- Removed members can rejoin open communities (no bans yet).
- Event URLs accept any `https` host.
- `SLUG_TAKEN` is a slug oracle for unlisted communities (slugs of unlisted groups can be probed).
- An invitation is lost if the email link is opened in another browser/device (it lives in that browser's storage; PKCE sign-in also needs the same browser).
- Audit log keeps pseudonymous user uuids after "delete my data". `community.purge(interval, interval)` exists but is **not scheduled**: retention is ONEKO's decision.
- Staff who also belong to a reviewed community can review it (logged with `selfReview: true`, not blocked).
- Display names are not moderated; Turnstile and rate limits reduce but do not stop abuse.
- Legal pages are drafts with `[bracketed]` gaps (company data, contact, retention, governing law, legal bases): ONEKO must complete them. Nothing was invented.
- `npm audit` / dependency review was not part of this pass.
- axe reports one moderate best-practice item on the home page (`region`: the country tags on the globe sit outside a landmark).

## What was really tested vs simulated
| Area | Status |
|---|---|
| Migrations, functions, grants, RLS, triggers, concurrency, rollback, uninstall | **Real**: PostgreSQL 16 with a Supabase-like bootstrap (roles, default privileges, `auth.users`, `auth.uid()`). The bootstrap is an imitation of Supabase, not Supabase. |
| Turnstile Edge handler | **Real code**, run in Node; Cloudflare siteverify and Supabase Auth are **simulated**. The Deno runtime and real Cloudflare were **not** exercised. |
| Browser behaviour, CSP, URL scrubbing, analytics payloads, session switching, offline | **Real Chromium** with the real `vercel.json` headers; Umami and Turnstile scripts are stubs; the backend is `tests/gateway.ts` (a PostgREST stand-in). |
| **Supabase Auth** (email link, Google, PKCE exchange, `signOut`) | **Not tested**: only the local gateway was used. |
| Real Cloudflare Turnstile, real Umami, real Vercel headers | Not tested. |
| Safari / WebKit / iOS | Not tested. |
| Trigger on the real `auth.users`, real Edge Function deploy | Not tested. |
See `docs/test-results-pass02.txt` for the output of every suite.
