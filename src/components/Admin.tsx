import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { message, rank, rpc, safeHref, supabase, KIND_LABEL, SCOPE_LABEL, type Artist, type Category, type Community, type Event, type EventKind, type Link, type Mode, type Role, type Scope } from '../api';
import { COUNTRIES, countryName } from '../countries';
import { CONFIG } from '../config';
import { ArtistsPicker, CategoryPicker, LinksEditor, ModePicker, linkProblem } from './Forms';
import { ImageIcon } from './Icons';
import { useMeta } from '../seo';
import { NeedsProfile } from './Account';
import { Panel, useGoBack } from './Shell';
import { CommunityCard, Logo } from './Directory';
import { go } from '../route';
import './manage-community.css';

type AdminData = Community & { myRole: Role; links: Link[]; events: Event[]; openReports: number;
  requests: { id: string; name: string; message: string; at: string }[];
  members: { ref: string; self: boolean; name: string; role: Role; since: string }[]; verificationLapsed: boolean;
  invites: { id: string; expiresAt: string; uses: number; maxUses: number }[] | null };
const day = (d: string) => new Date(d).toLocaleDateString('en', { day: 'numeric', month: 'short' });

/** Community administration. The database remains the authority for every action. */
export function Admin({ id }: { id: string }) {
  useMeta({ title: 'Manage community · We Are Here', noindex: true });
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, [id]);
  return <main className="page manage-page" tabIndex={-1} ref={ref} aria-label="Manage community">
    <div className="page-in">
      <a className="manage-back" href="/my-space?tab=communities">← My communities</a>
      <NeedsProfile why="Sign in to manage your community."><AdminBody key={id} id={id} /></NeedsProfile>
    </div>
  </main>;
}
const ADMIN_TABS = ['overview', 'details', 'members', 'links', 'meetups', 'settings'] as const;
type AdminTab = typeof ADMIN_TABS[number];
const TAB_LABELS: Record<AdminTab, string> = { overview: 'Overview', details: 'Details & images', members: 'Members', links: 'Platforms & links', meetups: 'Meetups', settings: 'Settings' };
const STATUS_LABELS: Record<Community['status'], string> = { published: 'Published', pending_review: 'Waiting for review', suspended: 'Suspended', archived: 'Archived' };
function ManageSection({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return <section className="manage-section"><header><h2>{title}</h2>{description && <p className="muted">{description}</p>}</header>{children}</section>;
}
function AdminBody({ id }: { id: string }) {
  const [d, setD] = useState<AdminData | null>(null), [error, setError] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<AdminTab>('overview');
  const [removeOpen, setRemoveOpen] = useState(false), [confirmation, setConfirmation] = useState('');
  const [removing, setRemoving] = useState(false);
  const load = useCallback(async () => { const data = await rpc<AdminData>('community_admin', { p_group: id }); setD(data); }, [id]);
  const reload = useCallback(() => { setError(''); return load().catch((e) => setError(message(e))); }, [load]);
  useEffect(() => { void reload(); }, [reload]);
  async function act(fn: () => Promise<unknown>, done = '') {
    setBusy(true); setError(''); setNote('');
    try { await fn(); setNote(done); await load(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  if (!d) return error ? <><h1>Manage community</h1><p className="error" role="alert">{error}</p><button onClick={() => void reload()}>Try again</button></> : <p className="muted" role="status">Loading…</p>;
  const mine = rank(d.myRole), canAdmin = mine >= 3, owner = d.myRole === 'owner';
  const frozen = d.status === 'suspended' || d.status === 'archived';
  const tabs = ADMIN_TABS.filter((t) => canAdmin || t === 'overview' || t === 'members');
  const active = tabs.includes(tab) ? tab : 'overview';
  const selectTab = (next: AdminTab) => { setTab(next); setNote(''); setError(''); };
  async function removeCommunity() {
    if (!d || d.myRole !== 'owner' || frozen || busy || removing || confirmation !== 'REMOVE') return;
    setRemoving(true); setBusy(true); setError(''); setNote('');
    try {
      await rpc('community_archive', { p_group: d.id });
      // The archived community is excluded from My Space and public discovery.
      // Replace the current history entry so Back does not reopen the form.
      go('/my-space?tab=communities', true);
    } catch (e) { setError(message(e)); setRemoving(false); setBusy(false); }
  }
  return <div className="manage-dashboard">
    <header className="manage-header">
      <Logo c={d} size={64} />
      <div className="manage-identity"><h1>{d.name}</h1><div className="manage-meta"><span className={'manage-status status-' + d.status}>{STATUS_LABELS[d.status]}</span><span>{d.myRole}</span><span>{d.country ? countryName(d.country) : 'International'}</span>{d.verified && <span>Verified</span>}</div></div>
      <div className="manage-header-actions"><a className="ghost" href={'/communities/' + d.slug}>View community</a>{owner && !frozen && <button className="manage-remove-link" type="button" disabled={busy} onClick={() => { selectTab('settings'); setRemoveOpen(true); }}>Remove community</button>}</div>
    </header>
    {d.verificationLapsed && <p className="box warn">Verification was removed after a material change. The We Are Here team will review the community again.</p>}
    {frozen && <p className="box warn">{d.status === 'archived' ? 'This community has been removed from public discovery. Contact We Are Here to restore it.' : 'This community is suspended. Its settings are frozen until the We Are Here team reviews it.'}</p>}
    {!frozen && <>
      <nav className="manage-nav" aria-label="Community administration">
        {tabs.map((t) => <button key={t} type="button" aria-pressed={active === t} disabled={busy} onClick={() => selectTab(t)}>{TAB_LABELS[t]}{t === 'members' && d.requests.length > 0 && <span className="manage-count">{d.requests.length}</span>}</button>)}
      </nav>
      {note && <p className="box ok" role="status">{note}</p>}
      {error && <p className="box warn" role="alert">{error}</p>}
      <div hidden={active !== 'overview'}>
        <div className="manage-metrics">
          {([{ label: 'Members', n: d.members.length, target: 'members' }, { label: 'Pending requests', n: d.requests.length, target: 'members' }, ...(canAdmin ? [{ label: 'Upcoming meetups', n: d.events.length, target: 'meetups' }] : []), { label: 'Open reports', n: d.openReports, target: 'reports' }]).map((m) => <div className="manage-metric" key={m.label}>
            <strong>{m.n}</strong><span>{m.label}</span>{m.target !== 'reports' && <button className="link" type="button" disabled={busy} onClick={() => selectTab(m.target as AdminTab)}>View →</button>}
          </div>)}
        </div>
        <div className="manage-overview">
          <ManageSection title="Community status"><p>{d.status === 'pending_review' ? 'Your community is awaiting review before it appears publicly.' : 'Your community is published.'}</p><p className="muted">{d.visibility === 'public' ? 'Public visibility' : 'Unlisted visibility'} · {d.verified ? 'Verified' : 'Not verified'}</p><p className="fine">Only the We Are Here team can grant verification.</p></ManageSection>
          <ManageSection title="Reports"><p>{d.openReports ? `${d.openReports} open ${d.openReports === 1 ? 'report' : 'reports'}. The We Are Here team reviews them.` : 'No open reports.'}</p></ManageSection>
        </div>
      </div>
      {canAdmin && <div hidden={active !== 'details'} className="manage-stack">
        <ManageSection title="Community information" description="Edit how your community appears in the directory."><Settings d={d} busy={busy} act={act} /></ManageSection>
        {d.management === 'managed' && <ManageSection title="Logo and banner"><Images d={d} onChange={reload} /></ManageSection>}
      </div>}
      <div hidden={active !== 'members'} className="manage-stack">
        <ManageSection title="Join requests" description={`${d.requests.length} waiting for a decision`}>
          {d.requests.length === 0 ? <p className="muted">No pending requests.</p> : d.requests.map((r) => <div className="req" key={r.id}>
            <p><strong>{r.name}</strong> <small className="muted">{day(r.at)}</small></p>{r.message && <p className="quote">{r.message}</p>}
            <div className="btns"><button className="primary" disabled={busy} onClick={() => act(() => rpc('community_decide', { p_request: r.id, p_approve: true }), r.name + ' is now a member.')}>Approve</button><button disabled={busy} onClick={() => act(() => rpc('community_decide', { p_request: r.id, p_approve: false }), 'Request declined.')}>Decline</button></div>
          </div>)}
        </ManageSection>
        <ManageSection title="Members" description={`${d.members.length} members on We Are Here`}>
          <ul className="members manage-members">{d.members.map((m) => {
            const manageable = !m.self && rank(m.role) < mine;
            return <li key={m.ref}><span className="manage-member-name"><strong>{m.name}{m.self && ' (you)'}</strong><small className="muted">Joined {day(m.since)}</small></span><div className="manage-member-actions">
              {canAdmin && manageable ? <select aria-label={'Role of ' + m.name} value={m.role} disabled={busy} onChange={(e) => act(() => rpc('community_set_role', { p_group: d.id, p_member: m.ref, p_role: e.target.value }), 'Role updated.')}>
                {(['admin', 'moderator', 'member'] as Role[]).filter((r) => rank(r) < mine).map((r) => <option key={r}>{r}</option>)}
              </select> : <span className="role">{m.role}</span>}
              {manageable && <button className="link" disabled={busy} onClick={() => confirm('Remove ' + m.name + '?') && act(() => rpc('community_remove_member', { p_group: d.id, p_member: m.ref }), 'Member removed.')}>Remove</button>}
              {owner && !m.self && <button className="link" disabled={busy} onClick={() => confirm(`Make ${m.name} the owner? You will become an administrator.`) && act(() => rpc('community_transfer', { p_group: d.id, p_member: m.ref }), 'Ownership transferred.')}>Make owner</button>}
            </div></li>;
          })}</ul>
        </ManageSection>
        {canAdmin && <ManageSection title="Invitations"><Invites d={d} busy={busy} act={act} /></ManageSection>}
      </div>
      {canAdmin && <div hidden={active !== 'links'} className="manage-stack"><ManageSection title="Platforms and links" description="Keep your community connected to the places where your fans already meet."><LinksForm d={d} busy={busy} act={act} /></ManageSection></div>}
      {canAdmin && <div hidden={active !== 'meetups'} className="manage-stack"><ManageSection title="Fan meetups" description="Add or remove gatherings organised by your community."><Events d={d} busy={busy} act={act} /></ManageSection></div>}
      {canAdmin && <div hidden={active !== 'settings'} className="manage-stack">
        <ManageSection title="Access and ownership"><p>Your role is <strong>{d.myRole}</strong>.</p><p className="muted">You can edit visibility and joining rules in Details &amp; images. {owner && 'You can transfer ownership from Members.'}</p><button className="ghost" type="button" disabled={busy} onClick={() => selectTab('details')}>Edit community details</button></ManageSection>
        {owner && <section className="manage-danger"><div><h2>Remove community</h2><p>Remove this listing from public discovery and My Space. Its records are archived, not permanently erased. External groups are not affected.</p></div>
          {!removeOpen ? <button className="danger" type="button" disabled={busy} onClick={() => setRemoveOpen(true)}>Remove community</button> : <form onSubmit={(e) => { e.preventDefault(); void removeCommunity(); }}>
            <p className="muted">Only We Are Here staff can restore an archived community. To confirm, type <strong>REMOVE</strong>.</p>
            <label>Confirmation<input value={confirmation} onChange={(e) => setConfirmation(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} /></label>
            <div className="btns"><button className="danger" type="submit" disabled={busy || confirmation !== 'REMOVE'}>{removing ? 'Removing…' : 'Confirm removal'}</button><button type="button" disabled={busy} onClick={() => { setRemoveOpen(false); setConfirmation(''); }}>Cancel</button></div>
          </form>}
        </section>}
      </div>}
    </>}
  </div>;
}
type Act = (fn: () => Promise<unknown>, done?: string) => Promise<void>;
function Settings({ d, busy, act }: { d: AdminData; busy: boolean; act: Act }) {
  const [f, setF] = useState({ name: d.name, establishedYear: d.establishedYear == null ? '' : String(d.establishedYear), description: d.description, rules: d.rules, country: d.country || 'ES', city: d.city || '', region: d.region || '', scope: d.scope as Scope, languages: d.languages.join(', '), membershipMode: d.membershipMode as Mode, visibility: d.visibility });
  const [artists, setArtists] = useState<Artist[]>([]), [sel, setSel] = useState((d.artists || []).map((a) => a.slug)), [cat, setCat] = useState<Category>(d.category), [cats, setCats] = useState<Category[]>(d.categories || []);
  useEffect(() => { rpc<Artist[]>('community_artists').then(setArtists).catch(() => {}); }, []);
  const intl = f.scope === 'international';
  return <form className="form" onSubmit={(e) => { e.preventDefault(); void act(() => rpc('community_update', { p_group: d.id, p: { name: f.name, description: f.description, establishedYear: f.establishedYear === '' ? null : Number(f.establishedYear), rules: f.rules, membershipMode: f.membershipMode, visibility: f.visibility, scope: f.scope,
      country: intl ? null : f.country, city: intl ? null : f.city || null, region: f.scope === 'regional' ? f.region || null : null, artists: sel, category: cat, categories: cats, languages: f.languages.split(/[,\s]+/).filter(Boolean) } }), 'Settings saved.'); }}>
      <label>Name<input required minLength={3} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <ArtistsPicker artists={artists} value={sel} onChange={setSel} />
      <CategoryPicker primary={cat} secondary={cats} onChange={(p, s) => { setCat(p); setCats(s); }} />
      <label>Reach<select value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value as Scope })}>{(Object.keys(SCOPE_LABEL) as Scope[]).map((s) => <option key={s} value={s}>{SCOPE_LABEL[s]}</option>)}</select></label>
      {!intl && <div className="row2"><label>Country<select value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })}>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
        <label>City<input required={f.scope === 'local'} maxLength={80} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label></div>}
      {f.scope === 'regional' && <label>Region<input required minLength={2} maxLength={80} value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} /></label>}
      <label>Languages<input value={f.languages} onChange={(e) => setF({ ...f, languages: e.target.value })} /></label>
      <label>Established (optional)<input type="number" min={1800} max={new Date().getFullYear()} step={1} placeholder="e.g. 2011" value={f.establishedYear} onChange={(e) => setF({ ...f, establishedYear: e.target.value })} /></label>
      <label>Description<textarea rows={4} maxLength={2000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <label>Rules<textarea rows={3} maxLength={2000} value={f.rules} onChange={(e) => setF({ ...f, rules: e.target.value })} /></label>
      <ModePicker value={f.membershipMode} onChange={(m) => setF({ ...f, membershipMode: m })} />
      <label>Visibility<select value={f.visibility} onChange={(e) => setF({ ...f, visibility: e.target.value as 'public' | 'unlisted' })}><option value="public">Public: on the globe and in the directory</option><option value="unlisted">Unlisted: only people with the link</option></select></label>
      <button className="primary" disabled={busy}>Save settings</button>
    </form>;
}
/** Logo and banner: uploaded to our own function, which checks, decodes, resizes and re-encodes them (so EXIF and GPS data never reach the public). */
function Images({ d, onChange }: { d: AdminData; onChange: () => void }) {
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [note, setNote] = useState('');
  async function call(kind: 'logo' | 'banner', method: 'POST' | 'DELETE', file?: File) {
    setBusy(kind); setError(''); setNote('');
    try {
      const { data } = await supabase().auth.getSession(); const token = data.session?.access_token; if (!token) throw Error('AUTH_REQUIRED');
      if (file && !/^image\/(png|jpeg)$/.test(file.type)) throw Error('UNSUPPORTED_TYPE');
      if (file && file.size > 2 * 1024 * 1024) throw Error('TOO_LARGE');
      const r = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/community-media?group=${d.id}&kind=${kind}`, { method, headers: { authorization: 'Bearer ' + token, apikey: CONFIG.SUPABASE_ANON_KEY, ...(file ? { 'content-type': file.type } : {}) }, body: file });
      if (!r.ok) throw Error(String((await r.json().catch(() => ({}))).error || 'UPSTREAM'));
      setNote(method === 'DELETE' ? 'Removed.' : 'Saved. It can take a few minutes to show everywhere.'); onChange();
    } catch (e) { setError(message(e)); } finally { setBusy(''); }
  }
  return <div className="images">
    <p className="muted">PNG or JPEG, up to 2 MB. Your picture is re-encoded on our server: location and camera data are removed. Do not upload artists' photos, covers or official logos.</p>
    {(['logo', 'banner'] as const).map((k) => <div className="img-row" key={k}><ImageIcon /><strong>{k === 'logo' ? 'Logo (square)' : 'Banner (wide)'}</strong>
      <label className="btn"><input type="file" accept="image/png,image/jpeg" disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void call(k, 'POST', f); }} /><span>{busy === k ? 'Uploading…' : d.media?.[k] ? 'Replace' : 'Upload'}</span></label>
      {d.media?.[k] && <button className="link" disabled={!!busy} onClick={() => call(k, 'DELETE')}>Remove</button>}</div>)}
    {note && <p className="box ok" role="status">{note}</p>}<p role="alert" className="error">{error}</p>
    <p className="fine">Without a logo the community shows its initials.</p>
  </div>;
}
function LinksForm({ d, busy, act }: { d: AdminData; busy: boolean; act: Act }) {
  const [links, setLinks] = useState<Link[]>(d.links);
  const bad = links.some((l) => !l.url || linkProblem(l));
  return <><LinksEditor links={links} onChange={setLinks} /><button className="primary" disabled={busy || bad} onClick={() => act(() => rpc('community_set_links', { p_group: d.id, p_links: links }), 'Links saved.')}>Save links</button></>;
}
function Invites({ d, busy, act }: { d: AdminData; busy: boolean; act: Act }) {
  const [days, setDays] = useState(7), [uses, setUses] = useState(1), [made, setMade] = useState('');
  return <>
    <p className="muted">Invitation links let people join even when the community is invite only. Each link is shown once; copy it now.</p>
    <div className="row2"><label>Valid for<select value={days} onChange={(e) => setDays(+e.target.value)}>{[1, 7, 14, 30].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'day' : 'days'}</option>)}</select></label>
      <label>Uses<select value={uses} onChange={(e) => setUses(+e.target.value)}>{[1, 5, 25, 100].map((n) => <option key={n}>{n}</option>)}</select></label></div>
    <button disabled={busy} onClick={() => act(async () => { const t = await rpc<string>('community_invite_create', { p_group: d.id, p_days: days, p_max_uses: uses }); setMade(`${location.origin}/communities/${d.slug}#invite=${t}`); /* a fragment: never sent to servers, logs or analytics */ }, 'Invitation created.')}>Create invitation link</button>
    {made && <p className="box"><input readOnly value={made} aria-label="Invitation link" onFocus={(e) => e.target.select()} /><button onClick={() => navigator.clipboard?.writeText(made)}>Copy</button></p>}
    {(d.invites || []).length > 0 && <ul className="plain">{d.invites!.map((i) => <li key={i.id}>Expires {day(i.expiresAt)} · used {i.uses}/{i.maxUses} <button className="link" disabled={busy} onClick={() => act(() => rpc('community_invite_revoke', { p_invite: i.id }), 'Invitation revoked.')}>Revoke</button></li>)}</ul>}
  </>;
}
function Events({ d, busy, act }: { d: AdminData; busy: boolean; act: Act }) {
  const blank = { title: '', date: '', city: '', url: '', kind: 'fan_meetup' as EventKind, membersOnly: false };
  const [f, setF] = useState(blank), online = f.kind === 'online_event';
  return <>
    <ul className="plain">{d.events.map((e) => <li key={e.id}>{e.startsOn} · {e.title}{e.city ? ' · ' + e.city : ''}{e.kind ? ' · ' + KIND_LABEL[e.kind] : ''}{e.membersOnly ? ' · members only' : ''} <button className="link" disabled={busy} onClick={() => act(() => rpc('community_event_remove', { p_event: e.id }))}>Remove</button></li>)}</ul>
    <form className="form" onSubmit={(e) => { e.preventDefault(); void act(() => rpc('community_event_create', { p_group: d.id, p: { title: f.title, startsOn: f.date, kind: f.kind, format: online ? 'online' : 'in_person', city: online ? null : f.city || null, country: online ? null : d.country, url: f.url || null, membersOnly: f.membersOnly } }).then(() => setF(blank)), 'Meetup added.'); }}>
      <label>Title<input required minLength={3} maxLength={100} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Meet-up before the show" /></label>
      <label>Kind<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as EventKind })}>{(Object.keys(KIND_LABEL) as EventKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
      <div className="row2"><label>Date<input required type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>{!online && <label>City<input maxLength={80} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>}</div>
      <label>Link (optional)<input type="url" placeholder="https://" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></label>
      <label className="check"><input type="checkbox" checked={f.membersOnly} onChange={(e) => setF({ ...f, membersOnly: e.target.checked })} /> Only members can see this</label>
      <p className="fine">Shown publicly as a fan-organised meetup, never as an official event.</p>
      <button disabled={busy}>Add meetup</button>
    </form></>;
}

/** Links of a community under review, as text: staff check them before publishing. Opening them is a deliberate click. */
function ReviewLinks({ links }: { links?: { platform: string; url: string; private: boolean }[] }) {
  if (!links?.length) return <p className="fine">No links.</p>;
  return <ul className="plain">{links.map((l, i) => <li key={i}><strong>{l.platform}</strong>{l.private ? ' (members only)' : ''}: {safeHref(l.url) ? <a href={safeHref(l.url)} target="_blank" rel="noopener noreferrer nofollow ugc">{l.url}</a> : l.url}</li>)}</ul>;
}
/** Platform staff: publish new communities, verify, handle reports, claims, requests, artists, duplicates and images. The database refuses this for everyone else. */
export function Review() {
  useMeta({ title: 'Review · We Are Here', noindex: true });
  const back = useGoBack('/');
  type Q = Community & { links?: { platform: string; url: string; private: boolean }[] };
  interface Queue { pending: (Q & { createdAt: string })[]; reported: (Q & { reports: { id: string; reason: string; details: string }[] })[]; lapsed: Community[]; ownerless: (Community & { listed?: boolean })[];
    claims: { id: string; at: string; evidence: string; contact: string | null; own: boolean; claimant: string | null; group: { slug: string; name: string; management: string } }[];
    requests: { id: string; kind: 'correction' | 'removal'; message: string; contact: string | null; at: string; group: { slug: string; name: string } }[];
    artistRequests: { id: string; name: string; note: string; at: string; own: boolean }[];
    duplicates: { reason: string; a: { slug: string; name: string; status: string }; b: { slug: string; name: string; status: string } }[];
    images: { id: string; slug: string; name: string; logo: boolean; banner: boolean; status: string }[] }
  const [d, setD] = useState<Queue | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [adding, setAdding] = useState(false);
  const load = useCallback(() => rpc<Queue>('community_review_queue').then(setD).catch((e) => setError(message(e))), []);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setError(''); try { await fn(); await load(); } catch (e) { setError(message(e)); } finally { setBusy(false); } };
  const act = (args: Record<string, unknown>) => run(() => rpc('community_review', args));
  const [notes, setNotes] = useState<Record<string, string>>({}), [slugs, setSlugs] = useState<Record<string, string>>({});
  const note = (id: string) => notes[id] || '';
  return <Panel title="Review" onBack={back} wide><NeedsProfile why="Sign in with a team account.">
    {error && <p className="error" role="alert">{error}</p>}
    {d && <>
      <div className="btns"><button className="primary" onClick={() => setAdding((x) => !x)}>{adding ? 'Close' : 'Add a listed community'}</button></div>
      {adding && <ListingForm onDone={() => { setAdding(false); void load(); }} />}
      <section><h2>Waiting for review <small>{d.pending.length}</small></h2>{d.pending.length === 0 && <p className="muted">Nothing to review.</p>}
        {d.pending.map((c) => <div className="req" key={c.id}><CommunityCard c={c} />{c.description && <p className="quote">{c.description}</p>}<ReviewLinks links={c.links} /><div className="btns">
          <button className="primary" disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'published' })}>Publish</button>
          <button disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'published', p_verified: true })}>Publish and verify</button>
          <button className="danger" disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'suspended' })}>Reject</button></div></div>)}</section>
      <section><h2>Ownership claims <small>{d.claims.length}</small></h2>{d.claims.length === 0 && <p className="muted">No claims waiting.</p>}
        {d.claims.map((c) => <div className="req" key={c.id}><p><a href={'/communities/' + c.group.slug}>{c.group.name}</a> · claimed by <strong>{c.claimant || 'someone'}</strong> <small className="muted">{day(c.at)}</small></p>
          <p className="quote">{c.evidence}</p>{c.contact && <p className="muted">Contact: {c.contact}</p>}
          {c.own && <p className="box warn">This is your own claim. Another reviewer has to decide it.</p>}
          <label>Note to the person (shown if refused)<input maxLength={300} value={note(c.id)} onChange={(e) => setNotes({ ...notes, [c.id]: e.target.value })} /></label>
          <div className="btns"><button className="primary" disabled={busy || c.own} onClick={() => run(() => rpc('community_claim_decide', { p_claim: c.id, p_approve: true, p_note: note(c.id) || null }))}>Approve: make them owner</button>
            <button disabled={busy || c.own} onClick={() => run(() => rpc('community_claim_decide', { p_claim: c.id, p_approve: false, p_note: note(c.id) || null }))}>Refuse</button></div></div>)}
        <p className="fine">Approving makes the claimant the owner. It does not verify the community: that is a separate decision.</p></section>
      <section><h2>Corrections and removals <small>{d.requests.length}</small></h2>{d.requests.length === 0 && <p className="muted">None waiting.</p>}
        {d.requests.map((r) => <div className="req" key={r.id}><p><strong>{r.kind === 'removal' ? 'Removal' : 'Correction'}</strong> · <a href={'/communities/' + r.group.slug}>{r.group.name}</a> <small className="muted">{day(r.at)}</small></p><p className="quote">{r.message}</p>{r.contact && <p className="muted">Contact: {r.contact}</p>}
          <div className="btns"><button className="primary" disabled={busy} onClick={() => run(() => rpc('community_request_decide', { p_id: r.id, p_resolve: true, p_archive: r.kind === 'removal' }))}>{r.kind === 'removal' ? 'Remove the listing' : 'Mark as done'}</button>
            <button disabled={busy} onClick={() => run(() => rpc('community_request_decide', { p_id: r.id, p_resolve: false }))}>Decline</button></div></div>)}</section>
      <section><h2>Artist requests <small>{d.artistRequests.length}</small></h2>{d.artistRequests.length === 0 && <p className="muted">None waiting.</p>}
        {d.artistRequests.map((r) => <div className="req" key={r.id}><p><strong>{r.name}</strong> <small className="muted">{day(r.at)}</small></p>{r.note && <p className="quote">{r.note}</p>}
          {r.own && <p className="box warn">Your own request. Another reviewer has to decide it.</p>}
          <label>Web address (slug) if approved<input value={slugs[r.id] ?? slugifyArtist(r.name)} onChange={(e) => setSlugs({ ...slugs, [r.id]: e.target.value })} /></label>
          <div className="btns"><button className="primary" disabled={busy || r.own} onClick={() => run(() => rpc('community_artist_decide', { p_id: r.id, p_approve: true, p_slug: slugs[r.id] ?? slugifyArtist(r.name) }))}>Add to the shared catalogue</button>
            <button disabled={busy || r.own} onClick={() => run(() => rpc('community_artist_decide', { p_id: r.id, p_approve: false }))}>Decline</button></div></div>)}</section>
      {d.duplicates.length > 0 && <section><h2>Possible duplicates <small>{d.duplicates.length}</small></h2><p className="muted">Nothing is merged automatically. Compare them and suspend or archive one by hand if needed.</p>
        <ul className="plain">{d.duplicates.map((x, i) => <li key={i}><a href={'/communities/' + x.a.slug}>{x.a.name}</a> ({x.a.status}) ↔ <a href={'/communities/' + x.b.slug}>{x.b.name}</a> ({x.b.status}) · {x.reason}</li>)}</ul></section>}
      {d.images.length > 0 && <section><h2>Community images <small>{d.images.length}</small></h2><ul className="plain">{d.images.map((i) => <li key={i.id}><a href={'/communities/' + i.slug}>{i.name}</a> · {[i.logo && 'logo', i.banner && 'banner'].filter(Boolean).join(' + ')} · {i.status}
        {i.logo && <button className="link" disabled={busy} onClick={() => confirm('Remove the logo of ' + i.name + '?') && run(() => rpc('community_media_clear', { p_group: i.id, p_kind: 'logo' }))}>Remove logo</button>}
        {i.banner && <button className="link" disabled={busy} onClick={() => confirm('Remove the banner of ' + i.name + '?') && run(() => rpc('community_media_clear', { p_group: i.id, p_kind: 'banner' }))}>Remove banner</button>}</li>)}</ul></section>}
      {d.lapsed.length > 0 && <section><h2>Verification removed after edits <small>{d.lapsed.length}</small></h2>{d.lapsed.map((c) => <div className="req" key={c.id}><CommunityCard c={c} /><div className="btns">
          <button className="primary" disabled={busy} onClick={() => act({ p_group: c.id, p_verified: true })}>Verify again</button>
          <button disabled={busy} onClick={() => act({ p_group: c.id, p_verified: false })}>Leave unverified</button></div></div>)}</section>}
      {d.ownerless.length > 0 && <section><h2>Without an owner <small>{d.ownerless.length}</small></h2><p className="muted">Listed communities are ownerless by design. For others, an account was deleted and nobody could inherit.</p>{d.ownerless.filter((c) => !c.listed).map((c) => <div className="req" key={c.id}><CommunityCard c={c} /><div className="btns">
          <button disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'suspended' })}>Suspend</button></div></div>)}</section>}
      <section><h2>Reported <small>{d.reported.length}</small></h2>{d.reported.length === 0 && <p className="muted">No open reports.</p>}
        {d.reported.map((c) => <div className="req" key={c.id}><CommunityCard c={c} /><ReviewLinks links={c.links} /><ul className="plain">{c.reports.map((r) => <li key={r.id}><strong>{r.reason}</strong>{r.details ? ' · ' + r.details : ''}</li>)}</ul><div className="btns">
          <button disabled={busy} onClick={() => act({ p_group: c.id, p_close_reports: true })}>Dismiss reports</button>
          <button className="danger" disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'suspended', p_close_reports: true })}>Suspend</button>
          {c.verified && <button disabled={busy} onClick={() => act({ p_group: c.id, p_verified: false })}>Remove verification</button>}</div></div>)}</section>
    </>}
  </NeedsProfile></Panel>;
}
const slugifyArtist = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

