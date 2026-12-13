// Turnstile (F-05): the database refuses unticketed calls, tickets are single-use / per user / per action / short-lived,
// and the Edge Function handler only issues a ticket after Cloudflare says yes.
// REAL: Postgres with the migrations, the real handler code.   SIMULATED: Cloudflare siteverify and Supabase Auth (no network here).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { addUsers, call, captcha, connect, dbUrl, fails, group, sql, ticket, uuid } from './helpers.ts';
import { handle, type Env } from '../../supabase/functions/turnstile/handler.ts';

const NAME = process.env.WAH_DB || 'wah_test';
let db: pg.Client;
const U = { owner: uuid(), fan: uuid(), other: uuid(), staff: uuid(), guest: uuid() };
const art = { artist: 'backstreet-boys', country: 'ES', membershipMode: 'request' };
let n = 0; const mk = (over: Record<string, unknown> = {}) => ({ p: { ...art, slug: 'ts-' + ++n + '-' + uuid().slice(0, 4), name: 'Turnstile ' + n, ...over } });

before(async () => {
  db = await connect(dbUrl(NAME));
  await db.query('truncate community.captcha_tickets, community.audit_log, community.reports, community.events, community.links, community.invites, community.join_requests, community.members, community.groups, community.group_artists, community.listings, community.claims, community.change_requests, community.artist_requests, community.favorites, community.media_trash, community.profiles, community.platform_admins');
  await addUsers(db, [U.owner, U.fan, U.other, U.staff]);
  await captcha(db, true);
});
after(async () => { await captcha(db, true); await db.end(); });

// ───────── the database, called DIRECTLY (this is what an attacker with the public anon key can do) ─────────
test('direct RPC calls without a ticket are refused: create, join (open and request), report', async () => {
  await fails(call(db, U.fan, 'community_create', mk()), 'CAPTCHA_REQUIRED');
  await fails(call(db, U.fan, 'community_create', { ...mk(), p_ticket: null }), 'CAPTCHA_REQUIRED');
  const open = await group(db, U.owner, 'ts-open', { mode: 'open' }), req = await group(db, U.owner, 'ts-request', { mode: 'request' });
  await fails(call(db, U.fan, 'community_join', { p_slug: open.slug }), 'CAPTCHA_REQUIRED');
  await fails(call(db, U.fan, 'community_join', { p_slug: req.slug, p_message: 'hi' }), 'CAPTCHA_REQUIRED');
  await fails(call(db, U.fan, 'community_report', { p_group: req.id, p_reason: 'spam' }), 'CAPTCHA_REQUIRED');
  assert.equal((await sql(db, 'select count(*)::int n from community.join_requests'))[0].n, 0);
  assert.equal((await sql(db, `select count(*)::int n from community.members where user_id = $1`, [U.fan]))[0].n, 0);
});

test('the old unticketed function signatures no longer exist (no overload to call around the check)', async () => {
  const sigs = (await sql(db, `select p.oid::regprocedure::text s from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname in ('community_create', 'community_join', 'community_report')`)).map((r) => r.s).sort();
  assert.deepEqual(sigs, ['community_create(jsonb,text)', 'community_join(text,text,text,text)', 'community_report(uuid,text,text,text)']);
  await assert.rejects(db.query(`begin; set local role authenticated; select public.community_create('{}'::jsonb); commit`).finally(() => db.query('rollback')), /(does not exist|CAPTCHA|AUTH|PROFILE)/);
});

