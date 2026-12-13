// Pass 02 regression tests: one test per audit finding (F-xx in SECURITY-AUDIT.md).
// Run against the scratch DB with 0001+0002:   WAH_DB=wah_test npx tsx --test tests/db/pass02.test.ts
// Run against 0001 alone to see the findings fail (evidence in docs/audit-evidence-base.txt):   WAH_DB=wah_base ...
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { addUsers, call, captcha, connect, dbUrl, fails, group, link, refOf, sql, uuid } from './helpers.ts';

const SOON = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
const NAME = process.env.WAH_DB || 'wah_test';
let db: pg.Client, fixed = false;
const U = Object.fromEntries(['owner', 'admin', 'mod', 'member', 'fan', 'staff', 'outsider'].map((k) => [k, uuid()])) as Record<string, string>;

before(async () => {
  db = await connect(dbUrl(NAME));
  fixed = (await db.query(`select to_regclass('community.settings') is not null f`)).rows[0].f;
  await db.query('truncate community.audit_log, community.reports, community.events, community.links, community.invites, community.join_requests, community.members, community.groups, community.group_artists, community.listings, community.claims, community.change_requests, community.artist_requests, community.favorites, community.media_trash, community.profiles, community.platform_admins');
  await addUsers(db, Object.values(U));
  await db.query('insert into community.platform_admins (user_id) values ($1)', [U.staff]);
  if (fixed) await captcha(db, false);
});
after(() => db.end());
const fresh = async (slug: string, over: Record<string, unknown> = {}) => group(db, U.owner, slug, over);
const join = async (g: { id: string }, u: string, role: string) => db.query('insert into community.members (group_id, user_id, role) values ($1, $2, $3) on conflict (group_id, user_id) do update set role = $3', [g.id, u, role]);

test('F-01 function privileges: anon can run only the four public reads; helpers are unreachable; no pattern-matched grants', async () => {
  const rows = await sql(db, `select p.oid::regprocedure::text sig, p.proname, has_function_privilege('anon', p.oid, 'execute') anon,
      has_function_privilege('authenticated', p.oid, 'execute') auth, has_function_privilege('service_role', p.oid, 'execute') svc
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'community\\_%'`);
  const p4 = (await sql(db, `select to_regclass('community.claims') is not null as y`))[0].y;       // Pass 04–05 adds public discovery reads and service-only image functions
  const anonOk = new Set(['community_artists', 'community_country_counts', 'community_directory', 'community_get', ...(fixed ? ['community_config'] : []),
    ...(p4 ? ['community_search', 'community_facets', 'community_cities', 'community_artists_search', 'community_artist_page', 'community_country_page', 'community_meetups', 'community_cards'] : [])]);
  for (const r of rows) assert.equal(r.anon, anonOk.has(r.proname), `anon execute on ${r.sig}`);
  const svcOnly = (n: string) => n === 'community_captcha_issue' || (p4 && /^community_media_(authorize|commit|remove|resolve|trash|trash_done|unreferenced)$/.test(n));
  for (const r of rows) if (!svcOnly(r.proname)) assert.ok(r.auth, `authenticated must keep ${r.sig}`);
  if (fixed) assert.deepEqual(rows.filter((r) => r.svc).map((r) => r.proname).sort(), rows.filter((r) => svcOnly(r.proname)).map((r) => r.proname).sort());
  const helpers = await sql(db, `select p.oid::regprocedure::text sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('community', 'fandom') and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`);
  assert.deepEqual(helpers, [], 'helper functions in community/fandom must be unreachable by API roles');
  assert.equal((await sql(db, `select has_schema_privilege('anon', 'community', 'usage') or has_schema_privilege('authenticated', 'community', 'usage') or has_schema_privilege('authenticated', 'fandom', 'usage') x`))[0].x, false);
});

