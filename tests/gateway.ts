// TEST ONLY. A tiny stand-in for Supabase's REST gateway (PostgREST) on top of a local Postgres, so the browser app can be
// exercised end to end against the real migration: same roles (anon/authenticated), same request.jwt.claims, same functions.
// It does NOT verify JWT signatures — never expose it beyond localhost.
import http from 'node:http';
import pg from 'pg';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres@localhost:5499/wah?host=/tmp', max: 4 });
const PORT = Number(process.env.PORT || 54398);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
function claims(auth?: string) {
  const t = auth?.replace(/^Bearer /, '').split('.')[1];
  try { const c = t ? JSON.parse(Buffer.from(t, 'base64url').toString()) : null; return c?.sub ? c : null; } catch { return null; }
}
http.createServer(async (req, res) => {
  const send = (status: number, body: unknown) => { res.writeHead(status, { ...cors, 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  if (req.method === 'OPTIONS') return send(204, undefined);
  const c = claims(req.headers.authorization);
  if (req.url?.startsWith('/auth/v1/user')) return c ? send(200, { id: c.sub, aud: 'authenticated', role: 'authenticated', email: c.email, is_anonymous: !!c.is_anonymous, app_metadata: {}, user_metadata: {} }) : send(401, { message: 'no session' });
  if (req.url?.startsWith('/auth/v1/logout')) return send(204, undefined);
  const m = req.url?.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
  if (!m || req.method !== 'POST') return send(404, { message: 'not found' });
  let raw = ''; for await (const ch of req) raw += ch;
  const args = raw ? JSON.parse(raw) : {}, keys = Object.keys(args);
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query(`set local role ${c ? 'authenticated' : 'anon'}`);
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(c ? { ...c, role: 'authenticated' } : { role: 'anon' })]);
    const r = await db.query(`select to_jsonb(public.${m[1]}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})) r`,
      keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])));
    await db.query('commit');
    send(200, r.rows[0].r);
  } catch (e) {
    await db.query('rollback').catch(() => {});
    const err = e as { code?: string; message: string };
    send(err.code === '42501' ? 401 : 400, { code: err.code || 'P0001', message: err.message, details: null, hint: null });
  } finally { db.release(); }
}).listen(PORT, '127.0.0.1', () => console.log('gateway on', PORT));
