// Permission matrix and security tests against a real Postgres with the migration applied.
// Runs as the real roles (anon / authenticated) with request.jwt.claims set exactly as PostgREST does.
// DATABASE_URL defaults to the local test database. Synthetic users only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const db = new pg.Client({ connectionString: process.env.DATABASE_URL || 'postgres://postgres@localhost:5499/wah_test?host=/tmp' });
const U = { owner: randomUUID(), admin: randomUUID(), mod: randomUUID(), member: randomUUID(), fan: randomUUID(), other: randomUUID(), staff: randomUUID(), guest: randomUUID(), noprofile: randomUUID() };

async function call(user: string | null, fn: string, args: Record<string, unknown> = {}, opts: { anonymous?: boolean } = {}) {
  const keys = Object.keys(args);
  const sql = `select to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})) as r`;
  await db.query('begin');
  try {
    await db.query(`set local role ${user ? 'authenticated' : 'anon'}`);
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(user ? { sub: user, role: 'authenticated', is_anonymous: !!opts.anonymous } : { role: 'anon' })]);
    const r = await db.query(sql, keys.map((k) => { const v = args[k]; return v !== null && typeof v === 'object' ? JSON.stringify(v) : v; }));
    await db.query('commit');
    return r.rows[0].r;
  } catch (e) { await db.query('rollback'); throw e; }
}
const fails = async (p: Promise<unknown>, code: string) => assert.rejects(p, (e: Error) => { assert.match(e.message, new RegExp(code)); return true; }, 'expected ' + code + ' at ' + (new Error().stack?.split('\n')[2] || ''));

const ref = async (g: string, u: string) => (await db.query('select ref from community.members where group_id = $1 and user_id = $2', [g, u])).rows[0].ref;
let A: { id: string; slug: string }, B: { id: string; slug: string };
const link = (platform: string, url: string, priv = true) => ({ platform, url, label: platform, private: priv });

before(async () => {
  await db.connect();
  await db.query('truncate community.captcha_tickets, community.audit_log, community.reports, community.events, community.links, community.invites, community.join_requests, community.members, community.groups, community.group_artists, community.listings, community.claims, community.change_requests, community.artist_requests, community.favorites, community.media_trash, community.profiles, community.platform_admins');
  for (const id of Object.values(U)) await db.query('insert into auth.users (id) values ($1) on conflict do nothing', [id]);
  await db.query("update community.settings set value = 'false' where key = 'captcha_required'");   // Turnstile is tested in turnstile.test.ts
  await db.query('insert into community.platform_admins (user_id) values ($1)', [U.staff]);
  for (const [k, id] of Object.entries(U)) if (k !== 'noprofile' && k !== 'guest') await call(id, 'community_profile_save', { p_display_name: 'Fan ' + k, p_adult: true });
});
after(() => db.end());

test('anonymous visitors can browse but never write or touch tables', async () => {
  assert.equal((await call(null, 'community_artists'))[0].slug, 'backstreet-boys');
  await assert.rejects(call(null, 'community_create', { p: {} }), /permission denied/);
  await assert.rejects(db.query('begin; set local role anon; select * from community.groups; commit').finally(() => db.query('rollback')), /permission denied/);
  await assert.rejects(db.query('begin; set local role authenticated; select * from community.members; commit').finally(() => db.query('rollback')), /permission denied/);
});

test('profile: guests (anonymous sessions) and people without a profile cannot create or join; 18+ is required', async () => {
  await fails(call(U.guest, 'community_profile_save', { p_display_name: 'Guest', p_adult: true }, { anonymous: true }), 'ACCOUNT_REQUIRED');
  await fails(call(U.noprofile, 'community_create', { p: { artist: 'backstreet-boys', slug: 'x-y-z', name: 'Nope', country: 'ES' } }), 'PROFILE_REQUIRED');
  await fails(call(U.noprofile, 'community_profile_save', { p_display_name: 'Kid', p_adult: false }), 'ADULT_REQUIRED');
  await fails(call(U.noprofile, 'community_profile_save', { p_display_name: '<b>x</b>', p_adult: true }), 'INVALID_NAME');
});

