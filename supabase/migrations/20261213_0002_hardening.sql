-- We Are Here · pass 02 · production hardening (incremental on top of 20261212_0001_fandom_community.sql)
-- Run in a Supabase BRANCH first. Never run automatically on production.
-- Undo (this migration only, data kept):  supabase/rollback/20261213_0002_rollback.sql
-- Remove the whole app safely:           supabase/rollback/we-are-here-uninstall.sql
-- The original migration is NOT edited. Every change to a function is a CREATE OR REPLACE / DROP + CREATE here.
-- Findings behind each block are numbered F-xx in SECURITY-AUDIT.md.

-- ───────────────────────── F-01 · function privileges (explicit, per function) ─────────────────────────
-- Supabase grants EXECUTE on every new function in "public" directly to anon/authenticated/service_role (default privileges).
-- 0001 only revoked from PUBLIC, which does not remove those direct grants. The final block of this file revokes explicitly.

-- ───────────────────────── F-07 · invisible / bidirectional characters in names ─────────────────────────
-- Rejected: C0/C1 controls, soft hyphen, zero-width space, bidi overrides/embeddings/isolates, word joiners, BOM, fillers.
-- Allowed on purpose: ZWJ/ZWNJ (U+200C/D: Persian, Indic scripts and emoji sequences) and LRM/RLM (U+200E/F).
create function community.clean(t text) returns boolean language sql immutable set search_path = '' as $$
  select t is null or t !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f­؜ᅟᅠ᠎​ -‮⁠-⁤⁦-⁯ㅤ﻿ﾠ￹-￻]'
$$;
create function community.clean_line(t text) returns boolean language sql immutable set search_path = '' as $$
  select community.clean(t) and (t is null or t !~ '[\u0009\u000a\u000d]')
$$;
alter table community.groups add constraint groups_name_clean check (community.clean_line(name)),
  add constraint groups_city_clean check (community.clean_line(city)),
  add constraint groups_text_clean check (community.clean(description) and community.clean(rules));
alter table community.profiles add constraint profiles_name_clean check (community.clean_line(display_name));
alter table community.links add constraint links_label_clean check (community.clean_line(label));
alter table community.events add constraint events_text_clean check (community.clean_line(title) and community.clean_line(city));
alter table community.reports add constraint reports_text_clean check (community.clean(details));
alter table community.join_requests add constraint requests_text_clean check (community.clean(message));
alter table community.audit_log add constraint audit_data_small check (octet_length(data::text) <= 2000);

-- ───────────────────────── schema additions ─────────────────────────
-- F-08 · opaque member references: moderators get these instead of auth user ids.
alter table community.members add column ref uuid not null default gen_random_uuid();
create unique index members_ref on community.members (ref);
-- F-06 · a verified community whose name, description, rules, city or links change loses the badge and is queued for re-review.
alter table community.groups add column verification_lapsed_at timestamptz;

-- Platform switches. Only the SQL editor can write here. captcha_required defaults to TRUE (no row = required).
create table community.settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
insert into community.settings (key, value) values ('captcha_required', 'true');

