// Per-page metadata for the SPA: title, description, canonical, robots. Works for crawlers that run JavaScript (Google, Bing); social-preview
// crawlers (WhatsApp, Telegram, Facebook, X) do NOT run it and still see the default tags of index.html. Prerendering is documented as pending.
import { useEffect } from 'react';
import { CONFIG } from './config';
const ORIGIN = 'https://wearehe.re';
function tag(selector: string, make: () => HTMLElement): HTMLElement { let el = document.head.querySelector<HTMLElement>(selector); if (!el) { el = make(); document.head.appendChild(el); } return el; }
export interface Meta { title?: string; description?: string; path?: string; noindex?: boolean }
/** Private, unlisted, pending, suspended and archived communities, admin pages and My Space are never indexable. */
export function applyMeta(m: Meta) {
  if (typeof document === 'undefined') return;
  if (m.title) document.title = m.title;
  const d = tag('meta[name="description"]', () => Object.assign(document.createElement('meta'), { name: 'description' })); if (m.description) d.setAttribute('content', m.description.slice(0, 200));
  const r = tag('meta[name="robots"]', () => Object.assign(document.createElement('meta'), { name: 'robots' })); r.setAttribute('content', m.noindex ? 'noindex, nofollow' : 'index, follow');
  const c = tag('link[rel="canonical"]', () => Object.assign(document.createElement('link'), { rel: 'canonical' })); c.setAttribute('href', ORIGIN + (m.path ?? location.pathname));
}
export function useMeta(m: Meta) {
  const key = JSON.stringify(m);
  useEffect(() => { applyMeta(m); }, [key]);                // eslint-disable-line react-hooks/exhaustive-deps
}
export const mediaUrl = (slug: string, kind: 'logo' | 'banner', v: number) => `${CONFIG.SUPABASE_URL}/functions/v1/community-media?slug=${encodeURIComponent(slug)}&kind=${kind}&v=${v}`;
