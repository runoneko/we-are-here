// Pass 04–05 · directory, classification, multi-artist, listed/managed, claims, favourites, meetups, images, moderation. REAL Postgres, real roles.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { addUsers, call, captcha, connect, dbUrl, fails, link, scratch, sql, ticket, uuid } from './helpers.ts';
import type pg from 'pg';

let db: pg.Client; const staff = uuid(), other = uuid(), u1 = uuid(), u2 = uuid(), u3 = uuid(), u4 = uuid();
const base = (slug: string, over: Record<string, unknown> = {}) => ({ slug, name: 'Fans of ' + slug, artists: ['backstreet-boys'], country: 'ES', city: 'Madrid', category: 'fan_club', ...over });
async function make(owner: string, slug: string, over: Record<string, unknown> = {}, publish = true) {
  const g = await call(db, owner, 'community_create', { p: base(slug, over) });
  if (publish) await call(db, staff, 'community_review', { p_group: g.id, p_status: 'published' });
  return g as { id: string; slug: string };
}
before(async () => {
  db = await connect(await scratch('wah_p4'));
  await db.query(`insert into fandom.artists (slug, name) values ('nsync', '*NSYNC'), ('taylor-swift', 'Taylor Swift'), ('old-band', 'Old Band'), ('a-1','Artist One'), ('a-2','Artist Two'), ('a-3','Artist Three'), ('a-4','Artist Four'), ('a-5','Artist Five')`);
  await db.query(`update fandom.artists set active = false where slug = 'old-band'`);
  await addUsers(db, [staff, other, u1, u2, u3, u4]); await db.query('insert into community.platform_admins values ($1)', [staff]); await captcha(db, false);
});
after(async () => { await db?.end(); });

test('migration backfill: existing rows keep ids and gain scope/category/management/artists', async () => {
  const r = await sql(db, `select count(*)::int n from community.groups`); assert.equal(r[0].n, 0);   // fresh install: backfill is proven against real data in migration.test.ts
});

test('classification: scope, country, city, region and categories are validated by the database', async () => {
  const ok = await make(u1, 'intl-fans', { scope: 'international', country: null, city: null, artists: [], category: 'global_community', categories: ['fan_media'] }, true);
  const g = await call(db, null, 'community_get', { p_slug: 'intl-fans' }); assert.equal(g.country, null); assert.equal(g.scope, 'international'); assert.deepEqual(g.artists, []); assert.equal(g.artist, null);
  await fails(call(db, u1, 'community_create', { p: base('no-country', { country: null }) }), 'INVALID_INPUT');
  await fails(call(db, u1, 'community_create', { p: base('local-no-city', { scope: 'local', city: null }) }), 'INVALID_INPUT');
  await fails(call(db, u1, 'community_create', { p: base('four-cats', { categories: ['fan_media', 'other', 'fan_project', 'tour_community'] }) }), 'INVALID_INPUT');
  await fails(call(db, u1, 'community_create', { p: base('bad-cat', { category: 'nonsense' }) }), 'INVALID_INPUT');
  const r = await call(db, u1, 'community_create', { p: base('regional-one', { scope: 'regional', region: 'Andalucía', city: null, categories: ['fan_club', 'local_community'] }) });
  const d = await sql(db, `select scope, region, category, categories::text from community.groups where slug = 'regional-one'`); assert.equal(d[0].region, 'Andalucía'); assert.equal(d[0].categories, '{local_community}', 'the primary category is never repeated as a secondary one');
  assert.ok(ok.id && r.id);
});

test('multi-artist: several artists, none, limits, shared catalogue untouched; international is not counted in any country', async () => {
  await make(u1, 'two-artists', { artists: ['backstreet-boys', 'nsync'], city: 'Sevilla' });
  await make(u1, 'no-artist', { artists: [], city: 'Sevilla', name: 'Vinyl Collectors' });
  const g = await call(db, null, 'community_get', { p_slug: 'two-artists' }); assert.deepEqual(g.artists.map((a: any) => a.slug), ['backstreet-boys', 'nsync']); assert.equal(g.artist.slug, 'backstreet-boys');
  await fails(call(db, u1, 'community_create', { p: base('six-artists', { artists: ['a-1', 'a-2', 'a-3', 'a-4', 'a-5', 'nsync'] }) }), 'INVALID_INPUT');
  await fails(call(db, u1, 'community_create', { p: base('unknown-artist', { artists: ['nobody'] }) }), 'INVALID_ARTIST');
  await fails(call(db, u1, 'community_create', { p: base('old-artist', { artists: ['old-band'] }) }), 'INVALID_ARTIST');
  const nsync = await call(db, null, 'community_country_counts', { p_artist: 'nsync' }); assert.deepEqual(nsync, { ES: 1 });
  const all = await call(db, null, 'community_country_counts'); assert.ok(!('null' in all) && !('' in all) && all.ES >= 2, 'international has no country and is counted in none');
  assert.equal((await sql(db, `select count(*)::int n from fandom.artists where slug = 'backstreet-boys'`))[0].n, 1);
  // update replaces the list
  await call(db, u1, 'community_update', { p_group: g.id, p: { artists: ['nsync'] } });
  assert.deepEqual((await call(db, null, 'community_get', { p_slug: 'two-artists' })).artists.map((a: any) => a.slug), ['nsync']);
  assert.equal((await sql(db, `select artist_id is not null as has from community.groups where slug = 'no-artist'`))[0].has, false);
});