test('F-01b tables: RLS forced and no grants for API roles on any table of ours', async () => {
  const t = await sql(db, `select c.relname, c.relrowsecurity rls, c.relforcerowsecurity frls,
      has_table_privilege('anon', c.oid, 'select,insert,update,delete') a, has_table_privilege('authenticated', c.oid, 'select,insert,update,delete') b
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('community', 'fandom') and c.relkind = 'r'`);
  assert.ok(t.length >= 11);
  for (const r of t) { assert.ok(r.rls && r.frls, r.relname + ' RLS'); assert.ok(!r.a && !r.b, r.relname + ' grants'); }
});

test('F-13 anonymous (guest) sessions are refused by every function that needs an account', async () => {
  const g = await fresh('guest-target');
  const calls: [string, Record<string, unknown>][] = [
    ['community_profile', {}], ['community_profile_save', { p_display_name: 'Guest', p_adult: true }], ['community_delete_me', {}], ['community_create', { p: {} }],
    ['community_join', { p_slug: g.slug }], ['community_withdraw', { p_group: g.id }], ['community_leave', { p_group: g.id }], ['community_mine', {}],
    ['community_report', { p_group: g.id, p_reason: 'spam' }], ['community_admin', { p_group: g.id }], ['community_decide', { p_request: uuid(), p_approve: true }],
    ['community_update', { p_group: g.id, p: {} }], ['community_set_links', { p_group: g.id, p_links: [] }], ['community_event_remove', { p_event: uuid() }],
    ['community_invite_create', { p_group: g.id }], ['community_invite_revoke', { p_invite: uuid() }], ['community_archive', { p_group: g.id }], ['community_review_queue', {}],
    ['community_review', { p_group: g.id, p_status: 'published' }], ['community_event_add', { p_group: g.id, p_title: 'abc', p_starts_on: SOON }],
  ];
  if (fixed) calls.push(['community_set_role', { p_group: g.id, p_member: uuid(), p_role: 'member' }], ['community_remove_member', { p_group: g.id, p_member: uuid() }], ['community_transfer', { p_group: g.id, p_member: uuid() }]);
  for (const [fn, args] of calls) await fails(call(db, uuid(), fn, args, { anonymous: true }), 'ACCOUNT_REQUIRED|AUTH_REQUIRED');
  for (const [fn, args] of calls) await fails(call(db, null, fn, args), 'permission denied|AUTH_REQUIRED');
});

test('F-06 a verified community that changes name, description, rules, city or links loses the badge and is queued for re-review', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  const g = await fresh('verified-one');
  await sql(db, `update community.groups set verified_at = now(), verified_by = $2 where id = $1`, [g.id, U.staff]);
  await call(db, U.owner, 'community_update', { p_group: g.id, p: { membershipMode: 'open', languages: ['es'] } });     // not a trust field
  assert.equal((await call(db, null, 'community_get', { p_slug: g.slug })).verified, true);
  await call(db, U.owner, 'community_update', { p_group: g.id, p: { name: 'Totally Different Name' } });
  assert.equal((await call(db, null, 'community_get', { p_slug: g.slug })).verified, false);
  assert.ok((await call(db, U.staff, 'community_review_queue')).lapsed.some((x: any) => x.slug === g.slug));
  assert.equal((await call(db, U.owner, 'community_admin', { p_group: g.id })).verificationLapsed, true);
  await call(db, U.staff, 'community_review', { p_group: g.id, p_verified: true });                                  // staff re-verify → closes the re-review
  assert.ok(!(await call(db, U.staff, 'community_review_queue')).lapsed.some((x: any) => x.slug === g.slug));
  for (const p of [{ description: 'new text' }, { rules: 'new rules' }, { city: 'Elsewhere' }]) {
    await call(db, U.owner, 'community_update', { p_group: g.id, p });
    assert.equal((await call(db, null, 'community_get', { p_slug: g.slug })).verified, false, JSON.stringify(p));
    await call(db, U.staff, 'community_review', { p_group: g.id, p_verified: true });
  }
  await call(db, U.owner, 'community_set_links', { p_group: g.id, p_links: [link('whatsapp', 'https://chat.whatsapp.com/AAA')] });   // links changed
  assert.equal((await call(db, null, 'community_get', { p_slug: g.slug })).verified, false);
  await call(db, U.staff, 'community_review', { p_group: g.id, p_verified: true });
  await call(db, U.owner, 'community_set_links', { p_group: g.id, p_links: [link('whatsapp', 'https://chat.whatsapp.com/AAA')] });   // identical → keeps the badge
  assert.equal((await call(db, null, 'community_get', { p_slug: g.slug })).verified, true);
  await fails(call(db, U.staff, 'community_review', { p_group: g.id, p_status: 'suspended', p_verified: true }), 'INVALID_INPUT');   // only published can be verified
  await fails(call(db, U.staff, 'community_review', { p_group: uuid(), p_status: 'published' }), 'NOT_FOUND');
});

