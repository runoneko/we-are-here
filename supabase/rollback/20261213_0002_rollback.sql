-- We Are Here · pass 02 rollback: returns the database to the state of 20261212_0001_fandom_community.sql.
-- Keeps ALL data (communities, members, requests, invitations, reports). Loses only what 0002 added:
--   Turnstile tickets and settings, members.ref (opaque references are regenerated if 0002 is re-applied),
--   groups.verification_lapsed_at, and the audit rows with action 'handover_failed'.
-- The function bodies are copied verbatim from the 0001 migration; tests/db/migration.test.ts proves the result matches a database that only ever had 0001.
-- Never run on production without a backup. Run in the branch first.

-- 1. the only object 0002 puts on an Auth table
drop trigger if exists community_before_user_delete on auth.users;

-- 2. functions that 0002 created or re-created with another signature
drop function if exists public.community_captcha_issue(uuid, text, bytea);
drop function if exists public.community_config();
drop function if exists public.community_create(jsonb, text);
drop function if exists public.community_join(text, text, text, text);
drop function if exists public.community_report(uuid, text, text, text);
drop function if exists public.community_set_role(uuid, uuid, text);
drop function if exists public.community_remove_member(uuid, uuid);
drop function if exists public.community_transfer(uuid, uuid);

-- 3. the 0001 definitions of every function 0002 replaced
create function public.community_create(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult(); a uuid; s text; g community.groups; lang text[];
begin
  if (select count(*) from community.groups where created_by = u and status = 'pending_review') >= 3
     or (select count(*) from community.groups where created_by = u and created_at > now() - interval '1 day') >= 5 then
    raise exception 'RATE_LIMITED'; end if;
  select id into a from fandom.artists where slug = p ->> 'artist' and active;
  if a is null then raise exception 'INVALID_ARTIST'; end if;
  s := lower(coalesce(community.input(p, 'slug', 60), ''));
  if s !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(s) not between 3 and 60 or community.reserved(s)
     or exists (select 1 from fandom.artists where slug = s) then raise exception 'INVALID_SLUG'; end if;
  if exists (select 1 from community.groups where slug = s) then raise exception 'SLUG_TAKEN'; end if;
  select coalesce(array_agg(x), '{}') into lang from (
    select distinct lower(v) x from jsonb_array_elements_text(coalesce(p -> 'languages', '[]')) v where v ~ '^[a-zA-Z]{2,3}$' limit 8) l;
  insert into community.groups (slug, artist_id, name, description, rules, country, city, languages, membership_mode, visibility, created_by)
  values (s, a, community.input(p, 'name', 80), coalesce(community.input(p, 'description', 2000), ''), coalesce(community.input(p, 'rules', 2000), ''),
    upper(p ->> 'country'), community.input(p, 'city', 80), lang,
    coalesce((p ->> 'membershipMode')::community.membership_mode, 'request'), coalesce((p ->> 'visibility')::community.visibility, 'public'), u)
  returning * into g;
  insert into community.members (group_id, user_id, role) values (g.id, u, 'owner');
  perform public.community_set_links(g.id, coalesce(p -> 'links', '[]'));
  perform community.log(g.id, 'created');
  return jsonb_build_object('id', g.id, 'slug', g.slug, 'status', g.status);
exception when check_violation or not_null_violation or invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

create function public.community_join(p_slug text, p_message text default '', p_invite text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult(); g community.groups; inv community.invites;
begin
  select * into g from community.groups where slug = lower(btrim(p_slug)) for update;
  if not found or g.status <> 'published' then raise exception 'NOT_FOUND'; end if;
  if community.role_of(g.id, u) is not null then return jsonb_build_object('state', 'member'); end if;
  if p_invite is not null then
    select * into inv from community.invites where token_hash = extensions.digest(p_invite, 'sha256') and group_id = g.id for update;
    if not found or inv.revoked_at is not null or inv.expires_at < now() or inv.uses >= inv.max_uses then raise exception 'INVITE_INVALID'; end if;
    update community.invites set uses = uses + 1 where id = inv.id;
    insert into community.members (group_id, user_id) values (g.id, u);
    update community.join_requests set status = 'approved', decided_at = now() where group_id = g.id and user_id = u and status = 'pending';
    perform community.log(g.id, 'joined_by_invite', u, jsonb_build_object('invite', inv.id));
    return jsonb_build_object('state', 'member');
  end if;
  case g.membership_mode
    when 'open' then
      insert into community.members (group_id, user_id) values (g.id, u);
      perform community.log(g.id, 'joined', u);
      return jsonb_build_object('state', 'member');
    when 'request' then
      if (select count(*) from community.join_requests where user_id = u and status = 'pending') >= 20 then raise exception 'RATE_LIMITED'; end if;
      if exists (select 1 from community.join_requests where group_id = g.id and user_id = u and status = 'rejected' and decided_at > now() - interval '7 days') then
        raise exception 'RECENTLY_REJECTED'; end if;
      insert into community.join_requests (group_id, user_id, message) values (g.id, u, left(btrim(coalesce(p_message, '')), 500))
      on conflict (group_id, user_id) where status = 'pending' do nothing;
      return jsonb_build_object('state', 'pending');
    when 'invite' then raise exception 'INVITE_REQUIRED';
    else raise exception 'DIRECTORY_ONLY';
  end case;
end $$;

create function public.community_report(p_group uuid, p_reason text, p_details text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult();
begin
  if (select count(*) from community.reports where reporter = u and created_at > now() - interval '1 day') >= 10 then raise exception 'RATE_LIMITED'; end if;
  if not exists (select 1 from community.groups where id = p_group and status in ('published', 'suspended')) then raise exception 'NOT_FOUND'; end if;
  insert into community.reports (group_id, reporter, reason, details) values (p_group, u, p_reason, left(coalesce(p_details, ''), 1000))
  on conflict (group_id, reporter) where status = 'open' do nothing;
exception when check_violation then raise exception 'INVALID_INPUT';
end $$;

create function public.community_set_role(p_group uuid, p_user uuid, p_role text) returns void language plpgsql security definer set search_path = '' as $$
declare mine community.role := community.need_rank(p_group, 3); theirs community.role := community.role_of(p_group, p_user); target community.role;
begin
  target := p_role::community.role;
  if theirs is null then raise exception 'NOT_FOUND'; end if;
  if target = 'owner' or p_user = auth.uid() then raise exception 'FORBIDDEN'; end if;   -- ownership moves only by transfer
  -- you can only manage people below you, and only give roles below your own
  if community.rank(theirs) >= community.rank(mine) or community.rank(target) >= community.rank(mine) then raise exception 'FORBIDDEN'; end if;
  update community.members set role = target where group_id = p_group and user_id = p_user;
  perform community.log(p_group, 'role_changed', p_user, jsonb_build_object('from', theirs, 'to', target));
exception when invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

create function public.community_remove_member(p_group uuid, p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
declare mine community.role := community.need_rank(p_group, 2); theirs community.role := community.role_of(p_group, p_user);
begin
  if theirs is null then return; end if;
  if p_user = auth.uid() or community.rank(theirs) >= community.rank(mine) then raise exception 'FORBIDDEN'; end if;
  delete from community.members where group_id = p_group and user_id = p_user;
  perform community.log(p_group, 'member_removed', p_user);
end $$;

create function public.community_transfer(p_group uuid, p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  perform community.need_rank(p_group, 4);
  if community.role_of(p_group, p_user) is null or p_user = u then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from community.profiles where user_id = p_user) then raise exception 'FORBIDDEN'; end if;
  update community.members set role = 'admin' where group_id = p_group and user_id = u;
  update community.members set role = 'owner' where group_id = p_group and user_id = p_user;
  perform community.log(p_group, 'ownership_transferred', p_user);
end $$;

create or replace function public.community_get(p_slug text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare g community.groups; u uuid := auth.uid(); r community.role; req community.request_status; res jsonb;
begin
  select * into g from community.groups where slug = lower(btrim(p_slug));
  if not found or not community.can_view(g, u) then return null; end if;
  r := case when u is null then null else community.role_of(g.id, u) end;
  select status into req from community.join_requests where group_id = g.id and user_id = u order by created_at desc limit 1;
  res := community.group_json(g) || jsonb_build_object(
    'links', coalesce((select jsonb_agg(jsonb_build_object('platform', platform, 'url', url, 'label', label, 'private', private) order by position)
      from community.links where group_id = g.id and (not private or r is not null)), '[]'),
    'hiddenLinks', (select count(*) from community.links where group_id = g.id and private and r is null),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'startsOn', starts_on, 'city', city, 'url', url) order by starts_on)
      from community.events where group_id = g.id and starts_on >= current_date), '[]'),
    'me', jsonb_build_object('role', r, 'request', req, 'platformAdmin', u is not null and community.is_platform_admin(u)));
  return res;
end $$;

create or replace function public.community_profile_save(p_display_name text, p_adult boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); n text := btrim(coalesce(p_display_name, ''));
begin
  if p_adult is distinct from true then raise exception 'ADULT_REQUIRED'; end if;
  if length(n) not between 2 and 40 or n ~ '[<>\u0000-\u001f]' then raise exception 'INVALID_NAME'; end if;
  insert into community.profiles (user_id, display_name, adult_confirmed_at) values (u, n, now())
  on conflict (user_id) do update set display_name = excluded.display_name, updated_at = now();
  return public.community_profile();
end $$;

create or replace function public.community_delete_me() returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); g uuid; heir uuid;
begin
  for g in select group_id from community.members where user_id = u and role = 'owner' loop
    select user_id into heir from community.members where group_id = g and user_id <> u
      order by community.rank(role) desc, joined_at limit 1;
    delete from community.members where group_id = g and user_id = u;
    if heir is null then update community.groups set status = 'archived', updated_at = now() where id = g;
    else update community.members set role = 'owner' where group_id = g and user_id = heir; end if;
    perform community.log(g, 'owner_left_account', heir);
  end loop;
  delete from community.members where user_id = u;
  update community.join_requests set status = 'withdrawn', decided_at = now() where user_id = u and status = 'pending';
  delete from community.profiles where user_id = u;
