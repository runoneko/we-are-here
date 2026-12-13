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

## Rollback
- Site: Vercel → promote the previous deployment.
- Database 0002 only: `supabase/rollback/20261213_0002_rollback.sql` (keeps data). Remove the Edge Function with `supabase functions delete turnstile`.
- Everything: `supabase/rollback/we-are-here-uninstall.sql` (read its header; it refuses while data exists and never touches `fandom.artists`).
