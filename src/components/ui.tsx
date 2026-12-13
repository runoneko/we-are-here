import { useEffect, useState, type ReactNode } from 'react';
import { go } from '../route';
import { useSaved } from '../favorites';
import { HeartIcon } from './Icons';

/** Full-width editorial page (the globe stays mounted underneath, so going back to Explore is instant). */
export function Page({ kicker, title, lead, actions, children, narrow }: { kicker?: string; title: ReactNode; lead?: ReactNode; actions?: ReactNode; children: ReactNode; narrow?: boolean }) {
  const ref = (el: HTMLElement | null) => { el?.focus({ preventScroll: true }); };
  return <main className="page" tabIndex={-1} ref={ref}>
    <div className={'page-in' + (narrow ? ' narrow' : '')}>
      <header className="page-head">
        {kicker && <p className="kicker">{kicker}</p>}
        <h1>{title}</h1>
        {lead && <p className="page-lead">{lead}</p>}
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      {children}
    </div>
  </main>;
}
export const Skeletons = ({ n = 6 }: { n?: number }) => <div className="cards grid" role="status" aria-label="Loading communities">{Array.from({ length: n }, (_, i) => <div className="card skel" key={i} aria-hidden="true"><span className="logo skel-b" /><span className="card-main"><i className="skel-b w60" /><i className="skel-b w40" /><i className="skel-b w80" /></span></div>)}</div>;
export function ErrorBox({ text, onRetry }: { text: string; onRetry: () => void }) { return <div className="box warn" role="alert"><p>{text}</p><button onClick={onRetry}>Try again</button></div>; }
export function Empty({ title, children }: { title: string; children?: ReactNode }) { return <div className="empty-state"><p className="empty-title">{title}</p>{children}</div>; }
export function Chip({ on, children, onClick, label }: { on: boolean; children: ReactNode; onClick: () => void; label?: string }) { return <button type="button" className={'chip' + (on ? ' on' : '')} aria-pressed={on} onClick={onClick} aria-label={label}>{children}</button>; }

export function Pager({ page, perPage, total, onPage }: { page: number; perPage: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / perPage)); if (pages <= 1) return null;
  return <nav className="pager" aria-label="Pages">
    <button disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
    <span aria-live="polite">Page {page} of {pages}</span>
    <button disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
  </nav>;
}
/** Heart button: saves privately (account when signed in, this device otherwise). */
export function SaveButton({ c, label = true }: { c: { id: string; slug: string; name: string }; label?: boolean }) {
  const { isSaved, toggle } = useSaved(), on = isSaved(c);
  return <button type="button" className={'save' + (on ? ' on' : '')} aria-pressed={on} aria-label={(on ? 'Remove from saved: ' : 'Save: ') + c.name} onClick={(e) => { e.preventDefault(); e.stopPropagation(); void toggle(c); }}><HeartIcon />{label && <span>{on ? 'Saved' : 'Save'}</span>}</button>;
}
export function useDebounced<T>(v: T, ms = 300) { const [d, setD] = useState(v); useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]); return d; }
/** Query string as state: the address bar is the single source of truth, so every filter is shareable and the back button works. */
export function useQuery() {
  const [s, setS] = useState(() => location.search);
  useEffect(() => { const f = () => setS(location.search); addEventListener('popstate', f); return () => removeEventListener('popstate', f); }, []);
  const params = new URLSearchParams(s);
  const set = (patch: Record<string, string | null>, replace = true) => {
    const p = new URLSearchParams(location.search); for (const [k, v] of Object.entries(patch)) { if (v === null || v === '') p.delete(k); else p.set(k, v); }
    if (!('page' in patch)) p.delete('page');
    const q = p.toString(); go(location.pathname + (q ? '?' + q : ''), replace);
  };
  return { params, set };
}
