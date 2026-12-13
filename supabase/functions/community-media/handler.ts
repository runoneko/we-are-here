// Community images (logo, banner). Pure request handler: no Deno/Node APIs, image codecs are injected, so it runs in Supabase Edge Functions and under the tests.
//
//   POST   ?group=<uuid>&kind=logo|banner   body = raw PNG or JPEG, ≤ 2 MB   → validated, DECODED, resized and RE-ENCODED (EXIF/GPS/ICC/trailing data are gone), stored under a random path
//   DELETE ?group=<uuid>&kind=logo|banner                                    → clears the image (the file is queued for deletion)
//   GET    ?slug=<slug>&kind=logo|banner                                     → serves the image ONLY if the community is published and public (404 otherwise: same answer for "none" and "hidden")
//   POST   ?gc=1  (service role bearer)                                      → deletes queued and orphaned files from Storage (also callable from a schedule)
//
// Rules: users are authenticated by Supabase Auth (guests refused); permission, rate limits and path format are enforced by the database functions
// community_media_* (service-role only). SVG, WebP, GIF and everything else are refused. The bucket "community-media" is PRIVATE and has no policies for anon/authenticated:
// the only way to read a file is through this function. Secrets: SUPABASE_SERVICE_ROLE_KEY (injected by Supabase), never sent to the browser.
export interface Env { SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string; SUPABASE_SERVICE_ROLE_KEY?: string; ALLOWED_ORIGINS?: string }
export interface Image { width: number; height: number; data: Uint8Array }          // RGBA
export interface Codecs {
  decodePng(b: Uint8Array): Image; decodeJpeg(b: Uint8Array): Image;
  encodePng(i: Image): Uint8Array; encodeJpeg(i: Image, quality: number): Uint8Array;
}
export interface Deps { fetch: typeof fetch; codecs: Codecs; timeoutMs?: number; random?: () => string }
export const LIMITS = { bytes: 2 * 1024 * 1024, side: 4096, pixels: 12_000_000, logo: { w: 512, h: 512 }, banner: { w: 1600, h: 400 } };
const BUCKET = 'community-media';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const list = (v?: string) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

function cors(req: Request, env: Env) {
  const origin = req.headers.get('origin') || '';
  const h: Record<string, string> = { vary: 'Origin', 'x-content-type-options': 'nosniff' };
  if (origin && list(env.ALLOWED_ORIGINS).includes(origin)) {
    h['access-control-allow-origin'] = origin; h['access-control-allow-headers'] = 'authorization, content-type, apikey, x-client-info';
    h['access-control-allow-methods'] = 'GET, POST, DELETE, OPTIONS'; h['access-control-max-age'] = '600';
  }
  return h;
}
const json = (status: number, body: unknown, h: Record<string, string>) => new Response(JSON.stringify(body), { status, headers: { ...h, 'content-type': 'application/json', 'cache-control': 'no-store' } });
async function timed(f: typeof fetch, url: string, init: RequestInit, ms: number) { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); try { return await f(url, { ...init, signal: c.signal }); } finally { clearTimeout(t); } }

export type Sniff = 'png' | 'jpeg' | null;
export function sniff(b: Uint8Array): Sniff {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'png';
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  return null;
}
/** Box/bilinear-ish downscale (area average). Never upscales. */
export function fit(img: Image, maxW: number, maxH: number): Image {
  const s = Math.min(1, maxW / img.width, maxH / img.height); if (s === 1) return img;
  const w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s)), out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * img.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * img.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w)); let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const i = (yy * img.width + xx) * 4, al = img.data[i + 3]; r += img.data[i] * al; g += img.data[i + 1] * al; b += img.data[i + 2] * al; a += al; n++; }
      const o = (y * w + x) * 4; out[o + 3] = Math.round(a / n); if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); }
    }
  }
  return { width: w, height: h, data: out };
}
/** Reads only the header to refuse huge images BEFORE decoding them (decompression bombs). */
export function dimensions(b: Uint8Array, kind: 'png' | 'jpeg'): { w: number; h: number } | null {
  if (kind === 'png') { if (b.length < 24) return null; const v = new DataView(b.buffer, b.byteOffset, b.byteLength); return { w: v.getUint32(16), h: v.getUint32(20) }; }
  let i = 2; const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
    const len = v.getUint16(i + 2);
    if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: v.getUint16(i + 7), h: v.getUint16(i + 5) };
    i += 2 + len;
  }
  return null;
}
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');

