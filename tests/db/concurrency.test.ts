// Concurrency: real parallel connections (one Postgres session each) racing for the same limit.
// F-03 in SECURITY-AUDIT.md. Run against 0001 alone to see the limits overflow:  WAH_DB=wah_base ...
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { addUsers, call, captcha, connect, dbUrl, group, sql, ticket, uuid } from './helpers.ts';

const NAME = process.env.WAH_DB || 'wah_test';
let db: pg.Client, fixed = false, pool: pg.Client[] = [];
const N = 40, SOON = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
const settle = async <T>(ps: Promise<T>[]) => (await Promise.allSettled(ps));
const okCount = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === 'fulfilled').length;
const reasons = (r: PromiseSettledResult<unknown>[]) => r.filter((x): x is PromiseRejectedResult => x.status === 'rejected').map((x) => String(x.reason.message));
const U = { owner: uuid(), fan: uuid(), staff: uuid() };

before(async () => {
  db = await connect(dbUrl(NAME));
  fixed = (await db.query(`select to_regclass('community.settings') is not null f`)).rows[0].f;
  pool = await Promise.all(Array.from({ length: N }, () => connect(dbUrl(NAME))));
  await db.query('truncate community.audit_log, community.reports, community.events, community.links, community.invites, community.join_requests, community.members, community.groups, community.group_artists, community.listings, community.claims, community.change_requests, community.artist_requests, community.favorites, community.media_trash, community.profiles, community.platform_admins');
  await addUsers(db, Object.values(U));
  await db.query('insert into community.platform_admins (user_id) values ($1)', [U.staff]);
  if (fixed) await captcha(db, false);
});
after(async () => { await Promise.all(pool.map((c) => c.end())); await db.end(); });
const art = { artist: 'backstreet-boys', country: 'ES', membershipMode: 'request' };

test('F-03 a person cannot exceed 20 pending join requests by sending them in parallel', async () => {
  const owners = Array.from({ length: 3 }, () => uuid()); await addUsers(db, owners);
  const groups = []; for (let i = 0; i < 30; i++) groups.push(await group(db, owners[i % 3], 'race-req-' + i));
  const r = await settle(groups.map((g, i) => call(pool[i], U.fan, 'community_join', { p_slug: g.slug })));
  const pending = (await sql(db, `select count(*)::int n from community.join_requests where user_id = $1 and status = 'pending'`, [U.fan]))[0].n;
  console.log(`   pending requests after 30 parallel calls: ${pending} (limit 20); rejected: ${reasons(r).length}`);
  assert.equal(pending, 20);
  assert.ok(reasons(r).every((m) => /RATE_LIMITED/.test(m)));
});

test('F-03 a person cannot exceed 3 communities waiting for review by creating them in parallel', async () => {
  const x = uuid(); await addUsers(db, [x]);
  const r = await settle(Array.from({ length: 10 }, (_, i) => call(pool[i], x, 'community_create', { p: { ...art, slug: 'race-create-' + i, name: 'Race create ' + i } })));
  const n = (await sql(db, `select count(*)::int n from community.groups where created_by = $1`, [x]))[0].n;
  console.log(`   communities created by 10 parallel calls: ${n} (limit 3)`);
  assert.equal(n, 3);
  assert.ok(reasons(r).every((m) => /RATE_LIMITED/.test(m)), reasons(r).join(' | '));
});

test('F-03 parallel creation of the same web address: one winner, the rest get SLUG_TAKEN (never a raw database error)', async () => {
  const xs = Array.from({ length: 8 }, () => uuid()); await addUsers(db, xs);
  const r = await settle(xs.map((x, i) => call(pool[i], x, 'community_create', { p: { ...art, slug: 'same-slug', name: 'Same slug ' + i } })));
  assert.equal(okCount(r), 1);
  assert.ok(reasons(r).every((m) => /SLUG_TAKEN/.test(m)), reasons(r).join(' | '));
});