test('create: validated slug, safe links only, starts hidden in review', async () => {
  const base = { artist: 'backstreet-boys', name: 'BSB Spain', country: 'ES', city: 'Madrid', languages: ['es', 'en'], membershipMode: 'request' };
  for (const slug of ['admin', 'backstreet-boys', 'Bad Slug', 'ab']) await fails(call(U.owner, 'community_create', { p: { ...base, slug } }), 'INVALID_SLUG');
  for (const [pf, url] of [['whatsapp', 'https://evil.example/chat'], ['website', 'javascript:alert(1)'], ['website', 'http://plain.example'], ['website', 'https://user:pw@host.example'], ['website', 'https://10.0.0.1/x'], ['telegram', 'https://t.me.evil.example/x']])
    await fails(call(U.owner, 'community_create', { p: { ...base, slug: 'bsb-spain', links: [link(pf, url)] } }), 'UNSAFE_URL');
  A = await call(U.owner, 'community_create', { p: { ...base, slug: 'bsb-spain', description: 'Spanish fans', rules: 'Be kind', links: [link('whatsapp', 'https://chat.whatsapp.com/SECRETCODE'), link('instagram', 'https://instagram.com/bsbspain', false)] } });
  assert.equal((A as any).status, 'pending_review');
  await fails(call(U.other, 'community_create', { p: { ...base, slug: 'bsb-spain' } }), 'SLUG_TAKEN');
  assert.equal(await call(null, 'community_get', { p_slug: 'bsb-spain' }), null);           // hidden while in review
  assert.deepEqual(await call(null, 'community_country_counts'), {});
  assert.equal((await call(U.owner, 'community_get', { p_slug: 'bsb-spain' })).me.role, 'owner'); // owner can preview
});

test('rate limit: at most 3 communities waiting for review per person', async () => {
  for (const s of ['rl-one', 'rl-two']) await call(U.other, 'community_create', { p: { artist: 'backstreet-boys', slug: s, name: 'Rate ' + s, country: 'FR' } });
  await call(U.other, 'community_create', { p: { artist: 'backstreet-boys', slug: 'rl-three', name: 'Rate three', country: 'FR' } });
  await fails(call(U.other, 'community_create', { p: { artist: 'backstreet-boys', slug: 'rl-four', name: 'Rate four', country: 'FR' } }), 'RATE_LIMITED');
});

test('only Oneko staff publish and verify; owners cannot verify themselves', async () => {
  await fails(call(U.owner, 'community_review', { p_group: A.id, p_status: 'published', p_verified: true }), 'FORBIDDEN');
  await fails(call(U.owner, 'community_review_queue'), 'FORBIDDEN');
  assert.equal((await call(U.staff, 'community_review_queue')).pending.length, 4);
  await call(U.staff, 'community_review', { p_group: A.id, p_status: 'published' });
  assert.deepEqual(await call(null, 'community_country_counts'), { ES: 1 });
  assert.equal((await call(null, 'community_get', { p_slug: 'bsb-spain' })).verified, false);
  await call(U.staff, 'community_review', { p_group: A.id, p_verified: true });
  assert.equal((await call(null, 'community_get', { p_slug: 'bsb-spain' })).verified, true);
});

test('private links: hidden from visitors and non-members (count only), visible to members', async () => {
  const pub = await call(null, 'community_get', { p_slug: 'bsb-spain' });
  assert.deepEqual(pub.links.map((l: any) => l.platform), ['instagram']);
  assert.equal(pub.hiddenLinks, 1);
  assert.ok(!JSON.stringify(pub).includes('SECRETCODE'));
  const dir = await call(null, 'community_directory', { p_country: 'ES' });
  assert.ok(!JSON.stringify(dir).includes('SECRETCODE') && !JSON.stringify(dir).includes('chat.whatsapp'));
  assert.equal(dir.total, 1);
  assert.ok(JSON.stringify(await call(U.owner, 'community_get', { p_slug: 'bsb-spain' })).includes('SECRETCODE'));
});

