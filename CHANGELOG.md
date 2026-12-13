# Changelog

## Theme Engine & Artist Collections (2026-12-13) — on top of Pass 02
No database, RPC, auth, CSP or Turnstile changes. Nothing deployed.
- Semantic colour tokens + theme registry (`src/theme/`), generated static CSS (`npm run themes`), early `theme-init.js` (no flash, CSP-safe).
- Default **We Are Here Original** (unchanged look) and the **Backstreet Boys** collection: Millennium, Black & Blue, Backstreet’s Back, Debut (palettes only).
- Palette button in the header (same 40 px size/spacing); grouped picker with 5 swatches, selected check, instant apply, restore-original, keyboard support. Works for visitors and signed-in users; stored in this browser only.
- Globe fully themed (background, outlines, empty/density scale, hover, selected, tooltip) and repainted in place; selected country also marked by a double outline (colour-blind safe); small density legend.
- All hard-coded colours removed from the stylesheet; tests enforce it.
- Tests: `tests/unit/theme.test.ts` (10 unit tests with the existing 3), `scripts/check-contrast.ts` (34 WCAG pairs × 5 themes), `tests/e2e_themes.py`, axe over 13 pages × 5 themes. See `docs/THEMES.md`.

## Pass 02 · Production hardening and security audit (2026-12-13)
No new features. Nothing was deployed and no migration was run on any real project. The original migration `20261212_0001` is untouched.

### Database (`supabase/migrations/20261213_0002_hardening.sql`, incremental)
- **F-01** Explicit EXECUTE grants per function. On Supabase the default privileges gave `anon` direct EXECUTE on all 27 functions; now `anon` can run only the 4 public reads and `community_config`.
- **F-03** Per-user and per-community locks: rate limits (join requests, communities in review, reports, events) can no longer be exceeded by parallel calls; parallel creation of the same slug returns `SLUG_TAKEN`.
- **F-05** Cloudflare Turnstile enforced in the database: `community_create`, `community_join` (open and request modes) and `community_report` need a one-time, per-user, per-action ticket. Old signatures removed.
- **F-06** Editing the name, description, rules, city or links of a verified community removes the badge and queues it for re-review.
- **F-07** Bidirectional, zero-width and control characters refused in all names, cities, labels and event titles.
- **F-08** Moderators receive opaque member references, never auth user ids.
- **F-09** An owner who deletes their data hands the community to an admin/moderator only; otherwise it is archived (a plain member can no longer inherit it).
- **F-10** Deleting a row in `auth.users` hands communities over through a trigger that can never block the deletion; ownerless communities show in the review queue.
- **F-11** "Delete my data" now also removes join requests (with their free text), report authorship and creator references.
- **F-12** Suspended or archived communities are frozen for their administrators and serve no links to non-staff.
- **F-13** Anonymous callers are rejected before any lookup in `decide`, `event_remove`, `invite_revoke`.
- **F-15** The audit log keeps field names, not client payloads.
- **F-16** The review queue shows staff the links they must check.

### Rollback
- `supabase/rollback/20261213_0002_rollback.sql` restores the 0001 structure and keeps all data.
- `supabase/rollback/we-are-here-uninstall.sql` removes We Are Here with guards (refuses if data exists unless explicitly confirmed; never drops `fandom.artists` or other apps' objects; no CASCADE).
- The old `20261212_0001_rollback.sql` (which dropped schema `fandom`) is replaced by a stub that refuses to run.

### Edge Function
- `supabase/functions/turnstile`: verifies the session, calls Cloudflare siteverify server-side (action and optional hostname checks; fails closed), and asks the database for a ticket with the service role.

### Frontend
- `src/boot.ts` removes invitation tokens and auth callbacks (`code`, `error`, `access_token`) from the address bar before anything else runs; invitations use the fragment `#invite=` and wait in `localStorage` for one hour, for one community, and still work for signed-out visitors.
- Auth code is exchanged explicitly (`detectSessionInUrl: false`); the sign-in redirect carries only the path.
- Umami: automatic tracking off, search/fragment excluded, manual page views with `/community/:slug` and `/admin/community/:id` placeholders.
- Session isolation: the profile is bound to its user id and the overlay is keyed by account, so switching or signing out leaves nothing of the previous user.
- Turnstile widget (`useCaptcha`) on create, join and report; clear messages when the check is unavailable.
- 15 s request timeouts, human error messages, retry buttons; no raw database or network text is shown.
- `safeHref` second lock for external links; admin screens use member references and show suspended / verification-removed states.
- `/privacy` and `/terms` (drafts for ONEKO OÜ), `vercel.json` CSP, HSTS and COOP.

### Tests
- DB: 15 → 62 (permissions, pass-02 regressions, concurrency, Turnstile, migration upgrade/rollback/uninstall).
- Browser: new `e2e_security.py` (44 checks), `a11y.py` (axe-core), updated functional e2e.
- `docs/audit-evidence-base.txt`: the same regression tests run against 0001 only, proving the findings were real.
