// Image upload handler: real PNG/JPEG codecs, a fake Supabase (auth, RPC, storage). Proves what is accepted, what is refused, and that metadata does not survive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { handle, sniff, fit, dimensions, LIMITS, type Codecs } from '../../supabase/functions/community-media/handler.ts';

const codecs: Codecs = {
  decodePng: (b) => { const p = PNG.sync.read(Buffer.from(b)); return { width: p.width, height: p.height, data: new Uint8Array(p.data) }; },
  decodeJpeg: (b) => { const d = jpeg.decode(b, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 64 }); return { width: d.width, height: d.height, data: new Uint8Array(d.data) }; },
  encodePng: (i) => { const p = new PNG({ width: i.width, height: i.height }); p.data = Buffer.from(i.data); return new Uint8Array(PNG.sync.write(p)); },
  encodeJpeg: (i, q) => new Uint8Array(jpeg.encode({ width: i.width, height: i.height, data: Buffer.from(i.data) }, q).data),
};
const png = (w: number, h: number, extra?: Buffer) => { const p = new PNG({ width: w, height: h }); for (let i = 0; i < w * h; i++) { p.data[i * 4] = i % 251; p.data[i * 4 + 1] = 90; p.data[i * 4 + 2] = 200; p.data[i * 4 + 3] = 255; } const b = PNG.sync.write(p); return new Uint8Array(extra ? Buffer.concat([b, extra]) : b); };
const jpg = (w: number, h: number, exif = false) => { const d = Buffer.alloc(w * h * 4, 180); const b = jpeg.encode({ width: w, height: h, data: d }, 80).data; if (!exif) return new Uint8Array(b);
  const pay = Buffer.from('Exif\0\0GPS-LATITUDE-52.5200-SECRET-LOCATION-12345', 'latin1'); const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 0]), pay]); app1.writeUInt16BE(pay.length + 2, 2); return new Uint8Array(Buffer.concat([b.subarray(0, 2), app1, b.subarray(2)])); };

const U = 'a1b2c3d4-0000-4000-8000-000000000001', G = 'a1b2c3d4-0000-4000-8000-0000000000aa';
function world(opts: { guest?: boolean; authorize?: string; commit?: string } = {}) {
  const store = new Map<string, { body: Uint8Array; type: string }>(), calls: string[] = []; let committed = '';
  const fetch = (async (input: any, init: any = {}) => {
    const url = String(input), m = init.method || 'GET'; calls.push(m + ' ' + url.replace('https://x.test', ''));
    if (url.endsWith('/auth/v1/user')) return /Bearer a\.b\.c/.test(init.headers.authorization) ? new Response(JSON.stringify({ id: U, is_anonymous: !!opts.guest })) : new Response('{}', { status: 401 });
    if (url.includes('/rest/v1/rpc/')) {
      const fn = url.split('/rpc/')[1], args = JSON.parse(init.body);
      if (fn === 'community_media_authorize') return opts.authorize ? new Response(JSON.stringify({ message: opts.authorize }), { status: 400 }) : new Response('null');
      if (fn === 'community_media_commit') { if (opts.commit) return new Response(JSON.stringify({ message: opts.commit }), { status: 400 }); committed = args.p_path; return new Response('null'); }
      if (fn === 'community_media_resolve') return args.p_slug === 'public-one' ? new Response(JSON.stringify({ path: committed || `${G}/logo-aaaa.png`, v: 3 })) : new Response('null');
      if (fn === 'community_media_remove') return new Response('null');
      if (fn === 'community_media_trash') return new Response(JSON.stringify(['old/one.png', 'old/two.png']));
      if (fn === 'community_media_trash_done') return new Response('2');
    }
    if (url.includes('/storage/v1/object/community-media/')) {
      const p = decodeURIComponent(url.split('/community-media/')[1]);
      if (m === 'POST') { store.set(p, { body: new Uint8Array(init.body), type: init.headers['content-type'] }); return new Response('{}'); }
      if (m === 'DELETE') return new Response('{}');
      const f = store.get(p); return f ? new Response(f.body, { headers: { 'content-type': f.type } }) : new Response('{}', { status: 404 });
    }
    return new Response('?', { status: 500 });
  }) as unknown as typeof globalThis.fetch;
  const env = { SUPABASE_URL: 'https://x.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service.role.key', ALLOWED_ORIGINS: 'https://wearehe.re,https://we-are-here-sigma.vercel.app' };
  const call = (init: RequestInit & { q?: string }, q = `group=${G}&kind=logo`) => handle(new Request('https://x.test/community-media?' + q, { ...init, headers: { origin: 'https://wearehe.re', authorization: 'Bearer a.b.c', ...(init.headers as any) } }), env, { fetch, codecs, random: () => 'deadbeefdeadbeefdeadbeefdeadbeef' });
  return { call, store, calls, env, fetch, decodeSpy: (c: Codecs) => (r: string, init: RequestInit) => handle(new Request('https://x.test/m?' + r, init), env, { fetch, codecs: c }) };
}
const post = (body: Uint8Array) => ({ method: 'POST', body: body as unknown as BodyInit });