test('F-03 an invitation with 3 uses admits exactly 3 of 30 people racing for it', async () => {
  const g = await group(db, U.owner, 'race-invite', { mode: 'invite' });
  const token = await call(db, U.owner, 'community_invite_create', { p_group: g.id, p_days: 7, p_max_uses: 3 });
  const xs = Array.from({ length: 30 }, () => uuid()); await addUsers(db, xs);
  const r = await settle(xs.map((x, i) => call(pool[i], x, 'community_join', { p_slug: g.slug, p_invite: token })));
  assert.equal(okCount(r), 3);
  assert.equal((await sql(db, 'select uses from community.invites where group_id = $1', [g.id]))[0].uses, 3);
  assert.equal((await sql(db, `select count(*)::int n from community.members where group_id = $1 and role = 'member'`, [g.id]))[0].n, 3);
  assert.ok(reasons(r).every((m) => /INVITE_INVALID/.test(m)));
});

test('F-03 reports: at most 10 per day per person even when sent in parallel', async () => {
  const reporter = uuid(); await addUsers(db, [reporter]);
  const gs = []; for (let i = 0; i < 20; i++) gs.push(await group(db, U.owner, 'race-report-' + i));
  const r = await settle(gs.map((g, i) => call(pool[i], reporter, 'community_report', { p_group: g.id, p_reason: 'spam' })));
  const n = (await sql(db, 'select count(*)::int n from community.reports where reporter = $1', [reporter]))[0].n;
  console.log(`   reports stored after 20 parallel calls: ${n} (limit 10)`);
  assert.equal(n, 10);
  assert.ok(reasons(r).every((m) => /RATE_LIMITED/.test(m)));
});

test('F-03 a community cannot hold more than 30 upcoming events when they are added in parallel', async () => {
  const g = await group(db, U.owner, 'race-events');
  const r = await settle(Array.from({ length: N }, (_, i) => call(pool[i], U.owner, 'community_event_add', { p_group: g.id, p_title: 'Event number ' + i, p_starts_on: SOON })));
  const n = (await sql(db, 'select count(*)::int n from community.events where group_id = $1', [g.id]))[0].n;
  console.log(`   events stored after ${N} parallel calls: ${n} (limit 30)`);
  assert.equal(n, 30);
  assert.ok(reasons(r).every((m) => /RATE_LIMITED/.test(m)));
});

test('F-03 transfer racing with account deletion never leaves a live community without an owner', async (t) => {
  if (!fixed) return t.skip('uses the 0002 member references');
  for (let round = 0; round < 8; round++) {
    const o = uuid(), a = uuid(), b = uuid(); await addUsers(db, [o, a, b]);
    const g = await group(db, o, 'race-own-' + round);
    await db.query(`insert into community.members (group_id, user_id, role) values ($1, $2, 'admin'), ($1, $3, 'moderator')`, [g.id, a, b]);
    const ref = (await sql(db, 'select ref from community.members where group_id = $1 and user_id = $2', [g.id, a]))[0].ref;
    await settle([call(pool[0], o, 'community_transfer', { p_group: g.id, p_member: ref }), call(pool[1], o, 'community_delete_me'), call(pool[2], a, 'community_delete_me')]);
    const owners = (await sql(db, `select count(*)::int n from community.members where group_id = $1 and role = 'owner'`, [g.id]))[0].n;
    const status = (await sql(db, 'select status from community.groups where id = $1', [g.id]))[0].status;
    assert.ok(owners === 1 || (owners === 0 && status === 'archived'), `round ${round}: owners=${owners} status=${status}`);
  }
});

test('F-05 one Turnstile ticket cannot be spent twice, even by 20 simultaneous requests', async (t) => {
  if (!fixed) return t.skip('exists only after 0002');
  await captcha(db, true);
  try {
    const x = uuid(); await addUsers(db, [x]);
    const tk = await ticket(db, x, 'create');
    const r = await settle(Array.from({ length: 20 }, (_, i) => call(pool[i], x, 'community_create', { p: { ...art, slug: 'race-ticket-' + i, name: 'Ticket race ' + i }, p_ticket: tk })));
    assert.equal(okCount(r), 1);
    assert.ok(reasons(r).every((m) => /CAPTCHA_INVALID/.test(m)), reasons(r).join(' | '));
    assert.equal((await sql(db, `select count(*)::int n from community.groups where created_by = $1`, [x]))[0].n, 1);
  } finally { await captcha(db, false); }
});