test('request to join: one pending request, moderators decide, members cannot, approval grants access', async () => {
  // build the staff of A: admin + moderator join by approval, then get roles from the owner
  for (const u of [U.admin, U.mod, U.member]) await call(u, 'community_join', { p_slug: 'bsb-spain', p_message: 'hi' });
  assert.equal((await call(U.fan, 'community_join', { p_slug: 'bsb-spain' })).state, 'pending');
  assert.equal((await call(U.fan, 'community_join', { p_slug: 'bsb-spain' })).state, 'pending');      // duplicate: still one
  const panel = await call(U.owner, 'community_admin', { p_group: A.id });
  assert.equal(panel.requests.length, 4);
  for (const r of panel.requests.filter((r: any) => r.name !== 'Fan fan')) await call(U.owner, 'community_decide', { p_request: r.id, p_approve: true });
  await call(U.owner, 'community_set_role', { p_group: A.id, p_member: await ref(A.id, U.admin), p_role: 'admin' });
  await call(U.owner, 'community_set_role', { p_group: A.id, p_member: await ref(A.id, U.mod), p_role: 'moderator' });
  const fanReq = (await call(U.mod, 'community_admin', { p_group: A.id })).requests[0];
  await fails(call(U.member, 'community_decide', { p_request: fanReq.id, p_approve: true }), 'FORBIDDEN');
  await fails(call(U.member, 'community_admin', { p_group: A.id }), 'FORBIDDEN');
  assert.ok(!JSON.stringify(await call(U.fan, 'community_get', { p_slug: 'bsb-spain' })).includes('SECRETCODE'));
  await call(U.mod, 'community_decide', { p_request: fanReq.id, p_approve: true });
  await fails(call(U.mod, 'community_decide', { p_request: fanReq.id, p_approve: false }), 'ALREADY_DECIDED');
  assert.ok(JSON.stringify(await call(U.fan, 'community_get', { p_slug: 'bsb-spain' })).includes('SECRETCODE'));
  assert.equal((await call(null, 'community_get', { p_slug: 'bsb-spain' })).memberCount, 5);
});

test('roles: nobody manages equals or superiors, admins cannot create admins, ownership only by transfer', async () => {
  await fails(call(U.mod, 'community_set_role', { p_group: A.id, p_member: await ref(A.id, U.member), p_role: 'moderator' }), 'FORBIDDEN');       // moderators cannot set roles
  await fails(call(U.admin, 'community_set_role', { p_group: A.id, p_member: await ref(A.id, U.member), p_role: 'admin' }), 'FORBIDDEN');        // admin cannot make admins
  await fails(call(U.admin, 'community_set_role', { p_group: A.id, p_member: await ref(A.id, U.owner), p_role: 'member' }), 'FORBIDDEN');        // nor touch the owner
  await fails(call(U.owner, 'community_set_role', { p_group: A.id, p_member: await ref(A.id, U.admin), p_role: 'owner' }), 'FORBIDDEN');
  await call(U.admin, 'community_set_role', { p_group: A.id, p_member: await ref(A.id, U.member), p_role: 'moderator' });
  await call(U.admin, 'community_set_role', { p_group: A.id, p_member: await ref(A.id, U.member), p_role: 'member' });
  await fails(call(U.mod, 'community_remove_member', { p_group: A.id, p_member: await ref(A.id, U.admin) }), 'FORBIDDEN');
  await call(U.admin, 'community_update', { p_group: A.id, p: { name: 'BSB Spain' } });
  await fails(call(U.mod, 'community_update', { p_group: A.id, p: { name: 'Hijack' } }), 'FORBIDDEN');
  await fails(call(U.admin, 'community_transfer', { p_group: A.id, p_member: await ref(A.id, U.admin) }), 'FORBIDDEN');
  await fails(call(U.owner, 'community_leave', { p_group: A.id }), 'OWNER_MUST_TRANSFER');
  const owners = await db.query("select count(*)::int n from community.members where group_id = $1 and role = 'owner'", [A.id]);
  assert.equal(owners.rows[0].n, 1);
});

