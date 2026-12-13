import { useEffect, useRef, useState } from 'react';
import { message, rpc, safeHref, KIND_LABEL, type EventKind, type Page as PageOf } from '../api';
import { COUNTRIES, countryName, flag } from '../countries';
import { useMeta } from '../seo';
import { Empty, ErrorBox, Page, Pager, useQuery } from './ui';
import { FilterIcon, MeetupsIcon } from './Icons';

export interface Meetup { id: string; title: string; startsOn: string; city: string | null; country: string | null; url: string | null; kind: EventKind; format: 'in_person' | 'online'; membersOnly?: boolean; community: { slug: string; name: string; artists?: string[] } }
const day = (d: string) => new Date(d + 'T12:00:00Z');
export const fmtDay = (d: string) => day(d).toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthOf = (d: string) => day(d).toLocaleDateString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const PER = 24;

export function MeetupRow({ e, showCommunity = true }: { e: Meetup; showCommunity?: boolean }) {
  const href = safeHref(e.url);
  return <li className="meetup">
    <time dateTime={e.startsOn} className="when"><b>{day(e.startsOn).toLocaleDateString('en', { day: 'numeric', timeZone: 'UTC' })}</b><span>{day(e.startsOn).toLocaleDateString('en', { month: 'short', timeZone: 'UTC' })}</span></time>
    <div className="meetup-main">
      <p className="meetup-title">{href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc">{e.title}</a> : e.title}</p>
      <p className="muted">{[fmtDay(e.startsOn), e.format === 'online' ? 'Online' : [e.city, e.country && countryName(e.country)].filter(Boolean).join(', ') || 'In person'].join(' · ')}</p>
      <p className="tags"><span className={'tag k-' + e.kind}>{KIND_LABEL[e.kind]}</span>{e.membersOnly && <span className="tag">Members only</span>}
        {showCommunity && <a className="tag link-tag" href={'/communities/' + e.community.slug}>{e.community.name}</a>}</p>
    </div>
  </li>;
}

export function MeetupsPage() {
  useMeta({ title: 'Fan meetups · We Are Here', description: 'Fan meetups, community activities and online events organised by fan communities. Not official concerts.', path: '/meetups' });
  const { params, set } = useQuery(), [artists, setArtists] = useState<{ slug: string; name: string }[]>([]);
  const [data, setData] = useState<PageOf<Meetup> | null>(null), [error, setError] = useState(''), [tick, setTick] = useState(0), seq = useRef(0);
  const g = (k: string) => params.get(k) || '', page = Math.max(1, Math.min(500, Number(params.get('page')) || 1));
  useEffect(() => { rpc<{ slug: string; name: string }[]>('community_artists').then(setArtists).catch(() => {}); }, []);
  useEffect(() => {
    const n = ++seq.current, p: Record<string, unknown> = { page, perPage: PER }; setError('');
    for (const k of ['artist', 'country', 'city', 'from', 'to', 'format', 'kind', 'group']) if (g(k)) p[k] = k === 'country' ? g(k).toUpperCase() : g(k);
    rpc<PageOf<Meetup>>('community_meetups', { p }).then((d) => n === seq.current && setData(d)).catch((e) => { if (n === seq.current) { setError(message(e)); setData(null); } });
  }, [params.toString(), tick]);                                           // eslint-disable-line react-hooks/exhaustive-deps
  const active = ['artist', 'country', 'city', 'from', 'to', 'format', 'kind', 'group'].filter((k) => g(k)).length;
  const advancedCount = ['from', 'to', 'kind', 'group'].filter((k) => g(k)).length;
  const [more, setMore] = useState(() => advancedCount > 0);
  let last = '';
  return <Page title="Fan meetups" lead="Gatherings organised by fans and fan communities. They are not official concerts or events by any artist."
    actions={<a className="ghost" href="/communities">Find a community to organise one</a>}>
    <div className="meet-filters" role="group" aria-label="Filters">
      <div className="meet-quick">
        <label>Artist<select value={g('artist')} onChange={(e) => set({ artist: e.target.value || null })}><option value="">Any artist</option>{artists.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></label>
        <label>Country<select value={g('country').toUpperCase()} onChange={(e) => set({ country: e.target.value || null })}><option value="">Anywhere</option>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{flag(c.code)} {c.name}</option>)}</select></label>
        <label>City<input value={g('city')} maxLength={80} onChange={(e) => set({ city: e.target.value.toLowerCase() || null })} placeholder="Any city" /></label>
        <label>Where<select value={g('format')} onChange={(e) => set({ format: e.target.value || null })}><option value="">Any format</option><option value="in_person">In person</option><option value="online">Online</option></select></label>
        <button type="button" className="filter-toggle" aria-expanded={more} aria-controls="meet-advanced" onClick={() => setMore((v) => !v)}><FilterIcon />More filters{advancedCount > 0 && <span className="count-dot">{advancedCount}</span>}</button>
      </div>
      <div className="meet-advanced" id="meet-advanced" hidden={!more}>
        <label>From<input type="date" value={g('from')} onChange={(e) => set({ from: e.target.value || null })} /></label>
        <label>Until<input type="date" value={g('to')} onChange={(e) => set({ to: e.target.value || null })} /></label>
        <label>Kind<select value={g('kind')} onChange={(e) => set({ kind: e.target.value || null })}><option value="">Any kind</option>{(Object.keys(KIND_LABEL) as EventKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
      </div>
      {active > 0 && <div className="meet-active"><span>{active} active {active === 1 ? 'filter' : 'filters'}</span><button type="button" className="link" onClick={() => set({ artist: null, country: null, city: null, from: null, to: null, format: null, kind: null, group: null })}>Clear filters</button></div>}
    </div>
    {error && <ErrorBox text={error} onRetry={() => setTick((t) => t + 1)} />}
    {!data && !error && <div className="skel-list" role="status" aria-label="Loading meetups">{[0, 1, 2, 3].map((i) => <div key={i} className="skel-b meetup-skel" />)}</div>}
    {data && data.items.length === 0 && <Empty title={active ? 'No meetups match' : 'No meetups scheduled yet'}><p className="muted">{active ? 'Try other dates or fewer filters.' : 'Community administrators can add meetups from their community page.'}</p></Empty>}
    {data && data.items.length > 0 && <ol className="meetups" aria-label="Upcoming meetups">{data.items.map((e) => { const m = monthOf(e.startsOn), head = m !== last; last = m; return <div key={e.id} style={{ display: 'contents' }}>{head && <li className="month" aria-hidden="true"><MeetupsIcon />{m}</li>}<MeetupRow e={e} /></div>; })}</ol>}
    {data && <Pager page={page} perPage={PER} total={data.total} onPage={(p) => set({ page: p > 1 ? String(p) : null }, false)} />}
  </Page>;
}