/** Staff add a community they found in public sources. No owner, no members, never verified; the source and review date are recorded. */
function ListingForm({ onDone }: { onDone: () => void }) {
  const [artists, setArtists] = useState<Artist[]>([]), [sel, setSel] = useState<string[]>([]), [cat, setCat] = useState<Category>('fan_club'), [links, setLinks] = useState<Link[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: '', slug: '', scope: 'local' as Scope, country: 'ES', city: '', region: '', languages: 'en', description: '', establishedYear: '', sourceUrl: '', sourceKind: 'official_site', note: '' });
  useEffect(() => { rpc<Artist[]>('community_artists').then(setArtists).catch(() => {}); }, []);
  const intl = f.scope === 'international';
  return <form className="box form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError('');
    try { await rpc('community_listing_save', { p: { name: f.name, slug: f.slug, scope: f.scope, country: intl ? null : f.country, city: intl ? null : f.city || null, region: f.scope === 'regional' ? f.region : null, artists: sel, category: cat, languages: f.languages.split(/[,\s]+/).filter(Boolean), description: f.description, establishedYear: f.establishedYear === '' ? null : Number(f.establishedYear),
      sourceUrl: f.sourceUrl || null, sourceKind: f.sourceKind, note: f.note, links: links.map((l) => ({ ...l, private: false })) } }); onDone(); } catch (x) { setError(message(x)); } finally { setBusy(false); } }}>
    <p className="muted">Only public information from the community's own pages. Nothing private, no member lists, no copied images.</p>
    <label>Name<input required minLength={3} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: slugifyArtist(e.target.value) })} /></label>
    <label>Web address<input required pattern="[a-z0-9]+(-[a-z0-9]+)*" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} /></label>
    <ArtistsPicker artists={artists} value={sel} onChange={setSel} />
    <CategoryPicker primary={cat} secondary={[]} onChange={(p) => setCat(p)} />
    <label>Reach<select value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value as Scope })}>{(Object.keys(SCOPE_LABEL) as Scope[]).map((x) => <option key={x} value={x}>{SCOPE_LABEL[x]}</option>)}</select></label>
    {!intl && <div className="row2"><label>Country<select value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })}>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label><label>City<input required={f.scope === 'local'} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label></div>}
    {f.scope === 'regional' && <label>Region<input required value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} /></label>}
    <label>Established (optional)<input type="number" min={1800} max={new Date().getFullYear()} step={1} placeholder="e.g. 2011" value={f.establishedYear} onChange={(e) => setF({ ...f, establishedYear: e.target.value })} /></label>
    <label>Description<textarea rows={3} maxLength={2000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
    <LinksEditor links={links} onChange={setLinks} /><p className="fine">Listed communities only have public links.</p>
    <label>Where did you find it?<input type="url" placeholder="https://" value={f.sourceUrl} onChange={(e) => setF({ ...f, sourceUrl: e.target.value })} /></label>
    <label>Source<select value={f.sourceKind} onChange={(e) => setF({ ...f, sourceKind: e.target.value })}><option value="official_site">The community's own site</option><option value="social_profile">Its public social profile</option><option value="press">Press</option><option value="other">Other</option></select></label>
    <label>Internal note<input maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
    <button className="primary" disabled={busy}>Add listed community</button><p role="alert" className="error">{error}</p>
  </form>;
}
