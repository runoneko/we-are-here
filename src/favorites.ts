// Saved communities. PRIVATE: never shown to anyone else.
//   · signed in  → stored in the account (community.favorites); this device's list is NOT touched and NOT mixed in.
//   · visitors   → stored on this device only (localStorage). After signing in, the person is OFFERED to copy them into the account; nothing is imported without a click.
import { useCallback, useEffect, useState } from 'react';
import { rpc } from './api';
import { useSession } from './auth';
const KEY = 'wah_saved', MAX = 100;
let mem: string[] = [];
const store = (): Storage | null => { try { const s = window.localStorage; s.setItem('wah_p', '1'); s.removeItem('wah_p'); return s; } catch { return null; } };
export function localSaved(): string[] { try { const r = store()?.getItem(KEY); const v = r ? JSON.parse(r) : mem; return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[a-z0-9-]{2,64}$/.test(x)).slice(0, MAX) : []; } catch { return []; } }
function writeLocal(v: string[]) { mem = v; try { store()?.setItem(KEY, JSON.stringify(v)); } catch { /* blocked */ } window.dispatchEvent(new Event('wah:saved')); }
export const clearLocalSaved = () => writeLocal([]);
export function toggleLocal(slug: string, on: boolean) { const cur = localSaved().filter((s) => s !== slug); writeLocal(on ? [slug, ...cur].slice(0, MAX) : cur); }

/** Saved state for a list of communities (ids for the account, slugs for this device). */
export function useSaved() {
  const { userId, guest } = useSession(), account = !!userId && !guest;
  const [ids, setIds] = useState<Set<string>>(new Set()), [slugs, setSlugs] = useState<string[]>(localSaved());
  useEffect(() => { const f = () => setSlugs(localSaved()); window.addEventListener('wah:saved', f); return () => window.removeEventListener('wah:saved', f); }, []);
  useEffect(() => { setIds(new Set()); if (account) rpc<{ id: string }[]>('community_favorites').then((r) => setIds(new Set(r.map((x) => x.id)))).catch(() => {}); }, [userId, account]);
  const isSaved = useCallback((c: { id: string; slug: string }) => (account ? ids.has(c.id) : slugs.includes(c.slug)), [account, ids, slugs]);
  const toggle = useCallback(async (c: { id: string; slug: string }) => {
    const on = !isSaved(c);
    if (!account) { toggleLocal(c.slug, on); return; }
    setIds((s) => { const n = new Set(s); if (on) n.add(c.id); else n.delete(c.id); return n; });          // optimistic
    try { await rpc('community_favorite_set', { p_group: c.id, p_on: on }); } catch { setIds((s) => { const n = new Set(s); if (on) n.delete(c.id); else n.add(c.id); return n; }); }
  }, [account, isSaved]);
  return { isSaved, toggle, account, deviceCount: slugs.length };
}