test('cross-community isolation: staff of one community have no power over another', async () => {
  B = await call(U.other, 'community_create', { p: { artist: 'backstreet-boys', slug: 'bsb-france', name: 'BSB France', country: 'FR', membershipMode: 'request', links: [link('telegram', 'https://t.me/+FRSECRET')] } }).catch(async () => {
    await db.query("delete from community.groups where slug like 'rl-%'");
    return call(U.other, 'community_create', { p: { artist: 'backstreet-boys', slug: 'bsb-france', name: 'BSB France', country: 'FR', membershipMode: 'request', links: [link('telegram', 'https://t.me/+FRSECRET')] } });
  });
  await call(U.staff, 'community_review', { p_group: B.id, p_status: 'published' });
  await call(U.fan, 'community_join', { p_slug: 'bsb-france' });
  for (const u of [U.owner, U.admin, U.mod]) {
    await fails(call(u, 'community_admin', { p_group: B.id }), 'FORBIDDEN');
    await fails(call(u, 'community_set_links', { p_group: B.id, p_links: [] }), 'FORBIDDEN');
  }
  const req = await db.query("select id from community.join_requests where group_id = $1 and status = 'pending'", [B.id]);
  await fails(call(U.owner, 'community_decide', { p_request: req.rows[0].id, p_approve: true }), 'FORBIDDEN');
  assert.ok(!JSON.stringify(await call(U.owner, 'community_get', { p_slug: 'bsb-france' })).includes('FRSECRET'));
});

test('membership modes: open joins at once, invite needs a valid single-use token, directory-only cannot be joined', async () => {
  await call(U.owner, 'community_update', { p_group: A.id, p: { membershipMode: 'invite' } });
  await fails(call(U.other, 'community_join', { p_slug: 'bsb-spain' }), 'INVITE_REQUIRED');
  await fails(call(U.mod, 'community_invite_create', { p_group: A.id }), 'FORBIDDEN');
  const token = await call(U.admin, 'community_invite_create', { p_group: A.id, p_days: 7, p_max_uses: 1 });
  await fails(call(U.member, 'community_join', { p_slug: 'bsb-france', p_invite: token }), 'INVITE_INVALID');    // token of another community
  assert.equal((await call(U.other, 'community_join', { p_slug: 'bsb-spain', p_invite: token })).state, 'member');
  await call(U.other, 'community_leave', { p_group: A.id });
  await fails(call(U.other, 'community_join', { p_slug: 'bsb-spain', p_invite: token }), 'INVITE_INVALID');      // used up
  const stored = await db.query('select count(*)::int n from community.invites where token_hash = convert_to($1, \'UTF8\')', [token]);
  assert.equal(stored.rows[0].n, 0);                                                                          // raw token never stored
  await call(U.owner, 'community_update', { p_group: A.id, p: { membershipMode: 'directory' } });
  await fails(call(U.other, 'community_join', { p_slug: 'bsb-spain' }), 'DIRECTORY_ONLY');
  await call(U.owner, 'community_update', { p_group: A.id, p: { membershipMode: 'open' } });
  assert.equal((await call(U.other, 'community_join', { p_slug: 'bsb-spain' })).state, 'member');
});

test('rejection cools down for a week; withdrawing works', async () => {
  await call(U.other, 'community_update', { p_group: B.id, p: { membershipMode: 'request' } });
  await call(U.member, 'community_join', { p_slug: 'bsb-france' });
  const r = await db.query("select id from community.join_requests where group_id = $1 and user_id = $2 and status = 'pending'", [B.id, U.member]);
  await call(U.other, 'community_decide', { p_request: r.rows[0].id, p_approve: false });
  await fails(call(U.member, 'community_join', { p_slug: 'bsb-france' }), 'RECENTLY_REJECTED');
  await call(U.mod, 'community_join', { p_slug: 'bsb-france' });
  await call(U.mod, 'community_withdraw', { p_group: B.id });
  assert.equal((await call(U.mod, 'community_mine')).requests.length, 0);
});

