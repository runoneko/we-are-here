// Runs BEFORE analytics, the Supabase client and React. Its one job: secrets that arrive in the address bar never stay there.
//   · invitation tokens   (#invite=…  — or the older ?invite=… form)  → kept in this browser only, short lived, for that community
//   · auth callbacks      (?code=… for the PKCE sign-in, plus error parameters and any #access_token fragment)
// After this runs the URL contains neither, so they cannot reach Umami, the browser history, a screenshot, a shared link or a Referer.
export const authCallback: { code: string | null; error: boolean } = { code: null, error: false };
const INVITE_KEY = 'wah_invite', INVITE_TTL_MS = 60 * 60 * 1000;
const TOKEN = /^[0-9a-f]{48}$/;
const AUTH_QUERY = ['code', 'error', 'error_code', 'error_description'];
const AUTH_HASH = ['access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type', 'type', 'provider_token', 'provider_refresh_token', 'error', 'error_code', 'error_description'];

const store = (): Storage | null => { try { const s = window.localStorage; s.setItem('wah_probe', '1'); s.removeItem('wah_probe'); return s; } catch { return null; } };
let memoryInvite: { slug: string; token: string; at: number } | null = null;   // fallback when storage is blocked (private mode)

export function saveInvite(slug: string, token: string) {
  if (!TOKEN.test(token)) return;
  const v = { slug, token, at: Date.now() };
  try { store()?.setItem(INVITE_KEY, JSON.stringify(v)); } catch { /* storage full or blocked */ }
  memoryInvite = v;
  try { window.dispatchEvent(new Event('wah:invite')); } catch { /* ignore */ }
}
export function loadInvite(slug: string): string | null {
  let v: { slug?: string; token?: string; at?: number } | null = memoryInvite;
  try { const raw = store()?.getItem(INVITE_KEY); if (raw) v = JSON.parse(raw); } catch { /* ignore */ }
  if (!v || v.slug !== slug || typeof v.token !== 'string' || !TOKEN.test(v.token) || typeof v.at !== 'number' || Date.now() - v.at > INVITE_TTL_MS) return null;
  return v.token;
}
export function clearInvite() { memoryInvite = null; try { store()?.removeItem(INVITE_KEY); } catch { /* ignore */ } }

export function scrubUrl() {
  try {
    const url = new URL(location.href), hash = new URLSearchParams(url.hash.replace(/^#/, '')); let changed = false;
    const community = location.pathname.match(/^\/communit(?:y|ies)\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/);
    const invite = hash.get('invite') ?? url.searchParams.get('invite');
    if (invite !== null) {
      if (community) saveInvite(community[1], invite);
      hash.delete('invite'); url.searchParams.delete('invite'); changed = true;
    }
    const code = url.searchParams.get('code');
    if (code) authCallback.code = code;
    if (AUTH_QUERY.some((k) => url.searchParams.has(k))) { authCallback.error ||= url.searchParams.has('error') || url.searchParams.has('error_code'); AUTH_QUERY.forEach((k) => url.searchParams.delete(k)); changed = true; }
    if (AUTH_HASH.some((k) => hash.has(k))) { authCallback.error ||= hash.has('error') || hash.has('error_code'); AUTH_HASH.forEach((k) => hash.delete(k)); changed = true; }
    if (changed) {
      const h = hash.toString();
      history.replaceState(history.state, '', url.pathname + (url.searchParams.toString() ? '?' + url.searchParams : '') + (h ? '#' + h : ''));
    }
  } catch { /* a malformed URL must never stop the app from starting */ }
}
// Pasting an invitation link while the app is already open only changes the fragment (no reload): handle that too.
if (typeof window !== 'undefined') window.addEventListener('hashchange', scrubUrl);