test('F-06b self review by a staff member who also belongs to the community: recorded in 0002, REFUSED from 0003 (Pass 04–05)', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  const g = await fresh('staff-own');
  await join(g, U.staff, 'member');
  const has0003 = (await sql(db, `select to_regclass('community.claims') is not null as y`))[0].y;
  if (has0003) { await assert.rejects(call(db, U.staff, 'community_review', { p_group: g.id, p_verified: true }), /SELF_REVIEW/); return; }
  await call(db, U.staff, 'community_review', { p_group: g.id, p_verified: true });
  const log = await sql(db, `select data from community.audit_log where group_id = $1 and action = 'platform_review'`, [g.id]);
  assert.equal(log[0].data.selfReview, true);
});

test('F-07 invisible and bidirectional characters are refused in names, cities, labels, events; legitimate scripts and emoji still work', async () => {
  const base = { artist: 'backstreet-boys', country: 'ES', membershipMode: 'request' };
  const bad = ['Admin​', 'BSB ‮Spain', 'BSB⁦Spain', 'ㅤㅤㅤ', 'BSB﻿Spain', 'a­b club', 'Line\nBreak name'];
  for (const [i, name] of bad.entries()) await fails(call(db, U.fan, 'community_create', { p: { ...base, slug: 'bad-name-' + i, name } }), 'INVALID_INPUT');
  await fails(call(db, U.fan, 'community_profile_save', { p_display_name: 'Ad‮min', p_adult: true }), 'INVALID_NAME');
  await fails(call(db, U.fan, 'community_profile_save', { p_display_name: '​​xx', p_adult: true }), 'INVALID_NAME');
  for (const [i, name] of ['Fans de Backstreet 🎤', 'پشتیبانی‌ طرفداران', 'ЭТО БЫЛО ЛЕГКО', 'Fãs do Brasil – São Paulo', '👨‍👩‍👧 family fans'].entries())
    await call(db, U.fan, 'community_create', { p: { ...base, slug: 'ok-name-' + i, name } }).catch((e) => { if (!/RATE_LIMITED/.test(e.message)) throw e; });
  const g = await fresh('clean-edit');
  await fails(call(db, U.owner, 'community_update', { p_group: g.id, p: { name: 'Hi‮jack' } }), 'INVALID_INPUT');
  await fails(call(db, U.owner, 'community_update', { p_group: g.id, p: { city: 'Mad​rid' } }), 'INVALID_INPUT');
  await fails(call(db, U.owner, 'community_update', { p_group: g.id, p: { description: 'x⁧y' } }), 'INVALID_INPUT');
  await call(db, U.owner, 'community_update', { p_group: g.id, p: { description: 'two\nlines are fine in a description' } });
  await fails(call(db, U.owner, 'community_event_add', { p_group: g.id, p_title: 'Meet​up', p_starts_on: SOON }), 'INVALID_INPUT');
});