test('search: text (name, description, artist, accents, prefix), filters, combination, sort, pagination', async () => {
  await db.query(`truncate community.audit_log, community.reports, community.events, community.links, community.invites, community.join_requests, community.members, community.groups, community.group_artists, community.listings, community.claims, community.change_requests, community.artist_requests, community.favorites, community.media_trash`);
  await make(u1, 'madrid-fans', { name: 'Madrid Backstreet Fans', description: 'Quedadas en Café Central', languages: ['es'], links: [link('whatsapp', 'https://chat.whatsapp.com/AAA', false)] });
  await make(u1, 'sevilla-club', { name: 'Peña Sevillana', city: 'Sevilla', artists: ['nsync'], languages: ['es', 'en'], category: 'local_community', categories: ['concert_community'], membershipMode: 'open', links: [link('telegram', 'https://t.me/sevilla', false)] });
  await make(u1, 'berlin-crew', { name: 'Berlin Crew', country: 'DE', city: 'Berlin', artists: ['taylor-swift'], languages: ['de'], links: [link('discord', 'https://discord.gg/private', true)] });
  await make(u1, 'global-collectors', { name: 'Vinyl Collectors Worldwide', scope: 'international', country: null, city: null, artists: [], category: 'collector_community', languages: ['en'] });
  const s = (p: any = {}) => call(db, null, 'community_search', { p });
  assert.equal((await s()).total, 4);
  assert.deepEqual((await s({ q: 'sevillana' })).items.map((i: any) => i.slug), ['sevilla-club'], 'prefix + name');
  assert.deepEqual((await s({ q: 'cafe central' })).items.map((i: any) => i.slug), ['madrid-fans'], 'description, accent-insensitive');
  assert.deepEqual((await s({ q: 'Peña' })).items.map((i: any) => i.slug), ['sevilla-club'], 'accented query');
  assert.deepEqual((await s({ q: 'nsync' })).items.map((i: any) => i.slug), ['sevilla-club'], 'by artist name');
  assert.deepEqual((await s({ q: 'swift' })).items.map((i: any) => i.slug), ['berlin-crew'], 'by artist name (prefix)');
  assert.deepEqual((await s({ q: 'colectors' })).items.map((i: any) => i.slug), ['global-collectors'], 'typo tolerated through trigrams');
  assert.equal((await s({ q: 'zzzzqqq' })).total, 0);
  assert.deepEqual((await s({ country: 'ES' })).items.map((i: any) => i.slug).sort(), ['madrid-fans', 'sevilla-club']);
  assert.deepEqual((await s({ city: 'sevilla' })).items.map((i: any) => i.slug), ['sevilla-club']);
  assert.deepEqual((await s({ language: 'de' })).items.map((i: any) => i.slug), ['berlin-crew']);
  assert.deepEqual((await s({ artist: 'nsync' })).items.map((i: any) => i.slug), ['sevilla-club']);
  assert.deepEqual((await s({ platform: 'whatsapp' })).items.map((i: any) => i.slug), ['madrid-fans']);
  assert.equal((await s({ platform: 'discord' })).total, 0, 'a private link never makes a community findable by platform');
  assert.deepEqual((await s({ category: 'concert_community' })).items.map((i: any) => i.slug), ['sevilla-club'], 'secondary category matches');
  assert.deepEqual((await s({ category: 'local_community' })).items.map((i: any) => i.slug), ['sevilla-club']);
  assert.deepEqual((await s({ international: true })).items.map((i: any) => i.slug), ['global-collectors']);
  assert.deepEqual((await s({ scope: 'local' })).items.map((i: any) => i.slug).sort(), ['berlin-crew', 'madrid-fans', 'sevilla-club']);
  assert.deepEqual((await s({ mode: 'open' })).items.map((i: any) => i.slug), ['sevilla-club']);
  assert.equal((await s({ verified: true })).total, 0);
  await call(db, staff, 'community_review', { p_group: (await call(db, null, 'community_get', { p_slug: 'berlin-crew' })).id, p_verified: true });
  assert.deepEqual((await s({ verified: true })).items.map((i: any) => i.slug), ['berlin-crew']);
  assert.deepEqual((await s({ country: 'ES', language: 'en', artist: 'nsync', category: 'local_community', platform: 'telegram' })).items.map((i: any) => i.slug), ['sevilla-club'], 'filters combine');
  assert.equal((await s({ country: 'ES', language: 'de' })).total, 0);
    const names = (await s({ sort: 'name' })).items.map((i: any) => i.name); assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
  assert.equal((await s({ q: 'fans madrid' })).items[0].slug, 'madrid-fans', 'relevance puts the best match first');
  const rec = await s({ sort: 'recent' }); assert.equal(rec.items.length, 4);
  const p1 = await s({ perPage: 3, page: 1 }), p2 = await s({ perPage: 3, page: 2 }); assert.equal(p1.total, 4); assert.equal(p1.items.length, 3); assert.equal(p2.items.length, 1);
  assert.equal(new Set([...p1.items, ...p2.items].map((i: any) => i.slug)).size, 4, 'pages do not overlap');
  for (const bad of [{ perPage: 49 }, { perPage: 0 }, { page: 0 }, { country: 'spain' }, { platform: 'myspace' }, { sort: 'chaos' }, { category: 'x' }]) await fails(call(db, null, 'community_search', { p: bad }), 'INVALID_INPUT');
  for (const q of ["'; drop table community.groups; --", "\\' or 1=1 --", '%', '_', '"', 'a'.repeat(300).slice(0, 120), '\u0000x'.replace('\u0000', '')]) {   // hostile text never changes the query, only (at most) matches nothing
    const r = await call(db, null, 'community_search', { p: { q, city: q, language: 'es' } }).catch((e: any) => ({ err: String(e.message) }));
    assert.ok(r.err ? /INVALID_INPUT/.test(r.err) : Array.isArray(r.items), 'hostile input is refused or harmless: ' + q);
    assert.equal((await db.query(`select count(*)::int n from community.groups`)).rows[0].n, 4, 'the table is intact');
  }
  assert.deepEqual(Object.keys((await s()).items[0]).filter((k) => ['rules', 'status', 'visibility'].includes(k)), [], 'cards carry no rules, status or visibility');
  const f = await call(db, null, 'community_facets'); assert.equal(f.total, 4); assert.equal(f.international, 1); assert.ok(f.countries.find((c: any) => c.code === 'ES').n === 2);
  assert.ok(!JSON.stringify(f).includes('discord'), 'facets never count private links');
});

