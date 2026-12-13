import { useCallback, useEffect, useState } from 'react';
import { message, rank, rpc, safeHref, type Community, type Event, type Link, type Mode, type Role } from '../api';
import { countryName } from '../countries';
import { LinksEditor, ModePicker, linkProblem } from './Forms';
import { NeedsProfile } from './Account';
import { Panel, useGoBack } from './Shell';
import { CommunityCard } from './Directory';

type AdminData = Community & { myRole: Role; links: Link[]; events: Event[]; openReports: number;
  requests: { id: string; name: string; message: string; at: string }[];
  members: { ref: string; self: boolean; name: string; role: Role; since: string }[]; verificationLapsed: boolean;
  invites: { id: string; expiresAt: string; uses: number; maxUses: number }[] | null };
const day = (d: string) => new Date(d).toLocaleDateString('en', { day: 'numeric', month: 'short' });

/** Community administration. Every action is checked again by the database; the UI only hides what you cannot do. */
export function Admin({ id }: { id: string }) {
  const back = useGoBack('/my-communities');
  return <Panel title="Manage community" onBack={back} wide><NeedsProfile why="Sign in to manage your community."><AdminBody id={id} /></NeedsProfile></Panel>;
}
function AdminBody({ id }: { id: string }) {
  const [d, setD] = useState<AdminData | null>(null), [error, setError] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(() => rpc<AdminData>('community_admin', { p_group: id }).then(setD).catch((e) => setError(message(e))), [id]);
  useEffect(() => { void load(); }, [load]);
  async function act(fn: () => Promise<unknown>, done = '') {
    setBusy(true); setError(''); setNote('');
    try { await fn(); setNote(done); await load(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  if (!d) return error ? <><p className="error" role="alert">{error}</p><button onClick={() => { setError(''); void load(); }}>Try again</button></> : <p className="muted" role="status">Loading…</p>;
  const mine = rank(d.myRole), canAdmin = mine >= 3;
  return <div className="admin">
    <CommunityCard c={d} />
    <p className="muted">Your role: <strong>{d.myRole}</strong> · {countryName(d.country)} · {d.status === 'published' ? 'Published' : d.status === 'pending_review' ? 'Waiting for review' : d.status}{d.verified ? ' · Verified' : ''}</p>
    {d.verificationLapsed && <p className="box warn">Verification was removed because the name, description, rules, city or links changed. The We Are Here team will review the community again.</p>}
    {d.status === 'suspended' && <p className="box warn">This community is suspended: its settings are frozen until the We Are Here team reviews it.</p>}
    {note && <p className="box ok" role="status">{note}</p>}
    {error && <p className="error" role="alert">{error}</p>}

    <details className="fold" open><summary>Requests <small>{d.requests.length}</small></summary>
      {d.requests.length === 0 ? <p className="muted">No pending requests.</p> : d.requests.map((r) => <div className="req" key={r.id}>
        <p><strong>{r.name}</strong> <small className="muted">{day(r.at)}</small></p>{r.message && <p className="quote">{r.message}</p>}
        <div className="btns"><button className="primary" disabled={busy} onClick={() => act(() => rpc('community_decide', { p_request: r.id, p_approve: true }), r.name + ' is now a member.')}>Approve</button>
          <button disabled={busy} onClick={() => act(() => rpc('community_decide', { p_request: r.id, p_approve: false }), 'Request declined.')}>Decline</button></div>
      </div>)}
    </details>

    <details className="fold"><summary>Members <small>{d.members.length}</small></summary>
      <ul className="members">{d.members.map((m) => {
        const manageable = !m.self && rank(m.role) < mine;
        return <li key={m.ref}><span>{m.name}</span>
          {canAdmin && manageable ? <select aria-label={'Role of ' + m.name} value={m.role} disabled={busy} onChange={(e) => act(() => rpc('community_set_role', { p_group: d.id, p_member: m.ref, p_role: e.target.value }), 'Role updated.')}>
            {(['admin', 'moderator', 'member'] as Role[]).filter((r) => rank(r) < mine).map((r) => <option key={r}>{r}</option>)}
            {!(['admin', 'moderator', 'member'] as Role[]).filter((r) => rank(r) < mine).includes(m.role) && <option>{m.role}</option>}
          </select> : <span className="role">{m.role}</span>}
          {manageable && <button className="link" disabled={busy} onClick={() => confirm('Remove ' + m.name + '?') && act(() => rpc('community_remove_member', { p_group: d.id, p_member: m.ref }), 'Member removed.')}>Remove</button>}
          {d.myRole === 'owner' && !m.self && <button className="link" disabled={busy} onClick={() => confirm(`Make ${m.name} the owner? You will become an administrator.`) && act(() => rpc('community_transfer', { p_group: d.id, p_member: m.ref }), 'Ownership transferred.')}>Make owner</button>}
        </li>; })}</ul>
    </details>

    {canAdmin && <Settings d={d} busy={busy} act={act} />}
    {canAdmin && <details className="fold"><summary>Platforms and links</summary><LinksForm d={d} busy={busy} act={act} /></details>}
    {canAdmin && <details className="fold"><summary>Invitations</summary><Invites d={d} busy={busy} act={act} /></details>}
    {canAdmin && <details className="fold"><summary>Events <small>{d.events.length}</small></summary><Events d={d} busy={busy} act={act} /></details>}
    <details className="fold"><summary>Reports</summary><p>{d.openReports ? `${d.openReports} open ${d.openReports === 1 ? 'report' : 'reports'} about this community. The We Are Here team reviews them.` : 'No open reports.'}</p></details>
    {d.myRole === 'owner' && <details className="fold"><summary>Archive community</summary><p>Hides the community from everyone. Only the We Are Here team can restore it.</p>
      <button className="danger" disabled={busy} onClick={() => confirm('Archive this community?') && act(() => rpc('community_archive', { p_group: d.id }), 'Community archived.')}>Archive</button></details>}
    <p className="fine">Verification is granted only by the We Are Here team, never by community administrators.</p>
  </div>;
}
type Act = (fn: () => Promise<unknown>, done?: string) => Promise<void>;
function Settings({ d, busy, act }: { d: AdminData; busy: boolean; act: Act }) {
  const [f, setF] = useState({ name: d.name, description: d.description, rules: d.rules, city: d.city || '', languages: d.languages.join(', '), membershipMode: d.membershipMode as Mode, visibility: d.visibility });
  return <details className="fold"><summary>Settings</summary>
    <form className="form" onSubmit={(e) => { e.preventDefault(); void act(() => rpc('community_update', { p_group: d.id, p: { ...f, city: f.city || null, languages: f.languages.split(/[,\s]+/).filter(Boolean) } }), 'Settings saved.'); }}>
      <label>Name<input required minLength={3} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label>City<input maxLength={80} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
      <label>Languages<input value={f.languages} onChange={(e) => setF({ ...f, languages: e.target.value })} /></label>
      <label>Description<textarea rows={4} maxLength={2000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <label>Rules<textarea rows={3} maxLength={2000} value={f.rules} onChange={(e) => setF({ ...f, rules: e.target.value })} /></label>
      <ModePicker value={f.membershipMode} onChange={(m) => setF({ ...f, membershipMode: m })} />
      <label>Visibility<select value={f.visibility} onChange={(e) => setF({ ...f, visibility: e.target.value as 'public' | 'unlisted' })}><option value="public">Public: on the globe and in the directory</option><option value="unlisted">Unlisted: only people with the link</option></select></label>
      <button className="primary" disabled={busy}>Save settings</button>
    </form></details>;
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
    <button disabled={busy} onClick={() => act(async () => { const t = await rpc<string>('community_invite_create', { p_group: d.id, p_days: days, p_max_uses: uses }); setMade(`${location.origin}/community/${d.slug}#invite=${t}`); /* a fragment: never sent to servers, logs or analytics */ }, 'Invitation created.')}>Create invitation link</button>
    {made && <p className="box"><input readOnly value={made} aria-label="Invitation link" onFocus={(e) => e.target.select()} /><button onClick={() => navigator.clipboard?.writeText(made)}>Copy</button></p>}
    {(d.invites || []).length > 0 && <ul className="plain">{d.invites!.map((i) => <li key={i.id}>Expires {day(i.expiresAt)} · used {i.uses}/{i.maxUses} <button className="link" disabled={busy} onClick={() => act(() => rpc('community_invite_revoke', { p_invite: i.id }), 'Invitation revoked.')}>Revoke</button></li>)}</ul>}
  </>;
}
function Events({ d, busy, act }: { d: AdminData; busy: boolean; act: Act }) {
  const [f, setF] = useState({ title: '', date: '', city: '', url: '' });
  return <>
    <ul className="plain">{d.events.map((e) => <li key={e.id}>{e.startsOn} · {e.title}{e.city ? ' · ' + e.city : ''} <button className="link" disabled={busy} onClick={() => act(() => rpc('community_event_remove', { p_event: e.id }))}>Remove</button></li>)}</ul>
    <form className="form" onSubmit={(e) => { e.preventDefault(); void act(() => rpc('community_event_add', { p_group: d.id, p_title: f.title, p_starts_on: f.date, p_city: f.city || null, p_url: f.url || null }).then(() => setF({ title: '', date: '', city: '', url: '' })), 'Event added.'); }}>
      <label>Title<input required minLength={3} maxLength={100} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Meet-up before the show" /></label>
      <div className="row2"><label>Date<input required type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label><label>City<input maxLength={80} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label></div>
      <label>Link (optional)<input type="url" placeholder="https://" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></label>
      <button disabled={busy}>Add event</button>
    </form></>;
}

/** Links of a community under review, as text: staff check them before publishing. Opening them is a deliberate click. */
function ReviewLinks({ links }: { links?: { platform: string; url: string; private: boolean }[] }) {
  if (!links?.length) return <p className="fine">No links.</p>;
  return <ul className="plain">{links.map((l, i) => <li key={i}><strong>{l.platform}</strong>{l.private ? ' (members only)' : ''}: {safeHref(l.url) ? <a href={safeHref(l.url)} target="_blank" rel="noopener noreferrer nofollow ugc">{l.url}</a> : l.url}</li>)}</ul>;
}
/** Oneko staff: publish new communities, verify, handle reports. The database refuses this for everyone else. */
export function Review() {
  const back = useGoBack('/');
  type Q = Community & { links?: { platform: string; url: string; private: boolean }[] };
  const [d, setD] = useState<{ pending: (Q & { createdAt: string })[]; reported: (Q & { reports: { id: string; reason: string; details: string }[] })[]; lapsed: Community[]; ownerless: Community[] } | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(() => rpc<typeof d>('community_review_queue').then(setD).catch((e) => setError(message(e))), []);
  useEffect(() => { void load(); }, [load]);
  const act = async (args: Record<string, unknown>) => { setBusy(true); setError(''); try { await rpc('community_review', args); await load(); } catch (e) { setError(message(e)); } finally { setBusy(false); } };
  return <Panel title="Review" onBack={back} wide><NeedsProfile why="Sign in with a team account.">
    {error && <p className="error" role="alert">{error}</p>}
    {d && <>
      <section><h2>Waiting for review <small>{d.pending.length}</small></h2>{d.pending.length === 0 && <p className="muted">Nothing to review.</p>}
        {d.pending.map((c) => <div className="req" key={c.id}><CommunityCard c={c} />{c.description && <p className="quote">{c.description}</p>}<ReviewLinks links={c.links} /><div className="btns">
          <button className="primary" disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'published' })}>Publish</button>
          <button disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'published', p_verified: true })}>Publish and verify</button>
          <button className="danger" disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'suspended' })}>Reject</button></div></div>)}</section>
      {d.lapsed.length > 0 && <section><h2>Verification removed after edits <small>{d.lapsed.length}</small></h2>{d.lapsed.map((c) => <div className="req" key={c.id}><CommunityCard c={c} /><div className="btns">
          <button className="primary" disabled={busy} onClick={() => act({ p_group: c.id, p_verified: true })}>Verify again</button>
          <button disabled={busy} onClick={() => act({ p_group: c.id, p_verified: false })}>Leave unverified</button></div></div>)}</section>}
      {d.ownerless.length > 0 && <section><h2>Without an owner <small>{d.ownerless.length}</small></h2><p className="muted">An account was deleted and nobody could inherit. Decide whether to archive or suspend.</p>{d.ownerless.map((c) => <div className="req" key={c.id}><CommunityCard c={c} /><div className="btns">
          <button disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'suspended' })}>Suspend</button></div></div>)}</section>}
      <section><h2>Reported <small>{d.reported.length}</small></h2>{d.reported.length === 0 && <p className="muted">No open reports.</p>}
        {d.reported.map((c) => <div className="req" key={c.id}><CommunityCard c={c} /><ReviewLinks links={c.links} /><ul className="plain">{c.reports.map((r) => <li key={r.id}><strong>{r.reason}</strong>{r.details ? ' · ' + r.details : ''}</li>)}</ul><div className="btns">
          <button disabled={busy} onClick={() => act({ p_group: c.id, p_close_reports: true })}>Dismiss reports</button>
          <button className="danger" disabled={busy} onClick={() => act({ p_group: c.id, p_status: 'suspended', p_close_reports: true })}>Suspend</button>
          {c.verified && <button disabled={busy} onClick={() => act({ p_group: c.id, p_verified: false })}>Remove verification</button>}</div></div>)}</section>
    </>}
  </NeedsProfile></Panel>;
}