end $$;

create or replace function public.community_leave(p_group uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); r community.role := community.role_of(p_group, u);
begin
  if r is null then return; end if;
  if r = 'owner' then raise exception 'OWNER_MUST_TRANSFER'; end if;
  delete from community.members where group_id = p_group and user_id = u;
  perform community.log(p_group, 'left', u);
end $$;

create or replace function public.community_withdraw(p_group uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  update community.join_requests set status = 'withdrawn', decided_at = now() where group_id = p_group and user_id = u and status = 'pending';
end $$;

create or replace function public.community_admin(p_group uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r community.role := community.need_rank(p_group, 2); g community.groups;
begin
  select * into g from community.groups where id = p_group;
  return community.group_json(g) || jsonb_build_object(
    'myRole', r,
    'links', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'platform', platform, 'url', url, 'label', label, 'private', private) order by position)
      from community.links where group_id = g.id), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'name', coalesce(p.display_name, 'Former member'), 'message', q.message, 'at', q.created_at) order by q.created_at)
      from community.join_requests q left join community.profiles p on p.user_id = q.user_id where q.group_id = g.id and q.status = 'pending'), '[]'),
    'members', coalesce((select jsonb_agg(jsonb_build_object('user', m.user_id, 'name', coalesce(p.display_name, 'Member'), 'role', m.role, 'since', m.joined_at)
        order by community.rank(m.role) desc, m.joined_at)
      from community.members m left join community.profiles p on p.user_id = m.user_id where m.group_id = g.id), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'startsOn', starts_on, 'city', city, 'url', url) order by starts_on)
      from community.events where group_id = g.id and starts_on >= current_date - 1), '[]'),
    'invites', case when community.rank(r) >= 3 then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'expiresAt', expires_at, 'uses', uses, 'maxUses', max_uses) order by created_at desc)
      from community.invites where group_id = g.id and revoked_at is null and expires_at > now() and uses < max_uses), '[]') end,
    'openReports', (select count(*) from community.reports where group_id = g.id and status = 'open'));
