// Migrations: upgrade keeps data, the pass-02 rollback restores the 0001 structure, and the uninstall never destroys shared data.
// REAL Postgres, real migration files. Uses its own scratch databases.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { addUsers, call, connect, fails, group, link, sql, uuid } from './helpers.ts';
import { ADMIN_URL, dbUrl, migrations, setup } from './setup.ts';

const read = (f: string) => readFileSync(new URL('../../supabase/' + f, import.meta.url), 'utf8');
const M2 = read('migrations/20261213_0002_hardening.sql'), ROLLBACK2 = read('rollback/20261213_0002_rollback.sql'), UNINSTALL = read('rollback/we-are-here-uninstall.sql'), OLD_ROLLBACK = read('rollback/20261212_0001_rollback.sql');
const opened: pg.Client[] = []; const open = async (name: string) => { const c = await connect(dbUrl(name)); opened.push(c); return c; };
after(async () => { for (const c of opened) await c.end().catch(() => {}); });

/** Everything structural, as sorted text lines (function ACLs are compared separately). */
async function fingerprint(db: pg.Client) {
  const q = async (s: string) => (await db.query(s)).rows.map((r) => r.l as string);
  return [
    ...await q(`select table_schema||'.'||table_name||'.'||column_name||' '||data_type||' '||is_nullable||' '||coalesce(column_default, '') l from information_schema.columns where table_schema in ('community','fandom')`),
    ...await q(`select c.conrelid::regclass::text||' '||c.conname||' '||pg_get_constraintdef(c.oid) l from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname in ('community','fandom')`),
    ...await q(`select indexdef l from pg_indexes where schemaname in ('community','fandom')`),
    ...await q(`select p.oid::regprocedure::text||' '||md5(p.prosrc)||' '||p.prosecdef||' '||p.provolatile::text||' '||coalesce(p.proconfig::text,'')||' '||pg_get_function_result(p.oid)||' '||pg_get_function_arguments(p.oid) l from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'community' or (n.nspname = 'public' and p.proname like 'community\\_%')`),
    ...await q(`select t.typnamespace::regnamespace::text||'.'||t.typname||' '||string_agg(e.enumlabel, ',' order by e.enumsortorder) l from pg_type t join pg_enum e on e.enumtypid = t.oid where t.typnamespace::regnamespace::text = 'community' group by t.typnamespace, t.typname`),
    ...await q(`select 'trigger '||tgname l from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal`),
    ...await q(`select 'rls '||c.oid::regclass::text||' '||c.relrowsecurity||c.relforcerowsecurity l from pg_class c where c.relnamespace::regnamespace::text in ('community','fandom') and c.relkind = 'r'`),
    ...await q(`select 'rows fandom.artists '||count(*) l from fandom.artists`),
  ].sort();
}
const anonFns = async (db: pg.Client) => (await db.query(`select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'community\\_%' and has_function_privilege('anon', p.oid, 'execute') order by 1`)).rows.map((r) => r.proname);