-- F-05 · Turnstile tickets. A ticket is issued ONLY by the Edge Function (service_role) after Cloudflare confirmed the token.
-- The database stores hashes only. A ticket is bound to one user and one action and can be spent once.
create table community.captcha_tickets (
  id bigint generated always as identity primary key,
  ticket_hash bytea not null unique,
  cf_token_hash bytea not null unique,      -- a Turnstile token can be exchanged for a ticket only once
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('create', 'join', 'report')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index captcha_by_user on community.captcha_tickets (user_id, created_at);

do $$ declare t text; begin
  for t in select unnest(array['community.settings', 'community.captcha_tickets']) loop
    execute 'alter table ' || t || ' enable row level security';
    execute 'alter table ' || t || ' force row level security';
    execute 'revoke all on ' || t || ' from public, anon, authenticated';
  end loop;
end $$;

-- ───────────────────────── helpers ─────────────────────────
-- F-03 · serialise per user (rate limits) and per community (membership changes). Lock order is always user, then group.
create function community.lock_user(u uuid) returns void language plpgsql security definer set search_path = '' as $$
begin perform pg_advisory_xact_lock(hashtextextended('wah:user:' || u::text, 0)); end $$;
create function community.lock_group(g uuid) returns community.groups language plpgsql security definer set search_path = '' as $$
declare r community.groups;
begin
  select * into r from community.groups where id = g for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  return r;
end $$;
create function community.need_open(g community.groups) returns void language plpgsql immutable set search_path = '' as $$
begin
  if g.status = 'suspended' then raise exception 'SUSPENDED'; end if;
  if g.status = 'archived' then raise exception 'ARCHIVED'; end if;
end $$;
-- Permission check, lock, permission check again under the lock (the first one only avoids revealing whether a group exists).
create function community.admit(p_group uuid, minimum int, must_be_open boolean default true, out g community.groups, out r community.role)
language plpgsql security definer set search_path = '' as $$
begin
  perform community.need_rank(p_group, minimum);
  g := community.lock_group(p_group);
  r := community.need_rank(p_group, minimum);
  if must_be_open then perform community.need_open(g); end if;
end $$;
create function community.captcha_required() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select value #>> '{}' from community.settings where key = 'captcha_required'), 'true') <> 'false'
$$;
-- F-05 · spend one ticket for one action. Rolls back with the surrounding statement, so a rejected request does not burn it.
create function community.consume_ticket(p_ticket text, p_action text) returns void language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not community.captcha_required() then return; end if;
  if p_ticket is null or p_ticket !~ '^[0-9a-f]{48}$' then raise exception 'CAPTCHA_REQUIRED'; end if;
  update community.captcha_tickets set used_at = now()
  where ticket_hash = extensions.digest(p_ticket, 'sha256') and user_id = auth.uid() and action = p_action and used_at is null and expires_at > now();
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'CAPTCHA_INVALID'; end if;
end $$;
-- F-09 · the owner of a community leaves (account deletion or auth.users delete): hand over to a trusted co-administrator.
-- Only admins and moderators inherit. A plain member never does (an attacker who joined an open community must not become owner).
create function community.handover(u uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g uuid; heir uuid;
begin
  -- Visit EVERY community the user belongs to (not only those where they are owner right now): a concurrent hand-over or
  -- transfer may make them owner while we wait for the lock, so the role is checked again after the lock is held.
  for g in select group_id from community.members where user_id = u order by group_id loop
    perform community.lock_group(g);
    continue when not exists (select 1 from community.members where group_id = g and user_id = u and role = 'owner');
    select m.user_id into heir from community.members m
      where m.group_id = g and m.user_id <> u and m.role in ('admin', 'moderator') and exists (select 1 from community.profiles p where p.user_id = m.user_id)
      order by community.rank(m.role) desc, m.joined_at limit 1;
    delete from community.members where group_id = g and user_id = u;
    if heir is null then
      update community.groups set status = case when status = 'suspended' then status else 'archived' end, updated_at = now() where id = g;
    else
      update community.members set role = 'owner' where group_id = g and user_id = heir;
    end if;
    perform community.log(g, 'owner_left_account', heir);
  end loop;
end $$;
-- F-10 · deleting a row in auth.users (Auth dashboard, admin API) must not leave ownerless communities.
-- This trigger can NEVER block the deletion: any failure is recorded and swallowed; staff see ownerless groups in the review queue.
create function community.on_user_delete() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform community.handover(old.id);
  exception when others then
    insert into community.audit_log (group_id, actor, action, data) values (null, old.id, 'handover_failed', jsonb_build_object('sqlstate', sqlstate));
  end;
  return old;
end $$;
create trigger community_before_user_delete before delete on auth.users for each row execute function community.on_user_delete();

-- Retention is Oneko's decision: nothing here runs on a schedule and there is no default interval.
create function community.purge(p_audit_older_than interval, p_reports_older_than interval) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a int; r int; t int;
begin
  delete from community.audit_log where at < now() - p_audit_older_than; get diagnostics a = row_count;
  delete from community.reports where status <> 'open' and created_at < now() - p_reports_older_than; get diagnostics r = row_count;
  delete from community.captcha_tickets where expires_at < now() - interval '2 days'; get diagnostics t = row_count;
  return jsonb_build_object('audit', a, 'reports', r, 'tickets', t);
end $$;

-- ───────────────────────── Turnstile: issuing (service_role only) and config ─────────────────────────
create function public.community_captcha_issue(p_user uuid, p_action text, p_token_hash bytea) returns text
language plpgsql security definer set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if p_action not in ('create', 'join', 'report') or p_token_hash is null or length(p_token_hash) <> 32 then raise exception 'INVALID_INPUT'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'AUTH_REQUIRED'; end if;
  perform community.lock_user(p_user);
  if (select count(*) from community.captcha_tickets where user_id = p_user and created_at > now() - interval '10 minutes') >= 20 then raise exception 'RATE_LIMITED'; end if;
  delete from community.captcha_tickets where expires_at < now() - interval '2 days';
  insert into community.captcha_tickets (ticket_hash, cf_token_hash, user_id, action, expires_at)
  values (extensions.digest(t, 'sha256'), p_token_hash, p_user, p_action, now() + interval '5 minutes');
  return t;
exception when unique_violation then raise exception 'CAPTCHA_INVALID';
end $$;
create function public.community_config() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('captchaRequired', community.captcha_required())
$$;

-- ───────────────────────── rewritten functions (same signature) ─────────────────────────
-- Public read: private links are shown to members of PUBLISHED communities, or to admins. A suspended community serves none.
create or replace function public.community_get(p_slug text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare g community.groups; u uuid := auth.uid(); r community.role; req community.request_status; res jsonb; show_links boolean;
begin
  select * into g from community.groups where slug = lower(btrim(p_slug));
  if not found or not community.can_view(g, u) then return null; end if;
  r := case when u is null then null else community.role_of(g.id, u) end;
  select status into req from community.join_requests where group_id = g.id and user_id = u order by created_at desc limit 1;
  show_links := g.status = 'published' or community.rank(r) >= 3;
  res := community.group_json(g) || jsonb_build_object(
    'links', case when show_links then coalesce((select jsonb_agg(jsonb_build_object('platform', platform, 'url', url, 'label', label, 'private', private) order by position)
      from community.links where group_id = g.id and (not private or r is not null)), '[]') else '[]'::jsonb end,
    'hiddenLinks', (select count(*) from community.links where group_id = g.id and private and (r is null or not show_links)),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'startsOn', starts_on, 'city', city, 'url', url) order by starts_on)
      from community.events where group_id = g.id and starts_on >= current_date and g.status = 'published'), '[]'),
    'me', jsonb_build_object('role', r, 'request', req, 'platformAdmin', u is not null and community.is_platform_admin(u)));
  return res;