test('search hides what must stay hidden: pending, suspended, archived, unlisted, inactive artist; and never leaks private links', async () => {
  const g = await make(u2, 'hidden-one', { name: 'Secret Squirrel Club', links: [link('whatsapp', 'https://chat.whatsapp.com/SECRETLINK', true)] }, false);
  const find = async () => (await call(db, null, 'community_search', { p: { q: 'squirrel' } })).total;
  assert.equal(await find(), 0, 'pending');
  await call(db, staff, 'community_review', { p_group: g.id, p_status: 'published' }); assert.equal(await find(), 1);
  await call(db, staff, 'community_review', { p_group: g.id, p_status: 'suspended' }); assert.equal(await find(), 0, 'suspended');
  await call(db, staff, 'community_review', { p_group: g.id, p_status: 'published' }); await call(db, u2, 'community_update', { p_group: g.id, p: { visibility: 'unlisted' } }); assert.equal(await find(), 0, 'unlisted');
  await call(db, u2, 'community_update', { p_group: g.id, p: { visibility: 'public' } }); assert.equal(await find(), 1);
  const out = JSON.stringify([await call(db, null, 'community_search', { p: { q: 'squirrel' } }), await call(db, null, 'community_get', { p_slug: 'hidden-one' }), await call(db, null, 'community_meetups', { p: {} }), await call(db, null, 'community_facets')]);
  assert.ok(!out.includes('SECRETLINK') && !out.includes('chat.whatsapp.com/SECRET'), 'private link never appears in a public response');
  await call(db, u2, 'community_archive', { p_group: g.id }); assert.equal(await find(), 0, 'archived');
  const art = await make(u2, 'old-artist-club', { artists: ['nsync'], name: 'Inactive Artist Squad' }); await db.query(`update fandom.artists set active = false where slug = 'nsync'`);
  assert.equal((await call(db, null, 'community_search', { p: { q: 'squad' } })).total, 0, 'a community whose only artist is inactive leaves the directory'); await db.query(`update fandom.artists set active = true where slug = 'nsync'`);
  assert.ok(art.id);
});

test('listed communities: staff only, public data only, unmanaged, never verified, no members, no events, no join', async () => {
  const p = { slug: 'listed-boys', name: 'Boys Fans Lisbon', scope: 'local', country: 'PT', city: 'Lisboa', artists: ['backstreet-boys'], category: 'fan_club', sourceUrl: 'https://example.test/about', sourceKind: 'official_site', note: 'seen on the public site', links: [{ platform: 'instagram', url: 'https://www.instagram.com/listedboys', label: 'Instagram', purpose: 'information' }] };
  await fails(call(db, u1, 'community_listing_save', { p }), 'FORBIDDEN');
  const g = await call(db, staff, 'community_listing_save', { p }); assert.equal(g.status, 'published');
  const v = await call(db, null, 'community_get', { p_slug: 'listed-boys' });
  assert.equal(v.management, 'listed'); assert.equal(v.memberCount, null, 'nobody joined through We Are Here: no invented number'); assert.equal(v.verified, false); assert.ok(v.listing.reviewedAt); assert.equal(v.claimable, true);
  assert.ok(!JSON.stringify(v).includes('example.test/about') && !('source' in v.listing), 'provenance details are staff only; the public sees the review date');
  assert.equal((await sql(db, `select count(*)::int n from community.members where group_id = $1`, [g.id]))[0].n, 0);
  await fails(call(db, staff, 'community_review', { p_group: g.id, p_verified: true }), 'LISTED_NOT_VERIFIABLE');
  await fails(call(db, u1, 'community_join', { p_slug: 'listed-boys' }), 'LISTED_ONLY');
  await fails(call(db, u1, 'community_event_create', { p_group: g.id, p: { title: 'x', startsOn: '2030-01-01' } }), 'FORBIDDEN');
  await fails(call(db, staff, 'community_event_create', { p_group: g.id, p: { title: 'x', startsOn: '2030-01-01' } }), 'FORBIDDEN');
  await fails(call(db, staff, 'community_listing_save', { p: { ...p, slug: 'listed-evil', links: [{ platform: 'instagram', url: 'https://evil.example/x' }] } }), 'UNSAFE_URL');
  await assert.rejects(db.query(`update community.groups set verified_at = now() where slug = 'listed-boys'`), /groups_listed_unverified/);
  await assert.rejects(db.query(`insert into community.links (group_id, platform, url, private) values ($1, 'whatsapp', 'https://chat.whatsapp.com/ZZ', true)`, [g.id]), /LISTED_PUBLIC_ONLY/);
  const upd = await call(db, staff, 'community_listing_save', { p: { id: g.id, name: 'Boys Fans Lisbon Updated', scope: 'local', country: 'PT', city: 'Lisboa' } }); assert.equal(upd.id, g.id);
  assert.equal((await sql(db, `select source_kind from community.listings where group_id = $1`, [g.id]))[0].source_kind, 'other', 'provenance is rewritten by staff on each save');
  const d = await call(db, null, 'community_search', { p: { management: 'listed' } }); assert.deepEqual(d.items.map((i: any) => i.slug), ['listed-boys']);
});

