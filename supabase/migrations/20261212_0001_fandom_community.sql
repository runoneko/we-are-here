-- We Are Here · foundation schema (fandom + community)
-- Run in a Supabase BRANCH first. Never run automatically on production. Rollback: supabase/rollback/20261212_0001_rollback.sql
--
-- Access model (same as I Was There): clients never read or write these tables directly. Every table has RLS enabled
-- with NO policies and no grants to anon/authenticated, so PostgREST cannot touch them. All access goes through the
-- SECURITY DEFINER functions at the end of this file, which check identity, role and state on every call.
-- auth.users is reused as the identity. Nothing here reads or exposes email addresses.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;   -- Supabase already has it in "extensions"

-- ───────────────────────── shared artist catalogue ─────────────────────────
-- Neutral schema so I Was There (concert.shows.artist is free text today) can reference the same rows later.
create schema if not exists fandom;
create table fandom.artists (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 2 and 60),
  name text not null check (length(btrim(name)) between 1 and 80),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create schema if not exists community;

-- Oneko staff only. Assigned by hand in the SQL editor; no function can add rows.
create table community.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- App profile for We Are Here. Separate from concert.profiles: different moderation and an 18+ requirement.
-- Shared identity (auth.users) is the bridge; a shared fandom.profiles can replace this later.
create table community.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (length(btrim(display_name)) between 2 and 40 and display_name !~ '[<>\u0000-\u001f]'),
  adult_confirmed_at timestamptz not null,           -- self-declared 18+; required to create or join communities
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create type community.membership_mode as enum ('open', 'request', 'invite', 'directory');
create type community.visibility as enum ('public', 'unlisted');
create type community.status as enum ('pending_review', 'published', 'suspended', 'archived');
create type community.role as enum ('owner', 'admin', 'moderator', 'member');
create type community.request_status as enum ('pending', 'approved', 'rejected', 'withdrawn');
create type community.platform as enum ('whatsapp', 'telegram', 'facebook', 'discord', 'instagram', 'x', 'website', 'other');

create table community.groups (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 60),
  artist_id uuid not null references fandom.artists(id),
  name text not null check (length(btrim(name)) between 3 and 80),
  description text not null default '' check (length(description) <= 2000),
  rules text not null default '' check (length(rules) <= 2000),
  country text not null check (country ~ '^[A-Z]{2}$'),
  city text check (city is null or length(btrim(city)) between 1 and 80),
  languages text[] not null default '{}' check (cardinality(languages) <= 8),
  membership_mode community.membership_mode not null default 'request',
  visibility community.visibility not null default 'public',
  status community.status not null default 'pending_review',
  verified_at timestamptz,
  verified_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index groups_directory on community.groups (country, artist_id) where status = 'published' and visibility = 'public';
create index groups_creator on community.groups (created_by, created_at);

create table community.members (
  group_id uuid not null references community.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role community.role not null default 'member',
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create unique index one_owner_per_group on community.members (group_id) where role = 'owner';
create index members_by_user on community.members (user_id);

create table community.join_requests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references community.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  message text not null default '' check (length(message) <= 500),
  status community.request_status not null default 'pending',
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null
);
create unique index one_pending_request on community.join_requests (group_id, user_id) where status = 'pending';
create index requests_pending on community.join_requests (group_id, created_at) where status = 'pending';