end $$;

create or replace function public.community_profile_save(p_display_name text, p_adult boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); n text := btrim(coalesce(p_display_name, ''));
begin
  if p_adult is distinct from true then raise exception 'ADULT_REQUIRED'; end if;
  if length(n) not between 2 and 40 or n ~ '[<>\u0000-\u001f]' or not community.clean_line(n) then raise exception 'INVALID_NAME'; end if;
  insert into community.profiles (user_id, display_name, adult_confirmed_at) values (u, n, now())
  on conflict (user_id) do update set display_name = excluded.display_name, updated_at = now();
  return public.community_profile();
end $$;

-- F-11 · deleting my data removes what identifies me: requests (with their free-text messages), report authorship,
-- creator/decider references. The audit log keeps bare pseudonymous ids (security record; retention is Oneko's call).
create or replace function public.community_delete_me() returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  perform community.lock_user(u);
  perform community.handover(u);
  delete from community.members where user_id = u;
  delete from community.join_requests where user_id = u;
  update community.join_requests set decided_by = null where decided_by = u;
  update community.reports set reporter = null where reporter = u;
  update community.groups set created_by = null where created_by = u;
  update community.groups set verified_by = null where verified_by = u;
  update community.invites set created_by = null where created_by = u;
  delete from community.captcha_tickets where user_id = u;
  delete from community.profiles where user_id = u;
end $$;

create or replace function public.community_leave(p_group uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); r community.role;
begin
  if not exists (select 1 from community.groups where id = p_group) then return; end if;
  perform community.lock_group(p_group);
  r := community.role_of(p_group, u);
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

-- F-03/F-05 · create: user lock, ticket, then the same limits and validation as before.
drop function public.community_create(jsonb);
create function public.community_create(p jsonb, p_ticket text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult(); a uuid; s text; g community.groups; lang text[];
begin
  perform community.lock_user(u);
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
  perform community.consume_ticket(p_ticket, 'create');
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
exception
  when check_violation or not_null_violation or invalid_text_representation or string_data_right_truncation then raise exception 'INVALID_INPUT';
  when unique_violation then raise exception 'SLUG_TAKEN';
end $$;

-- F-04 · joining. An invitation is its own credential (no Turnstile: the token is not guessable and is spent atomically);
-- open joins and requests need a ticket.
drop function public.community_join(text, text, text);
create function public.community_join(p_slug text, p_message text default '', p_invite text default null, p_ticket text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult(); g community.groups; inv community.invites; gid uuid;
begin
  perform community.lock_user(u);
  select id into gid from community.groups where slug = lower(btrim(p_slug));
  if gid is null then raise exception 'NOT_FOUND'; end if;
  g := community.lock_group(gid);
  if g.status <> 'published' then raise exception 'NOT_FOUND'; end if;
  if community.role_of(g.id, u) is not null then return jsonb_build_object('state', 'member'); end if;
  if p_invite is not null then
    select * into inv from community.invites where token_hash = extensions.digest(p_invite, 'sha256') and group_id = g.id for update;
    if not found or inv.revoked_at is not null or inv.expires_at <= now() or inv.uses >= inv.max_uses then raise exception 'INVITE_INVALID'; end if;
    update community.invites set uses = uses + 1 where id = inv.id;
    insert into community.members (group_id, user_id) values (g.id, u);
    update community.join_requests set status = 'approved', decided_at = now() where group_id = g.id and user_id = u and status = 'pending';
    perform community.log(g.id, 'joined_by_invite', u, jsonb_build_object('invite', inv.id));
    return jsonb_build_object('state', 'member');
  end if;
  case g.membership_mode
    when 'open' then
      perform community.consume_ticket(p_ticket, 'join');
      insert into community.members (group_id, user_id) values (g.id, u);
      perform community.log(g.id, 'joined', u);
      return jsonb_build_object('state', 'member');
    when 'request' then
      perform community.consume_ticket(p_ticket, 'join');
      if (select count(*) from community.join_requests where user_id = u and status = 'pending') >= 20 then raise exception 'RATE_LIMITED'; end if;
      if exists (select 1 from community.join_requests where group_id = g.id and user_id = u and status = 'rejected' and decided_at > now() - interval '7 days') then
        raise exception 'RECENTLY_REJECTED'; end if;
      insert into community.join_requests (group_id, user_id, message) values (g.id, u, left(btrim(coalesce(p_message, '')), 500))
      on conflict (group_id, user_id) where status = 'pending' do nothing;
      return jsonb_build_object('state', 'pending');
    when 'invite' then raise exception 'INVITE_REQUIRED';
    else raise exception 'DIRECTORY_ONLY';
  end case;
exception when check_violation then raise exception 'INVALID_INPUT';
end $$;

drop function public.community_report(uuid, text, text);
create function public.community_report(p_group uuid, p_reason text, p_details text default '', p_ticket text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult();
begin
  perform community.lock_user(u);
  perform community.consume_ticket(p_ticket, 'report');
  if (select count(*) from community.reports where reporter = u and created_at > now() - interval '1 day') >= 10 then raise exception 'RATE_LIMITED'; end if;
  if not exists (select 1 from community.groups where id = p_group and status in ('published', 'suspended')) then raise exception 'NOT_FOUND'; end if;
  insert into community.reports (group_id, reporter, reason, details) values (p_group, u, p_reason, left(coalesce(p_details, ''), 1000))
  on conflict (group_id, reporter) where status = 'open' do nothing;
exception when check_violation then raise exception 'INVALID_INPUT';
end $$;

-- F-03/F-12 · administration: permission, lock, permission again, then act. Suspended and archived communities are frozen.
create or replace function public.community_admin(p_group uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r community.role := community.need_rank(p_group, 2); g community.groups; u uuid := auth.uid();
begin
  select * into g from community.groups where id = p_group;
  return community.group_json(g) || jsonb_build_object(
    'myRole', r,
    'verificationLapsed', g.verified_at is null and g.verification_lapsed_at is not null,
    'links', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'platform', platform, 'url', url, 'label', label, 'private', private) order by position)
      from community.links where group_id = g.id), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'name', coalesce(p.display_name, 'Former member'), 'message', q.message, 'at', q.created_at) order by q.created_at)
      from community.join_requests q left join community.profiles p on p.user_id = q.user_id where q.group_id = g.id and q.status = 'pending'), '[]'),
    'members', coalesce((select jsonb_agg(jsonb_build_object('ref', m.ref, 'self', m.user_id = u, 'name', coalesce(p.display_name, 'Member'), 'role', m.role, 'since', m.joined_at)
        order by community.rank(m.role) desc, m.joined_at)
      from community.members m left join community.profiles p on p.user_id = m.user_id where m.group_id = g.id), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'startsOn', starts_on, 'city', city, 'url', url) order by starts_on)
      from community.events where group_id = g.id and starts_on >= current_date - 1), '[]'),
    'invites', case when community.rank(r) >= 3 then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'expiresAt', expires_at, 'uses', uses, 'maxUses', max_uses) order by created_at desc)
      from community.invites where group_id = g.id and revoked_at is null and expires_at > now() and uses < max_uses), '[]') end,
    'openReports', (select count(*) from community.reports where group_id = g.id and status = 'open'));
