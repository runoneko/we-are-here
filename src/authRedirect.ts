// Where Supabase Auth sends the person back after Google or an email link.
// The address is built from the page the person signed in from, then checked against the origins this app is deployed on. Supabase itself
// ALSO checks it against its "Redirect URLs" list and, when the address is not listed, silently replaces it with the project's Site URL (which for a
// shared project can be localhost or another ONEKO app): that is the failure this module makes visible instead of letting the person land on the wrong host.
export const PRODUCTION_ORIGINS = ['https://wearehe.re', 'https://www.wearehe.re', 'https://we-are-here-sigma.vercel.app', 'https://we-are-here-oneko.vercel.app'] as const;
export class AuthOriginError extends Error {
  constructor(public origin: string) { super('Sign-in is not enabled on this address. Open We Are Here at https://wearehe.re.'); this.name = 'AuthOriginError'; }
}
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
/** https origins only (plus the two production ones). Loopback is allowed ONLY when `dev` is true (vite dev server or a test build). */
export function allowedOrigins(extra: string | undefined, dev: boolean): string[] {
  const list: string[] = [...PRODUCTION_ORIGINS];
  for (const raw of (extra ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    try { const u = new URL(raw); if (u.protocol === 'https:' && u.origin === raw.replace(/\/$/, '')) list.push(u.origin); } catch { /* ignore a malformed entry */ }
  }
  return dev ? [...list, 'LOOPBACK'] : list;
}
/** Keep the route the person was on (path only: no query, no fragment, so no invitation or code can ride along). */
export function safePath(pathname: string): string {
  return /^\/(?!\/)[^\\\s?#]*$/.test(pathname) && !pathname.includes('..') ? pathname : '/';
}
export function authReturnUrl(loc: { origin: string; pathname: string }, extra: string | undefined, dev: boolean): string {
  const ok = allowedOrigins(extra, dev), origin = loc.origin;
  const allowed = ok.includes(origin) || (ok.includes('LOOPBACK') && LOOPBACK.test(origin));
  if (!allowed) throw new AuthOriginError(origin);
  return origin + safePath(loc.pathname);
}