end $$;

create or replace function public.community_decide(p_request uuid, p_approve boolean) returns void language plpgsql security definer set search_path = '' as $$
declare q community.join_requests;
begin
  select * into q from community.join_requests where id = p_request for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform community.need_rank(q.group_id, 2);
  if q.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  update community.join_requests set status = case when p_approve then 'approved' else 'rejected' end::community.request_status,
    decided_at = now(), decided_by = auth.uid() where id = q.id;
  if p_approve then insert into community.members (group_id, user_id) values (q.group_id, q.user_id) on conflict do nothing; end if;
  perform community.log(q.group_id, case when p_approve then 'request_approved' else 'request_rejected' end, q.user_id);
end $$;

create or replace function public.community_update(p_group uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare lang text[];
begin
  perform community.need_rank(p_group, 3);
  select coalesce(array_agg(x), '{}') into lang from (
    select distinct lower(v) x from jsonb_array_elements_text(coalesce(p -> 'languages', '[]')) v where v ~ '^[a-zA-Z]{2,3}$' limit 8) l;
  update community.groups set
    name = coalesce(community.input(p, 'name', 80), name),
    description = coalesce(left(p ->> 'description', 2000), description),
    rules = coalesce(left(p ->> 'rules', 2000), rules),
    city = case when p ? 'city' then community.input(p, 'city', 80) else city end,
    languages = case when p ? 'languages' then lang else languages end,
    membership_mode = coalesce((p ->> 'membershipMode')::community.membership_mode, membership_mode),
    visibility = coalesce((p ->> 'visibility')::community.visibility, visibility),
    updated_at = now()
  where id = p_group;                       -- country, artist, slug, status and verification are not editable here
  perform community.log(p_group, 'settings_updated', null, p - 'description' - 'rules');
exception when check_violation or invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

create or replace function public.community_set_links(p_group uuid, p_links jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare l jsonb; i int := 0; pf community.platform;
begin
  perform community.need_rank(p_group, 3);
  if jsonb_typeof(p_links) <> 'array' or jsonb_array_length(p_links) > 12 then raise exception 'INVALID_INPUT'; end if;
  delete from community.links where group_id = p_group;
  for l in select * from jsonb_array_elements(p_links) loop
    pf := (l ->> 'platform')::community.platform;
    if not community.safe_url(pf, l ->> 'url') then raise exception 'UNSAFE_URL'; end if;
    insert into community.links (group_id, platform, url, label, private, position)
    values (p_group, pf, l ->> 'url', left(coalesce(l ->> 'label', ''), 60), coalesce((l ->> 'private')::boolean, true), i);
    i := i + 1;
  end loop;
  perform community.log(p_group, 'links_updated', null, jsonb_build_object('count', i));
exception when invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

create or replace function public.community_event_add(p_group uuid, p_title text, p_starts_on date, p_city text default null, p_url text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform community.need_rank(p_group, 3);
  if p_starts_on < current_date or p_starts_on > current_date + 730 then raise exception 'INVALID_INPUT'; end if;
  if p_url is not null and not community.safe_url('website', p_url) then raise exception 'UNSAFE_URL'; end if;
  if (select count(*) from community.events where group_id = p_group and starts_on >= current_date) >= 30 then raise exception 'RATE_LIMITED'; end if;
  insert into community.events (group_id, title, starts_on, city, url) values (p_group, btrim(p_title), p_starts_on, nullif(btrim(coalesce(p_city, '')), ''), nullif(p_url, ''));
  perform community.log(p_group, 'event_added');
exception when check_violation then raise exception 'INVALID_INPUT';
end $$;

create or replace function public.community_event_remove(p_event uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  select group_id into g from community.events where id = p_event;
  if g is null then return; end if;
  perform community.need_rank(g, 3);
  delete from community.events where id = p_event;
end $$;

create or replace function public.community_invite_create(p_group uuid, p_days int default 7, p_max_uses int default 1) returns text
language plpgsql security definer set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  perform community.need_rank(p_group, 3);
  if p_days not between 1 and 30 or p_max_uses not between 1 and 500 then raise exception 'INVALID_INPUT'; end if;
  if (select count(*) from community.invites where group_id = p_group and revoked_at is null and expires_at > now()) >= 20 then raise exception 'RATE_LIMITED'; end if;
  insert into community.invites (group_id, token_hash, created_by, expires_at, max_uses) values (p_group, extensions.digest(t, 'sha256'), auth.uid(), now() + make_interval(days => p_days), p_max_uses);
  perform community.log(p_group, 'invite_created', null, jsonb_build_object('days', p_days, 'maxUses', p_max_uses));
  return t;
end $$;

create or replace function public.community_invite_revoke(p_invite uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  select group_id into g from community.invites where id = p_invite;
  if g is null then return; end if;
  perform community.need_rank(g, 3);
  update community.invites set revoked_at = now() where id = p_invite and revoked_at is null;
  perform community.log(g, 'invite_revoked', p_invite);
end $$;

create or replace function public.community_archive(p_group uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform community.need_rank(p_group, 4);
  update community.groups set status = 'archived', updated_at = now() where id = p_group;
  perform community.log(p_group, 'archived');
end $$;

create or replace function public.community_review_queue() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(community.group_json(g) || jsonb_build_object('createdAt', g.created_at) order by g.created_at) from community.groups g where g.status = 'pending_review'), '[]'),
    'reported', coalesce((select jsonb_agg(community.group_json(g) || jsonb_build_object('reports',
        (select jsonb_agg(jsonb_build_object('id', r.id, 'reason', r.reason, 'details', r.details, 'at', r.created_at)) from community.reports r where r.group_id = g.id and r.status = 'open')))
      from community.groups g where exists (select 1 from community.reports r where r.group_id = g.id and r.status = 'open')), '[]'));
end $$;

create or replace function public.community_review(p_group uuid, p_status text default null, p_verified boolean default null, p_close_reports boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  update community.groups set
    status = coalesce(p_status::community.status, status),
    verified_at = case when p_verified is null then verified_at when p_verified then coalesce(verified_at, now()) else null end,
    verified_by = case when p_verified is null then verified_by when p_verified then u else null end,
    updated_at = now()
  where id = p_group;
  if p_close_reports then update community.reports set status = 'resolved' where group_id = p_group and status = 'open'; end if;
  perform community.log(p_group, 'platform_review', null, jsonb_build_object('status', p_status, 'verified', p_verified));
exception when invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

-- 4. helpers, tables, columns and constraints added by 0002
drop function if exists community.on_user_delete();
drop function if exists community.purge(interval, interval);
drop function if exists community.handover(uuid);
drop function if exists community.consume_ticket(text, text);
drop function if exists community.captcha_required();
drop function if exists community.admit(uuid, integer, boolean);
drop function if exists community.need_open(community.groups);
drop function if exists community.lock_group(uuid);
drop function if exists community.lock_user(uuid);
alter table community.audit_log drop constraint if exists audit_data_small;
alter table community.join_requests drop constraint if exists requests_text_clean;
alter table community.reports drop constraint if exists reports_text_clean;
alter table community.events drop constraint if exists events_text_clean;
alter table community.links drop constraint if exists links_label_clean;
alter table community.profiles drop constraint if exists profiles_name_clean;
alter table community.groups drop constraint if exists groups_text_clean, drop constraint if exists groups_city_clean, drop constraint if exists groups_name_clean;
drop function if exists community.clean_line(text);
drop function if exists community.clean(text);
drop table if exists community.captcha_tickets;
drop table if exists community.settings;
alter table community.groups drop column if exists verification_lapsed_at;
drop index if exists community.members_ref;
alter table community.members drop column if exists ref;
delete from community.audit_log where action = 'handover_failed';

-- 5. grants: the 0001 function set, explicitly (no pattern matching). anon keeps ONLY the four public reads; the rollback does not
--    bring back the broader anon grants that Supabase's default privileges used to add (finding F-01).
revoke all on all functions in schema community from public, anon, authenticated;
do $$ declare f text;
  everyone constant text[] := array['community_admin(uuid)', 'community_archive(uuid)', 'community_artists()', 'community_country_counts(text)', 'community_create(jsonb)', 'community_decide(uuid,boolean)', 'community_delete_me()', 'community_directory(text,text,text,text,integer,integer)', 'community_event_add(uuid,text,date,text,text)', 'community_event_remove(uuid)', 'community_get(text)', 'community_invite_create(uuid,integer,integer)', 'community_invite_revoke(uuid)', 'community_join(text,text,text)', 'community_leave(uuid)', 'community_mine()', 'community_profile()', 'community_profile_save(text,boolean)', 'community_remove_member(uuid,uuid)', 'community_report(uuid,text,text)', 'community_review(uuid,text,boolean,boolean)', 'community_review_queue()', 'community_set_links(uuid,jsonb)', 'community_set_role(uuid,uuid,text)', 'community_transfer(uuid,uuid)', 'community_update(uuid,jsonb)', 'community_withdraw(uuid)'];
  readers constant text[] := array['community_artists()', 'community_country_counts(text)', 'community_directory(text,text,text,text,integer,integer)', 'community_get(text)'];
begin
  foreach f in array everyone loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array readers loop execute format('grant execute on function public.%s to anon', f); end loop;
end $$;
