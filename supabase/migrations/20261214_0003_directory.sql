-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- We Are Here · 0003 · Directory & discovery (Pass 04–05)
-- Incremental: nothing in 0001/0002 is edited. Existing communities keep their ids, slugs, members, links and events.
-- New: categories, geographic scope (international without a country), several artists per community (or none), more platforms,
-- Listed vs Managed communities, ownership claims, correction/removal requests, artist requests, favourites, meetups,
-- community images (private storage bucket), search + pagination, duplicate detection, self-review protection.
-- Never touched: fandom.artists rows, concert.*, other apps' objects, auth.*.
-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
create extension if not exists pg_trgm with schema extensions;

-- ───────────────────────── 1. helpers ─────────────────────────
-- Accent- and case-insensitive key for names (used for search and duplicate detection). Pure function, no extension needed.
create function community.norm(t text) returns text language sql immutable parallel safe set search_path = '' as $$
  select btrim(regexp_replace(translate(lower(coalesce(t, '')),
    'áàâäãåāăąçćčďéèêëēėęěğíìîïīįıłñńňóòôöõøōőřśšşťúùûüūůűųýÿźżž',
    'aaaaaaaaaccc' || 'd' || 'eeeeeeee' || 'g' || 'iiiiiii' || 'l' || 'nnn' || 'oooooooo' || 'r' || 'sss' || 't' || 'uuuuuuuu' || 'yyzzz'),
    '[^a-z0-9]+', ' ', 'g'))
$$;
-- Normalised form of a link, to find the same community registered twice (host without www/m., no query, no fragment, no trailing slash).
create function community.norm_url(u text) returns text language sql immutable parallel safe set search_path = '' as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(u, '')), '^https://(www\.|m\.|old\.)?', ''), '[?#].*$', ''), '/+$', ''),
    '^(telegram\.me|fb\.com|twitter\.com)/', '\1/')
$$;
create or replace function community.safe_url(p community.platform, u text) returns boolean language plpgsql immutable set search_path = '' as $$
declare host text; m text[];
begin
  if u is null or length(u) > 300 or u !~ '^https://[^/?#\s]+([/?#][^\s]*)?$' then return false; end if;
  m := regexp_match(u, '^https://([^/?#]+)'); host := lower(m[1]);
  if host ~ '[@:]' or host ~ '^[0-9.]+$' or host ~ '^\[' or host !~ '\.' then return false; end if;
  return case p::text
    when 'whatsapp' then host in ('chat.whatsapp.com', 'wa.me', 'whatsapp.com', 'www.whatsapp.com')
    when 'telegram' then host in ('t.me', 'telegram.me')
    when 'facebook' then host in ('facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.com')
    when 'discord' then host in ('discord.gg', 'discord.com', 'www.discord.com')
    when 'instagram' then host in ('instagram.com', 'www.instagram.com')
    when 'x' then host in ('x.com', 'twitter.com', 'www.x.com', 'www.twitter.com')
    when 'reddit' then host in ('reddit.com', 'www.reddit.com', 'old.reddit.com', 'redd.it')
    when 'tiktok' then host in ('tiktok.com', 'www.tiktok.com', 'vm.tiktok.com')
    when 'youtube' then host in ('youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be')
    else true end;
end $$;

-- ───────────────────────── 2. classification, scope, management ─────────────────────────
create type community.scope as enum ('local', 'regional', 'national', 'international');
create type community.category as enum ('fan_club', 'local_community', 'global_community', 'concert_community', 'tour_community', 'fan_project', 'collector_community', 'fan_media', 'other');
create type community.management as enum ('managed', 'listed');
create type community.link_purpose as enum ('participation', 'information');

alter table community.groups
  add column scope community.scope not null default 'national',   -- older writers that know nothing about scope get a country-wide community
  add column region text,
  add column category community.category not null default 'other',
  add column categories community.category[] not null default '{}',
  add column management community.management not null default 'managed',
  add column logo_path text, add column banner_path text, add column media_version integer not null default 0,
  add column published_at timestamptz,
  add column name_norm text not null default '',
  add column search_extra text not null default '',
  add column search_doc tsvector;
alter table community.groups alter column country drop not null, alter column artist_id drop not null;
-- existing rows: a community registered with a city is a local one, without a city a country-wide one
update community.groups set scope = 'local' where city is not null;
update community.groups set published_at = created_at where status = 'published' and published_at is null;
update community.groups set name_norm = community.norm(name);
alter table community.groups
  add constraint groups_scope_country check ((scope = 'international' and country is null and city is null) or (scope <> 'international' and country is not null)),
  add constraint groups_local_city check (scope <> 'local' or city is not null),
  add constraint groups_region_ok check (region is null or (scope = 'regional' and length(btrim(region)) between 2 and 80 and community.clean_line(region))),
  add constraint groups_categories_ok check (cardinality(categories) <= 3 and not (category = any (categories))),
  add constraint groups_listed_directory_only check (management = 'managed' or membership_mode = 'directory'),
  add constraint groups_media_paths check ((logo_path is null or logo_path ~ '^[0-9a-f-]{36}/logo-[0-9a-f]{32}\.(jpg|png)$') and (banner_path is null or banner_path ~ '^[0-9a-f-]{36}/banner-[0-9a-f]{32}\.(jpg|png)$'));

create function community.groups_derive() returns trigger language plpgsql set search_path = '' as $$
begin
  new.name_norm := community.norm(new.name);
  new.search_doc := setweight(to_tsvector('simple', community.norm(new.name)), 'A')
    || setweight(to_tsvector('simple', community.norm(coalesce(new.city, '') || ' ' || coalesce(new.region, '') || ' ' || new.search_extra)), 'B')
    || setweight(to_tsvector('simple', community.norm(left(new.description, 600))), 'C');
  if new.status = 'published' and new.published_at is null then new.published_at := now(); end if;
  return new;
end $$;
create trigger groups_derive before insert or update on community.groups for each row execute function community.groups_derive();
update community.groups set name = name;                                   -- fills search_doc for existing rows
alter table community.groups alter column search_doc set not null;

-- indexes for the directory (partial: only what the public directory can ever show)
create index groups_pub_recent on community.groups (published_at desc, id) where status = 'published' and visibility = 'public';
create index groups_pub_name on community.groups (name_norm, id) where status = 'published' and visibility = 'public';
create index groups_pub_country on community.groups (country, scope) where status = 'published' and visibility = 'public';
create index groups_search_doc on community.groups using gin (search_doc) where status = 'published' and visibility = 'public';
create index groups_name_trgm on community.groups using gin (name_norm extensions.gin_trgm_ops) where status = 'published' and visibility = 'public';
create index groups_languages on community.groups using gin (languages) where status = 'published' and visibility = 'public';
create index groups_categories on community.groups using gin (categories) where status = 'published' and visibility = 'public';
create index groups_name_norm on community.groups (name_norm);

-- ───────────────────────── 3. several artists per community (or none) ─────────────────────────
-- fandom.artists stays the ONLY catalogue. groups.artist_id is kept as a denormalised "first artist" so older readers keep working.
create table community.group_artists (
  group_id uuid not null references community.groups(id) on delete cascade,
  artist_id uuid not null references fandom.artists(id),
  position smallint not null default 0,
  primary key (group_id, artist_id));
create index group_artists_by_artist on community.group_artists (artist_id, group_id);
insert into community.group_artists (group_id, artist_id, position) select id, artist_id, 0 from community.groups where artist_id is not null;
create function community.sync_artists(g uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update community.groups x set
    artist_id = (select ga.artist_id from community.group_artists ga where ga.group_id = g order by ga.position, ga.artist_id limit 1),
    search_extra = coalesce((select string_agg(a.name, ' ' order by ga.position) from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = g), '')
  where x.id = g;
end $$;
create function community.group_artists_sync() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform community.sync_artists(coalesce(new.group_id, old.group_id)); return null; end $$;
create trigger group_artists_sync after insert or update or delete on community.group_artists for each row execute function community.group_artists_sync();
select community.sync_artists(id) from community.groups;
-- writers that still insert groups.artist_id directly (older clients, fixtures) get their row in group_artists automatically
create function community.groups_artist_compat() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.artist_id is not null then insert into community.group_artists (group_id, artist_id, position) values (new.id, new.artist_id, 0) on conflict do nothing; end if;
  return null;
end $$;
create trigger groups_artist_compat after insert on community.groups for each row execute function community.groups_artist_compat();

-- ───────────────────────── 4. links: purpose, normalised url ─────────────────────────
alter table community.links add column purpose community.link_purpose not null default 'participation', add column url_norm text not null default '';
update community.links set url_norm = community.norm_url(url);
create index links_url_norm on community.links (url_norm);
create index links_platform on community.links (platform, group_id);
create function community.links_derive() returns trigger language plpgsql set search_path = '' as $$
begin
  new.url_norm := community.norm_url(new.url);
  if new.private and exists (select 1 from community.groups g where g.id = new.group_id and g.management = 'listed') then raise exception 'LISTED_PUBLIC_ONLY'; end if;
  return new;
end $$;
create trigger links_derive before insert or update on community.links for each row execute function community.links_derive();

-- ───────────────────────── 5. Listed communities: provenance of public information ─────────────────────────
create table community.listings (
  group_id uuid primary key references community.groups(id) on delete cascade,
  source_url text check (source_url is null or (length(source_url) <= 300 and source_url ~ '^https://')),
  source_kind text not null default 'other' check (source_kind in ('official_site', 'social_profile', 'press', 'other')),
  note text not null default '' check (length(note) <= 300 and community.clean(note)),
  reviewed_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id) on delete set null);