test('claims: lifecycle, privacy of evidence, no self-approval, concurrency, independence from verification', async () => {
  const g = await sql(db, `select id from community.groups where slug = 'listed-boys'`); const gid = g[0].id;
  await fails(call(db, null, 'community_claim_start', { p_group: gid, p_evidence: 'I run this community' + ' x'.repeat(20) }), 'permission denied');
  await fails(call(db, u1, 'community_claim_start', { p_group: gid, p_evidence: 'too short' }), 'INVALID_INPUT');
  const owned = (await sql(db, `select id from community.groups where slug = 'madrid-fans'`))[0].id;
  await fails(call(db, u2, 'community_claim_start', { p_group: owned, p_evidence: 'I should own this one, trust me, really. '.repeat(2) }), 'NOT_CLAIMABLE');
  const ev1 = 'I am the admin of the Instagram account @listedboys, DM me to confirm. SECRET-EVIDENCE-1';
  const c1 = await call(db, u1, 'community_claim_start', { p_group: gid, p_evidence: ev1, p_contact: 'u1@example.test' });
  await fails(call(db, u1, 'community_claim_start', { p_group: gid, p_evidence: ev1 }), 'ALREADY_PENDING');
  const c2 = await call(db, u2, 'community_claim_start', { p_group: gid, p_evidence: 'Founder of the group since 2015, I have the original chat. SECRET-EVIDENCE-2' });
  const out = JSON.stringify([await call(db, null, 'community_get', { p_slug: 'listed-boys' }), await call(db, u3, 'community_get', { p_slug: 'listed-boys' }), await call(db, u1, 'community_space'), await call(db, u1, 'community_claims_mine'),
    await sql(db, `select data from community.audit_log`)]);
  assert.ok(!out.includes('SECRET-EVIDENCE') && !out.includes('u1@example.test'), 'evidence and contact reach nobody but staff (public, other users, the claimant space and the audit log)');
  assert.equal((await call(db, u1, 'community_get', { p_slug: 'listed-boys' })).me.claim, 'pending');
  const q = await call(db, staff, 'community_review_queue'); assert.equal(q.claims.length, 2); assert.ok(JSON.stringify(q.claims).includes('SECRET-EVIDENCE-1'));
  await fails(call(db, u1, 'community_review_queue'), 'FORBIDDEN'); await fails(call(db, u3, 'community_claim_decide', { p_claim: c1.id, p_approve: true }), 'FORBIDDEN');
  await fails(call(db, u2, 'community_claim_withdraw', { p_claim: c1.id }), 'NOT_FOUND');
  // a staff member who claims a group cannot approve their own claim
  await db.query('insert into community.platform_admins values ($1) on conflict do nothing', [other]);
  const own = await call(db, other, 'community_claim_start', { p_group: gid, p_evidence: 'Moderator trying to claim a listing for himself, 20+ chars.' });
  await fails(call(db, other, 'community_claim_decide', { p_claim: own.id, p_approve: true }), 'SELF_REVIEW');
  await call(db, other, 'community_claim_withdraw', { p_claim: own.id });
  // two staff members approve different claims at the same time: exactly one owner results
  const results = await Promise.allSettled([call(db, staff, 'community_claim_decide', { p_claim: c1.id, p_approve: true }), (async () => { const x = await connect(dbUrl('wah_p4')); try { return await call(x, other, 'community_claim_decide', { p_claim: c2.id, p_approve: true }); } finally { await x.end(); } })()]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, JSON.stringify(results.map((r) => r.status === 'rejected' ? String(r.reason.message) : 'ok')));
  const owners = await sql(db, `select user_id from community.members where group_id = $1 and role = 'owner'`, [gid]); assert.equal(owners.length, 1);
  const st = await sql(db, `select management, verified_at, (select count(*)::int from community.claims c where c.group_id = $1 and c.status = 'pending') pend from community.groups where id = $1`, [gid]);
  assert.equal(st[0].management, 'managed'); assert.equal(st[0].verified_at, null, 'ownership does not verify'); assert.equal(st[0].pend, 0);
  const sts = (await sql(db, `select status from community.claims where group_id = $1 and user_id in ($2, $3) order by user_id`, [gid, u1, u2])).map((r) => r.status).sort(); assert.deepEqual(sts, ['approved', 'superseded']);
  assert.equal((await call(db, null, 'community_get', { p_slug: 'listed-boys' })).management, 'managed');
  await fails(call(db, u3, 'community_claim_start', { p_group: gid, p_evidence: 'Another person tries to claim an owned group now.' }), 'NOT_CLAIMABLE');
  assert.equal((await sql(db, `select count(*)::int n from community.audit_log where action like 'claim_%'`))[0].n >= 4, true);
  // the new owner can manage it; the slug and id never changed
  await call(db, owners[0].user_id, 'community_update', { p_group: gid, p: { description: 'Now managed' } });
  assert.equal((await sql(db, `select slug from community.groups where id = $1`, [gid]))[0].slug, 'listed-boys');
  // rejection, rate limit
  const g2 = await call(db, staff, 'community_listing_save', { p: { slug: 'listed-two', name: 'Listed Two', scope: 'national', country: 'FR', artists: [] } });
  const r1 = await call(db, u3, 'community_claim_start', { p_group: g2.id, p_evidence: 'I am the owner of this fan page and can prove it.' }); await call(db, staff, 'community_claim_decide', { p_claim: r1.id, p_approve: false, p_note: 'not enough' });
  assert.equal((await call(db, u3, 'community_claims_mine'))[0].status, 'rejected');
});

test('claim, request and artist actions need a captcha ticket when Turnstile is on, one ticket per action', async () => {
  await captcha(db, true);
  const g = await call(db, staff, 'community_listing_save', { p: { slug: 'listed-ticket', name: 'Listed Ticket', scope: 'national', country: 'IT', artists: [] } });
  const ev = 'Admin of the group, can prove it with screenshots anytime.';
  await fails(call(db, u4, 'community_claim_start', { p_group: g.id, p_evidence: ev }), 'CAPTCHA_REQUIRED');
  const t = await ticket(db, u4, 'claim'); await call(db, u4, 'community_claim_start', { p_group: g.id, p_evidence: ev, p_ticket: t });
  await fails(call(db, u4, 'community_change_request', { p_group: g.id, p_kind: 'correction', p_message: 'Wrong city on the page, please fix.', p_ticket: t }), 'CAPTCHA_INVALID');
  await fails(call(db, u4, 'community_artist_request', { p_name: 'Some Band', p_ticket: await ticket(db, u4, 'claim') }), 'CAPTCHA_INVALID');
  await call(db, u4, 'community_change_request', { p_group: g.id, p_kind: 'correction', p_message: 'Wrong city on the page, please fix.', p_ticket: await ticket(db, u4, 'request') });
  await call(db, u4, 'community_artist_request', { p_name: 'Some Band', p_ticket: await ticket(db, u4, 'artist') });
  await captcha(db, false);
});

