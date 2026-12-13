# Changelog

## Pass 04–05 · Visual identity, global community directory & discovery (2026-12-13)
Nothing deployed, no migration run on any real project. `public.lights`, `concert.*`, `fandom.artists`, migrations 0001/0002 and the shared OAuth credentials are untouched. The globe and OAuth fixes of the hotfix commit are kept.
- **Identity & navigation.** Typographic wordmark, four areas (Explore · Communities · Meetups · My Space), editorial pages, no glassmorphism; all five themes on every new screen (no hard-coded colours). Ambient globe rotation (stops on interaction, honours reduced motion).
- **Directory** `/communities`: search (name, description, artist, accents, typo-tolerant), filters (country, city, language, platform, category, scope, access mode, verified, international, artist), sort, backend pagination, URL-synced filters, skeleton/empty/error states. Artist (`/artists/:slug`), country (`/countries/:code`) and meetups (`/meetups`) pages.
- **Classification.** 9 categories (one primary + secondaries), 4 scopes (international communities have no country and are not counted per country), 0–5 artists per community with a moderated "artist missing" request, 10 platforms with consistent icons, link purposes.
- **Listed vs managed.** ONEKO-listed communities (provenance, review date, never verified, no owner) and managed ones; "Claim this community" with private evidence and staff-only, concurrency-safe approval; correction/removal requests; ownership and verification stay independent.
- **Images.** Logo and banner via the `community-media` Edge Function into a private bucket: magic-byte check, dimension limits, re-encode (strips EXIF), no SVG, replace/delete with orphan cleanup, initials fallback, never served for unpublished or suspended communities.
- **My Space.** Overview, communities, saved, requests/claims, meetups, settings. Favorites are private; a visitor's device list is imported only after an explicit choice.
- **Moderation.** ONEKO panel extended: claims, correction/removal requests, artist requests, duplicate suggestions (never auto-merged), images, suspension; no self-review.
- **Database.** `20261214_0003a_platforms.sql`, `20261214_0003_directory.sql` (incremental, tested as a clean install and as an upgrade from 0002), generated rollback, updated uninstall script. 84 DB tests.
- **Performance.** Inlined visibility predicate and dynamic search: browse at 50k went 305 ms → 22 ms. See `PERFORMANCE-REPORT.md`. Bundle +10.3 % (map library unchanged).
- **Legal drafts** updated (claims, evidence, images, favourites, listings, meetups).
- **Known gaps:** prerender / per-page Open Graph / sitemap not implemented; Deno runtime and hosted Supabase not tested. See `SECURITY-AUDIT-PASS04-05.md`.
- **Changed URLs:** `/community/:slug` → `/communities/:slug` (old URL redirects); `/my-communities` → My Space.

## Hotfixes on the Pass 04–05 branch (2026-12-13)
No migrations. Nothing deployed.
- **Globe / antimeridian.** Russia and Fiji each contain a ring whose longitude jumps from +180° to −180°; the globe drew that jump the long way round (rings around the Arctic, a band across the globe). `src/geo.ts` now cuts those rings for the fill and builds the outlines (`borders`, `hover-glow`, `sel-casing`, `sel-line`) from a separate seam-free source. The data file is untouched. Details: `docs/GLOBE-GEOMETRY.md`.
- **Globe borders.** New theme token `border` (checked ≥1.6:1 against the empty-country fill and ≥1.5:1 against the globe background in all five themes); border width grows with zoom; hover now draws above the borders.
- **Globe centring.** With no panel open the globe is centred in the visible area between the header and the home hint (it used to be centred on the whole canvas and could sit behind the buttons); closing a panel restores it; rotating the phone recomputes it.
- **Sign-in redirect.** `src/authRedirect.ts`: Google and email links return to the domain the person signed in from (`https://wearehe.re` or `https://we-are-here-oneko.vercel.app`), same route, PKCE unchanged. Anything else (including localhost outside development) is refused with an explanation instead of being handed to Supabase, which would replace an unlisted address with the project's Site URL. See `PREVIEW-DEPLOYMENT.md` → "Sign-in redirects".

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