-- Only a SHA-256 hash of an invite token is stored; the token itself is shown once to the admin who creates it.
create table community.invites (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references community.groups(id) on delete cascade,
  token_hash bytea not null unique,
  created_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null,
  max_uses int not null default 1 check (max_uses between 1 and 500),
  uses int not null default 0,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table community.links (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references community.groups(id) on delete cascade,
  platform community.platform not null,
  url text not null check (length(url) <= 300 and url ~ '^https://'),
  label text not null default '' check (length(label) <= 60),
  private boolean not null default true,              -- private by default: only members can see it
  position int not null default 0
);
create index links_by_group on community.links (group_id, position);

create table community.events (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references community.groups(id) on delete cascade,
  title text not null check (length(btrim(title)) between 3 and 100),
  starts_on date not null,
  city text check (city is null or length(city) <= 80),
  url text check (url is null or (length(url) <= 300 and url ~ '^https://')),
  created_at timestamptz not null default now()
);
create index events_upcoming on community.events (group_id, starts_on);

create table community.reports (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references community.groups(id) on delete cascade,
  reporter uuid references auth.users(id) on delete set null,
  reason text not null check (reason in ('spam', 'scam', 'harmful', 'impersonation', 'minors', 'other')),
  details text not null default '' check (length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now()
);
create index reports_open on community.reports (group_id) where status = 'open';
create unique index one_open_report_per_user on community.reports (group_id, reporter) where status = 'open';

create table community.audit_log (
  id bigint generated always as identity primary key,
  group_id uuid references community.groups(id) on delete set null,
  actor uuid,                                          -- kept as a bare id so the log survives account deletion
  action text not null,
  target uuid,
  data jsonb not null default '{}',
  at timestamptz not null default now()
);
create index audit_by_group on community.audit_log (group_id, at desc);

-- Lock everything down: RLS on, no policies, no table grants. Functions below are the only door.
do $$ declare t text; begin
  for t in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname in ('community', 'fandom') loop
    execute 'alter table ' || t || ' enable row level security';
    execute 'alter table ' || t || ' force row level security';
    execute 'revoke all on ' || t || ' from public, anon, authenticated';
  end loop;
end $$;
revoke all on schema community, fandom from public, anon, authenticated;

-- ───────────────────────── helpers (not callable by clients) ─────────────────────────
create function community.me() returns uuid language sql stable security definer set search_path = '' as $$
  select auth.uid()
$$;
create function community.need_user() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'AUTH_REQUIRED'; end if;
  if coalesce((current_setting('request.jwt.claims', true)::jsonb ->> 'is_anonymous')::boolean, false) then raise exception 'ACCOUNT_REQUIRED'; end if;
  return u;
end $$;
create function community.need_adult() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  if not exists (select 1 from community.profiles where user_id = u) then raise exception 'PROFILE_REQUIRED'; end if;
  return u;
end $$;
create function community.is_platform_admin(u uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from community.platform_admins where user_id = u)
$$;
create function community.role_of(g uuid, u uuid) returns community.role language sql stable security definer set search_path = '' as $$
  select role from community.members where group_id = g and user_id = u
$$;
-- rank: owner 4 > admin 3 > moderator 2 > member 1 > none 0
create function community.rank(r community.role) returns int language sql immutable set search_path = '' as $$
  select case r when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'member' then 1 else 0 end
$$;
create function community.need_rank(g uuid, minimum int) returns community.role language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user(); r community.role := community.role_of(g, u);
begin
  if community.rank(r) < minimum then raise exception 'FORBIDDEN'; end if;
  return r;
end $$;
create function community.log(g uuid, action text, target uuid default null, data jsonb default '{}') returns void language sql security definer set search_path = '' as $$
  insert into community.audit_log (group_id, actor, action, target, data) values (g, auth.uid(), action, target, data)
$$;
-- Public routes the app owns; a community or artist slug can never take one of these.
create function community.reserved(s text) returns boolean language sql immutable set search_path = '' as $$
  select s = any (array['community','communities','my-communities','profile','settings','admin','new','register','search','about','privacy',
    'terms','api','auth','login','logout','signin','signup','help','support','assets','static','www','app','artists','artist','country','countries'])
$$;
-- Host allow-list per platform; plain https only, no credentials, no IP literals, no ports.
create function community.safe_url(p community.platform, u text) returns boolean language plpgsql immutable set search_path = '' as $$
declare host text; m text[];
begin
  if u is null or length(u) > 300 or u !~ '^https://[^/?#\s]+([/?#][^\s]*)?$' then return false; end if;
  m := regexp_match(u, '^https://([^/?#]+)'); host := lower(m[1]);
  if host ~ '[@:]' or host ~ '^[0-9.]+$' or host ~ '^\[' or host !~ '\.' then return false; end if;
  return case p
    when 'whatsapp' then host in ('chat.whatsapp.com', 'wa.me', 'whatsapp.com', 'www.whatsapp.com')
    when 'telegram' then host in ('t.me', 'telegram.me')
    when 'facebook' then host in ('facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.com')
    when 'discord' then host in ('discord.gg', 'discord.com', 'www.discord.com')
    when 'instagram' then host in ('instagram.com', 'www.instagram.com')
    when 'x' then host in ('x.com', 'twitter.com', 'www.x.com', 'www.twitter.com')
    else true end;
end $$;
create function community.group_json(g community.groups) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', g.id, 'slug', g.slug, 'name', g.name, 'description', g.description, 'rules', g.rules,
    'country', g.country, 'city', g.city, 'languages', to_jsonb(g.languages), 'membershipMode', g.membership_mode,
    'visibility', g.visibility, 'status', g.status, 'verified', g.verified_at is not null,
    'artist', (select jsonb_build_object('slug', a.slug, 'name', a.name) from fandom.artists a where a.id = g.artist_id),
    'memberCount', (select count(*) from community.members m where m.group_id = g.id),
    'platforms', coalesce((select jsonb_agg(distinct l.platform) from community.links l where l.group_id = g.id), '[]'))
$$;
-- A group is publicly readable only when published (unlisted: by direct slug only). Members and platform admins see more.
create function community.can_view(g community.groups, u uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select g.status = 'published' or (u is not null and (community.role_of(g.id, u) is not null or community.is_platform_admin(u)))
$$;
create function community.input(p jsonb, k text, maxlen int) returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(left(p ->> k, maxlen + 1)), '')
$$;

-- ───────────────────────── public reads (anon + authenticated) ─────────────────────────
create function public.community_artists() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', slug, 'name', name) order by name), '[]') from fandom.artists where active
$$;

create function public.community_country_counts(p_artist text default null) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(country, n), '{}') from (
    select g.country, count(*) n from community.groups g join fandom.artists a on a.id = g.artist_id
    where g.status = 'published' and g.visibility = 'public' and a.active and (p_artist is null or a.slug = p_artist)
    group by g.country) x
