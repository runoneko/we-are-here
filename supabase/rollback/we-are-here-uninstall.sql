-- We Are Here · SAFE UNINSTALL (replaces the old 20261212_0001_rollback.sql, which dropped the shared "fandom" schema).
--
-- What it removes: everything We Are Here created, and only that —
--   · schema "community" (all its tables, types, helper functions) and every public.community_* function listed below (Pass 04–05 included) listed below
--   · the trigger community_before_user_delete on auth.users (and nothing else on auth)
-- What it NEVER removes by default: schema "fandom" and fandom.artists. That catalogue is shared with other apps (I Was There).
--   To drop it too, set wah.drop_fandom = 'yes' AND nothing outside this app may depend on it (checked below).
-- Not touched either: the Storage bucket "community-media" and its files (delete them from the Storage UI), the pg_trgm extension (shared).
-- It does not touch auth.users, concert.*, Millennium Lights, or any function that is not in the list.
--
-- Two guards, both must pass:
--   1. If the app holds data, you must confirm:   select set_config('wah.confirm_uninstall', 'DELETE WE ARE HERE DATA', false);
--   2. Dependencies are checked BEFORE anything is dropped; the whole script is one statement, so it is all-or-nothing.
-- The script prints a NOTICE with the row count and the foreign dependents it found before it changes anything.
-- Take a backup first. Run in a branch first.
do $$
declare
  ours constant text[] := array[
    'community_admin(uuid)', 'community_archive(uuid)', 'community_artist_decide(uuid,boolean,text,text)', 'community_artist_page(text)',
    'community_artist_request(text,text,text)', 'community_artists()', 'community_artists_search(text,integer)',
    'community_captcha_issue(uuid,text,bytea)', 'community_cards(jsonb)', 'community_change_request(uuid,text,text,text,text)',
    'community_cities(text,integer)', 'community_claim_decide(uuid,boolean,text)', 'community_claim_start(uuid,text,text,text)',
    'community_claim_withdraw(uuid)', 'community_claims_mine()', 'community_config()', 'community_country_counts(text)',
    'community_country_page(text)', 'community_create(jsonb,text)', 'community_decide(uuid,boolean)', 'community_delete_me()',
    'community_directory(text,text,text,text,integer,integer)', 'community_event_add(uuid,text,date,text,text)', 'community_event_create(uuid,jsonb)',
    'community_event_remove(uuid)', 'community_facets()', 'community_favorite_set(uuid,boolean)', 'community_favorites()',
    'community_favorites_import(jsonb)', 'community_get(text)', 'community_invite_create(uuid,integer,integer)', 'community_invite_revoke(uuid)',
    'community_join(text,text,text,text)', 'community_leave(uuid)', 'community_listing_save(jsonb)', 'community_media_authorize(uuid,uuid,text)',
    'community_media_clear(uuid,text)', 'community_media_commit(uuid,uuid,text,text)', 'community_media_remove(uuid,uuid,text)',
    'community_media_resolve(text,text)', 'community_media_trash(integer)', 'community_media_trash_done(jsonb)',
    'community_media_unreferenced(jsonb)', 'community_meetups(jsonb)', 'community_mine()', 'community_profile()',
    'community_profile_save(text,boolean)', 'community_remove_member(uuid,uuid)', 'community_report(uuid,text,text,text)',
    'community_request_decide(uuid,boolean,boolean)', 'community_review(uuid,text,boolean,boolean)', 'community_review_queue()',
    'community_search(jsonb)', 'community_set_links(uuid,jsonb)', 'community_set_role(uuid,uuid,text)', 'community_space()',
    'community_transfer(uuid,uuid)', 'community_update(uuid,jsonb)', 'community_withdraw(uuid)'];
  legacy constant text[] := array['community_create(jsonb)', 'community_join(text,text,text)', 'community_report(uuid,text,text)'];   -- signatures from before pass 02
  f text; pass int; n bigint; rows_total bigint := 0; foreign_deps bigint := 0; foreign_names text; other_fandom text; want_fandom boolean := coalesce(current_setting('wah.drop_fandom', true), '') = 'yes';
  has_community boolean := to_regnamespace('community') is not null; has_fandom boolean := to_regnamespace('fandom') is not null;