-- ───────────────────────── 6. claims, requests, artist requests, favourites ─────────────────────────
create type community.claim_status as enum ('pending', 'approved', 'rejected', 'withdrawn', 'superseded');
create table community.claims (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references community.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  evidence text not null check (length(btrim(evidence)) between 20 and 2000 and community.clean(evidence)),   -- PRIVATE: visible to the claimant and ONEKO staff only
  contact text check (contact is null or (length(contact) <= 120 and community.clean_line(contact))),
  status community.claim_status not null default 'pending',
  created_at timestamptz not null default now(),
  decided_at timestamptz, decided_by uuid references auth.users(id) on delete set null,
  decision_note text check (decision_note is null or length(decision_note) <= 500));
create unique index claims_one_pending on community.claims (group_id, user_id) where status = 'pending';
create index claims_queue on community.claims (status, created_at);
create index claims_by_group on community.claims (group_id) where status = 'pending';

create table community.change_requests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references community.groups(id) on delete cascade,
  kind text not null check (kind in ('correction', 'removal')),
  message text not null check (length(btrim(message)) between 10 and 1000 and community.clean(message)),
  contact text check (contact is null or (length(contact) <= 120 and community.clean_line(contact))),     -- how ONEKO can answer; staff only
  requested_by uuid references auth.users(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(), decided_at timestamptz, decided_by uuid references auth.users(id) on delete set null);
create index change_requests_queue on community.change_requests (status, created_at);
create index change_requests_by_user on community.change_requests (requested_by, created_at);

create table community.artist_requests (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 80 and community.clean_line(name)),
  note text not null default '' check (length(note) <= 300 and community.clean(note)),
  status text not null default 'open' check (status in ('open', 'approved', 'rejected')),
  artist_id uuid references fandom.artists(id) on delete set null,
  created_at timestamptz not null default now(), decided_at timestamptz, decided_by uuid references auth.users(id) on delete set null);
create index artist_requests_queue on community.artist_requests (status, created_at);
create unique index artist_requests_open_name on community.artist_requests (community.norm(name)) where status = 'open';

create table community.favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid not null references community.groups(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, group_id));
create index favorites_by_group on community.favorites (group_id);

-- media bookkeeping: files replaced or removed wait here until the Edge Function deletes them through the Storage API
create table community.media_trash (path text primary key, at timestamptz not null default now());

-- ───────────────────────── 7. events become meetups ─────────────────────────
alter table community.events
  add column kind text not null default 'community_activity' check (kind in ('fan_meetup', 'community_activity', 'online_event')),
  add column format text not null default 'in_person' check (format in ('in_person', 'online')),
  add column members_only boolean not null default false,
  add column country text check (country is null or country ~ '^[A-Z]{2}$'),
  add constraint events_online_kind check (kind <> 'online_event' or format = 'online');
update community.events e set country = g.country from community.groups g where g.id = e.group_id;
create index events_public_upcoming on community.events (starts_on, id) where not members_only;
create index events_by_country on community.events (country, starts_on) where not members_only;

-- captcha tickets: more actions
alter table community.captcha_tickets drop constraint if exists captcha_tickets_action_check;
alter table community.captcha_tickets add constraint captcha_tickets_action_check check (action in ('create', 'join', 'report', 'claim', 'request', 'artist'));

-- every new table: RLS forced and no grants (only the SECURITY DEFINER functions below reach them)
do $$ declare t text; begin
  foreach t in array array['group_artists', 'listings', 'claims', 'change_requests', 'artist_requests', 'favorites', 'media_trash'] loop
    execute format('alter table community.%I enable row level security', t); execute format('alter table community.%I force row level security', t);
    execute format('revoke all on community.%I from public, anon, authenticated, service_role', t);
  end loop; end $$;

-- more constraints that need the new columns
alter table community.groups add constraint groups_listed_unverified check (management = 'managed' or verified_at is null);
create or replace function community.reserved(s text) returns boolean language sql immutable set search_path = '' as $$
  select s = any (array['community','communities','my-communities','my-space','meetups','profile','settings','admin','new','register','search','about','privacy',
  'terms','api','auth','login','logout','signin','signup','help','support','assets','static','www','app','artists','artist','country','countries'])
$$;

-- ───────────────────────── 8. JSON shapes ─────────────────────────
-- Images are served by the community-media Edge Function; the JSON only says whether one exists and its version (cache key).
create or replace function community.group_json(g community.groups) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', g.id, 'slug', g.slug, 'name', g.name, 'description', g.description, 'rules', g.rules,
    'country', g.country, 'city', g.city, 'region', g.region, 'scope', g.scope, 'category', g.category, 'categories', to_jsonb(g.categories),
    'management', g.management, 'languages', to_jsonb(g.languages), 'membershipMode', g.membership_mode,
    'visibility', g.visibility, 'status', g.status, 'verified', g.verified_at is not null, 'publishedAt', g.published_at,
    'artist', (select jsonb_build_object('slug', a.slug, 'name', a.name) from fandom.artists a where a.id = g.artist_id),
    'artists', coalesce((select jsonb_agg(jsonb_build_object('slug', a.slug, 'name', a.name) order by ga.position, a.name)
                         from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = g.id), '[]'),
    -- a count of people who joined THROUGH We Are Here; null for unmanaged listings (nobody joined through us, nothing is invented)
    'memberCount', case when g.management = 'managed' then (select count(*) from community.members m where m.group_id = g.id) end,
    'media', jsonb_build_object('logo', g.logo_path is not null, 'banner', g.banner_path is not null, 'v', g.media_version),
    'platforms', coalesce((select jsonb_agg(distinct l.platform) from community.links l where l.group_id = g.id and not l.private), '[]'))
$$;
-- Shorter shape for lists (no rules, short description).
create function community.card_json(g community.groups) returns jsonb language sql stable security definer set search_path = '' as $$
  select (community.group_json(g) - 'rules' - 'visibility' - 'status') || jsonb_build_object('description', left(g.description, 180))
$$;

-- Communities whose artists are ALL inactive (the shared catalogue can switch an artist off). Few artists are ever inactive, so this set is tiny and is computed once per query.
create function community.artist_hidden() returns setof uuid language sql stable security definer set search_path = '' as $$
  select ga.group_id from community.group_artists ga where ga.artist_id in (select id from fandom.artists where not active)
  except
  select ga.group_id from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where a.active and ga.group_id in (select ga2.group_id from community.group_artists ga2 where ga2.artist_id in (select id from fandom.artists where not active))
$$;

-- Predicate shared by every public listing: published, public, and (no artist or at least one active artist).
-- NOTE: list queries inline this predicate (published, public, not hidden by artist) instead of calling the function (a call per row hides the partial indexes from the planner). Keep both in sync.
create function community.listable(g community.groups) returns boolean language sql stable security definer set search_path = '' as $$
  select g.status = 'published' and g.visibility = 'public' and (
    not exists (select 1 from community.group_artists ga where ga.group_id = g.id)
    or exists (select 1 from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = g.id and a.active))
$$;

-- ───────────────────────── 9. shared input checks for create / update / listing ─────────────────────────
-- Applies the artists list (0..5 slugs of fandom.artists) and returns nothing; unknown or inactive artist → INVALID_ARTIST (the person can ask for a new one).
create function community.set_artists(g uuid, slugs jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare s text; a uuid; i int := 0; seen uuid[] := '{}';
begin
  if jsonb_typeof(slugs) is distinct from 'array' or jsonb_array_length(slugs) > 5 then raise exception 'INVALID_INPUT'; end if;
  delete from community.group_artists where group_id = g;
  for s in select jsonb_array_elements_text(slugs) loop
    select id into a from fandom.artists where slug = s and active;
    if a is null then raise exception 'INVALID_ARTIST'; end if;
    if a = any (seen) then continue; end if;
    seen := seen || a;
    insert into community.group_artists (group_id, artist_id, position) values (g, a, i); i := i + 1;
  end loop;
end $$;
-- parses scope/country/city/region/category/categories from a jsonb object into a record of validated values (defaults keep older clients working)
create function community.parse_where(p jsonb, cur community.groups)
returns table (scope community.scope, country text, city text, region text, category community.category, categories community.category[])
language plpgsql stable set search_path = '' as $$
declare sc community.scope; co text; ci text; re text; ca community.category; cs community.category[];
begin
  ci := case when p ? 'city' then community.input(p, 'city', 80) else cur.city end;
  co := case when p ? 'country' then nullif(upper(btrim(coalesce(p ->> 'country', ''))), '') else cur.country end;
  re := case when p ? 'region' then community.input(p, 'region', 80) else cur.region end;
  sc := case when p ? 'scope' then (p ->> 'scope')::community.scope when cur.id is not null then cur.scope when ci is not null then 'local' else 'national' end;
  ca := case when p ? 'category' then (p ->> 'category')::community.category when cur.id is not null then cur.category else 'other' end;
  cs := case when p ? 'categories' then coalesce((select array_agg(distinct x::community.category) from jsonb_array_elements_text(p -> 'categories') x), '{}') when cur.id is not null then cur.categories else '{}' end;
  cs := array_remove(cs, ca);
  if sc = 'international' then co := null; ci := null; re := null; end if;
  if sc <> 'regional' then re := null; end if;
  if sc <> 'international' and (co is null or co !~ '^[A-Z]{2}$') then raise exception 'INVALID_INPUT'; end if;
  if cardinality(cs) > 3 then raise exception 'INVALID_INPUT'; end if;
  return query select sc, co, ci, re, ca, cs;
exception when invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;
-- the same community registered twice: same normalised public/private link on another non-archived community
create function community.link_taken(p_group uuid, links jsonb) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from community.links l join community.groups g on g.id = l.group_id
    where g.status <> 'archived' and g.id is distinct from p_group and l.url_norm <> ''
      and l.url_norm in (select community.norm_url(x ->> 'url') from jsonb_array_elements(case when jsonb_typeof(links) = 'array' then links else '[]'::jsonb end) x))
