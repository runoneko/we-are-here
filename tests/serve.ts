// TEST ONLY. Serves dist/ exactly like Vercel would: the headers and the single-page rewrite come from vercel.json, so the e2e runs
// under the REAL Content-Security-Policy. The only addition is the local gateway origin in connect-src (production uses *.supabase.co).
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
const cfg = JSON.parse(readFileSync('vercel.json', 'utf8'));
const PORT = Number(process.env.PORT || 4300), GATEWAY = process.env.GATEWAY_ORIGIN || 'http://127.0.0.1:54398';
const headers: Record<string, string> = {};
for (const h of cfg.headers[0].headers) headers[h.key] = h.key === 'Content-Security-Policy' ? String(h.value).replace('connect-src ', `connect-src ${GATEWAY} `) : h.value;
if (process.env.NO_CSP_PATCH) delete headers['Strict-Transport-Security'];
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
http.createServer((req, res) => {
  const path = decodeURIComponent((req.url || '/').split(/[?#]/)[0]);
  let file = join('dist', path);
  if (!existsSync(file) || statSync(file).isDirectory()) file = join('dist', 'index.html');   // the rewrite: every other path is the app
  delete headers['Strict-Transport-Security'];                                                  // plain http on localhost
  res.writeHead(200, { ...headers, 'content-type': types[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(PORT, '127.0.0.1', () => console.log('static on', PORT));