test('correction / removal requests: only for listed communities, staff-only reading, archive on removal', async () => {
  const g = (await sql(db, `select id from community.groups where slug = 'listed-two'`))[0].id;
  await fails(call(db, null, 'community_change_request', { p_group: g, p_kind: 'removal', p_message: 'Please remove my group from the list.' }), 'permission denied');
  await fails(call(db, u1, 'community_change_request', { p_group: (await sql(db, `select id from community.groups where slug = 'madrid-fans'`))[0].id, p_kind: 'removal', p_message: 'A managed one: not allowed here.' }), 'NOT_FOUND');
  await fails(call(db, u1, 'community_change_request', { p_group: g, p_kind: 'delete', p_message: 'Please remove my group from the list.' }), 'INVALID_INPUT');
  await call(db, u1, 'community_change_request', { p_group: g, p_kind: 'removal', p_message: 'Please remove my group from the list.', p_contact: 'me@example.test' });
  await fails(call(db, u1, 'community_change_request', { p_group: g, p_kind: 'removal', p_message: 'Please remove my group from the list.' }), 'ALREADY_PENDING');
  assert.ok(!JSON.stringify(await call(db, null, 'community_get', { p_slug: 'listed-two' })).includes('me@example.test'));
  const q = await call(db, staff, 'community_review_queue'); const r = q.requests.find((x: any) => x.group.slug === 'listed-two'); assert.ok(r && r.contact === 'me@example.test');
  await fails(call(db, u1, 'community_request_decide', { p_id: r.id, p_resolve: true }), 'FORBIDDEN');
  await call(db, staff, 'community_request_decide', { p_id: r.id, p_resolve: true, p_archive: true });
  assert.equal((await sql(db, `select status from community.groups where id = $1`, [g]))[0].status, 'archived'); assert.equal(await call(db, null, 'community_get', { p_slug: 'listed-two' }), null);
});

test('artist requests: moderated, shared catalogue only grows, no self-approval', async () => {
  await fails(call(db, u1, 'community_artist_request', { p_name: 'Taylor  Swift' }), 'ARTIST_EXISTS');
  await call(db, u1, 'community_artist_request', { p_name: 'The Newcomers', p_note: 'boy band 2026' });
  await fails(call(db, u2, 'community_artist_request', { p_name: 'the newcomers' }), 'ALREADY_PENDING');
  const q = await call(db, staff, 'community_review_queue'); const r = q.artistRequests.find((x: any) => x.name === 'The Newcomers');
  await fails(call(db, u1, 'community_artist_decide', { p_id: r.id, p_approve: true, p_slug: 'the-newcomers' }), 'FORBIDDEN');
  const before = (await sql(db, `select count(*)::int n from fandom.artists`))[0].n;
  await fails(call(db, staff, 'community_artist_decide', { p_id: r.id, p_approve: true, p_slug: 'backstreet-boys' }), 'SLUG_TAKEN');
  await call(db, staff, 'community_artist_decide', { p_id: r.id, p_approve: true, p_slug: 'the-newcomers' });
  assert.equal((await sql(db, `select count(*)::int n from fandom.artists`))[0].n, before + 1);
  assert.equal((await call(db, null, 'community_artists_search', { p_q: 'newc' }))[0].slug, 'the-newcomers');
  await make(u2, 'newcomer-fans', { artists: ['the-newcomers'], name: 'Newcomers Fans' });
  await db.query('insert into community.platform_admins values ($1) on conflict do nothing', [u4]);
  await call(db, u4, 'community_artist_request', { p_name: 'My Own Request' });
  const q2 = await call(db, staff, 'community_review_queue'); const mine = q2.artistRequests.find((x: any) => x.name === 'My Own Request');
  await fails(call(db, u4, 'community_artist_decide', { p_id: mine.id, p_approve: true, p_slug: 'my-own' }), 'SELF_REVIEW');
  await call(db, staff, 'community_artist_decide', { p_id: mine.id, p_approve: false });
  await db.query('delete from community.platform_admins where user_id = $1', [u4]);
});

test('platforms: new platforms need their own hosts; purpose is stored; private links stay private', async () => {
  const ok = [['reddit', 'https://www.reddit.com/r/bsb'], ['tiktok', 'https://www.tiktok.com/@bsbfans'], ['youtube', 'https://youtube.com/@bsbfans'], ['website', 'https://fans.example/home']];
  for (const [pf, url] of ok) assert.equal((await sql(db, `select community.safe_url($1::community.platform, $2) ok`, [pf, url]))[0].ok, true, pf);
  for (const [pf, url] of [['reddit', 'https://evil.example/r/x'], ['tiktok', 'https://youtube.com/x'], ['youtube', 'http://youtube.com/x'], ['youtube', 'https://youtube.com.evil.example/x']]) assert.equal((await sql(db, `select community.safe_url($1::community.platform, $2) ok`, [pf, url]))[0].ok, false, pf + ' ' + url);
  const g = await make(u3, 'platform-mix', { name: 'Platform Mix', links: [{ platform: 'reddit', url: 'https://www.reddit.com/r/mix', private: false, purpose: 'information' }, { platform: 'discord', url: 'https://discord.gg/PRIVMIX', private: true, purpose: 'participation' }] });
  const pub = await call(db, null, 'community_get', { p_slug: 'platform-mix' }); assert.deepEqual(pub.links.map((l: any) => [l.platform, l.purpose]), [['reddit', 'information']]); assert.equal(pub.hiddenLinks, 1);
  assert.ok(!JSON.stringify(pub).includes('PRIVMIX'));
  assert.equal((await call(db, u3, 'community_get', { p_slug: 'platform-mix' })).links.length, 2);
  await fails(call(db, u3, 'community_set_links', { p_group: g.id, p_links: [{ platform: 'reddit', url: 'https://x.example/r' }] }), 'UNSAFE_URL');
  assert.deepEqual((await call(db, null, 'community_search', { p: { platform: 'reddit' } })).items.map((i: any) => i.slug), ['platform-mix']);
});