$$;

-- ───────────────────────── 10. links (purpose, listed groups public only) ─────────────────────────
create or replace function public.community_set_links(p_group uuid, p_links jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare g community.groups; l jsonb; i int := 0; pf community.platform; pu community.link_purpose; old_sig jsonb; new_sig jsonb := '[]'; lapse boolean; priv boolean;
begin
  g := (community.admit(p_group, 3)).g;
  if jsonb_typeof(p_links) is distinct from 'array' or jsonb_array_length(p_links) > 12 then raise exception 'INVALID_INPUT'; end if;
  select coalesce(jsonb_agg(jsonb_build_array(platform, url, private) order by position), '[]') into old_sig from community.links where group_id = p_group;
  delete from community.links where group_id = p_group;
  for l in select * from jsonb_array_elements(p_links) loop
    if jsonb_typeof(l) is distinct from 'object' or l ->> 'platform' is null then raise exception 'INVALID_INPUT'; end if;
    pf := (l ->> 'platform')::community.platform;
    pu := coalesce((l ->> 'purpose')::community.link_purpose, 'participation');
    priv := coalesce((l ->> 'private')::boolean, true);
    if not community.safe_url(pf, l ->> 'url') then raise exception 'UNSAFE_URL'; end if;
    insert into community.links (group_id, platform, url, label, private, position, purpose)
      values (p_group, pf, l ->> 'url', left(coalesce(l ->> 'label', ''), 60), priv, i, pu);
    new_sig := new_sig || jsonb_build_array(jsonb_build_array(pf, l ->> 'url', priv));
    i := i + 1;
  end loop;
  lapse := g.verified_at is not null and new_sig is distinct from old_sig;
  if lapse then update community.groups set verified_at = null, verified_by = null, verification_lapsed_at = now(), updated_at = now() where id = p_group; end if;
  perform community.log(p_group, 'links_updated', null, jsonb_build_object('count', i, 'verificationLapsed', lapse));
exception
  when invalid_text_representation or check_violation or not_null_violation then raise exception 'INVALID_INPUT';
  when raise_exception then if sqlerrm = 'LISTED_PUBLIC_ONLY' then raise exception 'LISTED_PUBLIC_ONLY'; else raise; end if;
end $$;

-- ───────────────────────── 11. create / update (managed communities) ─────────────────────────
create or replace function public.community_create(p jsonb, p_ticket text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult(); s text; g community.groups; lang text[]; w record; slugs jsonb;
begin
  perform community.lock_user(u);
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
  perform community.consume_ticket(p_ticket, 'create');
  if (select count(*) from community.groups where created_by = u and status = 'pending_review') >= 3
     or (select count(*) from community.groups where created_by = u and created_at > now() - interval '1 day') >= 5 then raise exception 'RATE_LIMITED'; end if;
  slugs := coalesce(p -> 'artists', case when p ? 'artist' and p ->> 'artist' <> '' then jsonb_build_array(p ->> 'artist') else '[]'::jsonb end);
  s := lower(coalesce(community.input(p, 'slug', 60), ''));
  if s !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(s) not between 3 and 60 or community.reserved(s) or exists (select 1 from fandom.artists where slug = s) then raise exception 'INVALID_SLUG'; end if;
  if exists (select 1 from community.groups where slug = s) then raise exception 'SLUG_TAKEN'; end if;
  if community.link_taken(null, coalesce(p -> 'links', '[]')) then raise exception 'DUPLICATE_LINK'; end if;
  select * into w from community.parse_where(p, null::community.groups);
  select coalesce(array_agg(x), '{}') into lang from (select distinct lower(v) x from jsonb_array_elements_text(coalesce(p -> 'languages', '[]')) v where v ~ '^[a-zA-Z]{2,3}$' limit 8) l;
  insert into community.groups (slug, name, description, rules, scope, country, city, region, category, categories, languages, membership_mode, visibility, created_by)
  values (s, community.input(p, 'name', 80), coalesce(community.input(p, 'description', 2000), ''), coalesce(community.input(p, 'rules', 2000), ''),
          w.scope, w.country, w.city, w.region, w.category, w.categories, lang,
          coalesce((p ->> 'membershipMode')::community.membership_mode, 'request'), coalesce((p ->> 'visibility')::community.visibility, 'public'), u)
  returning * into g;
  perform community.set_artists(g.id, slugs);
  insert into community.members (group_id, user_id, role) values (g.id, u, 'owner');
  perform public.community_set_links(g.id, coalesce(p -> 'links', '[]'));
  perform community.log(g.id, 'created');
  return jsonb_build_object('id', g.id, 'slug', g.slug, 'status', g.status);
exception
  when check_violation or not_null_violation or invalid_text_representation or string_data_right_truncation then raise exception 'INVALID_INPUT';
  when unique_violation then raise exception 'SLUG_TAKEN';
end $$;

create or replace function public.community_update(p_group uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare g community.groups; lang text[]; nname text; ndesc text; nrules text; w record; changed text[] := '{}'; lapse boolean;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
  g := (community.admit(p_group, 3)).g;
  if g.management = 'listed' then raise exception 'LISTED_ONLY'; end if;
  select coalesce(array_agg(x), '{}') into lang from (select distinct lower(v) x from jsonb_array_elements_text(coalesce(p -> 'languages', '[]')) v where v ~ '^[a-zA-Z]{2,3}$' limit 8) l;
  nname := coalesce(community.input(p, 'name', 80), g.name);
  ndesc := coalesce(left(p ->> 'description', 2000), g.description);
  nrules := coalesce(left(p ->> 'rules', 2000), g.rules);
  select * into w from community.parse_where(p, g);
  if nname is distinct from g.name then changed := array_append(changed, 'name'); end if;
  if ndesc is distinct from g.description then changed := array_append(changed, 'description'); end if;
  if nrules is distinct from g.rules then changed := array_append(changed, 'rules'); end if;
  if w.city is distinct from g.city then changed := array_append(changed, 'city'); end if;
  if w.country is distinct from g.country or w.scope <> g.scope or w.region is distinct from g.region then changed := array_append(changed, 'location'); end if;
  lapse := g.verified_at is not null and cardinality(changed) > 0;
  update community.groups set
    name = nname, description = ndesc, rules = nrules, city = w.city, country = w.country, region = w.region, scope = w.scope, category = w.category, categories = w.categories,
    languages = case when p ? 'languages' then lang else languages end,
    membership_mode = coalesce((p ->> 'membershipMode')::community.membership_mode, membership_mode),
    visibility = coalesce((p ->> 'visibility')::community.visibility, visibility),
    verified_at = case when lapse then null else verified_at end, verified_by = case when lapse then null else verified_by end,
    verification_lapsed_at = case when lapse then now() else verification_lapsed_at end, updated_at = now()
  where id = p_group;                                  -- slug, status and verification are not editable here
  if p ? 'artists' then
    perform community.set_artists(p_group, p -> 'artists');
    if g.verified_at is not null and not lapse then null; end if;
  end if;
  perform community.log(p_group, 'settings_updated', null, jsonb_build_object('changed', to_jsonb(changed), 'verificationLapsed', lapse));
exception when check_violation or invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

-- ───────────────────────── 12. read API: get, directory, counts ─────────────────────────
create or replace function public.community_get(p_slug text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare g community.groups; u uuid := auth.uid(); r community.role; req community.request_status; res jsonb; show_links boolean; claim community.claim_status; lst community.listings; is_staff boolean;
begin
  select * into g from community.groups where slug = lower(btrim(p_slug));
  if not found or not community.can_view(g, u) then return null; end if;
  r := case when u is null then null else community.role_of(g.id, u) end;
  is_staff := u is not null and community.is_platform_admin(u);
  select status into req from community.join_requests where group_id = g.id and user_id = u order by created_at desc limit 1;
  show_links := g.status = 'published' or community.rank(r) >= 3;
  select * into lst from community.listings where group_id = g.id;
  select status into claim from community.claims where group_id = g.id and user_id = u and status = 'pending';
  res := community.group_json(g) || jsonb_build_object(
    'links', case when show_links then coalesce((select jsonb_agg(jsonb_build_object('platform', platform, 'url', url, 'label', label, 'private', private, 'purpose', purpose) order by position)
                from community.links where group_id = g.id and (not private or r is not null)), '[]') else '[]'::jsonb end,
    'hiddenLinks', (select count(*) from community.links where group_id = g.id and private and (r is null or not show_links)),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'startsOn', starts_on, 'city', city, 'country', country, 'url', url, 'kind', kind, 'format', format, 'membersOnly', members_only) order by starts_on, id)
                from community.events e where e.group_id = g.id and e.starts_on >= current_date and g.status = 'published' and (not e.members_only or r is not null)), '[]'),
    'listing', case when g.management = 'listed' then jsonb_build_object('reviewedAt', lst.reviewed_at) end,
    'claimable', g.management = 'listed' or not exists (select 1 from community.members m where m.group_id = g.id and m.role = 'owner'),
    'me', jsonb_build_object('role', r, 'request', req, 'platformAdmin', is_staff, 'claim', claim,
                             'favorite', u is not null and exists (select 1 from community.favorites f where f.user_id = u and f.group_id = g.id)));
  return res;
