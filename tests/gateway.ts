// TEST ONLY. A tiny stand-in for Supabase's REST gateway (PostgREST) on top of a local Postgres, so the browser app can be
// exercised end to end against the real migration: same roles (anon/authenticated), same request.jwt.claims, same functions.
// It does NOT verify JWT signatures — never expose it beyond localhost.
import http from 'node:http';
import pg from 'pg';
import { handle } from '../supabase/functions/turnstile/handler.ts';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres@localhost:5499/wah?host=/tmp', max: 4 });
const PORT = Number(process.env.PORT || 54398);
const SELF = `http://127.0.0.1:${PORT}`, SERVICE_KEY = 'test-service-role-key-not-secret';
const siteverifyCalls: string[] = [];
// SIMULATED Cloudflare: tokens that start with "PASS" are accepted (once per token is enforced by OUR database, not here), everything else fails.
const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith('https://challenges.cloudflare.com/')) {
    const b = JSON.parse(String(init?.body)); siteverifyCalls.push(b.response);
    const ok = String(b.response).startsWith('PASS');
    return new Response(JSON.stringify(ok ? { success: true, action: lastAction, hostname: '127.0.0.1' } : { success: false, 'error-codes': ['invalid-input-response'] }), { status: 200 });
  }
  return fetch(url, init);
};
let lastAction = '';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-max-age': '600' };
function claims(auth?: string) {
  const t = auth?.replace(/^Bearer /, '').split('.')[1];
  try { const c = t ? JSON.parse(Buffer.from(t, 'base64url').toString()) : null; return c?.sub ? c : null; } catch { return null; }
}
http.createServer(async (req, res) => {
  const send = (status: number, body: unknown) => { res.writeHead(status, { ...cors, 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  if (req.method === 'OPTIONS') return send(204, undefined);
  const c = claims(req.headers.authorization);
  const bearer = req.headers.authorization?.replace(/^Bearer /, '');
  if (req.url === '/__test/siteverify') return send(200, siteverifyCalls);
  if (req.url?.startsWith('/functions/v1/turnstile')) {      // the REAL handler code, with simulated Cloudflare; Supabase Auth is this gateway
    const body = req.method === 'POST' ? await new Promise<string>((r) => { let x = ''; req.on('data', (d) => (x += d)); req.on('end', () => r(x)); }) : undefined;
    try { lastAction = JSON.parse(body || '{}').action; } catch { /* handler rejects it */ }
    const r = await handle(new Request(SELF + req.url, { method: req.method, headers: req.headers as Record<string, string>, body }),
      { TURNSTILE_SECRET_KEY: 'dummy-secret', SUPABASE_URL: SELF, SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || 'http://127.0.0.1:4300' }, { fetch: fakeFetch });
    const h: Record<string, string> = { ...cors }; r.headers.forEach((v, k) => (h[k] = v));
    res.writeHead(r.status, h); return res.end(await r.text());
  }
  if (req.url?.startsWith('/auth/v1/user')) return c ? send(200, { id: c.sub, aud: 'authenticated', role: 'authenticated', email: c.email, is_anonymous: !!c.is_anonymous, app_metadata: {}, user_metadata: {} }) : send(401, { message: 'no session' });
  if (req.url?.startsWith('/auth/v1/logout')) return send(204, undefined);
  const m = req.url?.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/); const service = bearer === SERVICE_KEY;
  if (!m || req.method !== 'POST') return send(404, { message: 'not found' });
  let raw = ''; for await (const ch of req) raw += ch;
  const args = raw ? JSON.parse(raw) : {}, keys = Object.keys(args);
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query(`set local role ${service ? 'service_role' : c ? 'authenticated' : 'anon'}`);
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