test('forged, wrong-user, wrong-action, expired and reused tickets are all refused', async () => {
  await fails(call(db, U.fan, 'community_create', { ...mk(), p_ticket: 'a'.repeat(48) }), 'CAPTCHA_INVALID');          // well-formed but unknown
  for (const bad of ['', 'zz', 'A'.repeat(48), "x' or '1'='1", '0'.repeat(47), '0'.repeat(49)]) await fails(call(db, U.fan, 'community_create', { ...mk(), p_ticket: bad }), 'CAPTCHA_(REQUIRED|INVALID)');
  const t1 = await ticket(db, U.fan, 'create');
  await fails(call(db, U.other, 'community_create', { ...mk(), p_ticket: t1 }), 'CAPTCHA_INVALID');                     // someone else's ticket
  const req = await group(db, U.owner, 'ts-wrongaction', { mode: 'request' });
  await fails(call(db, U.fan, 'community_join', { p_slug: req.slug, p_ticket: t1 }), 'CAPTCHA_INVALID');               // ticket for another action
  const old = await ticket(db, U.fan, 'create');
  await sql(db, `update community.captcha_tickets set expires_at = now() - interval '1 second' where ticket_hash = extensions.digest($1, 'sha256')`, [old]);
  await fails(call(db, U.fan, 'community_create', { ...mk(), p_ticket: old }), 'CAPTCHA_INVALID');                      // expired
  assert.ok((await call(db, U.fan, 'community_create', { ...mk(), p_ticket: t1 })).id);                                 // the good one works…
  await fails(call(db, U.fan, 'community_create', { ...mk(), p_ticket: t1 }), 'CAPTCHA_INVALID');                       // …exactly once
});

test('a rejected request does not burn the ticket; a successful one does', async () => {
  const t = await ticket(db, U.other, 'create');
  await fails(call(db, U.other, 'community_create', { p: { ...art, slug: 'admin', name: 'Reserved name' }, p_ticket: t }), 'INVALID_SLUG');
  assert.equal((await sql(db, `select used_at is null u from community.captcha_tickets where ticket_hash = extensions.digest($1, 'sha256')`, [t]))[0].u, true);
  assert.ok((await call(db, U.other, 'community_create', { ...mk(), p_ticket: t })).id);
  assert.equal((await sql(db, `select used_at is not null u from community.captcha_tickets where ticket_hash = extensions.digest($1, 'sha256')`, [t]))[0].u, true);
});

test('joining: open and request communities need a ticket; invitations and invite-only/directory messages do not', async () => {
  const open = await group(db, U.owner, 'ts-join-open', { mode: 'open' }), req = await group(db, U.owner, 'ts-join-req', { mode: 'request' });
  const inv = await group(db, U.owner, 'ts-join-inv', { mode: 'invite' }), dir = await group(db, U.owner, 'ts-join-dir', { mode: 'directory' });
  assert.equal((await call(db, U.fan, 'community_join', { p_slug: open.slug, p_ticket: await ticket(db, U.fan, 'join') })).state, 'member');
  assert.equal((await call(db, U.fan, 'community_join', { p_slug: req.slug, p_message: 'hello', p_ticket: await ticket(db, U.fan, 'join') })).state, 'pending');
  await fails(call(db, U.other, 'community_join', { p_slug: inv.slug }), 'INVITE_REQUIRED');                            // the useful error, not a captcha error
  await fails(call(db, U.other, 'community_join', { p_slug: dir.slug }), 'DIRECTORY_ONLY');
  const token = await call(db, U.owner, 'community_invite_create', { p_group: inv.id, p_days: 1, p_max_uses: 1 });
  assert.equal((await call(db, U.other, 'community_join', { p_slug: inv.slug, p_invite: token })).state, 'member');      // the invitation is its own credential
});

test('reports need a ticket per report; one ticket cannot file two', async () => {
  const g = await group(db, U.owner, 'ts-report');
  const t = await ticket(db, U.fan, 'report');
  await call(db, U.fan, 'community_report', { p_group: g.id, p_reason: 'spam', p_ticket: t });
  await fails(call(db, U.fan, 'community_report', { p_group: g.id, p_reason: 'scam', p_ticket: t }), 'CAPTCHA_INVALID');
});

test('API roles cannot issue, read or write tickets or the captcha switch', async () => {
  const h = Buffer.alloc(32, 7);
  await assert.rejects(call(db, U.fan, 'community_captcha_issue', { p_user: U.fan, p_action: 'create', p_token_hash: h }), /permission denied/);
  await assert.rejects(call(db, null, 'community_captcha_issue', { p_user: U.fan, p_action: 'create', p_token_hash: h }), /permission denied/);
  for (const role of ['anon', 'authenticated']) {
    await assert.rejects(db.query(`begin; set local role ${role}; update community.settings set value = 'false'; commit`).finally(() => db.query('rollback')), /permission denied/);
    await assert.rejects(db.query(`begin; set local role ${role}; insert into community.captcha_tickets (ticket_hash, cf_token_hash, user_id, action, expires_at) values ('\\x01','\\x02', '${U.fan}', 'create', now()); commit`).finally(() => db.query('rollback')), /permission denied/);
  }
  assert.equal((await call(db, null, 'community_config')).captchaRequired, true);
});