end $$;

-- The older country directory keeps its signature (the globe panel uses it) and now reads through the new tables.
create or replace function public.community_directory(p_country text, p_artist text default null, p_city text default null, p_platform text default null, p_limit integer default 30, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if p_country is null or p_country !~ '^[A-Z]{2}$' or p_limit not between 1 and 50 or p_offset not between 0 and 5000 then raise exception 'INVALID_INPUT'; end if;
  with matching as (
    select g.* from community.groups g
    where (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden())) and g.country = p_country
      and (p_artist is null or exists (select 1 from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = g.id and a.slug = p_artist))
      and (p_city is null or lower(g.city) = lower(btrim(p_city)))
      and (p_platform is null or exists (select 1 from community.links l where l.group_id = g.id and not l.private and l.platform::text = p_platform)))
  select jsonb_build_object('total', (select count(*) from matching),
    'cities', coalesce((select jsonb_agg(distinct city) from matching where city is not null), '[]'),
    'items', coalesce((select jsonb_agg(community.group_json(m) order by (m.verified_at is not null) desc, m.name)
      from (select * from matching order by (verified_at is not null) desc, name limit p_limit offset p_offset) m), '[]')) into res;
  return res;
end $$;

-- Country counts for the globe. International communities have no country and are NOT counted in any.
create or replace function public.community_country_counts(p_artist text default null) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(country, n), '{}') from (
    select g.country, count(*) n from community.groups g
    where g.country is not null and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden()))
      and (p_artist is null or exists (select 1 from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = g.id and a.slug = p_artist))
    group by g.country) x
$$;

-- ───────────────────────── 13. search ─────────────────────────
-- p: q, artist, country, city, language, platform, category, scope, mode, verified, international, management, sort (name|recent|relevance), page, perPage (≤48)
create function public.community_search(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path = '' as $$
-- The WHERE clause is built from fixed fragments and every value travels as a bind parameter (no user text is ever concatenated into SQL).
-- The ORDER BY is chosen from three fixed strings so that "name" and "recent" can follow the partial indexes and stop after one page.
declare
  qn text := community.norm(left(coalesce(p ->> 'q', ''), 120)); tsq tsquery; toks text[];
  v_artist text := nullif(lower(btrim(coalesce(p ->> 'artist', ''))), ''); v_country text := nullif(upper(btrim(coalesce(p ->> 'country', ''))), '');
  v_city text := nullif(lower(btrim(coalesce(p ->> 'city', ''))), ''); v_lang text := nullif(lower(btrim(coalesce(p ->> 'language', ''))), '');
  v_platform text := nullif(p ->> 'platform', ''); v_cat community.category; v_scope community.scope; v_mode community.membership_mode; v_mgmt community.management;
  v_verified boolean := coalesce((p ->> 'verified')::boolean, false); v_intl boolean := coalesce((p ->> 'international')::boolean, false);
  v_sort text := coalesce(nullif(p ->> 'sort', ''), case when qn <> '' then 'relevance' else 'name' end);
  v_page int := coalesce((p ->> 'page')::int, 1); v_per int := coalesce((p ->> 'perPage')::int, 24); total bigint; items jsonb;
  w text := ' where g.status = ''published'' and g.visibility = ''public'' and g.id not in (select community.artist_hidden())'; ord text;
begin
  if jsonb_typeof(p) is distinct from 'object' or v_page not between 1 and 2000 or v_per not between 1 and 48 or v_sort not in ('name', 'recent', 'relevance') then raise exception 'INVALID_INPUT'; end if;
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then raise exception 'INVALID_INPUT'; end if;
  if v_platform is not null and v_platform not in ('whatsapp','telegram','facebook','discord','instagram','x','website','other','reddit','tiktok','youtube') then raise exception 'INVALID_INPUT'; end if;
  v_cat := nullif(p ->> 'category', ''); v_scope := nullif(p ->> 'scope', ''); v_mode := nullif(p ->> 'mode', ''); v_mgmt := nullif(p ->> 'management', '');
  if qn <> '' then
    toks := (select array_agg(t) from (select t from unnest(string_to_array(qn, ' ')) t where length(t) > 0 limit 8) x);
    tsq := to_tsquery('simple', (select string_agg(t || ':*', ' & ') from unnest(toks) t));
    w := w || ' and (g.search_doc @@ $1 or $2 operator(extensions.<%) g.name_norm)';
  else v_sort := case when v_sort = 'relevance' then 'name' else v_sort end; end if;
  if v_country is not null then w := w || ' and g.country = $3'; end if;
  if v_city is not null then w := w || ' and lower(g.city) = $4'; end if;
  if v_lang is not null then w := w || ' and g.languages @> array[$5]'; end if;
  if v_cat is not null then w := w || ' and (g.category = $6 or g.categories @> array[$6])'; end if;
  if v_scope is not null then w := w || ' and g.scope = $7'; end if;
  if v_mode is not null then w := w || ' and g.membership_mode = $8'; end if;
  if v_mgmt is not null then w := w || ' and g.management = $9'; end if;
  if v_verified then w := w || ' and g.verified_at is not null'; end if;
  if v_intl then w := w || ' and g.scope = ''international'''; end if;
  if v_artist is not null then w := w || ' and exists (select 1 from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = g.id and a.slug = $10)'; end if;
  if v_platform is not null then w := w || ' and exists (select 1 from community.links l where l.group_id = g.id and not l.private and l.platform::text = $11)'; end if;
  ord := case v_sort when 'relevance' then 'ts_rank_cd(g.search_doc, $1) + extensions.word_similarity($2, g.name_norm) desc, g.name_norm, g.id'
                     when 'recent' then 'g.published_at desc, g.id' else 'g.name_norm, g.id' end;
  execute 'select count(*) from community.groups g' || w into total using tsq, qn, v_country, v_city, v_lang, v_cat, v_scope, v_mode, v_mgmt, v_artist, v_platform;
  execute 'select coalesce(jsonb_agg(community.card_json(g) order by o.ord), ''[]'') from (select x.id, row_number() over () as ord from (select g.id from community.groups g' || w
       || ' order by ' || ord || ' limit $12 offset $13) x) o join community.groups g on g.id = o.id'
    into items using tsq, qn, v_country, v_city, v_lang, v_cat, v_scope, v_mode, v_mgmt, v_artist, v_platform, v_per, (v_page - 1) * v_per;
  return jsonb_build_object('total', total, 'page', v_page, 'perPage', v_per, 'items', items);
exception when invalid_text_representation or invalid_parameter_value then raise exception 'INVALID_INPUT';
end $$;

-- ───────────────────────── 14. facets, cities, artists, landing pages ─────────────────────────
create function public.community_facets() returns jsonb language sql stable security definer set search_path = '' as $$
  with pub as (select g.* from community.groups g where (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden())))
  select jsonb_build_object(
    'total', (select count(*) from pub),
    'countries', coalesce((select jsonb_agg(jsonb_build_object('code', country, 'n', n) order by n desc, country) from (select country, count(*) n from pub where country is not null group by 1) c), '[]'),
    'languages', coalesce((select jsonb_agg(jsonb_build_object('code', l, 'n', n) order by n desc, l) from (select l, count(*) n from pub, unnest(languages) l group by 1 order by 2 desc, 1 limit 40) x), '[]'),
    'platforms', coalesce((select jsonb_agg(jsonb_build_object('platform', platform, 'n', n) order by n desc, platform) from (
        select l.platform, count(distinct l.group_id) n from community.links l join pub on pub.id = l.group_id where not l.private group by 1) x), '[]'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('category', category, 'n', n) order by n desc, category) from (select category, count(*) n from pub group by 1) x), '[]'),
    'international', (select count(*) from pub where scope = 'international'))
$$;
create function public.community_cities(p_country text, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_country is null or p_country !~ '^[A-Z]{2}$' or p_limit not between 1 and 200 then raise exception 'INVALID_INPUT'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('city', city, 'n', n) order by n desc, city) from (
    select min(g.city) city, count(*) n from community.groups g where g.country = p_country and g.city is not null and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden())) group by lower(g.city) order by n desc, 1 limit p_limit) x), '[]');
end $$;
create function public.community_artists_search(p_q text default '', p_limit integer default 20) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare qn text := community.norm(left(coalesce(p_q, ''), 80));
begin
  if p_limit not between 1 and 50 then raise exception 'INVALID_INPUT'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('slug', slug, 'name', name) order by name) from (
    select a.slug, a.name from fandom.artists a where a.active and (qn = '' or community.norm(a.name) like qn || '%' or community.norm(a.name) like '% ' || qn || '%') order by a.name limit p_limit) x), '[]');
