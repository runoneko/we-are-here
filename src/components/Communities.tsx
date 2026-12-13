import { useCallback, useEffect, useRef, useState } from 'react';
import { message, rpc, CATEGORY_LABEL, SCOPE_LABEL, type Category, type Community, type Page as PageOf, type Scope } from '../api';
import { COUNTRIES, countryFromSlug, countryName, countrySlug, flag } from '../countries';
import { useMeta } from '../seo';
import { CommunityCard, MODE_LABEL, PLATFORMS, PLATFORM_LABEL } from './Directory';
import { FilterIcon, PlatformIcon, SearchIcon } from './Icons';
import { Chip, Empty, ErrorBox, Page, Pager, SaveButton, Skeletons, useDebounced, useQuery } from './ui';
import { track } from '../analytics';

interface Facets { total: number; international: number; countries: { code: string; n: number }[]; languages: { code: string; n: number }[]; platforms: { platform: string; n: number }[]; categories: { category: Category; n: number }[] }
let facetCache: { at: number; v: Facets } | null = null;
function useFacets() {
  const [f, setF] = useState<Facets | null>(facetCache && Date.now() - facetCache.at < 60_000 ? facetCache.v : null);
  useEffect(() => { if (!f) rpc<Facets>('community_facets').then((v) => { facetCache = { at: Date.now(), v }; setF(v); }).catch(() => {}); }, [f]);
  return f;
}
const LANG = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; } })();
export const langName = (l: string) => { try { return LANG?.of(l) || l; } catch { return l; } };
const KEYS = ['q', 'country', 'city', 'language', 'artist', 'category', 'platform', 'scope', 'mode', 'verified', 'international', 'management', 'sort'] as const;
const PER = 24;