end $$;

create or replace function public.community_decide(p_request uuid, p_approve boolean) returns void language plpgsql security definer set search_path = '' as $$
declare q community.join_requests; gid uuid;
begin
  perform community.need_user();
  if p_approve is null then raise exception 'INVALID_INPUT'; end if;
  select group_id into gid from community.join_requests where id = p_request;
  if gid is null then raise exception 'NOT_FOUND'; end if;
  perform community.admit(gid, 2);
  select * into q from community.join_requests where id = p_request for update;
  if q.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  update community.join_requests set status = case when p_approve then 'approved' else 'rejected' end::community.request_status,
    decided_at = now(), decided_by = auth.uid() where id = q.id;
  if p_approve then insert into community.members (group_id, user_id) values (q.group_id, q.user_id) on conflict do nothing; end if;
  perform community.log(q.group_id, case when p_approve then 'request_approved' else 'request_rejected' end, q.user_id);
end $$;

drop function public.community_set_role(uuid, uuid, text);
create function public.community_set_role(p_group uuid, p_member uuid, p_role text) returns void language plpgsql security definer set search_path = '' as $$
declare mine community.role; tu uuid; theirs community.role; target community.role;
begin
  mine := (community.admit(p_group, 3)).r;
  target := p_role::community.role;
  select user_id, role into tu, theirs from community.members where group_id = p_group and ref = p_member;
  if tu is null then raise exception 'NOT_FOUND'; end if;
  if target = 'owner' or tu = auth.uid() then raise exception 'FORBIDDEN'; end if;
  if community.rank(theirs) >= community.rank(mine) or community.rank(target) >= community.rank(mine) then raise exception 'FORBIDDEN'; end if;
  update community.members set role = target where group_id = p_group and ref = p_member;
  perform community.log(p_group, 'role_changed', tu, jsonb_build_object('from', theirs, 'to', target));