test('F-08 moderators never receive auth user ids: members are addressed by an opaque reference', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  const g = await fresh('opaque');
  await join(g, U.mod, 'moderator'); await join(g, U.member, 'member');
  const panel = JSON.stringify(await call(db, U.mod, 'community_admin', { p_group: g.id }));
  for (const id of Object.values(U)) assert.ok(!panel.includes(id), 'panel leaks a user id');
  const me = (await call(db, U.mod, 'community_admin', { p_group: g.id })).members;
  assert.equal(me.filter((m: any) => m.self).length, 1);
  assert.ok(me.every((m: any) => /^[0-9a-f-]{36}$/.test(m.ref)));
  const memberRef = await refOf(db, g.id, U.member);
  await call(db, U.mod, 'community_remove_member', { p_group: g.id, p_member: memberRef });
  await fails(call(db, U.mod, 'community_remove_member', { p_group: g.id, p_member: await refOf(db, g.id, U.owner) }), 'FORBIDDEN');
  // a reference from another community is useless
  const other = await fresh('opaque-two'); await join(other, U.member, 'member');
  await call(db, U.owner, 'community_remove_member', { p_group: g.id, p_member: await refOf(db, other.id, U.member) });   // silently nothing
  assert.equal((await sql(db, 'select count(*)::int n from community.members where group_id = $1', [other.id]))[0].n, 2);
});

test('F-09 an owner leaving does not hand the community to a plain member', async () => {
  const g = await group(db, U.fan, 'heir-plain');
  await join(g, U.outsider, 'member');                             // e.g. someone who just joined an open community
  await call(db, U.fan, 'community_delete_me');
  assert.equal((await sql(db, 'select status from community.groups where id = $1', [g.id]))[0].status, fixed ? 'archived' : 'published');
  assert.equal((await sql(db, `select count(*)::int n from community.members where group_id = $1 and role = 'owner'`, [g.id]))[0].n, 0);
  assert.equal((await sql(db, `select role from community.members where group_id = $1 and user_id = $2`, [g.id, U.outsider]))[0].role, fixed ? 'member' : 'owner');
  await addUsers(db, [U.fan]);
});

test('F-09b admins and moderators do inherit, highest rank first', async () => {
  const o = uuid(), a = uuid(), m = uuid(); await addUsers(db, [o, a, m]);
  const g = await group(db, o, 'heir-rank'); await join(g, a, 'admin'); await join(g, m, 'moderator');
  await call(db, o, 'community_delete_me');
  assert.equal((await sql(db, `select user_id from community.members where group_id = $1 and role = 'owner'`, [g.id]))[0].user_id, a);
});

test('F-10 deleting a row in auth.users hands communities over, never blocks, and leaves nobody ownerless unnoticed', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  const o = uuid(), a = uuid(), lonely = uuid(); await addUsers(db, [o, a, lonely]);
  const g = await group(db, o, 'authdel-one'); await join(g, a, 'admin');
  const alone = await group(db, lonely, 'authdel-two');
  await db.query('delete from auth.users where id = $1', [o]);
  assert.equal((await sql(db, `select user_id from community.members where group_id = $1 and role = 'owner'`, [g.id]))[0].user_id, a);
  await db.query('delete from auth.users where id = $1', [lonely]);
  assert.equal((await sql(db, 'select status from community.groups where id = $1', [alone.id]))[0].status, 'archived');
  assert.equal((await sql(db, `select count(*)::int n from community.groups g where status <> 'archived' and not exists (select 1 from community.members m where m.group_id = g.id and m.role = 'owner')`))[0].n, 0);
});

test('F-10b a failing hand-over must never block deleting the account', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  const o = uuid(); await addUsers(db, [o]); await group(db, o, 'authdel-broken');
  await db.query(`create or replace function community.handover(u uuid) returns void language plpgsql as $$ begin raise exception 'simulated failure'; end $$`);
  try { await db.query('delete from auth.users where id = $1', [o]); }
  finally {
    // restore the real function from the migration source
    const src = (await import('node:fs')).readFileSync(new URL('../../supabase/migrations/20261213_0002_hardening.sql', import.meta.url), 'utf8');
    const m = src.match(/create function community\.handover[\s\S]*?end \$\$;/)![0].replace('create function', 'create or replace function');
    await db.query(m);
  }
  assert.equal((await sql(db, 'select count(*)::int n from auth.users where id = $1', [o]))[0].n, 0);
  assert.equal((await sql(db, `select count(*)::int n from community.audit_log where action = 'handover_failed'`))[0].n, 1);
  assert.ok((await call(db, U.staff, 'community_review_queue')).ownerless.some((x: any) => x.slug === 'authdel-broken'));
});