test('migration files: ordered, 0001 untouched, rollback and uninstall are the only ways down', () => {
  assert.deepEqual(migrations().map((f) => f.split('/').pop()), ['20261212_0001_fandom_community.sql', '20261213_0002_hardening.sql', '20261214_0003_directory.sql', '20261214_0003a_platforms.sql']);
  assert.match(OLD_ROLLBACK, /SUPERSEDED/); assert.ok(!/drop schema (if exists )?fandom/i.test(OLD_ROLLBACK.replace(/--.*$/gm, '').replace(/'[^']*'/g, '')), 'the old script must not drop fandom any more');
  assert.ok(!/(drop|alter|truncate|delete)[^;]*\bfandom\.artists|(drop|alter)\s+schema\s+fandom/i.test(ROLLBACK2.replace(/--.*$/gm, '')), 'the pass-02 rollback never drops or alters the shared catalogue');
  assert.ok(!/cascade/i.test(ROLLBACK2.replace(/--.*$/gm, '')) && !/cascade/i.test(UNINSTALL.replace(/--.*$/gm, '').replace(/'[^']*'/g, '')), 'no CASCADE anywhere in the rollback scripts');
});

test('the retired 0001 rollback refuses to run and drops nothing', async () => {
  await setup('wah_m1'); const db = await open('wah_m1');
  await assert.rejects(db.query(OLD_ROLLBACK), /retired/);
  assert.equal((await db.query(`select count(*)::int n from fandom.artists`)).rows[0].n, 1);
  assert.equal((await db.query(`select to_regnamespace('community') is not null x`)).rows[0].x, true);
});

test('upgrade 0001 → 0002 keeps every row, keeps invitations working, keeps verified badges; rollback keeps them again and restores 0001 exactly', async () => {
  await setup('wah_up', '0001'); const db = await open('wah_up'); const base = await fingerprint(db);
  // Data made through the 0001 API (old parameter names!)
  const [o, a, m, f, st] = [uuid(), uuid(), uuid(), uuid(), uuid()]; await addUsers(db, [o, a, m, f, st]);
  await db.query('insert into community.platform_admins values ($1)', [st]);
  const g = await call(db, o, 'community_create', { p: { artist: 'backstreet-boys', slug: 'upgrade-me', name: 'Upgrade Me', country: 'ES', membershipMode: 'invite', links: [link('whatsapp', 'https://chat.whatsapp.com/KEEP')] } });
  await call(db, st, 'community_review', { p_group: g.id, p_status: 'published', p_verified: true });
  const tok = await call(db, o, 'community_invite_create', { p_group: g.id, p_days: 7, p_max_uses: 5 });
  await call(db, a, 'community_join', { p_slug: 'upgrade-me', p_invite: tok });
  await call(db, o, 'community_set_role', { p_group: g.id, p_user: a, p_role: 'admin' });
  await db.query(`update community.groups set membership_mode = 'request' where id = $1`, [g.id]);
  await call(db, f, 'community_join', { p_slug: 'upgrade-me', p_message: 'please' });
  await call(db, f, 'community_report', { p_group: g.id, p_reason: 'spam', p_details: 'x' });
  const counts = async () => (await db.query(`select (select count(*) from community.groups)::int g, (select count(*) from community.members)::int m, (select count(*) from community.join_requests)::int r,
    (select count(*) from community.invites)::int i, (select count(*) from community.links)::int l, (select count(*) from community.reports)::int rep, (select count(*) from community.profiles)::int p,
    (select count(*) from community.audit_log where action <> 'handover_failed')::int au, (select verified_at is not null from community.groups limit 1) v`)).rows[0];
  const before = await counts();

  await db.query(M2);
  assert.deepEqual(await counts(), before, 'upgrade changed row counts');
  assert.equal((await db.query('select count(distinct ref)::int n from community.members')).rows[0].n, before.m, 'every member got its own opaque reference');
  assert.equal((await db.query(`select slug from community.groups where verified_at is not null`)).rows[0].slug, 'upgrade-me', 'upgrade must not strip existing verification');
  await db.query(`update community.settings set value = 'false'`);                                         // Turnstile has its own tests
  assert.equal((await call(db, m, 'community_join', { p_slug: 'upgrade-me', p_invite: tok })).state, 'member', 'an invitation created before the upgrade still works');
  const queue = await call(db, st, 'community_review_queue'); assert.equal(queue.reported.length, 1);
  await db.query(`update community.settings set value = 'true'`);

  await db.query(ROLLBACK2);
  const after = await counts(); assert.deepEqual(after, { ...before, m: before.m + 1, au: before.au + 1 });   // the member who joined during 0002 stays (with its audit row); nothing else changed
  assert.deepEqual(await fingerprint(db), base, 'after rollback the structure must equal a database that only ever had 0001');
  assert.deepEqual(await anonFns(db), ['community_artists', 'community_country_counts', 'community_directory', 'community_get']);
  // and the 0001 API works again with its old signatures
  assert.equal((await call(db, a, 'community_admin', { p_group: g.id })).members.length, after.m);
  await call(db, o, 'community_set_role', { p_group: g.id, p_user: m, p_role: 'moderator' });
  await db.query(M2);                                                                                         // …and 0002 can be applied again
  assert.ok((await db.query('select count(distinct ref)::int n from community.members')).rows[0].n === after.m);
});

test('fresh install and upgrade end in the same structure', async () => {
  await setup('wah_fresh', '0002'); await setup('wah_fresh_up', '0001');
  const a = await open('wah_fresh'), b = await open('wah_fresh_up'); await b.query(M2);
  assert.deepEqual(await fingerprint(b), await fingerprint(a));
});

test('uninstall: refuses while data exists, then removes only our objects and keeps the shared catalogue and other apps', async () => {
  await setup('wah_un'); const db = await open('wah_un');
  const [o] = [uuid()]; await addUsers(db, [o]); await db.query(`update community.settings set value = 'false'`);
  await group(db, o, 'uninstall-me');
  // another app that shares the artist catalogue + a function whose name only looks like ours + something in auth we must not lose
  await db.query(`create schema iwt; create table iwt.shows (id uuid primary key default gen_random_uuid(), artist_id uuid references fandom.artists(id), city text);
    insert into iwt.shows (artist_id, city) select id, 'Madrid' from fandom.artists;
    create function public.community_other_app() returns int language sql as 'select 42';
    create function public.communityx(i int) returns int language sql as 'select i';`);
  await assert.rejects(db.query(UNINSTALL), /holds \d+ rows\. Nothing was changed/);
  assert.equal((await db.query('select count(*)::int n from community.groups')).rows[0].n, 1, 'refusal changed nothing');
  await db.query(`select set_config('wah.confirm_uninstall', 'DELETE WE ARE HERE DATA', false)`);
  await db.query(UNINSTALL);
  assert.equal((await db.query(`select to_regnamespace('community') is null x`)).rows[0].x, true);
  assert.equal((await db.query(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'community\\_%' and proname <> 'community_other_app'`)).rows[0].n, 0);
  assert.equal((await db.query('select public.community_other_app() v')).rows[0].v, 42, 'a function that is not ours is untouched');
  assert.equal((await db.query('select public.communityx(7) v')).rows[0].v, 7);
  assert.equal((await db.query(`select count(*)::int n from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal`)).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int n from auth.users')).rows[0].n, 1, 'auth.users untouched');
  assert.equal((await db.query(`select slug from fandom.artists`)).rows[0].slug, 'backstreet-boys', 'shared catalogue kept');
  assert.equal((await db.query('select count(*)::int n from iwt.shows')).rows[0].n, 1, 'the other app keeps its data');
  await db.query(UNINSTALL);                                                                                  // running it again is harmless
  // asking to drop fandom while another app still references it is refused, and nothing changes
  await db.query(`select set_config('wah.drop_fandom', 'yes', false)`);
  await assert.rejects(db.query(UNINSTALL), /shared and still in use/);
  assert.equal((await db.query(`select count(*)::int n from fandom.artists`)).rows[0].n, 1);
  await db.query(`drop table iwt.shows`);
  await db.query(UNINSTALL);                                                                                  // now nobody depends on it
  assert.equal((await db.query(`select to_regnamespace('fandom') is null x`)).rows[0].x, true);
});

test('uninstall is all-or-nothing: a refused run leaves the app fully working', async () => {
  await setup('wah_un2'); const db = await open('wah_un2'); const before = await fingerprint(db);
  await db.query(`create schema iwt; create view iwt.v as select id, slug from fandom.artists;`);
  await db.query(`select set_config('wah.drop_fandom', 'yes', false)`);
  await assert.rejects(db.query(UNINSTALL), /shared and still in use/);
  assert.deepEqual(await fingerprint(db), before);
  const [o] = [uuid()]; await addUsers(db, [o]); assert.equal((await call(db, o, 'community_mine')).memberships.length, 0);
});

test('uninstall on a database where We Are Here was never installed does nothing and does not fail', async () => {
  const admin = new pg.Client({ connectionString: ADMIN_URL }); await admin.connect();
  await admin.query('drop database if exists wah_empty with (force)'); await admin.query('create database wah_empty'); await admin.end();
  const db = await open('wah_empty'); await db.query('create schema auth; create table auth.users (id uuid primary key)');
  await db.query(UNINSTALL);
});

const M3 = [read('migrations/20261214_0003_directory.sql')], M3A = read('migrations/20261214_0003a_platforms.sql'), ROLLBACK3 = read('rollback/20261214_0003_rollback.sql');
test('upgrade 0002 → 0003 keeps every row and id; old communities gain scope, category, artists; rollback refuses what 0002 cannot hold, asks before discarding, then restores 0002 exactly', async () => {
  await setup('wah_up3', '0002'); const db = await open('wah_up3'); const base = await fingerprint(db);
  const [o, a, f, st] = [uuid(), uuid(), uuid(), uuid()]; await addUsers(db, [o, a, f, st]); await db.query('insert into community.platform_admins values ($1)', [st]); await db.query(`update community.settings set value = 'false'`);
  const g = await call(db, o, 'community_create', { p: { artist: 'backstreet-boys', slug: 'up3-madrid', name: 'Upgrade Madrid', country: 'ES', city: 'Madrid', membershipMode: 'invite', links: [link('whatsapp', 'https://chat.whatsapp.com/KEEP3')] } });
  const g2 = await call(db, o, 'community_create', { p: { artist: 'backstreet-boys', slug: 'up3-spain', name: 'Upgrade Spain', country: 'ES', membershipMode: 'open' } });
  for (const x of [g, g2]) await call(db, st, 'community_review', { p_group: x.id, p_status: 'published' });
  const tok = await call(db, o, 'community_invite_create', { p_group: g.id, p_days: 7, p_max_uses: 5 });
  await call(db, a, 'community_join', { p_slug: 'up3-madrid', p_invite: tok });
  await call(db, o, 'community_event_add', { p_group: g.id, p_title: 'Old event', p_starts_on: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), p_city: 'Madrid' });
  await call(db, f, 'community_report', { p_group: g.id, p_reason: 'spam', p_details: 'x' });
  const counts = async () => (await db.query(`select (select count(*) from community.groups)::int g, (select count(*) from community.members)::int m, (select count(*) from community.join_requests)::int r, (select count(*) from community.invites)::int i,
    (select count(*) from community.links)::int l, (select count(*) from community.reports)::int rep, (select count(*) from community.events)::int ev, (select count(*) from community.profiles)::int p, (select count(*) from fandom.artists)::int ar`)).rows[0];
  const before = await counts(); const ids = (await db.query(`select id, slug, created_at from community.groups order by slug`)).rows;

  for (const m of M3) await db.query(m); await db.query(M3A);
  assert.deepEqual(await counts(), before, 'upgrade changed row counts');
  assert.deepEqual((await db.query(`select id, slug, created_at from community.groups order by slug`)).rows, ids, 'ids, slugs and dates unchanged');
  const r = (await db.query(`select slug, scope, category, management, published_at is not null pub, (select count(*)::int from community.group_artists a where a.group_id = g.id) na, artist_id is not null has_artist from community.groups g order by slug`)).rows;
  assert.deepEqual(r, [{ slug: 'up3-madrid', scope: 'local', category: 'other', management: 'managed', pub: true, na: 1, has_artist: true }, { slug: 'up3-spain', scope: 'national', category: 'other', management: 'managed', pub: true, na: 1, has_artist: true }].map((x) => ({ ...x })));
  assert.equal((await call(db, null, 'community_search', { p: { country: 'ES' } })).total, 2, 'old communities show up in the new directory');
  assert.equal((await call(db, null, 'community_get', { p_slug: 'up3-madrid' })).artists[0].slug, 'backstreet-boys');
  assert.equal((await call(db, null, 'community_meetups', { p: {} })).items[0].title, 'Old event', 'old events appear as meetups');
  assert.equal((await call(db, f, 'community_join', { p_slug: 'up3-madrid', p_invite: tok })).state, 'member', 'an invitation made before the upgrade still works');

  // ── rollback ──
  await db.query(`select set_config('wah.confirm_rollback_0003', '', false)`);
  const intl = await call(db, o, 'community_create', { p: { slug: 'up3-intl', name: 'International One', scope: 'international', artists: [], category: 'global_community' } });
  await assert.rejects(db.query(ROLLBACK3), /international or have no artist/);
  assert.equal((await db.query('select count(*)::int n from community.groups')).rows[0].n, 3, 'a refused rollback changed nothing');
  await db.query(`delete from community.audit_log where group_id = $1`, [intl.id]); await db.query(`delete from community.members where group_id = $1`, [intl.id]); await db.query(`delete from community.groups where id = $1`, [intl.id]);
  await call(db, o, 'community_favorite_set', { p_group: g.id, p_on: true });
  await assert.rejects(db.query(ROLLBACK3), /Pass 04-05 tables hold \d+ rows/);
  assert.equal((await db.query('select count(*)::int n from community.favorites')).rows[0].n, 1);
  await db.query(`select set_config('wah.confirm_rollback_0003', 'DISCARD PASS 04-05 DATA', false)`);
  await db.query(ROLLBACK3);
  const after = await counts(); assert.deepEqual({ ...after, m: 0 }, { ...before, m: 0 });
  assert.deepEqual((await db.query(`select id, slug from community.groups order by slug`)).rows, ids.map(({ id, slug }) => ({ id, slug })), 'communities kept');
  // 0003a's three enum values cannot be removed by PostgreSQL; compare structure without them
  const strip = (l: string[]) => l.map((x) => x.replace(/,reddit|,tiktok|,youtube/g, ''));
  assert.deepEqual(strip(await fingerprint(db)), strip(base), 'after rollback the structure equals a database that only ever had 0002');
  assert.deepEqual(await anonFns(db), ['community_artists', 'community_config', 'community_country_counts', 'community_directory', 'community_get']);
  assert.equal((await call(db, o, 'community_admin', { p_group: g.id })).members.length, (await db.query('select count(*)::int n from community.members where group_id = $1', [g.id])).rows[0].n, 'the 0002 API works again');
  assert.equal((await db.query(`select count(*)::int n from fandom.artists`)).rows[0].n, before.ar, 'the shared catalogue was never touched');
  for (const m of M3) await db.query(m);                                                                      // …and 0003 can be applied again
  assert.equal((await call(db, null, 'community_search', { p: {} })).total, 2);
});