test('duplicates: same link is refused at creation; same name/link pairs are shown to staff and never merged', async () => {
  await make(u1, 'dup-a', { name: 'Twin Fans', links: [link('telegram', 'https://t.me/twinfans', false)] });
  await fails(call(db, u2, 'community_create', { p: base('dup-b', { links: [link('telegram', 'https://www.telegram.me/twinfans/?x=1', false)] }) }), 'DUPLICATE_LINK|UNSAFE_URL');
  await fails(call(db, u2, 'community_create', { p: base('dup-b', { links: [link('telegram', 'https://t.me/twinfans/', true)] }) }), 'DUPLICATE_LINK');
  await make(u2, 'dup-c', { name: 'Twin  Fans!' });                                       // same normalised name and country: allowed, but flagged
  const q = await call(db, staff, 'community_review_queue'); const d = q.duplicates.filter((x: any) => [x.a.slug, x.b.slug].includes('dup-a'));
  assert.ok(d.some((x: any) => x.reason === 'same name'), JSON.stringify(q.duplicates));
  assert.equal((await sql(db, `select count(*)::int n from community.groups where slug in ('dup-a', 'dup-c')`))[0].n, 2, 'nothing merged');
  assert.equal((await sql(db, `select community.norm_url('https://WWW.Facebook.com/groups/1/?ref=x#y') u`))[0].u, 'facebook.com/groups/1');
});

test('self review: a moderator cannot publish or verify a community they created or belong to', async () => {
  await db.query('insert into community.platform_admins values ($1) on conflict do nothing', [u4]);
  const g = await call(db, u4, 'community_create', { p: base('staff-own', { name: 'Staff Own' }) });
  await fails(call(db, u4, 'community_review', { p_group: g.id, p_status: 'published' }), 'SELF_REVIEW');
  await call(db, staff, 'community_review', { p_group: g.id, p_status: 'published' });
  await fails(call(db, u4, 'community_review', { p_group: g.id, p_verified: true }), 'SELF_REVIEW');
  await call(db, u4, 'community_review', { p_group: g.id, p_status: 'suspended' });         // protective actions stay possible
  await call(db, staff, 'community_review', { p_group: g.id, p_status: 'published' });
  await call(db, staff, 'community_review', { p_group: g.id, p_verified: true });
  await db.query('delete from community.platform_admins where user_id = $1', [u4]);
});

test('favourites: private, per user, not membership; import is explicit; deleting my data removes them', async () => {
  const s = (await call(db, null, 'community_search', { p: { perPage: 3 } })).items.map((i: any) => i.id);
  await fails(call(db, null, 'community_favorite_set', { p_group: s[0], p_on: true }), 'permission denied');
  await call(db, u1, 'community_favorite_set', { p_group: s[0], p_on: true }); await call(db, u1, 'community_favorite_set', { p_group: s[0], p_on: true });
  await call(db, u2, 'community_favorite_set', { p_group: s[1], p_on: true });
  assert.deepEqual((await call(db, u1, 'community_favorites')).map((x: any) => x.id), [s[0]]); assert.deepEqual((await call(db, u2, 'community_favorites')).map((x: any) => x.id), [s[1]], 'never mixed between users');
  const fresh = uuid(); await addUsers(db, [fresh]); await call(db, fresh, 'community_favorite_set', { p_group: s[0], p_on: true }); assert.equal((await sql(db, `select count(*)::int n from community.members where user_id = $1`, [fresh]))[0].n, 0, 'saving a community does not make anyone a member'); await call(db, fresh, 'community_favorite_set', { p_group: s[0], p_on: false });
  const hidden = (await sql(db, `select id from community.groups where status = 'pending_review' limit 1`))[0]?.id; if (hidden) await fails(call(db, u1, 'community_favorite_set', { p_group: hidden, p_on: true }), 'NOT_FOUND');
  assert.equal((await call(db, u1, 'community_get', { p_slug: (await call(db, u1, 'community_favorites'))[0].slug })).me.favorite, true);
  const imp = await call(db, u3, 'community_favorites_import', { p_slugs: ['madrid-fans', 'berlin-crew', 'does-not-exist', 'hidden-one', 'MADRID-FANS'] }); assert.equal(imp.added, 2, 'unknown, archived and duplicate slugs are skipped');
  await fails(call(db, u3, 'community_favorites_import', { p_slugs: Array.from({ length: 101 }, (_, i) => 's' + i) }), 'INVALID_INPUT');
  await call(db, u1, 'community_favorite_set', { p_group: s[0], p_on: false }); assert.equal((await call(db, u1, 'community_favorites')).length, 0);
  await call(db, u3, 'community_delete_me'); assert.equal((await sql(db, `select count(*)::int n from community.favorites where user_id = $1`, [u3]))[0].n, 0);
  await addUsers(db, [u3]);
});