test('F-11 deleting my data removes my requests (with their messages), report authorship and creator references', async () => {
  const x = uuid(), o2 = uuid(); await addUsers(db, [x, o2]);
  const g = await group(db, o2, 'pii-target');
  await call(db, x, 'community_join', { p_slug: g.slug, p_message: 'my phone is 555-0100' });
  await call(db, x, 'community_report', { p_group: g.id, p_reason: 'spam', p_details: 'personal details here' });
  const mine = await group(db, x, 'pii-created'); await join(mine, o2, 'admin');
  await call(db, x, 'community_delete_me');
  assert.equal((await sql(db, 'select count(*)::int n from community.join_requests where user_id = $1', [x]))[0].n, 0);
  assert.equal((await sql(db, 'select count(*)::int n from community.join_requests where message like $1', ['%555-0100%']))[0].n, 0);
  assert.equal((await sql(db, 'select count(*)::int n from community.reports where reporter = $1', [x]))[0].n, 0);
  assert.equal((await sql(db, 'select count(*)::int n from community.groups where created_by = $1', [x]))[0].n, 0);
  assert.equal((await sql(db, 'select count(*)::int n from community.members where user_id = $1', [x]))[0].n, 0);
  assert.equal((await sql(db, 'select count(*)::int n from community.profiles where user_id = $1', [x]))[0].n, 0);
});

test('F-12 suspended and archived communities are frozen for their administrators and serve no links', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  const g = await fresh('frozen');
  await call(db, U.owner, 'community_set_links', { p_group: g.id, p_links: [link('whatsapp', 'https://chat.whatsapp.com/ZZZ'), link('instagram', 'https://instagram.com/x', false)] });
  await call(db, U.staff, 'community_review', { p_group: g.id, p_status: 'suspended' });
  for (const [fn, args] of [['community_update', { p: { name: 'New name here' } }], ['community_set_links', { p_links: [] }], ['community_invite_create', {}],
    ['community_event_add', { p_title: 'Some event', p_starts_on: SOON }], ['community_archive', {}]] as [string, Record<string, unknown>][])
    await fails(call(db, U.owner, fn, { p_group: g.id, ...args }), 'SUSPENDED');
  await join(g, U.member, 'member');
  assert.deepEqual((await call(db, U.member, 'community_get', { p_slug: g.slug })).links, []);       // members get nothing while it is under review
  assert.ok((await call(db, U.member, 'community_get', { p_slug: g.slug })).hiddenLinks >= 1);
  assert.equal((await call(db, U.owner, 'community_get', { p_slug: g.slug })).links.length, 2);       // its administrators can still see and fix them
  assert.equal(await call(db, null, 'community_get', { p_slug: g.slug }), null);
  await call(db, U.staff, 'community_review', { p_group: g.id, p_status: 'published' });
  await call(db, U.owner, 'community_update', { p_group: g.id, p: { name: 'Back again' } });
  await call(db, U.owner, 'community_archive', { p_group: g.id });
  await fails(call(db, U.owner, 'community_update', { p_group: g.id, p: { name: 'Zombie' } }), 'ARCHIVED');
});