test('issuing: same Cloudflare token only once, guests and unknown users refused, 20 tickets per 10 minutes', async () => {
  const h = Buffer.alloc(32, 9);
  const issue = (user: string, hash = h, action = 'create') => call(db, null, 'community_captcha_issue', { p_user: user, p_action: action, p_token_hash: hash }, { role: 'service_role' });
  const first = await issue(U.staff, h); assert.match(first, /^[0-9a-f]{48}$/);
  await fails(issue(U.staff, h), 'CAPTCHA_INVALID');                                          // token already exchanged
  await fails(issue(uuid(), Buffer.alloc(32, 1)), 'AUTH_REQUIRED');                           // no such user
  await fails(issue(U.staff, Buffer.alloc(32, 2), 'delete'), 'INVALID_INPUT');
  await fails(issue(U.staff, Buffer.alloc(5, 2)), 'INVALID_INPUT');
  for (let i = 0; i < 19; i++) await issue(U.staff, Buffer.alloc(32, 100 + i));   // 1 + 19 = 20 tickets in the window
  await fails(issue(U.staff, Buffer.alloc(32, 99)), 'RATE_LIMITED');
  assert.equal((await sql(db, `select count(*)::int n from community.captcha_tickets where ticket_hash = '\\x' || encode(extensions.digest('x','sha256'),'hex')::bytea`))[0].n, 0);
  const stored = JSON.stringify(await sql(db, 'select * from community.captcha_tickets where user_id = $1', [U.staff]));
  assert.ok(!stored.includes(first), 'the raw ticket is never stored');
});

test('local/test mode: with the switch off nothing needs a ticket, and the app is told', async () => {
  await captcha(db, false);
  try {
    assert.equal((await call(db, null, 'community_config')).captchaRequired, false);
    assert.ok((await call(db, U.fan, 'community_create', mk())).id);
  } finally { await captcha(db, true); }
  await sql(db, `delete from community.settings where key = 'captcha_required'`);               // a missing row means REQUIRED (safe default)
  try { assert.equal((await call(db, null, 'community_config')).captchaRequired, true); await fails(call(db, U.fan, 'community_create', mk()), 'CAPTCHA_REQUIRED'); }
  finally { await sql(db, `insert into community.settings (key, value) values ('captcha_required', 'true')`); }
  await sql(db, `update community.settings set value = '"false"'::jsonb where key = 'captcha_required'`);   // a string that merely looks like false is still "false"…
  try { assert.equal((await call(db, null, 'community_config')).captchaRequired, false); } finally { await captcha(db, true); }
  await sql(db, `update community.settings set value = '0'::jsonb where key = 'captcha_required'`);         // …but anything else keeps the protection on
  try { assert.equal((await call(db, null, 'community_config')).captchaRequired, true); } finally { await captcha(db, true); }
});

