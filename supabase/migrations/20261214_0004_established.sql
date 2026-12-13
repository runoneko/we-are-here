-- Pass 04-05 follow-up. Run after 0003_directory.
BEGIN;
ALTER TABLE community.groups ADD COLUMN IF NOT EXISTS established_year integer;
ALTER TABLE community.groups DROP CONSTRAINT IF EXISTS groups_established_year_ok;
ALTER TABLE community.groups ADD CONSTRAINT groups_established_year_ok
  CHECK (established_year IS NULL OR established_year BETWEEN 1800 AND EXTRACT(YEAR FROM CURRENT_DATE)::integer);
create or replace function community.group_json(g community.groups) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', g.id, 'slug', g.slug, 'name', g.name, 'description', g.description, 'rules', g.rules,
    'country', g.country, 'city', g.city, 'region', g.region, 'scope', g.scope, 'category', g.category, 'categories', to_jsonb(g.categories),
    'management', g.management, 'languages', to_jsonb(g.languages), 'membershipMode', g.membership_mode,
    'visibility', g.visibility, 'status', g.status, 'verified', g.verified_at is not null, 'publishedAt', g.published_at, 'establishedYear', g.established_year,
    'artist', (select jsonb_build_object('slug', a.slug, 'name', a.name) from fandom.artists a where a.id = g.artist_id),
    'artists', coalesce((select jsonb_agg(jsonb_build_object('slug', a.slug, 'name', a.name) order by ga.position, a.name)
                         from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = g.id), '[]'),
    -- a count of people who joined THROUGH We Are Here; null for unmanaged listings (nobody joined through us, nothing is invented)
    'memberCount', case when g.management = 'managed' then (select count(*) from community.members m where m.group_id = g.id) end,
    'media', jsonb_build_object('logo', g.logo_path is not null, 'banner', g.banner_path is not null, 'v', g.media_version),
    'platforms', coalesce((select jsonb_agg(distinct l.platform) from community.links l where l.group_id = g.id and not l.private), '[]'))
$$;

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
  insert into community.groups (slug, name, description, rules, scope, country, city, region, category, categories, languages, membership_mode, visibility, created_by, established_year)
  values (s, community.input(p, 'name', 80), coalesce(community.input(p, 'description', 2000), ''), coalesce(community.input(p, 'rules', 2000), ''),
          w.scope, w.country, w.city, w.region, w.category, w.categories, lang,
          coalesce((p ->> 'membershipMode')::community.membership_mode, 'request'), coalesce((p ->> 'visibility')::community.visibility, 'public'), u, (p ->> 'establishedYear')::integer)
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
    established_year = case when p ? 'establishedYear' then (p ->> 'establishedYear')::integer else established_year end,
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

create or replace function public.community_listing_save(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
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
    insert into community.groups (slug, name, description, scope, country, city, region, category, categories, languages, membership_mode, visibility, status, management, created_by, established_year)
    values (s, community.input(p, 'name', 80), coalesce(community.input(p, 'description', 2000), ''), w.scope, w.country, w.city, w.region, w.category, w.categories, lang,
            'directory', 'public', st, 'listed', u, (p ->> 'establishedYear')::integer) returning * into g;
    created := true;
  else
    update community.groups set name = coalesce(community.input(p, 'name', 80), name), description = coalesce(left(p ->> 'description', 2000), description),
      scope = w.scope, country = w.country, city = w.city, region = w.region, category = w.category, categories = w.categories, languages = lang, status = st, established_year = case when p ? 'establishedYear' then (p ->> 'establishedYear')::integer else established_year end, updated_at = now()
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
-- Known year supplied by the community representative; never overwrite another value.
UPDATE community.groups SET established_year = 2011
WHERE slug = 'backstreet-boys-uruguay' AND country = 'UY' AND established_year IS NULL;
NOTIFY pgrst, 'reload schema';
COMMIT;