exception when invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

drop function public.community_remove_member(uuid, uuid);
create function public.community_remove_member(p_group uuid, p_member uuid) returns void language plpgsql security definer set search_path = '' as $$
declare mine community.role; tu uuid; theirs community.role;
begin
  mine := (community.admit(p_group, 2, false)).r;
  select user_id, role into tu, theirs from community.members where group_id = p_group and ref = p_member;
  if tu is null then return; end if;
  if tu = auth.uid() or community.rank(theirs) >= community.rank(mine) then raise exception 'FORBIDDEN'; end if;
  delete from community.members where group_id = p_group and ref = p_member;
  perform community.log(p_group, 'member_removed', tu);
end $$;

drop function public.community_transfer(uuid, uuid);
create function public.community_transfer(p_group uuid, p_member uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); tu uuid;
begin
  perform community.admit(p_group, 4, false);
  select user_id into tu from community.members where group_id = p_group and ref = p_member;
  if tu is null or tu = u then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from community.profiles where user_id = tu) then raise exception 'FORBIDDEN'; end if;
  update community.members set role = 'admin' where group_id = p_group and user_id = u;
  update community.members set role = 'owner' where group_id = p_group and user_id = tu;
  perform community.log(p_group, 'ownership_transferred', tu);
end $$;