// ───────── the Edge Function handler (real code) with simulated Cloudflare + Auth, real database ─────────
const jwt = (id: string, anon = false) => ['h', Buffer.from(JSON.stringify({ sub: id, is_anonymous: anon })).toString('base64url'), 's'].join('.');
const ENV: Env = { TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA', SUPABASE_URL: 'https://x.test', SUPABASE_ANON_KEY: 'anon.key.value', SUPABASE_SERVICE_ROLE_KEY: 'service.role.SECRET', ALLOWED_ORIGINS: 'https://app.test' };
function world(opts: { cloudflare?: 'ok' | 'down' | 'bad-status'; lenient?: boolean } = {}) {
  const seen = new Set<string>(); const log: string[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const u = String(url), body = init.body ? JSON.parse(String(init.body)) : {};
    log.push(u + ' ' + JSON.stringify(init.headers || {}) + ' ' + String(init.body || ''));
    if (u.endsWith('/turnstile/v0/siteverify')) {
      if (opts.cloudflare === 'down') throw new Error('network');
      if (opts.cloudflare === 'bad-status') return new Response('', { status: 500 });
      const [kind, action, host] = String(body.response).split(':');                         // simulated token: "ok:<action>:<hostname>:<nonce>"
      if (body.secret !== ENV.TURNSTILE_SECRET_KEY) return Response.json({ success: false, 'error-codes': ['invalid-input-secret'] });
      if (kind !== 'ok') return Response.json({ success: false, 'error-codes': ['invalid-input-response'] });
      if (seen.has(body.response) && !opts.lenient) return Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] });
      seen.add(body.response);
      return Response.json({ success: true, action, hostname: host });
    }
    if (u.endsWith('/auth/v1/user')) {
      const t = String((init.headers as Record<string, string>).authorization).slice(7).split('.')[1];
      const c = JSON.parse(Buffer.from(t, 'base64url').toString()); return Response.json({ id: c.sub, is_anonymous: !!c.is_anonymous });
    }
    if (u.endsWith('/rest/v1/rpc/community_captcha_issue')) {
      if ((init.headers as Record<string, string>).authorization !== 'Bearer ' + ENV.SUPABASE_SERVICE_ROLE_KEY) return new Response('{}', { status: 401 });
      try {
        const t = await call(db, null, 'community_captcha_issue', { p_user: body.p_user, p_action: body.p_action, p_token_hash: Buffer.from(String(body.p_token_hash).slice(2), 'hex') }, { role: 'service_role' });
        return Response.json(t);
      } catch (e) { return Response.json({ message: (e as Error).message }, { status: 400 }); }
    }
    return new Response('?', { status: 404 });
  }) as typeof fetch;
  return { f, log };
}
const ask = (w: ReturnType<typeof world>, user: string, token: string, action = 'create', extra: { headers?: Record<string, string>; method?: string; body?: string; env?: Partial<Env>; anon?: boolean } = {}) =>
  handle(new Request('https://fn.test/turnstile', { method: extra.method || 'POST', headers: { authorization: 'Bearer ' + jwt(user, extra.anon), origin: 'https://app.test', 'content-type': 'application/json', ...extra.headers }, body: extra.method === 'GET' ? undefined : extra.body ?? JSON.stringify({ token, action }) }), { ...ENV, ...extra.env }, { fetch: w.f, timeoutMs: 500 });

test('handler: a verified token becomes a ticket that the database accepts once', async () => {
  const w = world(), u = uuid(); await addUsers(db, [u]);
  const r = await ask(w, u, 'ok:create:app.test:' + uuid()); const b = await r.json();
  assert.equal(r.status, 200); assert.match(b.ticket, /^[0-9a-f]{48}$/);
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://app.test');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.ok((await call(db, u, 'community_create', { ...mk(), p_ticket: b.ticket })).id);
  await fails(call(db, u, 'community_create', { ...mk(), p_ticket: b.ticket }), 'CAPTCHA_INVALID');
  assert.ok(!JSON.stringify(b).includes(ENV.TURNSTILE_SECRET_KEY!) && !JSON.stringify(b).includes('SECRET'));
});

test('handler: Cloudflare says no, says duplicate, or is unreachable → no ticket (fails closed)', async () => {
  const u = uuid(); await addUsers(db, [u]);
  const before = (await sql(db, 'select count(*)::int n from community.captcha_tickets'))[0].n;
  const w = world();
  assert.equal((await ask(w, u, 'bad:create:app.test:1')).status, 403);
  const dup = 'ok:create:app.test:' + uuid(); assert.equal((await ask(w, u, dup)).status, 200); assert.equal((await ask(w, u, dup)).status, 403);   // Cloudflare's own duplicate refusal
  assert.equal((await ask(world({ cloudflare: 'down' }), u, 'ok:create:app.test:2')).status, 503);
  assert.equal((await ask(world({ cloudflare: 'bad-status' }), u, 'ok:create:app.test:3')).status, 503);
  assert.equal((await ask(w, u, 'ok:create:app.test:4', 'create', { env: { TURNSTILE_SECRET_KEY: '2x0000000000000000000000000000000AA' } })).status, 403);   // wrong secret
  assert.equal((await sql(db, 'select count(*)::int n from community.captcha_tickets'))[0].n, before + 1);
});

