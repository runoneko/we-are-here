// Shared helpers for the database tests. Every call runs as the REAL API roles (anon / authenticated / service_role) with
// request.jwt.claims set the way PostgREST sets them, against a scratch Postgres that has Supabase's default privileges.
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { setup, dbUrl } from './setup.ts';
export { dbUrl };

export type Q = Pick<pg.ClientBase, 'query'>;
export const uuid = randomUUID;
export async function scratch(name: string, upto?: string) { await setup(name, upto); return dbUrl(name); }
export async function connect(url: string) { const c = new pg.Client({ connectionString: url }); await c.connect(); return c; }

const lit = (v: unknown) => (v !== null && typeof v === 'object' && !(v instanceof Buffer) ? JSON.stringify(v) : v);
export async function call(db: Q, user: string | null, fn: string, args: Record<string, unknown> = {}, opts: { anonymous?: boolean; role?: string } = {}) {
  const keys = Object.keys(args);
  const sql = `select to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})) as r`;
  await db.query('begin');
  try {
    await db.query(`set local role ${opts.role || (user ? 'authenticated' : 'anon')}`);
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(user ? { sub: user, role: 'authenticated', is_anonymous: !!opts.anonymous } : { role: opts.role || 'anon' })]);
    const r = await db.query(sql, keys.map((k) => lit(args[k])));
    await db.query('commit');
    return r.rows[0].r;
  } catch (e) { await db.query('rollback'); throw e; }
}
export const fails = (p: Promise<unknown>, code: string) =>
  assert.rejects(p, (e: Error) => { assert.match(e.message, new RegExp(code), 'wanted ' + code + ' but got: ' + e.message); return true; }, 'expected ' + code + ' (it succeeded)');
export const link = (platform: string, url: string, priv = true) => ({ platform, url, label: platform, private: priv });

/** Superuser helpers for fixtures (never used for the behaviour being tested). */
export const sql = (db: Q, text: string, params: unknown[] = []) => db.query(text, params).then((r) => r.rows);
export async function addUsers(db: Q, ids: string[], profile = true) {
  for (const id of ids) await db.query('insert into auth.users (id) values ($1) on conflict do nothing', [id]);
  if (profile) for (const id of ids) await call(db, id, 'community_profile_save', { p_display_name: 'Fan ' + id.slice(0, 6), p_adult: true });
}
export async function captcha(db: Q, on: boolean) { await db.query(`update community.settings set value = $1::jsonb where key = 'captcha_required'`, [on ? 'true' : 'false']); }
/** Issues a ticket exactly like the Edge Function does (as service_role, with a unique fake Cloudflare token hash). */
export async function ticket(db: Q, user: string, action: 'create' | 'join' | 'report' | 'claim' | 'request' | 'artist', token = randomUUID()) {
  const { createHash } = await import('node:crypto');
  return (await call(db, null, 'community_captcha_issue', { p_user: user, p_action: action, p_token_hash: Buffer.from(createHash('sha256').update(token).digest()) }, { role: 'service_role' })) as string;
}
/** Group fixture inserted as superuser (fast, no rate limits): published, with an owner. */
export async function group(db: Q, owner: string, slug: string, over: Record<string, unknown> = {}) {
  const art = (await db.query(`select id from fandom.artists where slug = 'backstreet-boys'`)).rows[0].id;
  const g = (await db.query(`insert into community.groups (slug, artist_id, name, country, status, membership_mode, created_by)
    values ($1, $2, $3, 'ES', $4, $5, $6) returning id, slug`, [slug, art, 'Group ' + slug, over.status || 'published', over.mode || 'request', owner])).rows[0];
  await db.query(`insert into community.members (group_id, user_id, role) values ($1, $2, 'owner')`, [g.id, owner]);
  return g as { id: string; slug: string };
}
export const refOf = async (db: Q, g: string, u: string) => (await db.query('select ref from community.members where group_id = $1 and user_id = $2', [g, u])).rows[0]?.ref as string;