export async function handle(req: Request, env: Env, deps: Deps): Promise<Response> {
  const h = cors(req, env), ms = deps.timeoutMs ?? 8000, url = new URL(req.url);
  if (req.method === 'OPTIONS') return new Response(null, { status: h['access-control-allow-origin'] ? 204 : 403, headers: h });
  const { SUPABASE_URL: base0, SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: service } = env;
  if (!base0 || !anon || !service) return json(500, { error: 'NOT_CONFIGURED' }, h);
  const base = base0.replace(/\/$/, ''), svc = { apikey: service, authorization: 'Bearer ' + service, 'content-type': 'application/json' };
  const rpc = async (fn: string, args: unknown) => timed(deps.fetch, `${base}/rest/v1/rpc/${fn}`, { method: 'POST', headers: svc, body: JSON.stringify(args) }, ms);
  const kind = url.searchParams.get('kind') || '';

  // ── public read ─────────────────────────────────────────────────────────────────────────────────────
  if (req.method === 'GET') {
    const slug = url.searchParams.get('slug') || '';
    if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(slug) || (kind !== 'logo' && kind !== 'banner')) return json(404, { error: 'NOT_FOUND' }, h);
    try {
      const r = await rpc('community_media_resolve', { p_slug: slug, p_kind: kind }); if (!r.ok) return json(502, { error: 'UPSTREAM' }, h);
      const m = await r.json(); if (!m || typeof m.path !== 'string') return json(404, { error: 'NOT_FOUND' }, h);
      const f = await timed(deps.fetch, `${base}/storage/v1/object/${BUCKET}/${m.path.split('/').map(encodeURIComponent).join('/')}`, { headers: { apikey: service, authorization: 'Bearer ' + service } }, ms);
      if (!f.ok) return json(404, { error: 'NOT_FOUND' }, h);
      const type = m.path.endsWith('.png') ? 'image/png' : 'image/jpeg';
      return new Response(f.body, { status: 200, headers: { ...h, 'content-type': type, 'content-disposition': 'inline', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'public, max-age=300, stale-while-revalidate=3600', 'cross-origin-resource-policy': 'cross-origin', etag: `"${m.v}-${m.path.slice(-12)}"` } });
    } catch { return json(503, { error: 'UNAVAILABLE' }, h); }
  }
  if (req.method !== 'POST' && req.method !== 'DELETE') return json(405, { error: 'METHOD_NOT_ALLOWED' }, h);
  const origin = req.headers.get('origin'); if (origin && !list(env.ALLOWED_ORIGINS).includes(origin)) return json(403, { error: 'ORIGIN_NOT_ALLOWED' }, h);
  const bearer = (req.headers.get('authorization') || '').match(/^Bearer\s+([\w-]+\.[\w-]+\.[\w-]*)$/)?.[1];

  // ── housekeeping: only with the service role key ────────────────────────────────────────────────────
  if (url.searchParams.get('gc') === '1') {
    if (!bearer || bearer !== service) return json(403, { error: 'FORBIDDEN' }, h);
    try {
      const t = await rpc('community_media_trash', { p_limit: 100 }); const paths: string[] = t.ok ? await t.json() : []; const done: string[] = [];
      for (const p of paths) { const d = await timed(deps.fetch, `${base}/storage/v1/object/${BUCKET}/${p.split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE', headers: svc }, ms); if (d.ok || d.status === 404) done.push(p); }
      if (done.length) await rpc('community_media_trash_done', { p_paths: done });
      return json(200, { deleted: done.length }, h);
    } catch { return json(503, { error: 'UNAVAILABLE' }, h); }
  }

  // ── writes: a real signed-in account ────────────────────────────────────────────────────────────────
  if (!bearer) return json(401, { error: 'UNAUTHENTICATED' }, h);
  let user: { id?: string; is_anonymous?: boolean };
  try { const r = await timed(deps.fetch, base + '/auth/v1/user', { headers: { authorization: 'Bearer ' + bearer, apikey: anon } }, ms); if (!r.ok) return json(401, { error: 'UNAUTHENTICATED' }, h); user = await r.json(); } catch { return json(503, { error: 'AUTH_UNAVAILABLE' }, h); }
  if (!user.id || !UUID.test(user.id)) return json(401, { error: 'UNAUTHENTICATED' }, h);
  if (user.is_anonymous) return json(403, { error: 'ACCOUNT_REQUIRED' }, h);
  const group = url.searchParams.get('group') || '';
  if (!UUID.test(group) || (kind !== 'logo' && kind !== 'banner')) return json(400, { error: 'INVALID_INPUT' }, h);
  const fail = async (r: Response) => { const m = String((await r.json().catch(() => ({}))).message || ''); const c = /FORBIDDEN|RATE_LIMITED|SUSPENDED|NOT_FOUND|INVALID_INPUT|LISTED_ONLY/.exec(m)?.[0]; return json(c === 'RATE_LIMITED' ? 429 : c === 'FORBIDDEN' ? 403 : c === 'NOT_FOUND' ? 404 : c ? 409 : 502, { error: c || 'UPSTREAM' }, h); };

  try {
    if (req.method === 'DELETE') { const r = await rpc('community_media_remove', { p_user: user.id, p_group: group, p_kind: kind }); return r.ok ? json(200, { ok: true }, h) : await fail(r); }

    const a = await rpc('community_media_authorize', { p_user: user.id, p_group: group, p_kind: kind }); if (!a.ok) return await fail(a);   // permission + rate limit BEFORE reading the body
    const declared = Number(req.headers.get('content-length') || 0); if (declared > LIMITS.bytes) return json(413, { error: 'TOO_LARGE' }, h);
    const bytes = new Uint8Array(await req.arrayBuffer()); if (bytes.length === 0) return json(400, { error: 'INVALID_INPUT' }, h); if (bytes.length > LIMITS.bytes) return json(413, { error: 'TOO_LARGE' }, h);
    const type = sniff(bytes); if (!type) return json(415, { error: 'UNSUPPORTED_TYPE' }, h);                      // magic bytes decide, never the declared content-type or the file name (SVG, WebP, GIF… are refused)
    const dim = dimensions(bytes, type); if (!dim || dim.w < 1 || dim.h < 1 || dim.w > LIMITS.side || dim.h > LIMITS.side || dim.w * dim.h > LIMITS.pixels) return json(422, { error: 'IMAGE_TOO_LARGE' }, h);
    if (dim.w < 64 || dim.h < 64) return json(422, { error: 'IMAGE_TOO_SMALL' }, h);
    let img: Image; try { img = type === 'png' ? deps.codecs.decodePng(bytes) : deps.codecs.decodeJpeg(bytes); } catch { return json(422, { error: 'INVALID_IMAGE' }, h); }
    const lim = LIMITS[kind]; img = fit(img, lim.w, lim.h);
    const out = type === 'png' ? deps.codecs.encodePng(img) : deps.codecs.encodeJpeg(img, 85);
    const path = `${group}/${kind}-${(deps.random ?? (() => hex(16)))()}.${type === 'png' ? 'png' : 'jpg'}`;
    const up = await timed(deps.fetch, `${base}/storage/v1/object/${BUCKET}/${path}`, { method: 'POST', headers: { apikey: service, authorization: 'Bearer ' + service, 'content-type': type === 'png' ? 'image/png' : 'image/jpeg', 'x-upsert': 'false' }, body: out as unknown as BodyInit }, ms * 2);
    if (!up.ok) return json(502, { error: 'STORAGE_FAILED' }, h);
    const c = await rpc('community_media_commit', { p_user: user.id, p_group: group, p_kind: kind, p_path: path });
    if (!c.ok) { await timed(deps.fetch, `${base}/storage/v1/object/${BUCKET}/${path}`, { method: 'DELETE', headers: svc }, ms).catch(() => {}); return await fail(c); }   // never leave an unreferenced file behind
    return json(200, { ok: true, width: img.width, height: img.height, bytes: out.length }, h);
  } catch { return json(503, { error: 'UNAVAILABLE' }, h); }
}