/** The searchable list. `fixed` pins filters that belong to the page (an artist page pins the artist, a country page the country). */
export function DirectoryList({ fixed = {}, hide = [], empty }: { fixed?: Record<string, string>; hide?: string[]; empty?: React.ReactNode }) {
  const { params, set } = useQuery(), facets = useFacets();
  const [artists, setArtists] = useState<{ slug: string; name: string }[]>([]), [cities, setCities] = useState<{ city: string; n: number }[]>([]);
  const [data, setData] = useState<PageOf<Community> | null>(null), [error, setError] = useState(''), [open, setOpen] = useState(false);
  const [text, setText] = useState(params.get('q') || ''), debounced = useDebounced(text);
  const get = (k: string) => fixed[k] ?? params.get(k) ?? '';
  const page = Math.max(1, Math.min(2000, Number(params.get('page')) || 1));
  const country = get('country').toUpperCase();
  useEffect(() => { rpc<{ slug: string; name: string }[]>('community_artists').then(setArtists).catch(() => {}); }, []);
  useEffect(() => { setCities([]); if (/^[A-Z]{2}$/.test(country)) rpc<{ city: string; n: number }[]>('community_cities', { p_country: country, p_limit: 100 }).then(setCities).catch(() => {}); }, [country]);
  useEffect(() => { if ((params.get('q') || '') !== debounced) set({ q: debounced || null }); }, [debounced]);             // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if ((params.get('q') || '') !== text && params.get('q') === null) setText(''); }, [params.get('q')]);   // eslint-disable-line react-hooks/exhaustive-deps
  const args = useCallback(() => {
    const p: Record<string, unknown> = { page, perPage: PER };
    for (const k of KEYS) { const v = get(k); if (v) p[k] = k === 'verified' || k === 'international' ? v === '1' : k === 'country' ? v.toUpperCase() : v; }
    return p;
  }, [params.toString()]);                                                                                               // eslint-disable-line react-hooks/exhaustive-deps
  const [tick, setTick] = useState(0), seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current; setError('');
    rpc<PageOf<Community>>('community_search', { p: args() }).then((d) => { if (n === seq.current) setData(d); }).catch((e) => { if (n === seq.current) { setError(message(e)); setData(null); } });
  }, [args, tick]);
  useEffect(() => { if (data && page === 1 && params.get('q')) track('directory_search'); }, [data]);                    // eslint-disable-line react-hooks/exhaustive-deps
  const active = KEYS.filter((k) => k !== 'sort' && !(k in fixed) && params.get(k)).length;
  const clear = () => { setText(''); set(Object.fromEntries(KEYS.filter((k) => !(k in fixed)).map((k) => [k, null]))); };
  const sort = get('sort') || (get('q') ? 'relevance' : 'name');
  const show = (k: string) => !hide.includes(k) && !(k in fixed);
  const loading = !data && !error;

  return <div className="dir">
    <div className="dir-bar">
      <label className="searchbox"><SearchIcon /><span className="sr">Search communities</span>
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by name, artist, city…" maxLength={120} enterKeyHint="search" /></label>
      <button className="filter-toggle" aria-expanded={open} aria-controls="dir-filters" onClick={() => setOpen((o) => !o)}><FilterIcon /> Filters{active ? <b className="count-dot">{active}</b> : null}</button>
      <label className="sort">Sort<select value={sort} onChange={(e) => set({ sort: e.target.value })}>
        {get('q') && <option value="relevance">Best match</option>}<option value="name">A to Z</option><option value="recent">Recently added</option></select></label>
    </div>
    <div className="dir-body">
      <aside id="dir-filters" className={'filters-col' + (open ? ' open' : '')} aria-label="Filters">
        {show('country') && <label>Country<select value={get('country')} onChange={(e) => set({ country: e.target.value || null, city: null })}>
          <option value="">Anywhere</option>{(facets?.countries.length ? facets.countries.map((c) => ({ code: c.code, name: countryName(c.code), n: c.n })) : COUNTRIES.map((c) => ({ ...c, n: 0 })))
            .sort((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.code} value={c.code}>{c.name}{c.n ? ` (${c.n})` : ''}</option>)}</select></label>}
        {show('city') && country && cities.length > 0 && <label>City<select value={get('city')} onChange={(e) => set({ city: e.target.value || null })}><option value="">Any city</option>{cities.map((c) => <option key={c.city} value={c.city.toLowerCase()}>{c.city} ({c.n})</option>)}</select></label>}
        {show('artist') && <label>Artist<select value={get('artist')} onChange={(e) => set({ artist: e.target.value || null })}><option value="">Any artist</option>{artists.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></label>}
        {show('language') && <label>Language<select value={get('language')} onChange={(e) => set({ language: e.target.value || null })}><option value="">Any language</option>{(facets?.languages || []).map((l) => <option key={l.code} value={l.code}>{langName(l.code)} ({l.n})</option>)}</select></label>}
        <fieldset><legend>Type</legend><div className="chips">{(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => <Chip key={c} on={get('category') === c} onClick={() => set({ category: get('category') === c ? null : c })}>{CATEGORY_LABEL[c]}</Chip>)}</div></fieldset>
        <fieldset><legend>Platform</legend><div className="chips">{PLATFORMS.map((p) => <Chip key={p} on={get('platform') === p} onClick={() => set({ platform: get('platform') === p ? null : p })}><PlatformIcon platform={p} />{PLATFORM_LABEL[p]}</Chip>)}</div>
          <p className="fine">Only platforms shown publicly count. Private group links are never listed or searchable.</p></fieldset>
        {show('scope') && <fieldset><legend>Reach</legend><div className="chips">{(Object.keys(SCOPE_LABEL) as Scope[]).map((s) => <Chip key={s} on={get('scope') === s} onClick={() => set({ scope: get('scope') === s ? null : s })}>{SCOPE_LABEL[s]}</Chip>)}</div></fieldset>}
        <fieldset><legend>How to join</legend><div className="chips">{Object.entries(MODE_LABEL).map(([k, v]) => <Chip key={k} on={get('mode') === k} onClick={() => set({ mode: get('mode') === k ? null : k })}>{v}</Chip>)}</div></fieldset>
        <fieldset><legend>More</legend><div className="chips">
          <Chip on={get('verified') === '1'} onClick={() => set({ verified: get('verified') === '1' ? null : '1' })}>Verified</Chip>
          {show('international') && <Chip on={get('international') === '1'} onClick={() => set({ international: get('international') === '1' ? null : '1' })}>International</Chip>}
          <Chip on={get('management') === 'managed'} onClick={() => set({ management: get('management') === 'managed' ? null : 'managed' })}>Managed on We Are Here</Chip>
          <Chip on={get('management') === 'listed'} onClick={() => set({ management: get('management') === 'listed' ? null : 'listed' })}>Listed only</Chip></div></fieldset>
        {active > 0 && <button className="link" onClick={clear}>Clear all filters</button>}
      </aside>
      <section className="results" aria-live="polite" aria-busy={loading}>
        {data && <p className="result-count">{data.total === 0 ? 'No communities' : `${data.total} ${data.total === 1 ? 'community' : 'communities'}`}</p>}
        {error && <ErrorBox text={error} onRetry={() => setTick((t) => t + 1)} />}
        {loading && <Skeletons />}
        {data && data.items.length > 0 && <div className="cards grid">{data.items.map((c) => <CommunityCard key={c.id} c={c} saved={<SaveButton c={c} label={false} />} />)}</div>}
        {data && data.items.length === 0 && (active || get('q') ? <Empty title="Nothing matches those filters"><p className="muted">Try fewer filters or a different spelling.</p><button onClick={clear}>Clear filters</button></Empty> : empty || <Empty title="No communities here yet"><a className="primary" href="/new">Register the first one</a></Empty>)}
        {data && <Pager page={page} perPage={PER} total={data.total} onPage={(p) => { set({ page: p > 1 ? String(p) : null }, false); document.querySelector('.page')?.scrollTo?.({ top: 0 }); }} />}
      </section>
    </div>
  </div>;
}