test('handler: a token Cloudflare would accept twice is still exchanged only once', async () => {
  const w = world({ lenient: true }), u = uuid(); await addUsers(db, [u]); const tok = 'ok:join:app.test:' + uuid();
  assert.equal((await ask(w, u, tok, 'join')).status, 200);
  assert.equal((await ask(w, u, tok, 'join')).status, 403);
  const u2 = uuid(); await addUsers(db, [u2]);
  assert.equal((await ask(w, u2, tok, 'join')).status, 403, 'another user cannot reuse it either');
});

test('handler: token minted for another action or another hostname is refused', async () => {
  const w = world(), u = uuid(); await addUsers(db, [u]);
  assert.equal((await ask(w, u, 'ok:report:app.test:' + uuid(), 'create')).status, 403);
  assert.equal((await ask(w, u, 'ok:create:evil.test:' + uuid(), 'create', { env: { TURNSTILE_ALLOWED_HOSTNAMES: 'app.test' } })).status, 403);
  assert.equal((await ask(w, u, 'ok:create:app.test:' + uuid(), 'create', { env: { TURNSTILE_ALLOWED_HOSTNAMES: 'app.test' } })).status, 200);
});

test('handler: no session, guest session, bad input, wrong method, foreign origin, missing configuration', async () => {
  const w = world(), u = uuid(); await addUsers(db, [u]);
  assert.equal((await ask(w, u, 'ok:create:app.test:1', 'create', { headers: { authorization: '' } })).status, 401);
  assert.equal((await ask(w, u, 'ok:create:app.test:1', 'create', { headers: { authorization: 'Bearer notajwt' } })).status, 401);
  assert.equal((await ask(w, u, 'ok:create:app.test:2', 'create', { anon: true })).status, 403);                   // guest (anonymous) sessions never get a ticket
  assert.equal((await ask(w, u, 'x', 'create')).status, 400);                                                       // token too short
  assert.equal((await ask(w, u, 'ok:create:app.test:3', 'delete')).status, 400);
  assert.equal((await ask(w, u, '', 'create', { body: '{not json' })).status, 400);
  assert.equal((await ask(w, u, '', 'create', { body: JSON.stringify({ token: 'x'.repeat(5000), action: 'create' }) })).status, 413);
  assert.equal((await ask(w, u, '', 'create', { method: 'GET' })).status, 405);
  const foreign = await ask(w, u, 'ok:create:app.test:4', 'create', { headers: { origin: 'https://evil.test' } });
  assert.equal(foreign.status, 403); assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  for (const missing of ['TURNSTILE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_URL', 'SUPABASE_ANON_KEY'] as const)
    assert.equal((await ask(w, u, 'ok:create:app.test:5', 'create', { env: { [missing]: '' } })).status, 500);
  const pre = await handle(new Request('https://fn.test/turnstile', { method: 'OPTIONS', headers: { origin: 'https://app.test' } }), ENV, { fetch: w.f });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), 'https://app.test');
  assert.equal((await handle(new Request('https://fn.test/turnstile', { method: 'OPTIONS', headers: { origin: 'https://evil.test' } }), ENV, { fetch: w.f })).status, 403);
});

test('handler: rate limit of 20 tickets per user per 10 minutes surfaces as 429, and secrets only go where they should', async () => {
  const w = world(), u = uuid(); await addUsers(db, [u]); let last = 0;
  for (let i = 0; i < 21; i++) last = (await ask(w, u, 'ok:create:app.test:' + uuid())).status;
  assert.equal(last, 429);
  const toCloudflare = w.log.filter((l) => l.includes('siteverify')), elsewhere = w.log.filter((l) => !l.includes('siteverify'));
  assert.ok(toCloudflare.every((l) => l.includes(ENV.TURNSTILE_SECRET_KEY!)));
  assert.ok(elsewhere.every((l) => !l.includes(ENV.TURNSTILE_SECRET_KEY!)), 'the Turnstile secret is only sent to Cloudflare');
  assert.ok(w.log.filter((l) => !l.includes('/rest/v1/')).every((l) => !l.includes('SECRET')), 'the service key is only sent to the database');
});
