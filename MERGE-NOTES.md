# Pass 04–05 + production hotfixes

Inputs: we-are-here-main.zip (current deployed source snapshot), we-are-here-pass04-05.zip (new release). The new release is the base; its intentional replacement of Mine.tsx with Space.tsx is retained. No SQL, Edge Function or production environment was changed remotely.

## Merged changes
- `src/styles.css`: carry over the production theme popover fix (`fixed`, viewport max-height, solid themed surface).
- `src/theme/registry.ts`: carry over the production land and density colours for Black & Blue and Debut. Transfer their old `outline` colours to the new `border` token (now used for country borders); keep Pass 04–05 selection casing. Regenerate `src/theme/themes.css` from the registry.
- `vercel.json`: retain HTTPS and WSS for `auth.bsbarmy.com` in `connect-src`; allow that custom host in `img-src` alongside the new Supabase image origin, since media URLs use the configured Supabase base.
- `PREVIEW-DEPLOYMENT.md`: correct GC method to POST, document Turnstile redeployment and preserving other allowed origins in the shared project.
- All SQL migrations, Edge Function source and other code of Pass 04–05 are retained unchanged. Approval/moderation behaviour is not changed by this merge.

## Verification
Node 22 experimental TypeScript transformation used to regenerate CSS and run theme/auth redirect unit tests and the contrast script. See `docs/test-results-merge.txt`. Full npm build, browser/DB suite, real Supabase/Cloudflare/Deno and production not verified. Offline `npm ci` failed (ENOTCACHED, yallist dependency). Original Pass 04–05 test outputs and screenshots are retained as historical evidence, not as evidence for this merged build.

## Deployment
Use a new Git branch / Vercel Preview and isolated Supabase branch first. Keep current production env variables and project settings. Verify existing 0001/0002 migrations are installed. Run 0003a in a separate SQL execution (commit enum changes), then 0003. Redeploy turnstile (six actions) and community-media (no gateway JWT, handler authenticates writes). Check allowed origins, redirect URLs, Cloudflare hostnames and existing secrets without overwriting other apps. Deploy frontend only after compatible backend is ready. Test both sign-in methods, existing community, register/publish, claim, PNG/JPEG uploads, anonymous image reads and private/unpublished image rejection. Configure authenticated POST GC after tests. Do not run uninstall or rollback SQL casually. See PREVIEW-DEPLOYMENT.md.