-- F-06 · content changes on a verified community remove the badge (the team re-reviews). Audit keeps field names only.
create or replace function public.community_update(p_group uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare g community.groups; lang text[]; nname text; ndesc text; nrules text; ncity text; changed text[] := '{}'; lapse boolean;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
  g := (community.admit(p_group, 3)).g;
  select coalesce(array_agg(x), '{}') into lang from (
    select distinct lower(v) x from jsonb_array_elements_text(coalesce(p -> 'languages', '[]')) v where v ~ '^[a-zA-Z]{2,3}$' limit 8) l;
  nname := coalesce(community.input(p, 'name', 80), g.name);
  ndesc := coalesce(left(p ->> 'description', 2000), g.description);
  nrules := coalesce(left(p ->> 'rules', 2000), g.rules);
  ncity := case when p ? 'city' then community.input(p, 'city', 80) else g.city end;
  if nname is distinct from g.name then changed := array_append(changed, 'name'); end if;
  if ndesc is distinct from g.description then changed := array_append(changed, 'description'); end if;
  if nrules is distinct from g.rules then changed := array_append(changed, 'rules'); end if;
  if ncity is distinct from g.city then changed := array_append(changed, 'city'); end if;
  lapse := g.verified_at is not null and cardinality(changed) > 0;
  update community.groups set
    name = nname, description = ndesc, rules = nrules, city = ncity,
    languages = case when p ? 'languages' then lang else languages end,
    membership_mode = coalesce((p ->> 'membershipMode')::community.membership_mode, membership_mode),
    visibility = coalesce((p ->> 'visibility')::community.visibility, visibility),
    verified_at = case when lapse then null else verified_at end,
    verified_by = case when lapse then null else verified_by end,
    verification_lapsed_at = case when lapse then now() else verification_lapsed_at end,
    updated_at = now()
  where id = p_group;                       -- country, artist, slug, status and verification are not editable here
  perform community.log(p_group, 'settings_updated', null, jsonb_build_object('changed', to_jsonb(changed), 'verificationLapsed', lapse));
exception when check_violation or invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

create or replace function public.community_set_links(p_group uuid, p_links jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare g community.groups; l jsonb; i int := 0; pf community.platform; old_sig jsonb; new_sig jsonb := '[]'; lapse boolean;
begin
  g := (community.admit(p_group, 3)).g;
  if jsonb_typeof(p_links) is distinct from 'array' or jsonb_array_length(p_links) > 12 then raise exception 'INVALID_INPUT'; end if;
  select coalesce(jsonb_agg(jsonb_build_array(platform, url, private) order by position), '[]') into old_sig from community.links where group_id = p_group;
  delete from community.links where group_id = p_group;
  for l in select * from jsonb_array_elements(p_links) loop
    if jsonb_typeof(l) is distinct from 'object' or l ->> 'platform' is null then raise exception 'INVALID_INPUT'; end if;
    pf := (l ->> 'platform')::community.platform;
    if not community.safe_url(pf, l ->> 'url') then raise exception 'UNSAFE_URL'; end if;
    insert into community.links (group_id, platform, url, label, private, position)
    values (p_group, pf, l ->> 'url', left(coalesce(l ->> 'label', ''), 60), coalesce((l ->> 'private')::boolean, true), i);
    new_sig := new_sig || jsonb_build_array(jsonb_build_array(pf, l ->> 'url', coalesce((l ->> 'private')::boolean, true)));
    i := i + 1;
  end loop;
  lapse := g.verified_at is not null and new_sig is distinct from old_sig;
  if lapse then
    update community.groups set verified_at = null, verified_by = null, verification_lapsed_at = now(), updated_at = now() where id = p_group;
  end if;
  perform community.log(p_group, 'links_updated', null, jsonb_build_object('count', i, 'verificationLapsed', lapse));
exception when invalid_text_representation or check_violation or not_null_violation then raise exception 'INVALID_INPUT';
end $$;

create or replace function public.community_event_add(p_group uuid, p_title text, p_starts_on date, p_city text default null, p_url text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform community.admit(p_group, 3);
  if p_starts_on is null or p_starts_on < current_date or p_starts_on > current_date + 730 then raise exception 'INVALID_INPUT'; end if;
  if p_url is not null and p_url <> '' and not community.safe_url('website', p_url) then raise exception 'UNSAFE_URL'; end if;
  if (select count(*) from community.events where group_id = p_group and starts_on >= current_date) >= 30 then raise exception 'RATE_LIMITED'; end if;
  insert into community.events (group_id, title, starts_on, city, url) values (p_group, btrim(p_title), p_starts_on, nullif(btrim(coalesce(p_city, '')), ''), nullif(p_url, ''));
  perform community.log(p_group, 'event_added');
exception when check_violation or not_null_violation then raise exception 'INVALID_INPUT';
end $$;

create or replace function public.community_event_remove(p_event uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  perform community.need_user();
  select group_id into g from community.events where id = p_event;
  if g is null then return; end if;
  perform community.admit(g, 3, false);
  delete from community.events where id = p_event;
end $$;

create or replace function public.community_invite_create(p_group uuid, p_days int default 7, p_max_uses int default 1) returns text
language plpgsql security definer set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  perform community.admit(p_group, 3);
  if p_days not between 1 and 30 or p_max_uses not between 1 and 500 then raise exception 'INVALID_INPUT'; end if;
  if (select count(*) from community.invites where group_id = p_group and revoked_at is null and expires_at > now()) >= 20 then raise exception 'RATE_LIMITED'; end if;
  insert into community.invites (group_id, token_hash, created_by, expires_at, max_uses) values (p_group, extensions.digest(t, 'sha256'), auth.uid(), now() + make_interval(days => p_days), p_max_uses);
  perform community.log(p_group, 'invite_created', null, jsonb_build_object('days', p_days, 'maxUses', p_max_uses));
  return t;
end $$;

create or replace function public.community_invite_revoke(p_invite uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  perform community.need_user();
  select group_id into g from community.invites where id = p_invite;
  if g is null then return; end if;
  perform community.admit(g, 3, false);
  update community.invites set revoked_at = now() where id = p_invite and revoked_at is null;
  perform community.log(g, 'invite_revoked', p_invite);
end $$;

create or replace function public.community_archive(p_group uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g community.groups;
begin
  g := (community.admit(p_group, 4, false)).g;
  if g.status = 'suspended' then raise exception 'SUSPENDED'; end if;     -- an owner cannot erase a suspension by archiving
  update community.groups set status = 'archived', updated_at = now() where id = p_group;
  perform community.log(p_group, 'archived');
end $$;

-- ───────────────────────── platform (Oneko) ─────────────────────────
-- Staff see the links of the communities they review (they need them to catch scams). Never member lists or emails.
create or replace function public.community_review_queue() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(community.group_json(g) || jsonb_build_object('createdAt', g.created_at,
        'links', (select coalesce(jsonb_agg(jsonb_build_object('platform', l.platform, 'url', l.url, 'private', l.private) order by l.position), '[]') from community.links l where l.group_id = g.id)) order by g.created_at)
      from community.groups g where g.status = 'pending_review'), '[]'),
    'reported', coalesce((select jsonb_agg(community.group_json(g) || jsonb_build_object('reports',
        (select jsonb_agg(jsonb_build_object('id', r.id, 'reason', r.reason, 'details', r.details, 'at', r.created_at)) from community.reports r where r.group_id = g.id and r.status = 'open'),
        'links', (select coalesce(jsonb_agg(jsonb_build_object('platform', l.platform, 'url', l.url, 'private', l.private) order by l.position), '[]') from community.links l where l.group_id = g.id)))
      from community.groups g where exists (select 1 from community.reports r where r.group_id = g.id and r.status = 'open')), '[]'),
    'lapsed', coalesce((select jsonb_agg(community.group_json(g) || jsonb_build_object('lapsedAt', g.verification_lapsed_at) order by g.verification_lapsed_at)
      from community.groups g where g.status = 'published' and g.verified_at is null and g.verification_lapsed_at is not null), '[]'),
    'ownerless', coalesce((select jsonb_agg(community.group_json(g)) from community.groups g
      where g.status in ('published', 'pending_review', 'suspended') and not exists (select 1 from community.members m where m.group_id = g.id and m.role = 'owner')), '[]'));
end $$;

create or replace function public.community_review(p_group uuid, p_status text default null, p_verified boolean default null, p_close_reports boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); g community.groups; ns community.status;
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  g := community.lock_group(p_group);
  ns := coalesce(p_status::community.status, g.status);
  if p_verified is true and ns <> 'published' then raise exception 'INVALID_INPUT'; end if;     -- only a published community can be verified
  update community.groups set
    status = ns,
    verified_at = case when p_verified is null then verified_at when p_verified then coalesce(verified_at, now()) else null end,
    verified_by = case when p_verified is null then verified_by when p_verified then u else null end,
    verification_lapsed_at = case when p_verified is null then verification_lapsed_at else null end,   -- any explicit decision closes the re-review
    updated_at = now()
  where id = p_group;
  if p_close_reports then update community.reports set status = 'resolved' where group_id = p_group and status = 'open'; end if;
  perform community.log(p_group, 'platform_review', null, jsonb_build_object('status', p_status, 'verified', p_verified,
    'selfReview', community.role_of(p_group, u) is not null));
exception when invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

-- ───────────────────────── grants (explicit per function; no pattern matching) ─────────────────────────
revoke all on all functions in schema community from public, anon, authenticated;
do $$
declare f text;
  anon_ok text[] := array['community_artists()', 'community_country_counts(text)', 'community_directory(text,text,text,text,integer,integer)', 'community_get(text)', 'community_config()'];
  user_ok text[] := array['community_profile()', 'community_profile_save(text,boolean)', 'community_delete_me()', 'community_create(jsonb,text)', 'community_join(text,text,text,text)',
    'community_withdraw(uuid)', 'community_leave(uuid)', 'community_mine()', 'community_report(uuid,text,text,text)', 'community_admin(uuid)', 'community_decide(uuid,boolean)',
    'community_set_role(uuid,uuid,text)', 'community_remove_member(uuid,uuid)', 'community_transfer(uuid,uuid)', 'community_update(uuid,jsonb)', 'community_set_links(uuid,jsonb)',
    'community_event_add(uuid,text,date,text,text)', 'community_event_remove(uuid)', 'community_invite_create(uuid,integer,integer)', 'community_invite_revoke(uuid)',
    'community_archive(uuid)', 'community_review_queue()', 'community_review(uuid,text,boolean,boolean)'];
  svc_only text[] := array['community_captcha_issue(uuid,text,bytea)'];
begin
  foreach f in array anon_ok || user_ok || svc_only loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
  foreach f in array anon_ok loop execute format('grant execute on function public.%s to anon, authenticated', f); end loop;
  foreach f in array user_ok loop execute format('grant execute on function public.%s to authenticated', f); end loop;
  foreach f in array svc_only loop execute format('grant execute on function public.%s to service_role', f); end loop;
end $$;
