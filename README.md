# We Are Here · Find your people.

`wearehe.re` · ONEKO OÜ · Foundation & MVP

A multi-artist map of fan communities. Fans find the WhatsApp, Telegram, Facebook or Discord groups that already exist in their country and city; communities get a safe way to welcome new members. Backstreet Boys is the first fandom; artists come from the database, not the code.

**Status:** working MVP, tested end to end against a local Postgres with the real migration. **Not deployed.** The migration has **not** been run on any Supabase project.

---

## 1. Quick start (local)

```bash
npm install
cp .env.example .env.local          # VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (public values only)
npm run dev
```

Checks:

```bash
npm run typecheck                    # TypeScript, strict
npm test                             # unit tests (routes, countries, link rules)
npm run test:db                      # permission matrix against Postgres (DATABASE_URL)
npm run build                        # production build
```

Local end-to-end without Supabase: apply the migration to a local Postgres that has an `auth` stub (`auth.users`, `auth.uid()`), run `npx tsx tests/seed.ts` (synthetic data), `npm run gateway` (test-only PostgREST stand-in on :54398) and build with `VITE_SUPABASE_URL=http://127.0.0.1:54398`.

---

## 2. Architecture decisions

| Decision | Why |
|---|---|
| **Independent app**, own repo, own Vercel project | Deployed and rolled back without touching Millennium Lights. |
| **Same Supabase project, own `community` schema** (as requested) | Shares `auth.users`, so one account can work across ONEKO apps later. Run it in a **branch** first. |
| **Shared `fandom.artists`** catalogue, in its own schema | I Was There stores the artist as free text today. A neutral table both apps can reference avoids a second artist list. Nothing in `concert.*` was changed. |
| **Separate `community.profiles`** (not `concert.profiles`) | Different rules: We Are Here requires 18+ and shows names only to community admins. A shared `fandom.profiles` can replace both later; the key is the same (`auth.users.id`). |
| **Functions only, no table access** (same pattern as I Was There) | Every table has RLS forced on, no policies and no grants. Clients can only call `public.community_*` SECURITY DEFINER functions, and each function checks identity, role and state. Defence in depth: even a leaked anon key cannot read a table. |
| **Globe = country outlines only** (MapLibre globe + Natural Earth 1:110m, bundled) | No tiles, no map service, no per-load cost; 38 kB gzipped; works offline; no per-community markers, by design. |
| **Session not shared across domains** | Own storage key (`wah_session`). Shared sign-in needs a dedicated auth domain or a token hand-off: future work. |
| **Pages open as panels over the globe** | The globe stays mounted: navigating never reloads it. Direct links, Back and Forward work through `history`. |
| **18+ only** (product decision) | Private group links put strangers in contact. Self-declared at profile creation and enforced by the database before creating, joining or reporting. |
| **Verification only by Oneko** | `community.platform_admins`, filled by hand in the SQL editor. No function can add a platform admin; community roles can never verify or publish. |
| **New communities start in review** | Spam and abuse prevention: invisible to the public until Oneko publishes them. |

## 3. Reused from Millennium Lights

Copied (the apps stay independent):

- **Country centres and timezone country guess:** `src/countries.ts`, from `src/lib/countries.ts`.
- **Country outline source:** world-atlas 110m, the same one Millennium Lights uses in `lib/world.ts`, now built into a file with ISO codes by `scripts/build-countries.ts`.
- **Map engine choice:** MapLibre globe.
- **Supabase client pattern:** PKCE, own storage key, RPC with error codes mapped to friendly messages.
- **Data access model:** the security-definer function pattern, with no table access.
- **Umami:** cookieless, no personal data in events.
- **Toolbar geometry:** 40 px icons, 10 px from the edges, 2 px gap, 1.6 px strokes.
- **Interaction patterns:** foldable sections with an arrow, and the active-icon underline.

**Not reused:** `WorldMap.tsx` (too tied to individual lights), the report Edge Function, and Turnstile (see section 10).

