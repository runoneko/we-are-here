# Preview deployment guide (nothing here has been run for you)

Order matters. Do all of it on a **Supabase branch** and a **Vercel Preview**, not on production.

1. **Branch.** Create a Supabase branch of the ONEKO project. Run `20261212_0001_fandom_community.sql`, then `20261213_0002_hardening.sql`, in the branch's SQL editor. (Production already having 0001? Run only 0002: it is incremental and keeps all rows.)
2. **Staff.** `insert into community.platform_admins (user_id) values ('<your auth user id>');`
3. **Turnstile.** In Cloudflare create a Turnstile widget (Managed). Add the preview hostname and later `wearehe.re`. Site key → Vercel Preview `VITE_TURNSTILE_SITE_KEY`. Secret → Supabase only.
4. **Edge Function.** `supabase functions deploy turnstile --project-ref <branch ref>` (config.toml already sets `verify_jwt = true`), then
   `supabase secrets set TURNSTILE_SECRET_KEY=… ALLOWED_ORIGINS=https://<preview>.vercel.app --project-ref <branch ref>`.
   Test keys for a first run: site `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`.
5. **Auth URLs.** Add the preview URL and `https://wearehe.re` to Auth → URL configuration → Redirect URLs. The email link must be opened in the same browser that asked for it (PKCE).
6. **Vercel Preview env.** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (branch values), `VITE_TURNSTILE_SITE_KEY`, optional Umami. `vercel.json` carries the CSP: its `connect-src` allows `https://*.supabase.co`; add a custom Supabase domain there if you use one.
7. **Smoke test with two real accounts** (see checklist below), then read `SECURITY-AUDIT.md` → "Not verified".

## Checklist (things only a real environment can prove)
- Email sign-in and Google sign-in return to the site and the `code` disappears from the URL.
- Open an invitation link while signed out → sign in → "Accept invitation" appears → joins.
- Creating a community, asking to join and reporting each show the Turnstile widget and work; with Cloudflare's "always fails" secret they are refused.
- Browser console: zero CSP violations on every page (Turnstile iframe and Umami included). Adjust `vercel.json` only if one appears.
- Delete a test user in the Supabase dashboard (Auth → Users): their communities hand over or show as "without an owner" in `/admin/review`.
- `select * from community.audit_log order by at desc limit 20;` contains no emails or tokens.

## Pass 04–05 additions (directory, claims, images) — still nothing has been run for you
Do these **after** steps 1–7 above, on the same Supabase branch / Vercel Preview. Production is untouched until you decide.
1. **Migrations (in order, 0001 and 0002 already installed):** `20261214_0003a_platforms.sql` first (adds enum values; Postgres cannot remove them), then `20261214_0003_directory.sql`. It is incremental: existing rows keep their ids (category `other`, scope `local` if the community has a city, else `national`). It does not touch `public.lights`, `concert.*` or `fandom.artists`. If Storage is present it creates the private bucket `community-media` (2 MB, png/jpeg).
2. **Edge Functions:** after both migrations, redeploy `supabase functions deploy turnstile` (the six-action handler is required for claim/request/artist; retain its JWT setting). Then `supabase functions deploy community-media --no-verify-jwt` (the function authenticates the caller itself; image GET must work for anonymous visitors). Secrets: `supabase secrets set ALLOWED_ORIGINS=https://wearehe.re,https://www.wearehe.re,https://we-are-here-sigma.vercel.app,https://<preview>.vercel.app`. Merge the listed origins with existing shared `ALLOWED_ORIGINS` rather than overwriting them. The media function was tested in Node with the real codecs, **not** on the Deno runtime: upload one PNG and one JPEG on the branch first.
3. **Orphan cleanup:** schedule `POST <project>/functions/v1/community-media?gc=1` with the service-role bearer (weekly is enough). Nothing is scheduled for you.
4. **CSP:** `vercel.json` `img-src` includes `https://*.supabase.co` and `https://auth.bsbarmy.com`; `connect-src` retains HTTPS and WSS for `auth.bsbarmy.com` from the current production source.
5. **Auth Redirect URLs:** add the four origins (`https://wearehe.re`, `https://www.wearehe.re`, `https://we-are-here-sigma.vercel.app`, `https://we-are-here-oneko.vercel.app`) in Supabase → Authentication → URL Configuration. Keep the Site URL as it is.
6. **Smoke test:** register a *synthetic* community, upload a logo and a banner (check the stored object has no EXIF), unpublish it and confirm the image URL returns 404, claim a listing with a second account and approve it with a staff account, save a community as a visitor then sign in and use the explicit import, open `/communities?country=ES` and `/meetups`.
7. **Do not** add real communities for testing.

### Rollback of Pass 04–05
- Site: Vercel → promote the previous deployment (old `/community/:slug` URLs keep working on the new build; links shared with `/communities/…` will not resolve on the old build).
- Database: `supabase/rollback/20261214_0003_rollback.sql` (generated from real 0002 vs 0003; refuses while international/artist-less communities or new-table rows exist unless you set `wah.confirm_rollback_0003` to `DISCARD PASS 04-05 DATA`). Enum values from `0003a` stay. Bucket files are never deleted by SQL. Function: `supabase functions delete community-media`.

## Rollback
- Site: Vercel → promote the previous deployment.
- Database 0002 only: `supabase/rollback/20261213_0002_rollback.sql` (keeps data). Remove the Edge Function with `supabase functions delete turnstile`.
- Everything: `supabase/rollback/we-are-here-uninstall.sql` (read its header; it refuses while data exists and never touches `fandom.artists`).


## Sign-in redirects (Google and email links) — required Supabase dashboard setting
The app asks Supabase Auth to return to `location.origin + path` of the page the person signed in from, and refuses any origin other than
`https://wearehe.re`, `https://www.wearehe.re`, `https://we-are-here-sigma.vercel.app`, `https://we-are-here-oneko.vercel.app` (and extra HTTPS origins listed in `VITE_AUTH_ORIGINS`, comma separated).
**Supabase only honours a return address that is in the project's allow-list.** Otherwise it silently falls back to the project's **Site URL**.
A shared project whose Site URL is `http://localhost:3000` (the Supabase default) therefore sends people to localhost: this was the cause of the reported bug.
1. Supabase → Authentication → URL Configuration → **Redirect URLs**: add `https://wearehe.re/**`, `https://www.wearehe.re/**`, `https://we-are-here-sigma.vercel.app/**` and `https://we-are-here-oneko.vercel.app/**` (drop any you do not use; the app refuses the rest anyway). Adding entries does not affect the other apps' entries.
2. Leave **Site URL** to whoever owns it (it is shared with Millennium Lights / I Was There). It must not be localhost in production, but this repository does not change it.
3. Google Cloud: nothing to change. The authorised redirect URI of the shared OAuth client is the Supabase callback (`https://<project>.supabase.co/auth/v1/callback`), not the app domains.
4. Other Vercel preview URLs are refused by the app on purpose; add them to both `VITE_AUTH_ORIGINS` and the Redirect URLs list if you need sign-in on them.
Tests: `tests/unit/authRedirect.test.ts`, `tests/e2e_auth_redirect.py` (Supabase and Google simulated: they prove what the app asks for, not what the dashboard allows).
