import { useEffect, useState, type ReactNode } from 'react';
import { message, rpc, CATEGORY_LABEL, type Artist, type Community } from '../api';
import { mediaUrl } from '../seo';
import { countryName, countrySlug, flag } from '../countries';
import { Panel } from './Shell';
import { track } from '../analytics';
import { PlatformIcon, ShieldIcon } from './Icons';

export const MODE_LABEL: Record<string, string> = { open: 'Open', request: 'Request to join', invite: 'Invite only', directory: 'Directory only' };
export const PLATFORM_LABEL: Record<string, string> = { whatsapp: 'WhatsApp', telegram: 'Telegram', facebook: 'Facebook', discord: 'Discord', instagram: 'Instagram', x: 'X', reddit: 'Reddit', tiktok: 'TikTok', youtube: 'YouTube', website: 'Website', other: 'Other' };
export const PLATFORMS = ['whatsapp', 'facebook', 'instagram', 'telegram', 'discord', 'reddit', 'tiktok', 'youtube', 'website', 'other'];
const initials = (name: string) => Array.from(name.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => Array.from(w)[0] || '').join('')).join('').toUpperCase() || '·';
/** Logo uploaded by the community, or its initials on a tone derived from the name (always readable on every theme: the tone comes from theme tokens). */
export function Logo({ c, size = 48 }: { c: Pick<Community, 'name' | 'slug'> & { media?: { logo: boolean; v: number } }; size?: number }) {
  const [failed, setFailed] = useState(false);
  let h = 0; for (const ch of c.slug) h = (h * 31 + ch.charCodeAt(0)) % 5;
  const box = { width: size, height: size, fontSize: size * 0.36 };
  if (c.media?.logo && !failed) return <img className="logo" src={mediaUrl(c.slug, 'logo', c.media.v)} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} style={box} />;
  return <span className={'logo mono t' + h} aria-hidden="true" style={box}>{initials(c.name)}</span>;
}
export const Monogram = ({ c, size = 44 }: { c: Pick<Community, 'name' | 'slug'> & { media?: { logo: boolean; v: number } }; size?: number }) => <Logo c={c} size={size} />;
export const memberLabel = (n: number | null) => (n === null ? null : `${n} ${n === 1 ? 'member' : 'members'} on We Are Here`);
export const where = (c: Pick<Community, 'country' | 'city' | 'scope'>) => c.scope === 'international' || !c.country ? 'International' : [c.city, countryName(c.country)].filter(Boolean).join(', ');

export function CommunityCard({ c, saved }: { c: Community; saved?: ReactNode }) {
  const artists = (c.artists?.length ? c.artists : c.artist ? [c.artist] : []).map((a) => a.name);
  return <div className="card-wrap"><a className="card" href={'/communities/' + c.slug}>
    <Logo c={c} />
    <span className="card-main">
      <strong>{c.name}{c.verified && <span className="verified" title="Verified by We Are Here"><ShieldIcon /></span>}</strong>
      <small>{[artists.slice(0, 2).join(' · ') + (artists.length > 2 ? ` +${artists.length - 2}` : ''), where(c)].filter(Boolean).join(' — ')}</small>
      <small className="card-meta">{c.management === 'listed' ? 'Listed · not managed on We Are Here' : [CATEGORY_LABEL[c.category], MODE_LABEL[c.membershipMode]].join(' · ')}</small>
      {c.establishedYear != null && <small className="card-meta">Est. {c.establishedYear}</small>}
      {c.platforms.length > 0 && <span className="plats" aria-label={'On ' + c.platforms.map((p) => PLATFORM_LABEL[p] || p).join(', ')}>{c.platforms.slice(0, 6).map((p) => <span key={p} title={PLATFORM_LABEL[p]}><PlatformIcon platform={p} /></span>)}</span>}
    </span>
  </a>{saved}</div>;
}

export function CountryPanel({ iso, artist, artists, count, onClose, onArtist }: {
  iso: string; artist: string | null; artists: Artist[]; count: number; onClose: () => void; onArtist: (slug: string | null) => void;
}) {
  const [city, setCity] = useState(''), [platform, setPlatform] = useState(''), [page, setPage] = useState(0);
  const [data, setData] = useState<{ total: number; cities: string[]; items: Community[] } | null>(null), [error, setError] = useState('');
  useEffect(() => { setCity(''); setPlatform(''); setPage(0); }, [iso, artist]);
  useEffect(() => {
    let live = true; setError('');
    rpc<{ total: number; cities: string[]; items: Community[] }>('community_directory', { p_country: iso, p_artist: artist, p_city: city || null, p_platform: platform || null, p_limit: 20, p_offset: page * 20 })
      .then((d) => { if (live) setData((prev) => (page && prev ? { ...d, items: [...prev.items, ...d.items], cities: prev.cities } : d)); })
      .catch((e) => live && setError(message(e)));
    return () => { live = false; };
  }, [iso, artist, city, platform, page]);
  useEffect(() => { track('country_opened', { country: iso }); }, [iso]);
  const name = countryName(iso);
  return <Panel title={<><span className="flag" aria-hidden="true">{flag(iso)}</span> {name}</>} onClose={onClose}>
    <p className="count">{count ? `${count} ${count === 1 ? 'community' : 'communities'}` : 'No communities yet'}{artist ? ` · ${artists.find((a) => a.slug === artist)?.name || ''}` : ''}</p>
    <div className="filters" role="group" aria-label="Filters">
      <label>Artist<select value={artist || ''} onChange={(e) => onArtist(e.target.value || null)}><option value="">All artists</option>{artists.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select></label>
      <label>City<select value={city} onChange={(e) => { setCity(e.target.value); setPage(0); }}><option value="">All cities</option>{(data?.cities || []).sort().map((c) => <option key={c}>{c}</option>)}</select></label>
      <label>Platform<select value={platform} onChange={(e) => { setPlatform(e.target.value); setPage(0); }}><option value="">Any platform</option>{Object.entries(PLATFORM_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!data && !error && <p className="muted">Loading communities…</p>}
    {data && !data.items.length && <div className="empty"><p>{city || platform ? 'No communities match these filters.' : `No ${artist ? 'communities for this artist' : 'communities'} in ${name} yet.`}</p><p className="muted">Know one? Help other fans find it.</p></div>}
    {data && data.items.length > 0 && <div className="cards">{data.items.map((c) => <CommunityCard key={c.id} c={c} />)}</div>}
    {data && data.items.length < data.total && <button className="more" onClick={() => setPage((p) => p + 1)}>Show more</button>}
    <a className="manage" href={`/countries/${countrySlug(iso)}`}>See everything in {name}</a>
    <a className="primary" href={`/new?country=${iso}${artist ? '&artist=' + artist : ''}`}>Register a community in {name}</a>
    <p className="fine">Share: <a href={`/${artist || artists[0]?.slug || 'backstreet-boys'}/${countrySlug(iso)}`}>{location.host}/{artist || artists[0]?.slug || 'backstreet-boys'}/{countrySlug(iso)}</a></p>
  </Panel>;
}
