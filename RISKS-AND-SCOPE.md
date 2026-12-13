# Risks and out-of-scope — Pass 04–05

## Open risks (details in `SECURITY-AUDIT-PASS04-05.md`)
1. Removed members are not banned. 2. Event URLs accept any `https` host. 3. Slug existence oracle on creation. 4. An invitation opened in another browser than the email's is lost. 5. No scheduled audit-log retention. 6. Supabase Redirect URLs must be added by you (not verifiable from here). 7. Image serving through an Edge Function costs one invocation per uncached view. 8. No prerender / per-page Open Graph / sitemap yet — shared links show the default card. 9. Facets and country counts are O(N). 10. Text search worst case ≈ 0.5 s at 50k synthetic rows. 11. Deno runtime and hosted Supabase were not exercised. 12. Safari/iOS and real devices were not tested. 13. The first-load JS grew 11.5 % (no route-level code splitting yet). 14. `0003a` enum values cannot be rolled back.

## Out of scope (deliberately not built)
Direct messages, chat, activity feed, followers/friends, comments, ads, payments, AI recommendations, cross-domain auth, integration with the I Was There catalogue, push notifications, public user profiles, real communities in tests, official artist logos/photos/covers, any change to Millennium Lights.

## Not done but possible next steps
Prerender + OG images + sitemap; code-splitting of admin/forms; materialised view for facets; scheduled `?gc=1` and audit-log retention; banning removed members; allow-list for event hosts.