## 4. New components

| File | Purpose |
|---|---|
| `components/Globe.tsx` | Country choropleth on the globe; hover and tooltip on desktop, tap on phones, camera flights; respects reduced motion. |
| `components/Shell.tsx` | Header, Panel (right side on desktop, bottom sheet on phones), accessible country search (combobox), About. |
| `components/Directory.tsx` | Country panel: count, artist, city and platform filters, cards, register button. |
| `components/CommunityView.tsx` | Community page, the four membership modes, invitation acceptance, leave and withdraw, report. |
| `components/Forms.tsx` | Register a community, links editor (same allow-list as the database), mode picker. |
| `components/Admin.tsx` | Community admin (requests, members and roles, transfer, settings, links, invitations, events, reports, archive) and the Oneko review queue. |
| `components/Mine.tsx`, `ProfilePage.tsx`, `Account.tsx` | My communities, profile and settings (independent), sign-in (email link or Google), the profile + 18+ gate. |

## 5. Routes

`/` · `/:artist` · `/:artist/:country` (for example `/backstreet-boys/spain`) · `/?country=spain` (all artists) · `/community/:slug` (invitations arrive as `#invite=TOKEN`; the app removes the token from the address bar at once) · `/privacy` · `/terms` · `/new` · `/my-communities` · `/profile` (= `/settings`) · `/admin/community/:id` · `/admin/review`.

Reserved first segments (also refused by the database as slugs): `community, communities, my-communities, profile, settings, admin, new, register, search, about, privacy, terms, api, auth, login, logout, signin, signup, help, support, assets, static, www, app, artists, artist, country, countries`. A community slug can also never equal an artist slug.

## 6. Database (`supabase/migrations/20261212_0001_fandom_community.sql`)

**Tables:**

- `fandom.artists`
- `community.platform_admins`
- `community.profiles`
- `community.groups`
- `community.members`: one owner per group, enforced by a partial unique index.
- `community.join_requests`: one pending request per person and group, enforced by a partial unique index.
- `community.invites`: only a SHA-256 hash of the token is stored.
- `community.links`: https only, plus a per-platform host allow-list.
- `community.events`
- `community.reports`: one open report per person and group.
- `community.audit_log`

All have foreign keys, `on delete cascade` from `auth.users` for personal rows, check constraints and indexes for the directory and pending queues.

**Rollback:** `supabase/rollback/20261212_0001_rollback.sql`. It deletes all We Are Here data; use it in branches only. Tested: apply → rollback → re-apply.

### Permission matrix (enforced inside every function)

| Action | Visitor | Signed in, no profile | Member | Moderator | Admin | Owner | Oneko |
|---|---|---|---|---|---|---|---|
| Globe counts, directory, public community page | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| See private links | – | – | ✓ | ✓ | ✓ | ✓ | – (unless member) |
| Create a community, join, report | – | – (profile + 18+ first) | ✓ | ✓ | ✓ | ✓ | ✓ |
| See requests and members; approve or decline | – | – | – | ✓ | ✓ | ✓ | – |
| Remove a member | – | – | – | lower ranks | lower ranks | lower ranks | – |
| Settings, links, events, invitations | – | – | – | – | ✓ | ✓ | – |
| Change roles | – | – | – | – | up to moderator | up to admin | – |
| Transfer ownership, archive | – | – | – | – | – | ✓ | – |
| Publish, suspend, verify, handle reports | – | – | – | – | – | – | ✓ |

**Other rules:**

- Nobody manages an equal or a superior, and nobody changes their own role.
- Ownership moves only by transfer.
- The owner cannot leave without transferring.
- Anonymous Supabase sessions (`is_anonymous`) are refused.

### Functions

**Public:**

- `community_artists`
- `community_country_counts`
- `community_directory`
- `community_get`

**Account:**

- `community_profile`
- `community_profile_save`
- `community_delete_me`
- `community_create`
- `community_join`
- `community_withdraw`
- `community_leave`
- `community_mine`
- `community_report`