end $$;
create function public.community_artist_page(p_slug text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a fandom.artists;
begin
  select * into a from fandom.artists where slug = lower(btrim(p_slug)) and active;
  if not found then return null; end if;
  return jsonb_build_object('artist', jsonb_build_object('slug', a.slug, 'name', a.name),
    'total', (select count(*) from community.groups g join community.group_artists ga on ga.group_id = g.id where ga.artist_id = a.id and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden()))),
    'international', (select count(*) from community.groups g join community.group_artists ga on ga.group_id = g.id where ga.artist_id = a.id and g.scope = 'international' and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden()))),
    'countries', coalesce((select jsonb_agg(jsonb_build_object('code', country, 'n', n) order by n desc, country) from (
        select g.country, count(*) n from community.groups g join community.group_artists ga on ga.group_id = g.id where ga.artist_id = a.id and g.country is not null and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden())) group by 1) c), '[]'));
end $$;
create function public.community_country_page(p_code text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_code is null or p_code !~ '^[A-Z]{2}$' then raise exception 'INVALID_INPUT'; end if;
  return jsonb_build_object('code', p_code,
    'total', (select count(*) from community.groups g where g.country = p_code and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden()))),
    'cities', public.community_cities(p_code, 20),
    'artists', coalesce((select jsonb_agg(jsonb_build_object('slug', slug, 'name', name, 'n', n) order by n desc, name) from (
        select a.slug, a.name, count(distinct g.id) n from community.groups g join community.group_artists ga on ga.group_id = g.id join fandom.artists a on a.id = ga.artist_id
        where g.country = p_code and a.active and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden())) group by 1, 2) x), '[]'));
end $$;

-- ───────────────────────── 15. Listed communities (staff only) ─────────────────────────
-- p: id (update) | slug, name, description, scope, country, city, region, category, categories, languages, artists[], links[] (public only), status (published|pending_review), sourceUrl, sourceKind, note
create function public.community_listing_save(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); g community.groups; s text; w record; lang text[]; st community.status; gid uuid := nullif(p ->> 'id', '')::uuid; created boolean := false;
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
  perform community.lock_user(u);
  st := coalesce((p ->> 'status')::community.status, 'published');
  if st not in ('published', 'pending_review') then raise exception 'INVALID_INPUT'; end if;
  if gid is not null then
    g := community.lock_group(gid);
    if g.management <> 'listed' then raise exception 'NOT_LISTED'; end if;
  else
    s := lower(coalesce(community.input(p, 'slug', 60), ''));
    if s !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(s) not between 3 and 60 or community.reserved(s) or exists (select 1 from fandom.artists where slug = s) then raise exception 'INVALID_SLUG'; end if;
    if exists (select 1 from community.groups where slug = s) then raise exception 'SLUG_TAKEN'; end if;
    if not coalesce((p ->> 'allowDuplicate')::boolean, false) and community.link_taken(null, coalesce(p -> 'links', '[]')) then raise exception 'DUPLICATE_LINK'; end if;
  end if;
  select * into w from community.parse_where(p, g);
  select coalesce(array_agg(x), '{}') into lang from (select distinct lower(v) x from jsonb_array_elements_text(coalesce(p -> 'languages', to_jsonb(coalesce(g.languages, '{}')))) v where v ~ '^[a-zA-Z]{2,3}$' limit 8) l;
  if gid is null then
    insert into community.groups (slug, name, description, scope, country, city, region, category, categories, languages, membership_mode, visibility, status, management, created_by)
    values (s, community.input(p, 'name', 80), coalesce(community.input(p, 'description', 2000), ''), w.scope, w.country, w.city, w.region, w.category, w.categories, lang,
            'directory', 'public', st, 'listed', u) returning * into g;
    created := true;
  else
    update community.groups set name = coalesce(community.input(p, 'name', 80), name), description = coalesce(left(p ->> 'description', 2000), description),
      scope = w.scope, country = w.country, city = w.city, region = w.region, category = w.category, categories = w.categories, languages = lang, status = st, updated_at = now()
    where id = gid returning * into g;
  end if;
  if p ? 'artists' or created then perform community.set_artists(g.id, coalesce(p -> 'artists', '[]')); end if;
  if p ? 'links' or created then
    delete from community.links where group_id = g.id;
    insert into community.links (group_id, platform, url, label, private, position, purpose)
      select g.id, (x ->> 'platform')::community.platform, x ->> 'url', left(coalesce(x ->> 'label', ''), 60), false, (ord - 1)::int, coalesce((x ->> 'purpose')::community.link_purpose, 'information')
      from jsonb_array_elements(coalesce(p -> 'links', '[]')) with ordinality as t(x, ord)
      where community.safe_url((x ->> 'platform')::community.platform, x ->> 'url');
    if (select count(*) from jsonb_array_elements(coalesce(p -> 'links', '[]'))) <> (select count(*) from community.links where group_id = g.id) then raise exception 'UNSAFE_URL'; end if;
  end if;
  insert into community.listings (group_id, source_url, source_kind, note, reviewed_at, reviewed_by)
    values (g.id, community.input(p, 'sourceUrl', 300), coalesce(community.input(p, 'sourceKind', 20), 'other'), coalesce(community.input(p, 'note', 300), ''), now(), u)
    on conflict (group_id) do update set source_url = excluded.source_url, source_kind = excluded.source_kind, note = excluded.note, reviewed_at = now(), reviewed_by = u;
  perform community.log(g.id, case when created then 'listing_created' else 'listing_updated' end);
  return jsonb_build_object('id', g.id, 'slug', g.slug, 'status', g.status);
exception when check_violation or not_null_violation or invalid_text_representation or string_data_right_truncation or foreign_key_violation then raise exception 'INVALID_INPUT';
end $$;

-- ───────────────────────── 16. ownership claims ─────────────────────────
create function public.community_claim_start(p_group uuid, p_evidence text, p_contact text default null, p_ticket text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult(); g community.groups; c community.claims;
begin
  perform community.lock_user(u);
  perform community.consume_ticket(p_ticket, 'claim');
  g := community.lock_group(p_group);
  if g.status <> 'published' then raise exception 'NOT_FOUND'; end if;
  if g.management = 'managed' and exists (select 1 from community.members m where m.group_id = g.id and m.role = 'owner') then raise exception 'NOT_CLAIMABLE'; end if;
  if (select count(*) from community.claims where user_id = u and status = 'pending') >= 3 then raise exception 'RATE_LIMITED'; end if;
  if exists (select 1 from community.claims where group_id = g.id and user_id = u and status = 'pending') then raise exception 'ALREADY_PENDING'; end if;
  insert into community.claims (group_id, user_id, evidence, contact) values (g.id, u, btrim(coalesce(p_evidence, '')), nullif(btrim(coalesce(p_contact, '')), '')) returning * into c;
  perform community.log(g.id, 'claim_started', u, jsonb_build_object('claim', c.id));      -- the evidence itself is never written to the audit log
  return jsonb_build_object('id', c.id, 'status', c.status);
exception when check_violation then raise exception 'INVALID_INPUT';
end $$;
create function public.community_claim_withdraw(p_claim uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); c community.claims;
begin
  perform community.lock_user(u);
  select * into c from community.claims where id = p_claim and user_id = u for update;
  if not found or c.status <> 'pending' then raise exception 'NOT_FOUND'; end if;
  update community.claims set status = 'withdrawn', decided_at = now() where id = c.id;
  perform community.log(c.group_id, 'claim_withdrawn', u, jsonb_build_object('claim', c.id));
end $$;
create function public.community_claim_decide(p_claim uuid, p_approve boolean, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); c community.claims; g community.groups;
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  select * into c from community.claims where id = p_claim;
  if not found then raise exception 'NOT_FOUND'; end if;
  if c.user_id = u then raise exception 'SELF_REVIEW'; end if;                          -- nobody decides their own claim
  g := community.lock_group(c.group_id);
  select * into c from community.claims where id = p_claim for update;
  if c.status <> 'pending' then raise exception 'NOT_FOUND'; end if;
  if p_approve then
    if exists (select 1 from community.members m where m.group_id = g.id and m.role = 'owner') then raise exception 'NOT_CLAIMABLE'; end if;
    if g.status in ('suspended', 'archived') then raise exception 'NOT_CLAIMABLE'; end if;
    insert into community.members (group_id, user_id, role) values (g.id, c.user_id, 'owner')
      on conflict (group_id, user_id) do update set role = 'owner';
    update community.groups set management = 'managed', updated_at = now() where id = g.id;     -- ownership and verification are independent: verified_at is untouched
    update community.claims set status = 'superseded', decided_at = now(), decided_by = u, decision_note = 'another claim was approved' where group_id = g.id and status = 'pending' and id <> c.id;
  end if;
  update community.claims set status = case when p_approve then 'approved' else 'rejected' end::community.claim_status, decided_at = now(), decided_by = u, decision_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500) where id = c.id;
  perform community.log(g.id, case when p_approve then 'claim_approved' else 'claim_rejected' end, c.user_id, jsonb_build_object('claim', c.id));
end $$;
create function public.community_claims_mine() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'at', c.created_at, 'decidedAt', c.decided_at, 'note', c.decision_note, 'group', jsonb_build_object('slug', g.slug, 'name', g.name)) order by c.created_at desc)
    from community.claims c join community.groups g on g.id = c.group_id where c.user_id = u and c.created_at > now() - interval '180 days'), '[]');