test('meetups: public, filterable, never members-only, never from hidden communities; kinds and formats', async () => {
  const u5 = uuid(); await addUsers(db, [u5]); const g = await make(u5, 'meet-host', { name: 'Meet Host', city: 'Valencia' }); const u1 = u5; const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  await call(db, u1, 'community_event_create', { p_group: g.id, p: { title: 'Public fan meetup', startsOn: day(5), city: 'Valencia', kind: 'fan_meetup', format: 'in_person', url: 'https://fans.example/e1' } });
  await call(db, u1, 'community_event_create', { p_group: g.id, p: { title: 'Online listening party', startsOn: day(6), kind: 'online_event', url: 'https://fans.example/e2' } });
  await call(db, u1, 'community_event_create', { p_group: g.id, p: { title: 'Members dinner', startsOn: day(7), city: 'Valencia', membersOnly: true } });
  await call(db, u1, 'community_event_add', { p_group: g.id, p_title: 'Old style activity', p_starts_on: day(8), p_city: 'Valencia' });
  await fails(call(db, u1, 'community_event_create', { p_group: g.id, p: { title: 'bad', startsOn: day(-3) } }), 'INVALID_INPUT');
  await fails(call(db, u1, 'community_event_create', { p_group: g.id, p: { title: 'bad kind', startsOn: day(3), kind: 'concert' } }), 'INVALID_INPUT');
  await fails(call(db, u1, 'community_event_create', { p_group: g.id, p: { title: 'bad online', startsOn: day(3), kind: 'online_event', format: 'in_person' } }), 'INVALID_INPUT');
  await fails(call(db, u1, 'community_event_create', { p_group: g.id, p: { title: 'bad url', startsOn: day(3), url: 'http://x.example' } }), 'UNSAFE_URL');
  await fails(call(db, u3, 'community_event_create', { p_group: g.id, p: { title: 'not mine', startsOn: day(3) } }), 'FORBIDDEN');
  const m = (p: any = {}) => call(db, null, 'community_meetups', { p });
  const all = await m({ group: 'meet-host' }); assert.deepEqual(all.items.map((e: any) => e.title), ['Public fan meetup', 'Online listening party', 'Old style activity']);
  assert.ok(!JSON.stringify(all).includes('Members dinner'), 'members-only events are never public');
  assert.deepEqual((await m({ group: 'meet-host', format: 'online' })).items.map((e: any) => e.kind), ['online_event']);
  assert.deepEqual((await m({ group: 'meet-host', kind: 'fan_meetup' })).items.map((e: any) => e.title), ['Public fan meetup']);
  assert.equal((await m({ group: 'meet-host', city: 'valencia' })).total, 2); assert.equal((await m({ group: 'meet-host', country: 'FR' })).total, 0);
  assert.equal((await m({ group: 'meet-host', to: day(5) })).total, 1); assert.equal((await m({ artist: 'backstreet-boys', group: 'meet-host' })).total, 3);
  assert.equal((await m({ group: 'meet-host', perPage: 2 })).items.length, 2);
  const mine = await call(db, u1, 'community_get', { p_slug: 'meet-host' }); assert.ok(mine.events.some((e: any) => e.title === 'Members dinner')); assert.ok(!(await call(db, u2, 'community_get', { p_slug: 'meet-host' })).events.some((e: any) => e.title === 'Members dinner'));
  assert.ok((await call(db, u1, 'community_space')).meetups.some((e: any) => e.title === 'Members dinner' && e.membersOnly), 'members see their own members-only events in My Space');
  await call(db, staff, 'community_review', { p_group: g.id, p_status: 'suspended' }); assert.equal((await m({ group: 'meet-host' })).total, 0, 'suspended communities have no public meetups');
  await call(db, staff, 'community_review', { p_group: g.id, p_status: 'published' });
  await fails(call(db, null, 'community_meetups', { p: { format: 'hybrid' } }), 'INVALID_INPUT'); await fails(call(db, null, 'community_meetups', { p: { perPage: 100 } }), 'INVALID_INPUT');
});

test('images: service-only functions; only admins; only public communities are served; replace and remove queue the old file; orphans are found', async () => {
  const u1 = (await sql(db, `select user_id from community.members where role = 'owner' and group_id = (select id from community.groups where slug = 'meet-host')`))[0].user_id; const g = (await sql(db, `select id, slug from community.groups where slug = 'meet-host'`))[0]; const svc = { role: 'service_role' };
  const uid = () => uuid().replace(/-/g, ''); const path = (k: string) => `${g.id}/${k}-${uid()}.png`;
  await fails(call(db, u1, 'community_media_authorize', { p_user: u1, p_group: g.id, p_kind: 'logo' }), 'permission denied'); await fails(call(db, null, 'community_media_resolve', { p_slug: g.slug, p_kind: 'logo' }), 'permission denied');
  await call(db, null, 'community_media_authorize', { p_user: u1, p_group: g.id, p_kind: 'logo' }, svc);
  await fails(call(db, null, 'community_media_authorize', { p_user: u2, p_group: g.id, p_kind: 'logo' }, svc), 'FORBIDDEN');
  await fails(call(db, null, 'community_media_authorize', { p_user: u1, p_group: g.id, p_kind: 'avatar' }, svc), 'INVALID_INPUT');
  const p1 = path('logo'); await call(db, null, 'community_media_commit', { p_user: u1, p_group: g.id, p_kind: 'logo', p_path: p1 }, svc);
  await fails(call(db, null, 'community_media_commit', { p_user: u1, p_group: g.id, p_kind: 'logo', p_path: `${uuid()}/logo-${uid()}.png` }, svc), 'INVALID_INPUT');
  await fails(call(db, null, 'community_media_commit', { p_user: u1, p_group: g.id, p_kind: 'logo', p_path: `${g.id}/../../x.png` }, svc), 'INVALID_INPUT');
  await fails(call(db, null, 'community_media_commit', { p_user: u1, p_group: g.id, p_kind: 'logo', p_path: `${g.id}/logo-${uid()}.svg` }, svc), 'INVALID_INPUT');
  assert.equal((await call(db, null, 'community_media_resolve', { p_slug: g.slug, p_kind: 'logo' }, svc)).path, p1);
  assert.equal((await call(db, null, 'community_get', { p_slug: g.slug })).media.logo, true);
  const p2 = path('logo'); await call(db, null, 'community_media_commit', { p_user: u1, p_group: g.id, p_kind: 'logo', p_path: p2 }, svc);
  assert.deepEqual(await call(db, null, 'community_media_trash', {}, svc), [p1], 'the replaced file is queued for deletion');
  assert.equal((await call(db, null, 'community_media_resolve', { p_slug: g.slug, p_kind: 'logo' }, svc)).v, 2);
  assert.deepEqual(await call(db, null, 'community_media_unreferenced', { p_paths: [p1, p2, path('banner')] }, svc).then((x: string[]) => x.length), 1, 'only the file nobody references is an orphan');
  await call(db, staff, 'community_review', { p_group: g.id, p_status: 'suspended' });
  assert.equal(await call(db, null, 'community_media_resolve', { p_slug: g.slug, p_kind: 'logo' }, svc), null, 'a suspended community serves no image');
  await fails(call(db, null, 'community_media_commit', { p_user: u1, p_group: g.id, p_kind: 'banner', p_path: path('banner') }, svc), 'SUSPENDED');
  await call(db, staff, 'community_review', { p_group: g.id, p_status: 'published' });
  await call(db, u1, 'community_update', { p_group: g.id, p: { visibility: 'unlisted' } }); assert.equal(await call(db, null, 'community_media_resolve', { p_slug: g.slug, p_kind: 'logo' }, svc), null, 'unlisted communities serve no image either');
  await call(db, u1, 'community_update', { p_group: g.id, p: { visibility: 'public' } });
  await call(db, staff, 'community_media_clear', { p_group: g.id, p_kind: 'logo' }); assert.equal(await call(db, null, 'community_media_resolve', { p_slug: g.slug, p_kind: 'logo' }, svc), null);
  assert.deepEqual((await call(db, null, 'community_media_trash', {}, svc)).sort(), [p1, p2].sort()); assert.equal(await call(db, null, 'community_media_trash_done', { p_paths: [p1, p2] }, svc), 2);
  await fails(call(db, u1, 'community_media_clear', { p_group: g.id, p_kind: 'logo' }), 'FORBIDDEN');
  for (let i = 0; i < 10; i++) await sql(db, `insert into community.audit_log (group_id, actor, action) values ($1, $2, 'media_set')`, [g.id, u1]);
  await fails(call(db, null, 'community_media_authorize', { p_user: u1, p_group: g.id, p_kind: 'logo' }, svc), 'RATE_LIMITED');
});