**Admin:**

- `community_admin`
- `community_decide`
- `community_set_role`
- `community_remove_member`
- `community_transfer`
- `community_update`
- `community_set_links`
- `community_event_add`
- `community_event_remove`
- `community_invite_create`
- `community_invite_revoke`
- `community_archive`

**Oneko:**

- `community_review_queue`
- `community_review`

## 7. Security and privacy

- **No direct table access** for anon or authenticated users; RLS is forced on as a backstop.
- **Private links:** never in the directory or the public page response, so they never reach a visitor's browser. Visitors see only a count. Platform filters do not reveal URLs.
- **Malicious URLs:** https only, with no credentials, IP literals or ports. WhatsApp, Telegram, Facebook, Discord, Instagram and X links must use their official hosts. Links open with `rel="noopener noreferrer nofollow ugc"`.
- **Spam:**
  - at most 3 communities in review and 5 created per person per day;
  - at most 20 open join requests per person;
  - a 7-day cool-down after a rejection;
  - 10 reports per day;
  - 20 active invitations and 30 upcoming events per community;
  - every new community is reviewed.
- **Personal data minimisation:**
  - no email or location is stored or returned by the schema, and no function reads emails (checked by a test);
  - member lists only appear in the admin panel, as display names;
  - the audit log keeps bare ids only.
- **Invitations:** 48 hex characters of randomness, stored hashed, with expiry, a use limit and revocation, checked per community.
- **Account deletion:** `community_delete_me` leaves every group and passes ownership to the highest-ranked remaining member, or archives the group if nobody is left. Deleting the `auth.users` row cascades over everything personal.
- **Cross-community isolation:** the role is always looked up for that exact group (tested).

## 8. Tests

Pass 02 results are in `docs/test-results-pass02.txt` (written by `tests/run_all.sh`). Summary:

| Suite | Command | What it is |
|---|---|---|
| Unit | `npm test` | 3 tests. |
| Database | `npm run test:db` | **62 tests** on real Postgres 16 with both migrations: permissions (15), pass-02 regressions (17), concurrency (8), Turnstile (15, real handler + simulated Cloudflare/Auth), migration upgrade / rollback / uninstall (7). Needs `WAH_PG` (default `postgres://postgres@localhost:5499/postgres?host=/tmp`). |
| Evidence | `npm run db:evidence` | The pass-02 tests against 0001 only: they fail where the findings are real (`docs/audit-evidence-base.txt`). |
| Browser | `tests/e2e_env.sh`, then `python3 tests/e2e.py`, `e2e_globe.py`, `e2e_security.py`, `a11y.py` | Chromium under the real CSP; 39 + globe + 44 checks, axe-core WCAG 2.2 A/AA. |

Simulated, not real: Supabase Auth and PostgREST (`tests/gateway.ts`), Cloudflare, Umami. **Supabase Auth itself was not tested.** Not tested: Safari/WebKit, the Deno Edge runtime, real Cloudflare. Details: `SECURITY-AUDIT.md`.

## Themes
See `docs/THEMES.md` (registry, adding collections, accessibility). Screenshots of the five themes: `docs/screenshots/themes/`.

## Security hardening (Pass 02)
- Read `SECURITY-AUDIT.md` (findings, fixes, residual risks), `CHANGELOG.md` and `PREVIEW-DEPLOYMENT.md`.
- Apply `20261212_0001` then `20261213_0002` (incremental; never edit 0001). Rollbacks live in `supabase/rollback/`; the old 0001 rollback is retired because it dropped the shared `fandom` schema.
- Turnstile: Edge Function `supabase/functions/turnstile`; env vars in `.env.example`. Set `community.settings` `captcha_required` to `false` only for local work.
- Legal drafts: `src/legal/content.ts` is the single source for `/privacy`, `/terms` and `docs/legal/*.md` (`npm run legal`). They contain `[bracketed]` items ONEKO OÜ must complete; they are drafts, not legal advice.