test('pure helpers: magic bytes, header dimensions, area-average resize that never upscales', () => {
  assert.equal(sniff(png(70, 70)), 'png'); assert.equal(sniff(jpg(70, 70)), 'jpeg'); assert.equal(sniff(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(sniff(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), null, 'WebP refused'); assert.equal(sniff(new TextEncoder().encode('GIF89a......')), null);
  assert.deepEqual(dimensions(png(123, 77), 'png'), { w: 123, h: 77 }); assert.deepEqual(dimensions(jpg(200, 90), 'jpeg'), { w: 200, h: 90 });
  const big = { width: 1000, height: 500, data: new Uint8Array(1000 * 500 * 4).fill(255) }; const s = fit(big, 512, 512); assert.deepEqual([s.width, s.height], [512, 256]);
  assert.strictEqual(fit({ width: 10, height: 10, data: new Uint8Array(400) }, 512, 512).width, 10);
});
test('a valid PNG is re-encoded, resized to the limit, stored under a random private path and committed', async () => {
  const w = world(); const r = await w.call(post(png(900, 900))); assert.equal(r.status, 200); const j = await r.json(); assert.deepEqual([j.width, j.height], [512, 512]);
  const path = `${G}/logo-deadbeefdeadbeefdeadbeefdeadbeef.png`; assert.ok(w.store.has(path)); assert.equal(sniff(w.store.get(path)!.body), 'png');
  assert.ok(w.calls.findIndex((c) => c.includes('media_authorize')) < w.calls.findIndex((c) => c.startsWith('POST') && c.includes('/storage/')), 'permission is checked before anything is stored');
  assert.ok(w.calls.findIndex((c) => c.includes('/storage/')) < w.calls.findIndex((c) => c.includes('media_commit')), 'file first, reference second');
});
test('EXIF / GPS / appended data do not survive: the stored JPEG is a fresh encode', async () => {
  const w = world(); const src = jpg(300, 300, true); assert.ok(Buffer.from(src).includes('SECRET-LOCATION'), 'the fixture really carries metadata');
  const r = await w.call(post(src)); assert.equal(r.status, 200); const out = Buffer.from([...w.store.values()][0].body); assert.ok(!out.includes('SECRET-LOCATION') && !out.includes('Exif') && !out.includes('GPS'));
  const p = world(); const pr = await p.call(post(png(100, 100, Buffer.from('TRAILING-SECRET-DATA')))); assert.ok([200, 422].includes(pr.status), 'appended data is either stripped or the file is refused'); for (const f of p.store.values()) assert.ok(!Buffer.from(f.body).includes('TRAILING-SECRET'));
});
test('banner has its own size limit; small images are refused; huge ones are refused from the header, before decoding', async () => {
  const w = world(); const r = await w.call(post(png(2000, 1000)), `group=${G}&kind=banner`); assert.equal(r.status, 200); const j = await r.json(); assert.deepEqual([j.width, j.height], [800, 400]);
  assert.equal((await world().call(post(png(40, 40)))).status, 422);
  let decoded = false; const spy = { ...codecs, decodePng: (b: Uint8Array) => { decoded = true; return codecs.decodePng(b); } };
  const hdr = png(70, 70); new DataView(hdr.buffer).setUint32(16, 20000); new DataView(hdr.buffer).setUint32(20, 20000);
  const w2 = world(); const r2 = await w2.decodeSpy(spy)(`group=${G}&kind=logo`, { method: 'POST', body: hdr as unknown as BodyInit, headers: { authorization: 'Bearer a.b.c' } });
  assert.equal(r2.status, 422); assert.ok(!decoded, 'the decoder never saw the 20000×20000 image');
});
test('refused: SVG, WebP, GIF, disguised files, empty, oversize, corrupt', async () => {
  for (const [name, body] of [['svg', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')], ['html', new TextEncoder().encode('<html><script>1</script></html>')], ['gif', new TextEncoder().encode('GIF89a\x01\x00\x01\x00')], ['text', new TextEncoder().encode('hello hello hello')]] as const) {
    const w = world(); const r = await w.call({ method: 'POST', body: body as unknown as BodyInit, headers: { 'content-type': 'image/png' } }); assert.equal(r.status, 415, name); assert.equal(w.store.size, 0);
  }
  assert.equal((await world().call(post(new Uint8Array(0)))).status, 400);
  assert.equal((await world().call(post(new Uint8Array(LIMITS.bytes + 10)))).status, 413);
  const corrupt = png(100, 100); corrupt.fill(7, 60, 160); const w = world(); const r = await w.call(post(corrupt)); assert.equal(r.status, 422); assert.equal(w.store.size, 0);
});
test('who may write: signed-in accounts only (no guests, no anonymous), origin allow-list, valid ids and kinds', async () => {
  assert.equal((await world().call(post(png(100, 100)), `group=${G}&kind=logo`).then(() => world().call({ method: 'POST', body: png(100, 100) as unknown as BodyInit, headers: { authorization: '' } }))).status, 401);
  assert.equal((await world({ guest: true }).call(post(png(100, 100)))).status, 403);
  assert.equal((await world().call({ method: 'POST', body: png(100, 100) as unknown as BodyInit, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await world().call(post(png(100, 100)), `group=not-a-uuid&kind=logo`)).status, 400); assert.equal((await world().call(post(png(100, 100)), `group=${G}&kind=avatar`)).status, 400);
  assert.equal((await world({ authorize: 'FORBIDDEN' }).call(post(png(100, 100)))).status, 403); assert.equal((await world({ authorize: 'RATE_LIMITED' }).call(post(png(100, 100)))).status, 429);
  const w = world({ authorize: 'FORBIDDEN' }); await w.call(post(png(100, 100))); assert.equal(w.store.size, 0);
});
test('if the database refuses the commit the uploaded file is removed again (no orphans)', async () => {
  const w = world({ commit: 'SUSPENDED' }); const r = await w.call(post(png(100, 100))); assert.equal(r.status, 409); assert.ok(w.calls.some((c) => c.startsWith('DELETE') && c.includes('logo-deadbeef')));
});
test('public read: only what the database resolves; always nosniff, sandbox CSP and a short cache; hidden communities answer exactly like missing ones', async () => {
  const w = world(); await w.call(post(png(100, 100)));
  const ok = await w.call({ method: 'GET', headers: { authorization: '' } }, 'slug=public-one&kind=logo'); assert.equal(ok.status, 200); assert.equal(ok.headers.get('content-type'), 'image/png'); assert.equal(ok.headers.get('x-content-type-options'), 'nosniff'); assert.match(ok.headers.get('content-security-policy')!, /sandbox/); assert.match(ok.headers.get('cache-control')!, /max-age=300/);
  const hidden = await w.call({ method: 'GET' }, 'slug=hidden-one&kind=logo'), missing = await w.call({ method: 'GET' }, 'slug=nope-nope&kind=logo'); assert.equal(hidden.status, 404); assert.deepEqual(await hidden.json(), await missing.json());
  assert.equal((await w.call({ method: 'GET' }, 'slug=../../etc&kind=logo')).status, 404); assert.equal((await w.call({ method: 'GET' }, 'slug=public-one&kind=secret')).status, 404);
});
test('delete and cleanup: delete is for admins (database decides); cleanup needs the service role key', async () => {
  assert.equal((await world().call({ method: 'DELETE' })).status, 200);
  const w = world(); assert.equal((await w.call({ method: 'POST' }, 'gc=1')).status, 403);
  const r = await w.call({ method: 'POST', headers: { authorization: 'Bearer service.role.key' } }, 'gc=1'); assert.equal(r.status, 200); assert.equal((await r.json()).deleted, 2); assert.ok(w.calls.some((c) => c.includes('media_trash_done')));
});
test('not configured → fails closed', async () => { const w = world(); const r = await handle(new Request('https://x.test/m?slug=public-one&kind=logo'), {}, { fetch: globalThis.fetch, codecs }); assert.equal(r.status, 500); void w; });