end $$;

-- ───────────────────────── 17. correction / removal requests, artist requests ─────────────────────────
create function public.community_change_request(p_group uuid, p_kind text, p_message text, p_contact text default null, p_ticket text default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); g community.groups;
begin
  perform community.lock_user(u);
  perform community.consume_ticket(p_ticket, 'request');
  select * into g from community.groups where id = p_group;
  if not found or g.status <> 'published' or g.management <> 'listed' then raise exception 'NOT_FOUND'; end if;
  if (select count(*) from community.change_requests where requested_by = u and status = 'open') >= 5 then raise exception 'RATE_LIMITED'; end if;
  if exists (select 1 from community.change_requests where group_id = p_group and requested_by = u and kind = p_kind and status = 'open') then raise exception 'ALREADY_PENDING'; end if;
  insert into community.change_requests (group_id, kind, message, contact, requested_by) values (p_group, p_kind, btrim(coalesce(p_message, '')), nullif(btrim(coalesce(p_contact, '')), ''), u);
  perform community.log(p_group, 'change_requested', u, jsonb_build_object('kind', p_kind));
exception when check_violation then raise exception 'INVALID_INPUT';
end $$;
create function public.community_request_decide(p_id uuid, p_resolve boolean, p_archive boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); r community.change_requests;
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  select * into r from community.change_requests where id = p_id for update;
  if not found or r.status <> 'open' then raise exception 'NOT_FOUND'; end if;
  perform community.lock_group(r.group_id);
  if p_resolve and p_archive then update community.groups set status = 'archived', updated_at = now() where id = r.group_id; end if;
  update community.change_requests set status = case when p_resolve then 'resolved' else 'dismissed' end, decided_at = now(), decided_by = u where id = p_id;
  perform community.log(r.group_id, 'change_request_decided', r.requested_by, jsonb_build_object('kind', r.kind, 'resolved', p_resolve, 'archived', p_resolve and p_archive));
end $$;
create function public.community_artist_request(p_name text, p_note text default '', p_ticket text default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult();
begin
  perform community.lock_user(u);
  perform community.consume_ticket(p_ticket, 'artist');
  if exists (select 1 from fandom.artists where community.norm(name) = community.norm(p_name)) then raise exception 'ARTIST_EXISTS'; end if;
  if (select count(*) from community.artist_requests where requested_by = u and status = 'open') >= 5 then raise exception 'RATE_LIMITED'; end if;
  if exists (select 1 from community.artist_requests where status = 'open' and community.norm(name) = community.norm(p_name)) then raise exception 'ALREADY_PENDING'; end if;
  insert into community.artist_requests (requested_by, name, note) values (u, btrim(coalesce(p_name, '')), btrim(coalesce(p_note, '')));
exception when check_violation then raise exception 'INVALID_INPUT';
end $$;
-- Approving creates the entry in the SHARED catalogue (fandom.artists); nothing is ever deleted from it.
create function public.community_artist_decide(p_id uuid, p_approve boolean, p_slug text default null, p_name text default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); r community.artist_requests; s text; a uuid;
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  select * into r from community.artist_requests where id = p_id for update;
  if not found or r.status <> 'open' then raise exception 'NOT_FOUND'; end if;
  if r.requested_by = u then raise exception 'SELF_REVIEW'; end if;
  if p_approve then
    s := lower(coalesce(p_slug, ''));
    if s !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(s) not between 2 and 60 or community.reserved(s) or exists (select 1 from community.groups where slug = s) then raise exception 'INVALID_SLUG'; end if;
    if exists (select 1 from fandom.artists where slug = s) then raise exception 'SLUG_TAKEN'; end if;
    insert into fandom.artists (slug, name) values (s, coalesce(nullif(btrim(p_name), ''), r.name)) returning id into a;
  end if;
  update community.artist_requests set status = case when p_approve then 'approved' else 'rejected' end, artist_id = a, decided_at = now(), decided_by = u where id = p_id;
  perform community.log(null, 'artist_request_decided', r.requested_by, jsonb_build_object('approved', p_approve));
end $$;

-- ───────────────────────── 18. favourites (private; no membership) ─────────────────────────
create function public.community_favorite_set(p_group uuid, p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); g community.groups;
begin
  perform community.lock_user(u);
  if p_on then
    select * into g from community.groups where id = p_group;
    if not found or not (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden())) then raise exception 'NOT_FOUND'; end if;
    if (select count(*) from community.favorites where user_id = u) >= 200 then raise exception 'RATE_LIMITED'; end if;
    insert into community.favorites (user_id, group_id) values (u, p_group) on conflict do nothing;
  else delete from community.favorites where user_id = u and group_id = p_group; end if;
end $$;
create function public.community_favorites() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  return coalesce((select jsonb_agg(community.card_json(g) order by f.created_at desc) from community.favorites f join community.groups g on g.id = f.group_id where f.user_id = u and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden()))), '[]');
end $$;
-- Explicit import of the slugs a visitor saved in this browser; the person confirmed it in the interface.
create function public.community_favorites_import(p_slugs jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); added int := 0; s text; g community.groups; room int;
begin
  perform community.lock_user(u);
  if jsonb_typeof(p_slugs) is distinct from 'array' or jsonb_array_length(p_slugs) > 100 then raise exception 'INVALID_INPUT'; end if;
  room := 200 - (select count(*) from community.favorites where user_id = u);
  for s in select distinct lower(btrim(x)) from jsonb_array_elements_text(p_slugs) x loop
    exit when room <= 0;
    select * into g from community.groups where slug = s;
    continue when not found or not (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden()));
    insert into community.favorites (user_id, group_id) values (u, g.id) on conflict do nothing;
    if found then added := added + 1; room := room - 1; end if;
  end loop;
  return jsonb_build_object('added', added);
end $$;

-- ───────────────────────── 19. events become meetups ─────────────────────────
create function community.event_insert(p_group uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare g community.groups; d date; k text; f text; c text; city text; url text;
begin
  g := (community.admit(p_group, 3)).g;
  if g.management = 'listed' then raise exception 'LISTED_ONLY'; end if;
  d := (p ->> 'startsOn')::date;
  if d is null or d < current_date or d > current_date + 730 then raise exception 'INVALID_INPUT'; end if;
  k := coalesce(p ->> 'kind', 'community_activity'); f := coalesce(p ->> 'format', case when k = 'online_event' then 'online' else 'in_person' end);
  url := nullif(btrim(coalesce(p ->> 'url', '')), '');
  if url is not null and not community.safe_url('website', url) then raise exception 'UNSAFE_URL'; end if;
  city := nullif(btrim(coalesce(p ->> 'city', '')), ''); c := coalesce(nullif(upper(btrim(coalesce(p ->> 'country', ''))), ''), g.country);
  if f = 'online' then city := null; end if;
  if (select count(*) from community.events where group_id = p_group and starts_on >= current_date) >= 30 then raise exception 'RATE_LIMITED'; end if;
  insert into community.events (group_id, title, starts_on, city, url, kind, format, members_only, country)
    values (p_group, btrim(coalesce(p ->> 'title', '')), d, city, url, k, f, coalesce((p ->> 'membersOnly')::boolean, false), c);
  perform community.log(p_group, 'event_added');
exception when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow then raise exception 'INVALID_INPUT';
end $$;
create function public.community_event_create(p_group uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
  perform community.event_insert(p_group, p);
end $$;
-- the Pass 02 signature stays and behaves as before (an in-person community activity)
create or replace function public.community_event_add(p_group uuid, p_title text, p_starts_on date, p_city text default null, p_url text default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform community.event_insert(p_group, jsonb_build_object('title', p_title, 'startsOn', p_starts_on, 'city', p_city, 'url', p_url));
end $$;

-- Public meetups: upcoming, public communities only, never members-only, never a listed community's (they cannot have events).
-- p: artist, country, city, group (slug), format, kind, from, to (dates), page, perPage
create function public.community_meetups(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_artist text := nullif(lower(btrim(coalesce(p ->> 'artist', ''))), ''); v_country text := nullif(upper(btrim(coalesce(p ->> 'country', ''))), ''); v_city text := nullif(lower(btrim(coalesce(p ->> 'city', ''))), '');
  v_group text := nullif(lower(btrim(coalesce(p ->> 'group', ''))), ''); v_format text := nullif(p ->> 'format', ''); v_kind text := nullif(p ->> 'kind', '');
  v_from date := coalesce((p ->> 'from')::date, current_date); v_to date := (p ->> 'to')::date; v_page int := coalesce((p ->> 'page')::int, 1); v_per int := coalesce((p ->> 'perPage')::int, 24); total bigint; items jsonb;
begin
  v_from := greatest(v_from, current_date);
  if jsonb_typeof(p) is distinct from 'object' or v_page not between 1 and 500 or v_per not between 1 and 48 then raise exception 'INVALID_INPUT'; end if;
  if v_format is not null and v_format not in ('in_person', 'online') then raise exception 'INVALID_INPUT'; end if;
  if v_kind is not null and v_kind not in ('fan_meetup', 'community_activity', 'online_event') then raise exception 'INVALID_INPUT'; end if;
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then raise exception 'INVALID_INPUT'; end if;
  with m as (
    select e.*, g.slug gslug, g.name gname, g.id gid from community.events e join community.groups g on g.id = e.group_id
    where e.starts_on >= v_from and (v_to is null or e.starts_on <= v_to) and not e.members_only and g.management = 'managed' and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden()))
      and (v_country is null or e.country = v_country) and (v_city is null or lower(e.city) = v_city) and (v_group is null or g.slug = v_group)
      and (v_format is null or e.format = v_format) and (v_kind is null or e.kind = v_kind)
      and (v_artist is null or exists (select 1 from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = g.id and a.slug = v_artist)))
  select (select count(*) from m), coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'startsOn', x.starts_on, 'city', x.city, 'country', x.country, 'url', x.url,
      'kind', x.kind, 'format', x.format, 'community', jsonb_build_object('slug', x.gslug, 'name', x.gname,
        'artists', coalesce((select jsonb_agg(a.name order by ga.position) from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = x.gid), '[]'))) order by x.starts_on, x.id)
    from (select * from m order by starts_on, id limit v_per offset (v_page - 1) * v_per) x), '[]') into total, items;
  return jsonb_build_object('total', total, 'page', v_page, 'perPage', v_per, 'items', items);
exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

-- ───────────────────────── 20. My Space ─────────────────────────
create function public.community_space() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  return jsonb_build_object(
    'memberships', coalesce((select jsonb_agg(community.card_json(g) || jsonb_build_object('role', m.role, 'status', g.status,
        'pendingRequests', case when community.rank(m.role) >= 2 then (select count(*) from community.join_requests r where r.group_id = g.id and r.status = 'pending') end) order by g.name)
      from community.members m join community.groups g on g.id = m.group_id where m.user_id = u and g.status <> 'archived'), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('group', g.id, 'slug', g.slug, 'name', g.name, 'status', r.status, 'at', r.created_at) order by r.created_at desc)
      from community.join_requests r join community.groups g on g.id = r.group_id where r.user_id = u and r.status in ('pending', 'rejected') and r.created_at > now() - interval '60 days'), '[]'),
    'claims', public.community_claims_mine(),
    'favorites', public.community_favorites(),
    'meetups', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'startsOn', e.starts_on, 'city', e.city, 'country', e.country, 'url', e.url, 'kind', e.kind, 'format', e.format,
        'membersOnly', e.members_only, 'community', jsonb_build_object('slug', g.slug, 'name', g.name)) order by e.starts_on, e.id)
      from (select e.* from community.events e where e.starts_on between current_date and current_date + 120 and (
              exists (select 1 from community.members m where m.group_id = e.group_id and m.user_id = u)
              or (not e.members_only and exists (select 1 from community.favorites f where f.group_id = e.group_id and f.user_id = u))) order by e.starts_on, e.id limit 30) e
      join community.groups g on g.id = e.group_id where g.status = 'published'), '[]'));
end $$;

-- ───────────────────────── 21. join (not for listed communities), review, duplicates, queue ─────────────────────────
create or replace function public.community_join(p_slug text, p_message text default '', p_invite text default null, p_ticket text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_adult(); g community.groups; inv community.invites; gid uuid;
begin
  perform community.lock_user(u);
  select id into gid from community.groups where slug = lower(btrim(p_slug));
  if gid is null then raise exception 'NOT_FOUND'; end if;
  g := community.lock_group(gid);
  if g.status <> 'published' then raise exception 'NOT_FOUND'; end if;
  if g.management = 'listed' then raise exception 'LISTED_ONLY'; end if;      -- a listed community is outside We Are Here: nobody is joined, requested or invited into it here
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
      if exists (select 1 from community.join_requests where group_id = g.id and user_id = u and status = 'rejected' and decided_at > now() - interval '7 days') then raise exception 'RECENTLY_REJECTED'; end if;
      insert into community.join_requests (group_id, user_id, message) values (g.id, u, left(btrim(coalesce(p_message, '')), 500))
        on conflict (group_id, user_id) where status = 'pending' do nothing;
      return jsonb_build_object('state', 'pending');
    when 'invite' then raise exception 'INVITE_REQUIRED';
    else raise exception 'DIRECTORY_ONLY';
  end case;
exception when check_violation then raise exception 'INVALID_INPUT';
end $$;

-- A platform moderator cannot publish or verify a community they belong to or created (their own request).
create or replace function public.community_review(p_group uuid, p_status text default null, p_verified boolean default null, p_close_reports boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user(); g community.groups; ns community.status; own boolean;
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  g := community.lock_group(p_group);
  ns := coalesce(p_status::community.status, g.status);
  own := community.role_of(p_group, u) is not null or g.created_by = u;
  if p_verified is true and g.management = 'listed' then raise exception 'LISTED_NOT_VERIFIABLE'; end if;       -- an unmanaged listing is never verified
  if own and g.management = 'managed' and ((ns = 'published' and g.status <> 'published') or p_verified is true) then raise exception 'SELF_REVIEW'; end if;
  if p_verified is true and (ns <> 'published') then raise exception 'INVALID_INPUT'; end if;
  update community.groups set status = ns,
    verified_at = case when p_verified is null then verified_at when p_verified then coalesce(verified_at, now()) else null end,
    verified_by = case when p_verified is null then verified_by when p_verified then u else null end,
    verification_lapsed_at = case when p_verified is null then verification_lapsed_at else null end, updated_at = now()
  where id = p_group;
  if p_close_reports then update community.reports set status = 'resolved' where group_id = p_group and status = 'open'; end if;
  perform community.log(p_group, 'platform_review', null, jsonb_build_object('status', p_status, 'verified', p_verified, 'selfReview', own));
exception when invalid_text_representation then raise exception 'INVALID_INPUT';
end $$;

-- possible duplicates (never merged automatically)
create function community.dup_pairs() returns table (a uuid, b uuid, reason text) language sql stable security definer set search_path = '' as $$
  (select x.id, y.id, 'same name'::text from community.groups x join community.groups y on y.name_norm = x.name_norm and x.id < y.id
     where x.status <> 'archived' and y.status <> 'archived' and x.name_norm <> ''
       and (x.country is not distinct from y.country or exists (select 1 from community.group_artists a1 join community.group_artists a2 on a1.artist_id = a2.artist_id where a1.group_id = x.id and a2.group_id = y.id))
     limit 50)
  union
  (select l1.group_id, l2.group_id, 'same link'::text from community.links l1 join community.links l2 on l2.url_norm = l1.url_norm and l1.group_id < l2.group_id
     join community.groups x on x.id = l1.group_id join community.groups y on y.id = l2.group_id
     where l1.url_norm <> '' and x.status <> 'archived' and y.status <> 'archived' limit 50)
$$;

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
    'ownerless', coalesce((select jsonb_agg(community.group_json(g) || jsonb_build_object('listed', g.management = 'listed')) from community.groups g
      where g.status in ('published', 'pending_review', 'suspended') and not exists (select 1 from community.members m where m.group_id = g.id and m.role = 'owner')), '[]'),
    -- ownership claims: the evidence is shown to staff here and to nobody else
    'claims', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'at', c.created_at, 'evidence', c.evidence, 'contact', c.contact, 'own', c.user_id = u,
        'claimant', (select p.display_name from community.profiles p where p.user_id = c.user_id), 'group', jsonb_build_object('slug', g.slug, 'name', g.name, 'management', g.management, 'verified', g.verified_at is not null)) order by c.created_at)
      from community.claims c join community.groups g on g.id = c.group_id where c.status = 'pending'), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'message', r.message, 'contact', r.contact, 'at', r.created_at, 'group', jsonb_build_object('slug', g.slug, 'name', g.name)) order by r.created_at)
      from community.change_requests r join community.groups g on g.id = r.group_id where r.status = 'open'), '[]'),
    'artistRequests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'note', r.note, 'at', r.created_at, 'own', r.requested_by = u) order by r.created_at) from community.artist_requests r where r.status = 'open'), '[]'),
    'duplicates', coalesce((select jsonb_agg(jsonb_build_object('reason', d.reason, 'a', jsonb_build_object('slug', x.slug, 'name', x.name, 'status', x.status), 'b', jsonb_build_object('slug', y.slug, 'name', y.name, 'status', y.status)))
      from community.dup_pairs() d join community.groups x on x.id = d.a join community.groups y on y.id = d.b), '[]'),
    'images', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'logo', g.logo_path is not null, 'banner', g.banner_path is not null, 'status', g.status) order by g.updated_at desc)
      from (select * from community.groups where logo_path is not null or banner_path is not null order by updated_at desc limit 50) g), '[]'));
end $$;

-- ───────────────────────── 22. images: service-only functions used by the community-media Edge Function ─────────────────────────
create function community.media_may(p_user uuid, p_group uuid) returns community.groups language plpgsql security definer set search_path = '' as $$
declare g community.groups;
begin
  select * into g from community.groups where id = p_group;
  if not found then raise exception 'NOT_FOUND'; end if;
  if g.status in ('suspended', 'archived') then raise exception 'SUSPENDED'; end if;
  if community.rank(community.role_of(p_group, p_user)) < 3 and not community.is_platform_admin(p_user) then raise exception 'FORBIDDEN'; end if;
  return g;