## Pass 04–05 (directory, visual identity, discovery)
Read in this order: `CHANGELOG.md` → `DIRECTORY-ARCHITECTURE.md` → `DESIGN-SYSTEM.md` → `VISUAL-AUDIT.md` → `SECURITY-AUDIT-PASS04-05.md` → `PERFORMANCE-REPORT.md` → `PREVIEW-DEPLOYMENT.md` (section "Pass 04–05 additions"). Test evidence: `docs/test-results-pass04-05.txt` (unit 34/34, DB 84/84, geometry 215/215, auth redirect 50/50, themes 42/42, axe 100 page×theme runs with 0 violations, security suite 0 failures). Routes: `/communities`, `/communities/:slug`, `/artists/:slug`, `/countries/:code`, `/meetups`, `/my-space`.
Migrations to apply after 0002: `20261214_0003a_platforms.sql`, then `20261214_0003_directory.sql`. Rollback: `supabase/rollback/20261214_0003_rollback.sql` (regenerate with `npx tsx scripts/build-rollback-0003.ts` after any edit of 0003). Edge Function: `supabase/functions/community-media`.
Performance data: `npx tsx scripts/perf-directory.ts` (synthetic datasets only).

## 9. Deployment

See `PREVIEW-DEPLOYMENT.md` for the full pass-02 sequence (both migrations, Turnstile keys, Edge Function, CSP check). Short version:

1. **Supabase branch** (Pro): create a branch of the ONEKO project and run both migrations in its SQL editor. Add yourself: `insert into community.platform_admins (user_id) values ('<your auth user id>');`. Optionally add more artists in `fandom.artists`.
2. **Auth:** add `https://wearehe.re/**` and the Vercel preview URL to **Auth → URL configuration → Redirect URLs**. Email links and Google use the existing providers.
3. **Vercel:** create a new project from this repo with framework Vite, build command `npm run build` and output `dist`. Set the env vars below for Preview only. Test with a test account.
4. **Production:** when approved, run the migration on the main project (it creates new objects only and touches nothing existing), set the Production env vars and add the `wearehe.re` domain.

**Rollback:** in Vercel, Promote the previous deployment. Database: `supabase/rollback/20261213_0002_rollback.sql` (keeps data) or `we-are-here-uninstall.sql` (guarded; never touches `fandom.artists`).

### Environment variables (all public; they ship in the browser)

| Name | Required | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | yes | Project or branch URL. |
| `VITE_SUPABASE_ANON_KEY` | yes | Anon key only; never a service-role key. |
| `VITE_UMAMI_SRC`, `VITE_UMAMI_WEBSITE_ID` | no | Same Umami setup as Millennium Lights; a separate website id is recommended. |
| `VITE_TURNSTILE_SITE_KEY` | yes while Turnstile is on | Public site key. The secret lives only in the Edge Function. |
| `VITE_GOOGLE_SIGNIN` | no | `off` hides the Google button. |

## 10. Known limitations and next steps

- **Logos:** monograms only. No image upload yet: it needs a moderated storage bucket.
- **Notifications:** admins see pending requests in the app (with a count in My communities). There are no email notifications.
- **Shared sign-in across ONEKO domains:** not implemented; it needs an auth domain decision.
- **Directory search:** works by country and city only; there is no free-text search across communities.
- **Moderation:** no moderation of display names (they are visible only to community admins).
- **Translations:** English UI only; country and language names follow the browser's language data.
- **Bundle:** main bundle 150 kB gzipped (React + supabase-js) and a lazy globe chunk of 284 kB gzipped (MapLibre). Splitting the admin screens into lazy chunks is a possible optimisation.
- **Legal pages:** `/privacy` and `/terms` are drafts with bracketed gaps for ONEKO OÜ (see `docs/legal/`).
- **Residual risks:** listed in `SECURITY-AUDIT.md` (no bans, event URL hosts, slug oracle, audit-log retention not scheduled).
