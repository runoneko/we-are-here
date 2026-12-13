// Synthetic directory benchmark. SYNTHETIC DATA ONLY (generated names like "Synthetic Fans 123"), a scratch database, real Postgres 16, real RPCs under the anon role.
// Usage: WAH_PG=… npx tsx scripts/perf-directory.ts [1000 10000 50000]
import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { dbUrl, setup } from '../tests/db/setup.ts';

const sizes = process.argv.slice(2).map(Number).filter(Boolean); if (!sizes.length) sizes.push(1000, 10000, 50000);
const countries = ['ES', 'US', 'MX', 'BR', 'DE', 'FR', 'IT', 'GB', 'PT', 'AR', 'CL', 'CO', 'PH', 'JP', 'KR', 'CA', 'AU', 'PL', 'NL', 'SE'];
const langs = ['es', 'en', 'pt', 'de', 'fr', 'it', 'ja', 'ko', 'pl', 'nl'];
const cats = ['fan_club', 'local_community', 'global_community', 'concert_community', 'tour_community', 'fan_project', 'collector_community', 'fan_media', 'other'];
const plats = ['whatsapp', 'facebook', 'instagram', 'telegram', 'discord', 'reddit', 'tiktok', 'youtube', 'website'];
const out: any[] = [];
for (const n of sizes) {
  const name = `wah_perf_${n}`; await setup(name, '0003'); const db = new pg.Client({ connectionString: dbUrl(name) }); await db.connect();
  await db.query(`insert into fandom.artists (slug, name) select 'synthetic-artist-' || g, 'Synthetic Artist ' || g from generate_series(1, 200) g`);
  const t0 = Date.now();
  await db.query(`insert into auth.users (id) select gen_random_uuid() from generate_series(1, 50)`);
  await db.query(`
    insert into community.groups (slug, name, description, scope, country, city, languages, category, status, visibility, membership_mode, management, created_at)
    select 'synthetic-' || g, 'Synthetic ' || (array['Fans','Crew','Club','Collective','Street Team','Archive'])[1 + g % 6] || ' ' || g, 'Synthetic description number ' || g || ' for load testing',
      case when g % 20 = 0 then 'international'::community.scope else 'local'::community.scope end,
      case when g % 20 = 0 then null else (array[${countries.map((c) => `'${c}'`).join(',')}])[1 + g % ${countries.length}] end,
      case when g % 20 = 0 then null else 'City ' || (g % 400) end,
      array[(array[${langs.map((c) => `'${c}'`).join(',')}])[1 + g % ${langs.length}]],
      (array[${cats.map((c) => `'${c}'`).join(',')}])[1 + g % ${cats.length}]::community.category,
      case when g % 50 = 0 then 'pending_review' when g % 97 = 0 then 'suspended' else 'published' end::community.status,
      case when g % 30 = 0 then 'unlisted' else 'public' end::community.visibility, 'open', 'managed', now() - (g || ' minutes')::interval
    from generate_series(1, ${n}) g`);
  await db.query(`insert into community.group_artists (group_id, artist_id, position) select g.id, a.id, 0 from (select id, row_number() over () rn from community.groups) g join (select id, row_number() over () rn from fandom.artists) a on a.rn = 1 + g.rn % 200`);
  await db.query(`update community.groups g set artist_id = ga.artist_id, search_extra = a.name from community.group_artists ga join fandom.artists a on a.id = ga.artist_id where ga.group_id = g.id`);
  await db.query(`insert into community.links (group_id, platform, url, private, purpose) select id, (array[${plats.map((c) => `'${c}'`).join(',')}])[1 + (row_number() over ())::int % ${plats.length}]::community.platform, 'https://example.test/' || slug, false, 'information' from community.groups where slug like 'synthetic-%' and (row_number() over ()) % 2 = 0`).catch(() => {});
  await db.query('analyze');
  const load = Date.now() - t0;
  const run = async (label: string, fn: string, args: string) => {
    const times: number[] = [];
    await db.query('begin'); await db.query('set local role anon'); await db.query(`select set_config('request.jwt.claims', '{"role":"anon"}', true)`);
    for (let i = 0; i < 12; i++) { const t = process.hrtime.bigint(); await db.query(`select public.${fn}(${args})`); times.push(Number(process.hrtime.bigint() - t) / 1e6); }
    await db.query('rollback'); times.shift(); times.sort((a, b) => a - b);
    return { label, p50: +times[Math.floor(times.length / 2)].toFixed(2), max: +times[times.length - 1].toFixed(2) };
  };
  const J = (o: object) => `'${JSON.stringify(o)}'::jsonb`;
  const q = [
    await run('browse (default sort, page 1)', 'community_search', J({})),
    await run('browse page 100 (deep)', 'community_search', J({ page: Math.min(100, Math.floor(n / 24)), perPage: 24 })),
    await run('text: name prefix', 'community_search', J({ q: 'synthetic crew 12' })),
    await run('text: description word', 'community_search', J({ q: 'load testing 77' })),
    await run('text: artist name', 'community_search', J({ q: 'artist 42' })),
    await run('text: typo (trigram)', 'community_search', J({ q: 'sinthetic crew' })),
    await run('filter: country', 'community_search', J({ country: 'US' })),
    await run('filter: country + city + language', 'community_search', J({ country: 'US', city: 'City 1', language: 'en' })),
    await run('filter: artist', 'community_search', J({ artist: 'synthetic-artist-7' })),
    await run('filter: category + platform', 'community_search', J({ category: 'fan_club', platform: 'telegram' })),
    await run('sort: name', 'community_search', J({ sort: 'name' })),
    await run('sort: relevance + text + country', 'community_search', J({ q: 'fans', country: 'US', sort: 'relevance' })),
    await run('facets', 'community_facets', ''), await run('country counts', 'community_country_counts', ''),
    await run('country page', 'community_country_page', `'US'`), await run('artist page', 'community_artist_page', `'synthetic-artist-7'`),
  ];
  const plan = async (label: string, sqlText: string) => { const r = await db.query('explain (analyze, format json, buffers false, timing false) ' + sqlText); const p = r.rows[0]['QUERY PLAN'][0]; const txt = JSON.stringify(p.Plan); return { label, exec_ms: +p['Execution Time'].toFixed(2), nodes: [...new Set([...txt.matchAll(/"Node Type":"([^"]+)"/g)].map((m) => m[1]))], index_scan: /Index|Bitmap/.test(txt), index: [...new Set([...txt.matchAll(/"Index Name":"([^"]+)"/g)].map((m) => m[1]))] }; };
  const plans = [
    await plan('browse', `select id from community.groups where status = 'published' and visibility = 'public' order by published_at desc, id limit 24`),
    await plan('country', `select id from community.groups where status = 'published' and visibility = 'public' and country = 'US' order by published_at desc, id limit 24`),
    await plan('name search', `select id from community.groups where status = 'published' and visibility = 'public' and search_doc @@ to_tsquery('simple', 'crew:*') limit 24`),
    await plan('typo', `select id from community.groups where status = 'published' and visibility = 'public' and 'sinthetic' operator(extensions.<%) name_norm limit 24`),
    await plan('language', `select id from community.groups where status = 'published' and visibility = 'public' and languages @> array['es'] limit 24`),
  ];
  const size = (await db.query(`select pg_size_pretty(pg_total_relation_size('community.groups')) s, pg_total_relation_size('community.groups')::bigint b`)).rows[0];
  out.push({ communities: n, loadSeconds: +(load / 1000).toFixed(1), groupsTable: size.s, queries: q, plans }); console.log(n, 'done'); await db.end();
}
writeFileSync(new URL('../docs/perf-results.json', import.meta.url), JSON.stringify(out, null, 2));
