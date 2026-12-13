# DIRECTORY-ARCHITECTURE — Pass 04–05

What was built to turn We Are Here from "a globe with country panels" into a global community directory. Everything below is implemented in `supabase/migrations/20261214_0003_directory.sql` (+ `20261214_0003a_platforms.sql`), the `community-media` Edge Function and the React app. Migrations 0001/0002 are untouched; `public.lights`, `concert.*` and `fandom.artists` are never modified or dropped.

## Navigation and routes
Four areas: **Explore** (globe) · **Communities** (directory) · **Meetups** · **My Space**. The first three need no account.

| Route | What it is | Indexable |
|---|---|---|
| `/` , `/:artist`, `/:artist/:country` | Explore (existing URLs kept) | yes |
| `/communities` | directory (filters live in the URL) | yes |
| `/communities/:slug` | community page (`/community/:slug` redirects here) | only if published + public |
| `/artists/:slug`, `/countries/:code` | artist / country pages | yes |
| `/meetups` | global meetups | yes |
| `/my-space`, `/new`, `/admin/*`, `/profile`, `/my-communities` (→ My Space) | private | **noindex** |

Unlisted, private, pending, suspended, archived or unknown communities answer "not found" with `noindex`. Metadata/canonical are set client-side (`src/seo.ts`). **Not implemented (pending):** server-side prerender, per-page Open Graph images for crawlers that do not run JavaScript, and a sitemap. Social crawlers still see the default `index.html` card. This is documented as pending, not done.

## Data model (additions)
- `groups`: `scope` (local | regional | national | international), `region`, `category` + `categories[]` (fan_club, local_community, global_community, concert_community, tour_community, fan_project, collector_community, fan_media, other), `management` (managed | listed), `logo_path`, `banner_path`, `media_version`, `published_at`, `name_norm`, `search_extra`, `search_doc`.
- International communities have **no country** and are not counted in any country total.
- `group_artists` (0..5 artists per community via the shared `fandom.artists`) · `listings` (provenance, source, review date, who listed it) · `claims` · `change_requests` (correction/removal) · `artist_requests` · `favorites` · `media_trash`.
- Link `purpose` (information | participation) and platforms WhatsApp, Facebook, Instagram, Telegram, Discord, Reddit, TikTok, YouTube, Website, Other. Private links never leave the database for anyone but members.
- All new tables: RLS forced, no table grants. Access is only through `SECURITY DEFINER` RPCs with explicit per-function `EXECUTE` grants (anon gets only the public reads).

## Listed vs managed
| | Listed | Managed |
|---|---|---|
| Created by | ONEKO staff from public information | a signed-in adult, or a claim |
| Owner / members / join requests / events | none | yes |
| Verified badge | **never** | possible (separate request) |
| Label | "Unmanaged listing", provenance + last review date | — |
| Self-review | staff cannot verify a listed community (`LISTED_NOT_VERIFIABLE`) | a moderator cannot approve their own request (`SELF_REVIEW`) |

**Claim flow:** signed-in adult → private evidence (never public, never shown to members) → ONEKO approves/rejects. Approval is concurrency-safe (row locks; two simultaneous approvals produce exactly one owner, tested). Ownership and verification are independent; approving a claim converts the listing to managed with the claimant as owner and records everything in the audit log.

## Search and discovery
`community_search(jsonb)` — one RPC for the directory: text (name, description, artists, via normalised/accent-folded `search_doc` + `pg_trgm` for typos), filters (country, city, language, platform, category, scope, access mode, verified, international, artist), sort (alphabetical, recent, relevance) and **backend pagination** (24 per page, hard cap). Dynamic SQL uses bind parameters only; the three ORDER BY clauses are fixed strings. Visibility predicate is inlined so partial indexes are used. Facets (`community_facets`), cities, artist search, `community_artist_page`, `community_country_page`, `community_meetups`, `community_cards(slugs)` complete the read side. Measured timings: `PERFORMANCE-REPORT.md`.

## Meetups
Reuse of `events` (kind: fan_meetup | online_event | watch_party | other). Filters: artist, country, city, date, community, in-person/online. Members-only events are returned only to members. Meetups are labelled as fan-organised, never as official concerts. There is no integration with the I Was There catalogue.

## Images (logo, banner)
Private Supabase bucket `community-media` (2 MB limit, png/jpeg only, created by the migration when Storage exists). The browser sends the raw file to the `community-media` Edge Function, which: checks the magic bytes, reads the header dimensions before decoding (≤ 4096 px side, ≤ 12 MP, ≥ 64 px), decodes, resizes (logo 512×512, banner 1600×400), **re-encodes (drops EXIF/metadata)**, stores it under a random path and commits via a staff-checked RPC. SVG is not accepted. Replace/delete moves the old object to `media_trash`; `?gc=1` (service-role bearer) deletes orphans. `GET` serves an image only when its community is published and public (otherwise 404), with `nosniff`, a sandbox CSP and 300 s cache. No logo → initials fallback with a theme tone.

## Favorites
Private. Signed in: stored in `favorites` (RPC only). Visitors: `localStorage` key `wah_saved`. After sign-in My Space *offers* to import the device list; it is never imported silently and never mixed between accounts (`community_favorites_import` is explicit and idempotent).

## Moderation (ONEKO panel)
The review queue now returns: new communities, claims, correction/removal requests, artist requests, probable duplicates (trigram/normalised-name pairs; **never auto-merged**), images and suspensions. A reviewer cannot decide their own submission. Every decision is audit-logged.

## Frontend structure
`src/components/`: `Communities.tsx` (directory, artist, country pages), `Meetups.tsx`, `Space.tsx`, `CommunityView.tsx`, `Forms.tsx`, `Admin.tsx`, `Directory.tsx` (cards, logos), `Icons.tsx` (own monoline icons, no brand logos), `ui.tsx` (Page, skeletons, chips, pager). The URL is the source of truth for filters (`useQuery`). The globe stays mounted under panels and full pages.

## Migrations
`0003` is incremental, applies on top of 0002 on a database with data (tested: upgrade 0002 → 0003 keeps existing rows; backfill: category `other`, scope `local` if the community has a city else `national`). `supabase/rollback/20261214_0003_rollback.sql` is **generated** by `scripts/build-rollback-0003.ts` (diff of real 0002 vs 0003 databases; must be regenerated after any change to 0003). It refuses to run while international or artist-less communities exist, or while the new tables hold rows, unless `wah.confirm_rollback_0003` is set to `DISCARD PASS 04-05 DATA`; it never touches `fandom.artists`, `concert.*`, `public.lights` or the bucket files. Enum values added by `0003a` cannot be removed in Postgres (documented).
