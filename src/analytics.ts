// Umami: cookieless, no personal data. Loaded only when configured.
// Hardening (pass 02): the script is told NOT to track automatically and to ignore query strings and fragments, and we send page
// views ourselves with community slugs and ids replaced by placeholders. So invitation tokens, auth codes, unlisted community slugs
// and admin ids can never reach the analytics provider, even if one of them were in the address bar.
import { CONFIG } from './config';
type Umami = { track: (arg?: string | ((p: Record<string, unknown>) => Record<string, unknown>), data?: Record<string, string | number>) => void };
export function initAnalytics() {
  if (!CONFIG.UMAMI_SRC || !CONFIG.UMAMI_WEBSITE_ID || document.querySelector('script[data-website-id]')) return;
  const s = document.createElement('script');
  s.defer = true; s.src = CONFIG.UMAMI_SRC; s.dataset.websiteId = CONFIG.UMAMI_WEBSITE_ID;
  s.dataset.doNotTrack = 'true'; s.dataset.autoTrack = 'false'; s.dataset.excludeSearch = 'true'; s.dataset.excludeHash = 'true';
  s.onload = () => { const q = queued; queued = []; q.forEach(pageview); };
  document.head.appendChild(s);
}
let queued: string[] = [];
const u = () => (window as unknown as { umami?: Umami }).umami;
/** The path that is safe to send: private identifiers become placeholders. */
export const anonymisePath = (p: string) => p.split(/[?#]/)[0]
  .replace(/^\/communit(?:y|ies)\/[^/]+/, '/communities/:slug').replace(/^\/admin\/community\/[^/]+/, '/admin/community/:id');
export function pageview(path: string) {
  if (!u()) { if (CONFIG.UMAMI_SRC && queued.length < 5) queued.push(path); return; }   // the script is still loading: send once it is there
  try { u()?.track((p) => ({ ...p, url: anonymisePath(path), title: 'We Are Here' })); } catch { /* analytics must never break the app */ }
}
export function track(name: string, data?: Record<string, string | number>) {
  try { u()?.track(name, data); } catch { /* analytics must never break the app */ }
}