end $$;
create function public.community_media_authorize(p_user uuid, p_group uuid, p_kind text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare g community.groups;
begin
  if p_kind not in ('logo', 'banner') then raise exception 'INVALID_INPUT'; end if;
  g := community.media_may(p_user, p_group);
  if (select count(*) from community.audit_log where group_id = p_group and action like 'media_%' and at > now() - interval '1 hour') >= 10 then raise exception 'RATE_LIMITED'; end if;
  return jsonb_build_object('ok', true, 'slug', g.slug);
end $$;
create function community.media_set(p_actor uuid, p_group uuid, p_kind text, p_path text) returns void language plpgsql security definer set search_path = '' as $$
declare g community.groups; old text;
begin
  g := community.media_may(p_actor, p_group);
  perform community.lock_group(p_group);
  old := case p_kind when 'logo' then g.logo_path else g.banner_path end;
  if p_path is not null and p_path not like p_group::text || '/' || p_kind || '-%' then raise exception 'INVALID_INPUT'; end if;
  if p_kind = 'logo' then update community.groups set logo_path = p_path, media_version = media_version + 1, updated_at = now() where id = p_group;
  else update community.groups set banner_path = p_path, media_version = media_version + 1, updated_at = now() where id = p_group; end if;
  if old is not null then insert into community.media_trash (path) values (old) on conflict do nothing; end if;
  insert into community.audit_log (group_id, actor, action, data) values (p_group, p_actor, case when p_path is null then 'media_removed' else 'media_set' end, jsonb_build_object('kind', p_kind));
exception when check_violation then raise exception 'INVALID_INPUT';
end $$;
create function public.community_media_commit(p_user uuid, p_group uuid, p_kind text, p_path text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_kind not in ('logo', 'banner') or p_path is null then raise exception 'INVALID_INPUT'; end if;
  perform community.media_set(p_user, p_group, p_kind, p_path);
end $$;
create function public.community_media_remove(p_user uuid, p_group uuid, p_kind text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_kind not in ('logo', 'banner') then raise exception 'INVALID_INPUT'; end if;
  perform community.media_set(p_user, p_group, p_kind, null);
end $$;
-- staff removes an inappropriate image from the moderation panel
create function public.community_media_clear(p_group uuid, p_kind text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  if not community.is_platform_admin(u) then raise exception 'FORBIDDEN'; end if;
  if p_kind not in ('logo', 'banner') then raise exception 'INVALID_INPUT'; end if;
  perform community.media_set(u, p_group, p_kind, null);
end $$;
-- the file to serve for a PUBLIC community only (published + public); anything else gets nothing
create function public.community_media_resolve(p_slug text, p_kind text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare g community.groups; path text;
begin
  if p_kind not in ('logo', 'banner') then return null; end if;
  select * into g from community.groups where slug = lower(btrim(coalesce(p_slug, '')));
  if not found or not (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden())) then return null; end if;
  path := case p_kind when 'logo' then g.logo_path else g.banner_path end;
  return case when path is null then null else jsonb_build_object('path', path, 'v', g.media_version) end;
end $$;
create function public.community_media_trash(p_limit integer default 100) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(path), '[]') from (select path from community.media_trash order by at limit least(greatest(p_limit, 1), 500)) x
$$;
create function public.community_media_trash_done(p_paths jsonb) returns integer language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from community.media_trash where path in (select jsonb_array_elements_text(p_paths)); get diagnostics n = row_count; return n;
end $$;
-- which of these storage objects are used by nobody (orphans left by a failed upload)
create function public.community_media_unreferenced(p_paths jsonb) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(p), '[]') from jsonb_array_elements_text(p_paths) p
  where not exists (select 1 from community.groups g where g.logo_path = p or g.banner_path = p) and not exists (select 1 from community.media_trash t where t.path = p)
$$;

-- ───────────────────────── 23. account deletion also removes the new personal rows ─────────────────────────
create or replace function public.community_delete_me() returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := community.need_user();
begin
  perform community.lock_user(u);
  perform community.handover(u);
  delete from community.members where user_id = u;
  delete from community.join_requests where user_id = u;
  delete from community.favorites where user_id = u;
  delete from community.claims where user_id = u;
  delete from community.change_requests where requested_by = u;
  delete from community.artist_requests where requested_by = u;
  update community.claims set decided_by = null where decided_by = u;
  update community.change_requests set decided_by = null where decided_by = u;
  update community.artist_requests set decided_by = null where decided_by = u;
  update community.listings set reviewed_by = null where reviewed_by = u;
  update community.join_requests set decided_by = null where decided_by = u;
  update community.reports set reporter = null where reporter = u;
  update community.groups set created_by = null where created_by = u;
  update community.groups set verified_by = null where verified_by = u;
  update community.invites set created_by = null where created_by = u;
  delete from community.captcha_tickets where user_id = u;
  delete from community.profiles where user_id = u;
end $$;

create or replace function public.community_captcha_issue(p_user uuid, p_action text, p_token_hash bytea) returns text language plpgsql security definer set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if p_action not in ('create', 'join', 'report', 'claim', 'request', 'artist') or p_token_hash is null or length(p_token_hash) <> 32 then raise exception 'INVALID_INPUT'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'AUTH_REQUIRED'; end if;
  perform community.lock_user(p_user);
  if (select count(*) from community.captcha_tickets where user_id = p_user and created_at > now() - interval '10 minutes') >= 20 then raise exception 'RATE_LIMITED'; end if;
  delete from community.captcha_tickets where expires_at < now() - interval '2 days';
  insert into community.captcha_tickets (ticket_hash, cf_token_hash, user_id, action, expires_at) values (extensions.digest(t, 'sha256'), p_token_hash, p_user, p_action, now() + interval '5 minutes');
  return t;
exception when unique_violation then raise exception 'CAPTCHA_INVALID';
end $$;
revoke all on function public.community_captcha_issue(uuid, text, bytea) from public, anon, authenticated, service_role;
grant execute on function public.community_captcha_issue(uuid, text, bytea) to service_role;

-- Cards for a short list of slugs (a visitor's "saved on this device" list). Only what the public directory could show; unknown or hidden slugs are silently absent.
create function public.community_cards(p_slugs jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if jsonb_typeof(p_slugs) is distinct from 'array' or jsonb_array_length(p_slugs) > 50 then raise exception 'INVALID_INPUT'; end if;
  return coalesce((select jsonb_agg(community.card_json(g) order by g.name_norm) from community.groups g
    where g.slug in (select lower(btrim(v)) from jsonb_array_elements_text(p_slugs) v where v ~ '^[a-zA-Z0-9-]{2,64}$')
      and (g.status = 'published' and g.visibility = 'public' and g.id not in (select community.artist_hidden()))), '[]');
end $$;

-- ───────────────────────── 24. grants (explicit per function) ─────────────────────────
revoke all on all functions in schema community from public, anon, authenticated;
do $$
declare f text;
  anon_ok text[] := array['community_search(jsonb)', 'community_facets()', 'community_cities(text,integer)', 'community_artists_search(text,integer)', 'community_artist_page(text)',
    'community_country_page(text)', 'community_meetups(jsonb)', 'community_cards(jsonb)'];
  user_ok text[] := array['community_listing_save(jsonb)', 'community_claim_start(uuid,text,text,text)', 'community_claim_withdraw(uuid)', 'community_claim_decide(uuid,boolean,text)', 'community_claims_mine()',
    'community_change_request(uuid,text,text,text,text)', 'community_request_decide(uuid,boolean,boolean)', 'community_artist_request(text,text,text)', 'community_artist_decide(uuid,boolean,text,text)',
    'community_favorite_set(uuid,boolean)', 'community_favorites()', 'community_favorites_import(jsonb)', 'community_event_create(uuid,jsonb)', 'community_space()', 'community_media_clear(uuid,text)'];
  svc_only text[] := array['community_media_authorize(uuid,uuid,text)', 'community_media_commit(uuid,uuid,text,text)', 'community_media_remove(uuid,uuid,text)', 'community_media_resolve(text,text)',
    'community_media_trash(integer)', 'community_media_trash_done(jsonb)', 'community_media_unreferenced(jsonb)'];
  already text[] := array['community_get(text)', 'community_directory(text,text,text,text,integer,integer)', 'community_country_counts(text)', 'community_create(jsonb,text)', 'community_update(uuid,jsonb)',
    'community_set_links(uuid,jsonb)', 'community_event_add(uuid,text,date,text,text)', 'community_join(text,text,text,text)', 'community_review(uuid,text,boolean,boolean)', 'community_review_queue()', 'community_delete_me()'];
begin
  foreach f in array anon_ok || user_ok || svc_only || already loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
  foreach f in array anon_ok || array['community_get(text)', 'community_directory(text,text,text,text,integer,integer)', 'community_country_counts(text)'] loop execute format('grant execute on function public.%s to anon, authenticated', f); end loop;
  foreach f in array user_ok || array['community_create(jsonb,text)', 'community_update(uuid,jsonb)', 'community_set_links(uuid,jsonb)', 'community_event_add(uuid,text,date,text,text)', 'community_join(text,text,text,text)',
      'community_review(uuid,text,boolean,boolean)', 'community_review_queue()', 'community_delete_me()'] loop execute format('grant execute on function public.%s to authenticated', f); end loop;
  foreach f in array svc_only loop execute format('grant execute on function public.%s to service_role', f); end loop;
end $$;

-- ───────────────────────── 25. Storage bucket (private; no policy for anon/authenticated, so the ONLY way to read or write a file is the community-media Edge Function with the service role)
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('community-media', 'community-media', false, 2097152, array['image/png', 'image/jpeg'])
    on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/png', 'image/jpeg'];
  end if;
end $$;
