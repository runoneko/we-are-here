// Turnstile verification endpoint. Pure request handler: no Deno or Node APIs, so it runs in Supabase Edge Functions and under the tests.
//
// Flow:  browser (widget token + signed-in session)  →  this function  →  Cloudflare siteverify  →  database issues a one-time TICKET
//        browser spends the ticket in the RPC (community_create / community_join / community_report) and the RPC checks it again.
// The RPCs refuse every request without a valid ticket, so calling Supabase directly cannot skip Turnstile.
//
// Secrets (never sent to the browser):  TURNSTILE_SECRET_KEY, SUPABASE_SERVICE_ROLE_KEY.
export interface Env {
  TURNSTILE_SECRET_KEY?: string; SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string; SUPABASE_SERVICE_ROLE_KEY?: string;
  /** Comma separated origins allowed to call this function, e.g. "https://wearehe.re,https://we-are-here-git-pass02.vercel.app" */
  ALLOWED_ORIGINS?: string;
  /** Optional, comma separated. When set, Cloudflare must report one of these hostnames (production: the site's domain). */
  TURNSTILE_ALLOWED_HOSTNAMES?: string;
}
export interface Deps { fetch: typeof fetch; timeoutMs?: number }
const ACTIONS = new Set(['create', 'join', 'report', 'claim', 'request', 'artist']);
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const list = (v?: string) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
async function sha256Hex(text: string) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}
function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const h: Record<string, string> = { vary: 'Origin', 'cache-control': 'no-store' };
  if (origin && list(env.ALLOWED_ORIGINS).includes(origin)) {
    h['access-control-allow-origin'] = origin;
    h['access-control-allow-headers'] = 'authorization, content-type, apikey, x-client-info';
    h['access-control-allow-methods'] = 'POST, OPTIONS';
    h['access-control-max-age'] = '600';
  }
  return h;
}
const json = (status: number, body: unknown, headers: Record<string, string>) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'content-type': 'application/json' } });

async function withTimeout(f: typeof fetch, url: string, init: RequestInit, ms: number) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { return await f(url, { ...init, signal: c.signal }); } finally { clearTimeout(t); }
}

export async function handle(req: Request, env: Env, deps: Deps): Promise<Response> {
  const h = corsHeaders(req, env), ms = deps.timeoutMs ?? 5000;
  if (req.method === 'OPTIONS') return new Response(null, { status: h['access-control-allow-origin'] ? 204 : 403, headers: h });
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' }, h);
  const origin = req.headers.get('origin');
  if (origin && !list(env.ALLOWED_ORIGINS).includes(origin)) return json(403, { error: 'ORIGIN_NOT_ALLOWED' }, h);
  const { TURNSTILE_SECRET_KEY: secret, SUPABASE_URL: base, SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: service } = env;
  if (!secret || !base || !anon || !service) return json(500, { error: 'NOT_CONFIGURED' }, h);        // fail closed, say nothing about which one

  // 1. who is asking? A real (non-guest) signed-in user, verified by Supabase Auth.
  const bearer = (req.headers.get('authorization') || '').match(/^Bearer\s+([\w-]+\.[\w-]+\.[\w-]*)$/)?.[1];
  if (!bearer) return json(401, { error: 'UNAUTHENTICATED' }, h);
  let user: { id?: string; is_anonymous?: boolean };
  try {
    const r = await withTimeout(deps.fetch, base.replace(/\/$/, '') + '/auth/v1/user', { headers: { authorization: 'Bearer ' + bearer, apikey: anon } }, ms);
    if (!r.ok) return json(401, { error: 'UNAUTHENTICATED' }, h);
    user = await r.json();
  } catch { return json(503, { error: 'AUTH_UNAVAILABLE' }, h); }
  if (!user.id || !/^[0-9a-f-]{36}$/.test(user.id)) return json(401, { error: 'UNAUTHENTICATED' }, h);
  if (user.is_anonymous) return json(403, { error: 'ACCOUNT_REQUIRED' }, h);

  // 2. what is being asked?
  const raw = await req.text();
  if (raw.length > 4096) return json(413, { error: 'TOO_LARGE' }, h);
  let body: { token?: unknown; action?: unknown };
  try { body = JSON.parse(raw); } catch { return json(400, { error: 'INVALID_INPUT' }, h); }
  const { token, action } = body;
  if (typeof token !== 'string' || token.length < 10 || token.length > 2048 || typeof action !== 'string' || !ACTIONS.has(action)) return json(400, { error: 'INVALID_INPUT' }, h);

  // 3. Cloudflare decides whether the token is real. The secret only ever travels from here to Cloudflare.
  let verdict: { success?: boolean; action?: string; hostname?: string };
  try {
    const r = await withTimeout(deps.fetch, SITEVERIFY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret, response: token }) }, ms);
    if (!r.ok) return json(503, { error: 'CAPTCHA_UNAVAILABLE' }, h);
    verdict = await r.json();
  } catch { return json(503, { error: 'CAPTCHA_UNAVAILABLE' }, h); }                       // Cloudflare unreachable → fail closed
  if (!verdict.success) return json(403, { error: 'CAPTCHA_FAILED' }, h);
  if (verdict.action && verdict.action !== action) return json(403, { error: 'CAPTCHA_FAILED' }, h);   // a token minted for another action
  const hosts = list(env.TURNSTILE_ALLOWED_HOSTNAMES);
  if (hosts.length && !hosts.includes(verdict.hostname || '')) return json(403, { error: 'CAPTCHA_FAILED' }, h);

  // 4. the database issues the ticket and remembers the token hash, so even a token Cloudflare would accept twice is exchanged once.
  try {
    const r = await withTimeout(deps.fetch, base.replace(/\/$/, '') + '/rest/v1/rpc/community_captcha_issue', {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: service, authorization: 'Bearer ' + service },
      body: JSON.stringify({ p_user: user.id, p_action: action, p_token_hash: '\\x' + (await sha256Hex(token)) }),
    }, ms);
    if (!r.ok) {
      const msg = String((await r.json().catch(() => ({}))).message || '');
      if (/RATE_LIMITED/.test(msg)) return json(429, { error: 'RATE_LIMITED' }, h);
      if (/CAPTCHA_INVALID/.test(msg)) return json(403, { error: 'CAPTCHA_FAILED' }, h);
      return json(502, { error: 'TICKET_FAILED' }, h);
    }
    const ticket = await r.json();
    if (typeof ticket !== 'string' || !/^[0-9a-f]{48}$/.test(ticket)) return json(502, { error: 'TICKET_FAILED' }, h);
    return json(200, { ticket, expiresIn: 300 }, h);
  } catch { return json(503, { error: 'TICKET_UNAVAILABLE' }, h); }
}