test('directory filters, unlisted and suspended communities', async () => {
  assert.equal((await call(null, 'community_directory', { p_country: 'ES', p_city: 'madrid' })).total, 1);
  assert.equal((await call(null, 'community_directory', { p_country: 'ES', p_city: 'Sevilla' })).total, 0);
  assert.equal((await call(null, 'community_directory', { p_country: 'ES', p_platform: 'telegram' })).total, 0);
  assert.equal((await call(null, 'community_directory', { p_country: 'ES', p_platform: 'whatsapp' })).total, 0);   // since Pass 04–05 only PUBLIC links count: a private link no longer makes a community findable by platform
  await call(U.owner, 'community_update', { p_group: A.id, p: { visibility: 'unlisted' } });
  assert.equal((await call(null, 'community_directory', { p_country: 'ES' })).total, 0);
  assert.notEqual(await call(null, 'community_get', { p_slug: 'bsb-spain' }), null);
  await call(U.owner, 'community_update', { p_group: A.id, p: { visibility: 'public' } });
  await call(U.staff, 'community_review', { p_group: B.id, p_status: 'suspended' });
  assert.equal(await call(null, 'community_get', { p_slug: 'bsb-france' }), null);
  await fails(call(null, 'community_directory', { p_country: 'spain' }), 'INVALID_INPUT');
});

test('reports: one open report per person, visible only to staff', async () => {
  await call(U.fan, 'community_report', { p_group: A.id, p_reason: 'spam', p_details: 'test' });
  await call(U.fan, 'community_report', { p_group: A.id, p_reason: 'spam' });
  await fails(call(U.fan, 'community_report', { p_group: A.id, p_reason: 'nonsense' }), 'INVALID_INPUT');
  assert.equal((await call(U.staff, 'community_review_queue')).reported[0].reports.length, 1);
  assert.equal((await call(U.owner, 'community_admin', { p_group: A.id })).openReports, 1);
});

test('ownership transfer and account deletion keep exactly one owner', async () => {
  await call(U.owner, 'community_transfer', { p_group: A.id, p_member: await ref(A.id, U.admin) });
  const roles = Object.fromEntries((await db.query('select user_id, role from community.members where group_id = $1', [A.id])).rows.map((r) => [r.user_id, r.role]));
  assert.equal(roles[U.admin], 'owner'); assert.equal(roles[U.owner], 'admin');
  await call(U.admin, 'community_delete_me');
  const after = await db.query("select user_id from community.members where group_id = $1 and role = 'owner'", [A.id]);
  assert.equal(after.rows.length, 1); assert.equal(after.rows[0].user_id, U.owner);                // highest-ranked heir
  assert.equal((await db.query('select count(*)::int n from community.profiles where user_id = $1', [U.admin])).rows[0].n, 0);
  await call(U.fan, 'community_leave', { p_group: B.id });
  await call(U.other, 'community_delete_me');                                                        // B has nobody else; it was suspended by staff, so it STAYS suspended (an owner leaving cannot erase a suspension)
  assert.equal((await db.query('select status from community.groups where id = $1', [B.id])).rows[0].status, 'suspended');
  assert.deepEqual((await call(U.staff, 'community_review_queue')).ownerless.map((g: any) => g.slug), ['bsb-france']);   // staff are told
});

test('audit log records the sensitive actions, never emails or tokens', async () => {
  const log = await db.query('select action, data::text d from community.audit_log where group_id = $1', [A.id]);
  const actions = new Set(log.rows.map((r) => r.action));
  for (const a of ['created', 'request_approved', 'role_changed', 'invite_created', 'ownership_transferred', 'settings_updated']) assert.ok(actions.has(a), a);
  assert.ok(log.rows.every((r) => !/@|[0-9a-f]{48}/.test(r.d)));
  const src = (await db.query("select string_agg(prosrc, ' ') s from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','community') and proname like 'community%'")).rows[0].s;
  assert.ok(!/email/i.test(src), 'no function reads email');
});