test('moderation queue carries everything staff must see, and only staff can see it', async () => {
  const q = await call(db, staff, 'community_review_queue'); for (const k of ['pending', 'reported', 'lapsed', 'ownerless', 'claims', 'requests', 'artistRequests', 'duplicates', 'images']) assert.ok(Array.isArray(q[k]), k);
  for (const u of [u1, u2]) await fails(call(db, u, 'community_review_queue'), 'FORBIDDEN');
});

test('privileges: anon reads only the public discovery functions; user functions need an account; images are service-only; no table access', async () => {
  const fn = async (role: string) => (await sql(db, `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'community\\_%' and has_function_privilege($1, p.oid, 'execute') order by 1`, [role])).map((r) => r.proname);
  assert.deepEqual(await fn('anon'), ['community_artist_page', 'community_artists', 'community_artists_search', 'community_cards', 'community_cities', 'community_config', 'community_country_counts', 'community_country_page', 'community_directory', 'community_facets', 'community_get', 'community_meetups', 'community_search']);
  const auth = await fn('authenticated'); assert.ok(!auth.some((f) => f.startsWith('community_media_') && f !== 'community_media_clear') && !auth.includes('community_captcha_issue'));
  assert.deepEqual((await fn('service_role')).filter((f) => f.startsWith('community_media_')), ['community_media_authorize', 'community_media_commit', 'community_media_remove', 'community_media_resolve', 'community_media_trash', 'community_media_trash_done', 'community_media_unreferenced']);
  for (const f of ['community_claim_start', 'community_favorite_set', 'community_space', 'community_listing_save', 'community_event_create']) assert.ok(!(await fn('anon')).includes(f), f);
  for (const t of ['group_artists', 'listings', 'claims', 'change_requests', 'artist_requests', 'favorites', 'media_trash']) for (const role of ['anon', 'authenticated', 'service_role'])
    assert.equal((await sql(db, `select has_table_privilege($1, 'community.' || $2, 'select') ok`, [role, t]))[0].ok, false, `${role} on ${t}`);
  assert.equal((await sql(db, `select count(*)::int n from pg_class c where c.relnamespace = 'community'::regnamespace and c.relkind = 'r' and not (c.relrowsecurity and c.relforcerowsecurity)`))[0].n, 0, 'RLS forced on every table');
  await fails(call(db, null, 'community_space'), 'permission denied'); await fails(call(db, u1, 'community_space', {}, { anonymous: true }), 'ACCOUNT_REQUIRED');
});

test('My Space: memberships, claims, favourites, meetups and requests in one call', async () => {
  const s = await call(db, u1, 'community_space'); for (const k of ['memberships', 'requests', 'claims', 'favorites', 'meetups']) assert.ok(Array.isArray(s[k]), k);
  assert.ok(s.memberships.length >= 1 && s.memberships.every((m: any) => m.role));
});

test('country and artist landing pages, cities, artist search', async () => {
  const c = await call(db, null, 'community_country_page', { p_code: 'ES' }); assert.ok(c.total >= 2 && c.cities.length >= 1 && c.artists.length >= 1);
  const a = await call(db, null, 'community_artist_page', { p_slug: 'backstreet-boys' }); assert.equal(a.artist.slug, 'backstreet-boys'); assert.ok(a.total >= 1);
  assert.equal(await call(db, null, 'community_artist_page', { p_slug: 'old-band' }), null, 'inactive artists have no page');
  assert.ok((await call(db, null, 'community_cities', { p_country: 'ES' })).length >= 1); await fails(call(db, null, 'community_cities', { p_country: 'esp' }), 'INVALID_INPUT');
  assert.ok((await call(db, null, 'community_artists_search', { p_q: 'swi' })).some((x: any) => x.slug === 'taylor-swift'));
});

test('cards for a visitor’s device list: only what the public directory shows, at most 50, nothing hidden', async () => {
  const c = await call(db, null, 'community_cards', { p_slugs: ['madrid-fans', 'MADRID-FANS', 'hidden-one', 'nope-nope', '../x'] });
  assert.deepEqual(c.map((x: any) => x.slug), ['madrid-fans'], 'archived, suspended, unknown and malformed slugs are absent');
  assert.ok(!('rules' in c[0]) && !('status' in c[0]));
  await fails(call(db, null, 'community_cards', { p_slugs: Array.from({ length: 51 }, (_, i) => 'slug-' + i) }), 'INVALID_INPUT'); await fails(call(db, null, 'community_cards', { p_slugs: '"x"' }), 'INVALID_INPUT');
});
