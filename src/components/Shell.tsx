import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackIcon, CloseIcon, CommunitiesIcon, ExploreIcon, InfoIcon, MeetupsIcon, MySpaceIcon, SearchIcon } from './Icons';
import { Mark, Wordmark } from './Brand';
import { searchCountries, flag } from '../countries';
import { go, type Route } from '../route';
import { useSession } from '../auth';
import { ThemePicker } from './ThemePicker';

const AREAS = [
  { key: 'explore', label: 'Explore', href: '/', Icon: ExploreIcon, on: (r: Route) => r.name === 'globe' },
  { key: 'communities', label: 'Communities', href: '/communities', Icon: CommunitiesIcon, on: (r: Route) => r.name === 'community' || r.name === 'new' || (r.name as string) === 'communities' || (r.name as string) === 'artist' || (r.name as string) === 'country' },
  { key: 'meetups', label: 'Meetups', href: '/meetups', Icon: MeetupsIcon, on: (r: Route) => (r.name as string) === 'meetups' },
  { key: 'space', label: 'My Space', href: '/my-space', Icon: MySpaceIcon, on: (r: Route) => ['mine', 'profile', 'admin', 'review'].includes(r.name) || r.name === 'space' },
];
/** Navigation: four areas. Desktop = text tabs in the top bar; phones = a bottom tab bar (one-handed, above the iOS home indicator). */
export function Header({ route, onSearch, onAbout, searchOpen, aboutOpen }: {
  route: Route;
  onSearch: () => void;
  onAbout: () => void;
  searchOpen: boolean;
  aboutOpen: boolean;
}) {
  const { profile } = useSession();
  const cur = (on: boolean) => (on ? { 'aria-current': 'page' as const } : {});
  return <>
    <header className="bar">
      <a className="brand" href="/" aria-label="wearehe.re, We Are Here home"><Mark /><Wordmark /></a>
      <nav className="tabs" aria-label="Main">
        {AREAS.map((a) => <a key={a.key} href={a.href} {...cur(a.on(route))}>{a.label}</a>)}
      </nav>
      <div className="tools" role="toolbar" aria-label="Tools">
        <ThemePicker />
        <button className="ib" data-overlay-toggle="search" aria-expanded={searchOpen} onClick={onSearch} aria-label="Search countries" title="Search countries"><SearchIcon /></button>
        <button className="ib" data-overlay-toggle="about" aria-expanded={aboutOpen} onClick={onAbout} aria-label="About We Are Here" title="About"><InfoIcon /></button>
      </div>
    </header>
    <nav className="tabbar" aria-label="Main">
      {AREAS.map((a) => <a key={a.key} href={a.href} {...cur(a.on(route))}>
        {a.key === 'space' && profile ? <span className="avatar-mini">{Array.from(profile.displayName)[0]?.toUpperCase()}</span> : <a.Icon />}<span>{a.label}</span></a>)}
    </nav>
  </>;
}

/** Right-hand panel on desktop, bottom sheet on phones. Escape closes it. */
export function Panel({ title, onClose, onBack, children, wide }: { title: ReactNode; onClose?: () => void; onBack?: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && onClose && !(e.target as HTMLElement).closest('input,textarea,select')) onClose(); };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [onClose]);
  return <aside className={'panel' + (wide ? ' wide' : '')} ref={ref} tabIndex={-1} aria-label={typeof title === 'string' ? title : undefined}>
    <div className="panel-head">
      {onBack && <button className="ib" onClick={onBack} aria-label="Back"><BackIcon /></button>}
      <h1>{title}</h1>
      {onClose && <button className="ib" onClick={onClose} aria-label="Close"><CloseIcon /></button>}
    </div>
    <div className="panel-body">{children}</div>
  </aside>;
}

/** Keyboard-accessible alternative to the globe. */
export function CountrySearch({ onPick, onClose }: { onPick: (iso: string) => void; onClose: () => void }) {
  const [q, setQ] = useState(''), [i, setI] = useState(0);
  const list = searchCountries(q);
  return <div className="search" role="dialog" aria-label="Search countries">
    <SearchIcon />
    <input autoFocus value={q} placeholder="Search a country" aria-label="Country" role="combobox" aria-expanded={list.length > 0} aria-controls="country-list"
      aria-activedescendant={list[i] ? 'c-' + list[i].code : undefined}
      onChange={(e) => { setQ(e.target.value); setI(0); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(x + 1, list.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
        else if (e.key === 'Enter' && list[i]) onPick(list[i].code);
        else if (e.key === 'Escape') onClose();
      }} />
    <button className="ib" onClick={onClose} aria-label="Close search"><CloseIcon /></button>
    {list.length > 0 && <ul id="country-list" role="listbox">{list.map((c, n) =>
      <li key={c.code} id={'c-' + c.code} role="option" aria-selected={n === i} onMouseDown={(e) => { e.preventDefault(); onPick(c.code); }}>{flag(c.code)} {c.name}</li>)}</ul>}
  </div>;
}

export function About({ onClose }: { onClose: () => void }) {
  return <Panel title="We Are Here" onClose={onClose}>
    <p className="lead">Find your people.</p>
    <p>We Are Here is a map of fan communities around the world. It does not replace your group chats: it helps fans find the WhatsApp, Telegram, Facebook or Discord groups that already exist in their country and city, and helps those groups welcome new members safely. We Are Here is an independent fan project, not affiliated with any artist or their management.</p>
    <details className="fold"><summary>How joining works</summary>
      <p>Each community chooses how people join: open, on request, by invitation, or listed for information only. Private group links are shown only to approved members.</p></details>
    <details className="fold"><summary>Safety</summary>
      <p>We Are Here is for adults (18+). New communities are reviewed before they appear. Report anything that looks wrong from the community page. We never show members' email addresses or locations.</p></details>
    
    <nav className="about-legal" aria-label="Legal">
      <div className="fold">
        <a href="/privacy" className="fold-link">Privacy</a>
      </div>
      <div className="fold">
        <a href="/terms" className="fold-link">Terms</a>
      </div>
    </nav>
  </Panel>;
}
export const NotConnected = () => <p className="notice">We Are Here is not connected to its database yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.</p>;
export function useGoBack(fallback: string) { return () => (history.length > 1 ? history.back() : go(fallback)); }
