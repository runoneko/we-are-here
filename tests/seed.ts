// Synthetic development data (no real people). Creates users, communities in several countries, and a pending one,
// all through the same functions the app uses. Usage: npx tsx tests/seed.ts   (local test database only)
import pg from 'pg';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL || 'postgres://postgres@localhost:5499/wah?host=/tmp' });
export const USERS = { laura: '11111111-1111-4111-8111-111111111111', fan: '22222222-2222-4222-8222-222222222222', staff: '33333333-3333-4333-8333-333333333333', diego: '44444444-4444-4444-8444-444444444444' };
async function call(user: string, fn: string, args: Record<string, unknown>) {
  const keys = Object.keys(args);
  await db.query('begin'); await db.query('set local role authenticated');
  await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, role: 'authenticated' })]);
  const r = await db.query(`select to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})) r`, keys.map((k) => (typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k])));
  await db.query('commit'); return r.rows[0].r;
}
await db.connect();
await db.query("update community.settings set value = 'false'::jsonb where key = 'captcha_required'");   // seeding goes through the same functions; the e2e switches the check back on
await db.query('truncate community.captcha_tickets, community.audit_log, community.reports, community.events, community.links, community.invites, community.join_requests, community.members, community.groups, community.group_artists, community.listings, community.claims, community.change_requests, community.artist_requests, community.favorites, community.media_trash, community.profiles, community.platform_admins');
await db.query("insert into fandom.artists (slug, name) values ('nsync', 'NSYNC') on conflict do nothing");
for (const id of Object.values(USERS)) await db.query('insert into auth.users (id) values ($1) on conflict do nothing', [id]);
await db.query('insert into community.platform_admins values ($1)', [USERS.staff]);
for (const [n, id] of Object.entries(USERS)) if (n !== 'fan') await call(id, 'community_profile_save', { p_display_name: n[0].toUpperCase() + n.slice(1), p_adult: true });
const L = (platform: string, url: string, priv = true) => ({ platform, url, label: '', private: priv });
const make = async (u: string, p: Record<string, unknown>, publish = true, verify = false) => {
  const g = await call(u, 'community_create', { p: { artist: 'backstreet-boys', languages: ['en'], ...p }, p_ticket: null });
  if (publish) await call(USERS.staff, 'community_review', { p_group: g.id, p_status: 'published', p_verified: verify });
  return g;
};
await make(USERS.laura, { slug: 'bsb-spain', name: 'Backstreet Boys Spain', country: 'ES', city: 'Madrid', languages: ['es'], membershipMode: 'request', description: 'The Spanish BSB family since 1997. Meet-ups before every Spanish show.', rules: 'Be kind.\nNo ticket resale.\nSpanish or English.', links: [L('whatsapp', 'https://chat.whatsapp.com/DEMO1234'), L('instagram', 'https://instagram.com/demo_bsb_es', false)] }, true, true);
await make(USERS.laura, { slug: 'bsb-barcelona', name: 'BSB Barcelona Crew', country: 'ES', city: 'Barcelona', languages: ['es', 'ca'], membershipMode: 'open', links: [L('telegram', 'https://t.me/+DEMOBCN'), L('telegram', 'https://t.me/bsbbarcelona', false)] });
await make(USERS.diego, { slug: 'bsb-mexico', name: 'Backstreet Army México', country: 'MX', city: 'Mexico City', languages: ['es'], membershipMode: 'invite', links: [L('facebook', 'https://facebook.com/groups/demo')] });
await make(USERS.diego, { slug: 'bsb-usa-east', name: 'East Coast Backstreet Fans', country: 'US', city: 'New York', membershipMode: 'request', links: [L('discord', 'https://discord.gg/demo')] });
await make(USERS.diego, { slug: 'bsb-deutschland', name: 'BSB Deutschland', country: 'DE', city: 'Berlin', languages: ['de'], membershipMode: 'directory', links: [L('website', 'https://example.org/bsb-de', false)] });
await make(USERS.diego, { slug: 'bsb-philippines', name: 'BSB Philippines', country: 'PH', city: 'Manila', languages: ['en', 'tl'], membershipMode: 'request' });
await make(USERS.diego, { artist: 'nsync', slug: 'nsync-spain', name: 'NSYNC España', country: 'ES', city: 'Valencia', languages: ['es'], membershipMode: 'open' });
await make(USERS.laura, { slug: 'bsb-estonia', name: 'BSB Estonia', country: 'EE', city: 'Tallinn', languages: ['et', 'en'], membershipMode: 'request' }, false);   // waits for review
console.log('seeded'); await db.end();
