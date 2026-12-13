import { useEffect, useState } from 'react';
// Routes:  /  ·  /:artist  ·  /:artist/:country  ·  /communities  ·  /communities/:slug (/community/:slug redirects here)  ·  /artists/:slug  ·  /countries/:country  ·  /meetups  ·  /new  ·  /my-communities  ·  /profile  ·  /settings
//          /admin/community/:id  ·  /admin/review
// Artist slugs come from the database; these first segments are reserved for the app (the database refuses them as slugs too).
export const RESERVED = new Set(['community', 'communities', 'my-communities', 'profile', 'settings', 'admin', 'new', 'register', 'search', 'about', 'privacy',
  'terms', 'my-space', 'meetups', 'api', 'auth', 'login', 'logout', 'signin', 'signup', 'help', 'support', 'assets', 'static', 'www', 'app', 'artists', 'artist', 'country', 'countries']);
export type Route =
  | { name: 'globe'; artist: string | null; country: string | null }
  | { name: 'community'; slug: string; legacy?: boolean } | { name: 'communities' } | { name: 'artist'; slug: string } | { name: 'country'; code: string } | { name: 'meetups' } | { name: 'new' } | { name: 'mine' } | { name: 'space' } | { name: 'profile' }
  | { name: 'admin'; id: string } | { name: 'review' } | { name: 'legal'; page: 'privacy' | 'terms' } | { name: 'missing' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export function parse(path: string): Route {
  const p = path.replace(/\/+$/, '').split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return ''; } });
  if (!p.length) return { name: 'globe', artist: null, country: null };
  if (p[0] === 'community' && p.length === 2 && SLUG.test(p[1])) return { name: 'community', slug: p[1], legacy: true };      // old address: App replaces it with /communities/:slug
  if (p[0] === 'communities' && p.length === 1) return { name: 'communities' };
  if (p[0] === 'communities' && p.length === 2 && SLUG.test(p[1])) return { name: 'community', slug: p[1] };
  if (p[0] === 'artists' && p.length === 2 && SLUG.test(p[1])) return { name: 'artist', slug: p[1] };
  if (p[0] === 'countries' && p.length === 2 && SLUG.test(p[1])) return { name: 'country', code: p[1] };
  if (p[0] === 'meetups' && p.length === 1) return { name: 'meetups' };
  if (p[0] === 'new' && p.length === 1) return { name: 'new' };
  if (p[0] === 'my-communities' && p.length === 1) return { name: 'mine' };
  if (p[0] === 'my-space' && p.length === 1) return { name: 'space' };
  if ((p[0] === 'profile' || p[0] === 'settings') && p.length === 1) return { name: 'profile' };
  if (p[0] === 'admin' && p[1] === 'community' && UUID.test(p[2] || '') && p.length === 3) return { name: 'admin', id: p[2] };
  if (p[0] === 'admin' && p[1] === 'review' && p.length === 2) return { name: 'review' };
  if ((p[0] === 'privacy' || p[0] === 'terms') && p.length === 1) return { name: 'legal', page: p[0] };
  if (!RESERVED.has(p[0]) && SLUG.test(p[0]) && p.length <= 2 && (p.length === 1 || SLUG.test(p[1]))) return { name: 'globe', artist: p[0], country: p[1] || null };
  return { name: 'missing' };
}
export function go(to: string, replace = false) {
  if (to === location.pathname + location.search) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', to);
  dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo?.(0, 0);
}
export function useLocation() {
  const [loc, setLoc] = useState(() => location.pathname + location.search);
  useEffect(() => { const on = () => setLoc(location.pathname + location.search); addEventListener('popstate', on); return () => removeEventListener('popstate', on); }, []);
  return loc;
}
/** Intercepts same-site link clicks so the globe stays mounted. */
export function onLinkClick(e: React.MouseEvent) {
  const a = (e.target as HTMLElement).closest('a');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank' || a.hasAttribute('download')) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return;
  e.preventDefault(); go(url.pathname + url.search);
}
