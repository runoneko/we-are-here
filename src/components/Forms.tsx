import { useState } from 'react';
import { message, rpc, CATEGORY_LABEL, SCOPE_LABEL, type Artist, type Category, type Link, type Mode, type Purpose, type Scope } from '../api';
import { COUNTRIES, guessCountry } from '../countries';
import { go } from '../route';
import { MODE_LABEL, PLATFORM_LABEL, PLATFORMS } from './Directory';
import { NeedsProfile } from './Account';
import { Panel, useGoBack } from './Shell';
import { track } from '../analytics';
import { useCaptcha } from '../captcha';

export const slugify = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const HOSTS: Record<string, string[]> = {
  whatsapp: ['chat.whatsapp.com', 'wa.me', 'whatsapp.com', 'www.whatsapp.com'], telegram: ['t.me', 'telegram.me'],
  facebook: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.com'], discord: ['discord.gg', 'discord.com', 'www.discord.com'],
  instagram: ['instagram.com', 'www.instagram.com'], x: ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'],
  reddit: ['reddit.com', 'www.reddit.com', 'old.reddit.com'], tiktok: ['tiktok.com', 'www.tiktok.com'], youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
};
/** Mirrors community.safe_url in the database (the database is the authority; this only gives early feedback). */
export function linkProblem(l: Link): string {
  let u: URL; try { u = new URL(l.url); } catch { return 'Not a valid web address.'; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || /^[\d.]+$/.test(u.hostname) || u.hostname.startsWith('[') || !u.hostname.includes('.')) return 'Use a plain https:// address.';
  const allowed = HOSTS[l.platform];
  if (allowed && !allowed.includes(u.hostname.toLowerCase())) return `${PLATFORM_LABEL[l.platform]} links must start with https://${allowed[0]}/`;
  return '';
}
export function LinksEditor({ links, onChange }: { links: Link[]; onChange: (l: Link[]) => void }) {
  const set = (i: number, patch: Partial<Link>) => onChange(links.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  return <fieldset className="links-editor"><legend>Platforms</legend>
    {links.map((l, i) => { const p = l.url ? linkProblem(l) : ''; return <div className="link-row" key={i}>
      <select aria-label="Platform" value={l.platform} onChange={(e) => set(i, { platform: e.target.value })}>{PLATFORMS.map((k) => <option key={k} value={k}>{PLATFORM_LABEL[k]}</option>)}</select>
      <input aria-label="Link" type="url" placeholder="https://" value={l.url} onChange={(e) => set(i, { url: e.target.value.trim() })} aria-invalid={!!p} />
      <select aria-label="Purpose" value={l.purpose || 'participation'} onChange={(e) => set(i, { purpose: e.target.value as Purpose })}><option value="participation">Join the conversation</option><option value="information">Follow for news</option></select>
      <label className="check"><input type="checkbox" checked={l.private} onChange={(e) => set(i, { private: e.target.checked })} /> Members only</label>
      <button type="button" className="link" onClick={() => onChange(links.filter((_, n) => n !== i))}>Remove</button>
      {p && <small className="error">{p}</small>}
    </div>; })}
    {links.length < 12 && <button type="button" onClick={() => onChange([...links, { platform: 'whatsapp', url: '', label: '', private: true, purpose: 'participation' }])}>Add a platform</button>}
    <p className="fine">Group invitation links (WhatsApp, Telegram…) should stay “members only”: they are then never shown publicly or sent to visitors.</p>
  </fieldset>;
}
export function ModePicker({ value, onChange }: { value: Mode; onChange: (m: Mode) => void }) {
  const help: Record<Mode, string> = { open: 'Anyone with a profile joins at once and sees the private links.', request: 'People ask; an administrator approves or declines.', invite: 'Only people with an invitation link can join.', directory: 'Listed for information; nobody joins through We Are Here.' };
  return <fieldset className="modes"><legend>How people join</legend>{(Object.keys(MODE_LABEL) as Mode[]).map((m) =>
    <label key={m} className="radio"><input type="radio" name="mode" checked={value === m} onChange={() => onChange(m)} /><span><strong>{MODE_LABEL[m]}</strong><small>{help[m]}</small></span></label>)}</fieldset>;
}

export function ArtistsPicker({ artists, value, onChange }: { artists: Artist[]; value: string[]; onChange: (v: string[]) => void }) {
  const [asking, setAsking] = useState(false);
  return <fieldset className="artists-pick"><legend>Artists <small>(none, one or up to five)</small></legend>
    <div className="chips">{value.map((s) => <button type="button" key={s} className="chip on" onClick={() => onChange(value.filter((x) => x !== s))} aria-label={'Remove ' + (artists.find((a) => a.slug === s)?.name || s)}>{artists.find((a) => a.slug === s)?.name || s} ×</button>)}</div>
    {value.length < 5 && <select aria-label="Add an artist" value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}><option value="">{value.length ? 'Add another artist…' : 'Choose an artist…'}</option>{artists.filter((a) => !value.includes(a.slug)).map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select>}
    <p className="fine">Not about one artist, or about several? Choose none or more than one. <button type="button" className="link" onClick={() => setAsking((x) => !x)}>Artist missing?</button></p>
    {asking && <NeedsProfile why="Sign in to ask for an artist."><ArtistRequest onDone={() => setAsking(false)} /></NeedsProfile>}
  </fieldset>;
}
export function ArtistRequest({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState(''), [note, setNote] = useState(''), [error, setError] = useState(''), [sent, setSent] = useState(false), cap = useCaptcha('artist');
  if (sent) return <p className="box ok" role="status">Thanks. The team will review it; it can take a few days.</p>;
  return <div className="box"><label>Artist or group name<input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
    <label>Anything that helps us check it (optional)<input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></label>{cap.widget}
    <button type="button" className="primary" disabled={name.trim().length < 2 || !cap.ready} onClick={async () => { setError(''); try { const p_ticket = await cap.ticket(); await rpc('community_artist_request', { p_name: name, p_note: note, p_ticket }); setSent(true); setTimeout(onDone, 2500); } catch (x) { setError(message(x)); } }}>Ask for this artist</button><p role="alert" className="error">{error}</p></div>;
}
export function CategoryPicker({ primary, secondary, onChange }: { primary: Category; secondary: Category[]; onChange: (p: Category, s: Category[]) => void }) {
  return <fieldset><legend>What kind of community is it?</legend>
    <label>Main type<select value={primary} onChange={(e) => onChange(e.target.value as Category, secondary.filter((x) => x !== e.target.value))}>{(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></label>
    <div className="chips" aria-label="Also">{(Object.keys(CATEGORY_LABEL) as Category[]).filter((c) => c !== primary).map((c) => <button type="button" key={c} className={'chip' + (secondary.includes(c) ? ' on' : '')} aria-pressed={secondary.includes(c)} onClick={() => onChange(primary, secondary.includes(c) ? secondary.filter((x) => x !== c) : secondary.length < 3 ? [...secondary, c] : secondary)}>{CATEGORY_LABEL[c]}</button>)}</div>
    <p className="fine">Optionally tick up to three more that also fit.</p></fieldset>;
}

export function CreateCommunity({ artists }: { artists: Artist[] }) {
  const q = new URLSearchParams(location.search), back = useGoBack('/');
  const [f, setF] = useState({ name: '', slug: '', scope: 'local' as Scope, country: q.get('country') || guessCountry(), city: '', region: '', languages: 'en', membershipMode: 'request' as Mode, description: '', rules: '', establishedYear: '' });
  const [sel, setSel] = useState<string[]>(q.get('artist') ? [q.get('artist')!] : []), [cat, setCat] = useState<Category>('fan_club'), [cats, setCats] = useState<Category[]>([]);
  const [slugEdited, setSlugEdited] = useState(false), [links, setLinks] = useState<Link[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [done, setDone] = useState<{ slug: string } | null>(null), cap = useCaptcha('create');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p, ...(p.name !== undefined && !slugEdited ? { slug: slugify(p.name) } : {}) }));
  if (done) return <Panel title="Community registered" onBack={back}><div className="box ok"><p><strong>Thank you.</strong> Your community is waiting for a quick review by the We Are Here team. It will appear in the directory and on the globe once approved.</p></div>
    <a className="primary" href={'/communities/' + done.slug}>Open your community page</a><a className="manage" href="/my-space?tab=communities">My communities</a></Panel>;
  const bad = links.find((l) => !l.url || linkProblem(l)), intl = f.scope === 'international';
  return <Panel title="Register a community" onBack={back} wide>
    <NeedsProfile why="Register a fan community so fans can find it.">
      <form className="form" onSubmit={async (e) => {
        e.preventDefault(); if (bad) { setError('Fix the platform links first.'); return; }
        setBusy(true); setError('');
        try {
          const p_ticket = await cap.ticket();
          const r = await rpc<{ slug: string }>('community_create', { p: { name: f.name, slug: f.slug, description: f.description, establishedYear: f.establishedYear === '' ? null : Number(f.establishedYear), rules: f.rules, membershipMode: f.membershipMode, scope: f.scope, country: intl ? null : f.country, city: intl ? null : f.city || null,
            region: f.scope === 'regional' ? f.region || null : null, artists: sel, category: cat, categories: cats, languages: f.languages.split(/[,\s]+/).filter(Boolean), links }, p_ticket });
          track('community_registered', { mode: f.membershipMode }); setDone(r);
        } catch (x) { setError(message(x)); } finally { setBusy(false); }
      }}>
        <label>Community name<input required minLength={3} maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Web address<span className="prefix"><span>{location.host}/communities/</span><input required pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={3} maxLength={60} value={f.slug} onChange={(e) => { setSlugEdited(true); set({ slug: slugify(e.target.value) }); }} /></span></label>
        <ArtistsPicker artists={artists} value={sel} onChange={setSel} />
        <CategoryPicker primary={cat} secondary={cats} onChange={(p, s) => { setCat(p); setCats(s); }} />
        <label>Reach<select value={f.scope} onChange={(e) => set({ scope: e.target.value as Scope })}>{(Object.keys(SCOPE_LABEL) as Scope[]).map((s) => <option key={s} value={s}>{SCOPE_LABEL[s]}{s === 'international' ? ' (not tied to one country)' : s === 'local' ? ' (a city or area)' : ''}</option>)}</select></label>
        {!intl && <div className="row2">
          <label>Country<select required value={f.country} onChange={(e) => set({ country: e.target.value })}>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
          <label>{f.scope === 'local' ? 'City' : 'City (optional)'}<input required={f.scope === 'local'} maxLength={80} value={f.city} onChange={(e) => set({ city: e.target.value })} /></label></div>}
        {f.scope === 'regional' && <label>Region<input required minLength={2} maxLength={80} value={f.region} onChange={(e) => set({ region: e.target.value })} placeholder="Andalusia, Bavaria, Ontario…" /></label>}
        <label>Languages<input value={f.languages} onChange={(e) => set({ languages: e.target.value })} placeholder="en, es" /><small className="fine">Two-letter codes, separated by commas.</small></label>
        <label>Established (optional)<input type="number" min={1800} max={new Date().getFullYear()} step={1} placeholder="e.g. 2011" value={f.establishedYear} onChange={(e) => set({ establishedYear: e.target.value })} /></label>
        <label>Description<textarea rows={4} maxLength={2000} value={f.description} onChange={(e) => set({ description: e.target.value })} /></label>
        <label>Rules<textarea rows={3} maxLength={2000} value={f.rules} onChange={(e) => set({ rules: e.target.value })} placeholder="Be kind. No ticket resale. No spoilers…" /></label>
        <ModePicker value={f.membershipMode} onChange={(m) => set({ membershipMode: m })} />
        <LinksEditor links={links} onChange={setLinks} />
        <p className="fine">You become the owner. New communities are reviewed before they appear publicly. Only the We Are Here team can verify a community. You can add a logo and banner after it is approved.</p>
        {cap.widget}
        <button className="primary" disabled={busy || !cap.ready}>Register community</button>
        <p role="alert" className="error">{error}</p>
      </form>
    </NeedsProfile>
  </Panel>;
}
export { go };