$$;

create function public.community_directory(p_country text, p_artist text default null, p_city text default null,
  p_platform text default null, p_limit int default 30, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if p_country is null or p_country !~ '^[A-Z]{2}$' or p_limit not between 1 and 50 or p_offset not between 0 and 5000 then raise exception 'INVALID_INPUT'; end if;
  with matching as (
    select g.* from community.groups g join fandom.artists a on a.id = g.artist_id
    where g.status = 'published' and g.visibility = 'public' and a.active and g.country = p_country
      and (p_artist is null or a.slug = p_artist)
      and (p_city is null or lower(g.city) = lower(btrim(p_city)))
      and (p_platform is null or exists (select 1 from community.links l where l.group_id = g.id and l.platform::text = p_platform)))
  select jsonb_build_object(
    'total', (select count(*) from matching),
    'cities', coalesce((select jsonb_agg(distinct city) from matching where city is not null), '[]'),
    'items', coalesce((select jsonb_agg(community.group_json(m) order by (m.verified_at is not null) desc, m.name)
      from (select * from matching order by (verified_at is not null) desc, name limit p_limit offset p_offset) m), '[]'))
  into res;
  return res;
end $$;

-- One community page. Private links and private fields only for members; nothing about other members except a count.
create function public.community_get(p_slug text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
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

-- ───────────────────────── profile ─────────────────────────
create function public.community_profile() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  return (select jsonb_build_object('displayName', display_name, 'adult', true, 'since', created_at,
    'platformAdmin', community.is_platform_admin(u)) from community.profiles where user_id = u);
end $$;

create function public.community_profile_save(p_display_name text, p_adult boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); n text := btrim(coalesce(p_display_name, ''));
begin
  if p_adult is distinct from true then raise exception 'ADULT_REQUIRED'; end if;
  if length(n) not between 2 and 40 or n ~ '[<>\u0000-\u001f]' then raise exception 'INVALID_NAME'; end if;
  insert into community.profiles (user_id, display_name, adult_confirmed_at) values (u, n, now())
  on conflict (user_id) do update set display_name = excluded.display_name, updated_at = now();
  return public.community_profile();
end $$;

-- Leaves every community and removes the We Are Here profile. Owned communities pass to the highest-ranked
-- remaining admin/moderator/member; a community with no one left is archived. The auth account itself is not deleted here.
create function public.community_delete_me() returns void language plpgsql security definer set search_path = '' as $$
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

-- ───────────────────────── creating and joining ─────────────────────────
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

create function public.community_withdraw(p_group uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  update community.join_requests set status = 'withdrawn', decided_at = now() where group_id = p_group and user_id = u and status = 'pending';
end $$;

create function public.community_leave(p_group uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); r community.role := community.role_of(p_group, u);
begin
  if r is null then return; end if;
  if r = 'owner' then raise exception 'OWNER_MUST_TRANSFER'; end if;
  delete from community.members where group_id = p_group and user_id = u;
  perform community.log(p_group, 'left', u);
end $$;

create function public.community_mine() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  return jsonb_build_object(
    'memberships', coalesce((select jsonb_agg(community.group_json(g) || jsonb_build_object('role', m.role,
        'pendingRequests', case when community.rank(m.role) >= 2 then (select count(*) from community.join_requests r where r.group_id = g.id and r.status = 'pending') end)
        order by g.name)
      from community.members m join community.groups g on g.id = m.group_id where m.user_id = u and g.status <> 'archived'), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('group', g.id, 'slug', g.slug, 'name', g.name, 'status', r.status, 'at', r.created_at) order by r.created_at desc)
      from community.join_requests r join community.groups g on g.id = r.group_id where r.user_id = u and r.status in ('pending', 'rejected')
      and r.created_at > now() - interval '60 days'), '[]'));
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

-- ───────────────────────── community administration ─────────────────────────
-- Permission matrix (rank): view panel + decide requests ≥ moderator(2); settings, links, events, invites, roles ≥ admin(3);
-- transfer ownership and archive = owner(4). Verification and publishing = platform admins only (never community roles).
create function public.community_admin(p_group uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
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

create function public.community_decide(p_request uuid, p_approve boolean) returns void language plpgsql security definer set search_path = '' as $$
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

create function public.community_update(p_group uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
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

-- Replaces the whole link list. Each URL must pass the platform's host allow-list.
create function public.community_set_links(p_group uuid, p_links jsonb) returns void language plpgsql security definer set search_path = '' as $$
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

create function public.community_event_add(p_group uuid, p_title text, p_starts_on date, p_city text default null, p_url text default null) returns void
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

create function public.community_event_remove(p_event uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  select group_id into g from community.events where id = p_event;
  if g is null then return; end if;
  perform community.need_rank(g, 3);
  delete from community.events where id = p_event;
end $$;

-- Returns the raw token ONCE. Only its hash is stored.
create function public.community_invite_create(p_group uuid, p_days int default 7, p_max_uses int default 1) returns text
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

create function public.community_invite_revoke(p_invite uuid) returns void language plpgsql security definer set search_path = '' as $$
declare g uuid;
begin
  select group_id into g from community.invites where id = p_invite;
  if g is null then return; end if;
  perform community.need_rank(g, 3);
  update community.invites set revoked_at = now() where id = p_invite and revoked_at is null;
  perform community.log(g, 'invite_revoked', p_invite);
end $$;

create function public.community_archive(p_group uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform community.need_rank(p_group, 4);
  update community.groups set status = 'archived', updated_at = now() where id = p_group;
  perform community.log(p_group, 'archived');
end $$;

-- ───────────────────────── platform (Oneko) ─────────────────────────
create function public.community_review_queue() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(community.group_json(g) || jsonb_build_object('createdAt', g.created_at) order by g.created_at) from community.groups g where g.status = 'pending_review'), '[]'),
    'reported', coalesce((select jsonb_agg(community.group_json(g) || jsonb_build_object('reports',
        (select jsonb_agg(jsonb_build_object('id', r.id, 'reason', r.reason, 'details', r.details, 'at', r.created_at)) from community.reports r where r.group_id = g.id and r.status = 'open')))
      from community.groups g where exists (select 1 from community.reports r where r.group_id = g.id and r.status = 'open')), '[]'));
end $$;

create function public.community_review(p_group uuid, p_status text default null, p_verified boolean default null, p_close_reports boolean default false) returns void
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

-- ───────────────────────── grants ─────────────────────────
revoke all on all functions in schema community from public, anon, authenticated;
revoke all on all functions in schema fandom from public, anon, authenticated;
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'community\_%' loop
    execute 'revoke all on function ' || f || ' from public';
    execute 'grant execute on function ' || f || ' to authenticated';
    if f ~ '^community_(artists|country_counts|directory|get)\(' then execute 'grant execute on function ' || f || ' to anon'; end if;
  end loop;
end $$;

-- Backstreet Boys is the first fandom.
insert into fandom.artists (slug, name) values ('backstreet-boys', 'Backstreet Boys') on conflict (slug) do nothing;