begin
  -- A. data guard
  if has_community then
    for f in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'community' and tablename <> 'settings' loop   -- settings is configuration, not user data
      execute 'select count(*) from ' || f into n; rows_total := rows_total + n;
    end loop;
    if rows_total > 0 and coalesce(current_setting('wah.confirm_uninstall', true), '') <> 'DELETE WE ARE HERE DATA' then
      raise exception 'We Are Here holds % rows. Nothing was changed. To delete them on purpose: select set_config(''wah.confirm_uninstall'', ''DELETE WE ARE HERE DATA'', false); and run this script again.', rows_total;
    end if;
  end if;

  -- B. who outside this app depends on the shared catalogue? (foreign keys, views, functions in other schemas)
  if has_fandom then
    select count(*), string_agg(distinct format('%I.%I', ns.nspname, t.relname), ', ') into foreign_deps, foreign_names
      from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace ns on ns.oid = t.relnamespace
      where c.contype = 'f' and ns.nspname not in ('community', 'fandom')
        and c.confrelid in (select oid from pg_class where relnamespace = 'fandom'::regnamespace);
    select coalesce(string_agg(distinct format('%I.%I', ns.nspname, v.relname), ', '), '') into other_fandom
      from pg_depend d join pg_rewrite r on r.oid = d.objid join pg_class v on v.oid = r.ev_class join pg_namespace ns on ns.oid = v.relnamespace
      where d.refobjid in (select oid from pg_class where relnamespace = 'fandom'::regnamespace) and ns.nspname not in ('community', 'fandom');
    if other_fandom <> '' then foreign_deps := foreign_deps + 1; foreign_names := coalesce(foreign_names || ', ', '') || other_fandom; end if;
    select string_agg(relname, ', ') into other_fandom from pg_class where relnamespace = 'fandom'::regnamespace and relkind in ('r', 'v', 'm', 'p') and relname <> 'artists';
    if want_fandom and (foreign_deps > 0 or other_fandom is not null) then
      raise exception 'fandom is shared and still in use (referenced by: %; other tables in fandom: %). Nothing was changed. Remove those dependencies first, or leave wah.drop_fandom unset.', coalesce(foreign_names, 'none'), coalesce(other_fandom, 'none');
    end if;
  end if;
  raise notice 'uninstall: % rows in community, % foreign dependents on fandom (%), drop fandom = %', rows_total, foreign_deps, coalesce(foreign_names, 'none'), want_fandom;

  -- C. remove our objects, one by one (restrict, never cascade into other apps)
  drop trigger if exists community_before_user_delete on auth.users;
  foreach f in array ours || legacy loop execute format('drop function if exists public.%s', f); end loop;
  if has_community then
    -- Our own objects depend on each other (check constraints call helper functions; some helpers take a table row type), so drop in
    -- passes: whatever can go now goes, the rest waits for the next pass. Nothing is dropped with CASCADE; anything outside this app
    -- that depends on these objects makes the final "drop schema community" fail and the whole script roll back.
    for pass in 1..6 loop
      for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'community'::regnamespace loop
        begin execute 'drop function ' || f; exception when dependent_objects_still_exist then null; end;
      end loop;
      for f in select unnest(array['audit_log', 'captcha_tickets', 'settings', 'reports', 'events', 'links', 'invites', 'join_requests', 'members', 'groups', 'profiles', 'platform_admins', 'group_artists', 'listings', 'claims', 'change_requests', 'artist_requests', 'favorites', 'media_trash']) loop
        begin execute format('drop table if exists community.%I', f); exception when dependent_objects_still_exist then null; end;
      end loop;
    end loop;
    for f in select format('community.%I', t.typname) from pg_type t where t.typnamespace = 'community'::regnamespace and t.typtype = 'e' loop execute 'drop type ' || f; end loop;
    drop schema community;            -- fails (and rolls everything back) if anything unexpected is still inside or depends on it
  end if;
  if has_fandom and want_fandom then drop table if exists fandom.artists; drop schema fandom; end if;
end $$;