export function CommunitiesPage() {
  const f = useFacets();
  useMeta({ title: 'Fan communities · We Are Here', description: 'Find fan clubs, local groups and online communities for the artists you love: search by artist, country, city, language and platform.', path: '/communities' });
  return <Page kicker="Directory" title="Fan communities" lead={f ? (f.total ? `${f.total} ${f.total === 1 ? 'community' : 'communities'} in ${f.countries.length} ${f.countries.length === 1 ? 'country' : 'countries'}${f.international ? ` and ${f.international} international` : ''}.` : 'Be the first to add a community.') : ' '}
    actions={<><a className="primary" href="/new">Register a community</a><a className="ghost" href="/">Explore the globe</a></>}><DirectoryList /></Page>;
}

export function CountryPage({ code: slug }: { code: string }) {
  const iso = countryFromSlug(slug.toLowerCase());
  const [d, setD] = useState<{ total: number; cities: { city: string; n: number }[]; artists: { slug: string; name: string; n: number }[] } | null>(null);
  useEffect(() => { setD(null); if (iso) rpc<typeof d>('community_country_page', { p_code: iso }).then(setD).catch(() => {}); }, [iso]);
  const name = iso ? countryName(iso) : '';
  useMeta(iso ? { title: `Fan communities in ${name} · We Are Here`, description: `Fan clubs and communities in ${name}.`, path: '/countries/' + countrySlug(iso) } : { title: 'Page not found · We Are Here', noindex: true });
  if (!iso) return <Page title="Country not found"><p>We do not know that country. <a href="/communities">Browse the directory</a>.</p></Page>;
  return <Page kicker="Country" title={<><span aria-hidden="true">{flag(iso)}</span> {name}</>} lead={d ? (d.total ? `${d.total} ${d.total === 1 ? 'community' : 'communities'}.` : 'No communities yet.') : ' '}
    actions={<><a className="primary" href={`/new?country=${iso}`}>Register a community in {name}</a><a className="ghost" href={`/?country=${countrySlug(iso)}`}>See it on the globe</a></>}>
    {d && d.artists.length > 0 && <p className="chips-line">{d.artists.map((a) => <a className="chip" key={a.slug} href={`/artists/${a.slug}?country=${iso}`}>{a.name} <b>{a.n}</b></a>)}</p>}
    <DirectoryList fixed={{ country: iso }} hide={['country']} />
  </Page>;
}

export function ArtistPage({ slug }: { slug: string }) {
  const [d, setD] = useState<{ artist: { slug: string; name: string }; total: number; international: number; countries: { code: string; n: number }[] } | null | undefined>(undefined);
  useEffect(() => { setD(undefined); rpc<typeof d>('community_artist_page', { p_slug: slug }).then(setD).catch(() => setD(null)); }, [slug]);
  useMeta(d ? { title: `${d.artist.name} fan communities · We Are Here`, description: `Fan clubs and communities for ${d.artist.name} around the world.`, path: '/artists/' + d.artist.slug } : { title: 'Artist · We Are Here', noindex: d === null });
  if (d === null) return <Page title="Artist not found"><p>This artist is not in the list. <a href="/communities">Browse the directory</a>.</p></Page>;
  return <Page kicker="Artist" title={d?.artist.name || ' '} lead={d ? `${d.total} ${d.total === 1 ? 'community' : 'communities'}${d.countries.length ? ` in ${d.countries.length} ${d.countries.length === 1 ? 'country' : 'countries'}` : ''}${d.international ? `, ${d.international} international` : ''}.` : ' '}
    actions={<><a className="primary" href={`/new?artist=${slug}`}>Register a community</a><a className="ghost" href={`/${slug}`}>See it on the globe</a></>}>
    <p className="fine">Independent fan directory. Not affiliated with {d?.artist.name || 'the artist'}, their management or their label.</p>
    <DirectoryList fixed={{ artist: slug }} hide={['artist']} />
  </Page>;
}