test('F-14 invitations: expired, revoked, exhausted, wrong community and guessed tokens are all refused', async () => {
  const g = await fresh('inv-all', { mode: 'invite' }), other = await fresh('inv-other', { mode: 'invite' });
  const mk = async (days = 7, uses = 1) => call(db, U.owner, 'community_invite_create', { p_group: g.id, p_days: days, p_max_uses: uses });
  const users = Array.from({ length: 8 }, () => uuid()); await addUsers(db, users);
  const expired = await mk(); await sql(db, `update community.invites set expires_at = now() - interval '1 second' where token_hash = extensions.digest($1, 'sha256')`, [expired]);
  await fails(call(db, users[0], 'community_join', { p_slug: g.slug, p_invite: expired }), 'INVITE_INVALID');
  const revoked = await mk(); const id = (await sql(db, `select id from community.invites where token_hash = extensions.digest($1, 'sha256')`, [revoked]))[0].id;
  await call(db, U.owner, 'community_invite_revoke', { p_invite: id });
  await fails(call(db, users[1], 'community_join', { p_slug: g.slug, p_invite: revoked }), 'INVITE_INVALID');
  const two = await mk(7, 2);
  await call(db, users[2], 'community_join', { p_slug: g.slug, p_invite: two }); await call(db, users[3], 'community_join', { p_slug: g.slug, p_invite: two });
  await fails(call(db, users[4], 'community_join', { p_slug: g.slug, p_invite: two }), 'INVITE_INVALID');          // exhausted
  const good = await mk();
  await fails(call(db, users[5], 'community_join', { p_slug: other.slug, p_invite: good }), 'INVITE_INVALID');     // another community
  for (const guess of ['', 'a', 'x'.repeat(48), good.toUpperCase(), good.slice(0, -1), good + 'f']) await fails(call(db, users[5], 'community_join', { p_slug: g.slug, p_invite: guess }), 'INVITE_INVALID');
  await call(db, U.staff, 'community_review', { p_group: g.id, p_status: 'suspended' });
  await fails(call(db, users[5], 'community_join', { p_slug: g.slug, p_invite: good }), 'NOT_FOUND');                // suspended communities cannot be joined, even with a token
  await call(db, U.staff, 'community_review', { p_group: g.id, p_status: 'published' });
  assert.equal((await call(db, users[5], 'community_join', { p_slug: g.slug, p_invite: good })).state, 'member');
  assert.equal((await sql(db, 'select count(*)::int n from community.invites where token_hash = convert_to($1, $2)', [good, 'UTF8']))[0].n, 0);   // only the hash is stored
  const panel = JSON.stringify(await call(db, U.owner, 'community_admin', { p_group: g.id }));
  assert.ok(!panel.includes(good) && !panel.includes(two));
});

test('F-15 audit log keeps field names, never the client payload', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  const g = await fresh('audit-clean');
  await call(db, U.owner, 'community_update', { p_group: g.id, p: { name: 'Audit Clean', city: 'Secret City', description: 'long text', evil: 'x'.repeat(5000) } });
  const row = (await sql(db, `select data::text d from community.audit_log where group_id = $1 and action = 'settings_updated'`, [g.id]))[0].d;
  assert.ok(!/Secret City|Audit Clean|x{50}/.test(row), row);
  assert.match(row, /name/);
  await assert.rejects(db.query(`insert into community.audit_log (action, data) values ('x', $1)`, [JSON.stringify({ a: 'x'.repeat(3000) })]), /audit_data_small/);
});

test('F-16 review queue shows staff the links they must check, and still no member lists or emails', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  const g = await fresh('queue-links', { status: 'pending_review' });
  await sql(db, `insert into community.links (group_id, platform, url, private) values ($1, 'telegram', 'https://t.me/+REVIEWME', true)`, [g.id]);
  const q = JSON.stringify(await call(db, U.staff, 'community_review_queue'));
  assert.ok(q.includes('REVIEWME'));
  assert.ok(!/@|"members"|display/.test(q));
  await fails(call(db, U.owner, 'community_review_queue'), 'FORBIDDEN');
});

test('F-17 settings and tickets are not reachable by API roles', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  for (const t of ['community.settings', 'community.captcha_tickets'])
    for (const role of ['anon', 'authenticated', 'service_role'])
      await assert.rejects(db.query(`begin; set local role ${role}; select * from ${t}; commit`).finally(() => db.query('rollback')), /permission denied/);
});
