import { useCallback, useEffect, useState } from 'react';
import { message, rank, rpc, type CommunityPage } from '../api';
import { countryName, countrySlug, flag } from '../countries';
import { useSession } from '../auth';
import { MODE_LABEL, Monogram, PLATFORM_LABEL } from './Directory';
import { NeedsProfile } from './Account';
import { Panel, useGoBack } from './Shell';
import { ShieldIcon } from './Icons';
import { track } from '../analytics';

const LANG = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; } })();
const langName = (l: string) => { try { return LANG?.of(l) || l; } catch { return l; } };
const date = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function CommunityView({ slug }: { slug: string }) {
  const { userId } = useSession();
  const [c, setC] = useState<CommunityPage | null | undefined>(undefined), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [note, setNote] = useState(''), [msg, setMsg] = useState(''), [reporting, setReporting] = useState(false);
  const invite = new URLSearchParams(location.search).get('invite');
  const back = useGoBack('/');
  const load = useCallback(() => rpc<CommunityPage | null>('community_get', { p_slug: slug }).then(setC).catch((e) => setError(message(e))), [slug]);
  useEffect(() => { setC(undefined); void load(); }, [load, userId]);
  useEffect(() => { if (c) { document.title = `${c.name} · We Are Here`; track('community_viewed', { mode: c.membershipMode }); } }, [c]);
  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true); setError(''); setNote('');
    try { await fn(); if (done) setNote(done); await load(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  if (c === undefined) return <Panel title="Community" onBack={back} wide><p className="muted">{error || 'Loading…'}</p></Panel>;
  if (c === null) return <Panel title="Community not found" onBack={back} wide><p>This community does not exist, is not public yet, or was removed.</p></Panel>;
  const me = c.me, member = !!me.role;
  const joinBox = () => {
    if (member) return <div className="box ok"><p>You are a {me.role} of this community.</p>
      {me.role !== 'owner' && <button disabled={busy} onClick={() => confirm('Leave this community?') && act(() => rpc('community_leave', { p_group: c.id }), 'You left the community.')}>Leave community</button>}</div>;
    if (c.status !== 'published') return null;
    if (me.request === 'pending') return <div className="box"><p>Your request is waiting for an administrator.</p><button disabled={busy} onClick={() => act(() => rpc('community_withdraw', { p_group: c.id }))}>Withdraw request</button></div>;
    if (invite) return <NeedsProfile why="Accept this invitation to join."><button className="primary" disabled={busy} onClick={() => act(() => rpc('community_join', { p_slug: c.slug, p_invite: invite }).then(() => history.replaceState(null, '', location.pathname)), 'Welcome! You are now a member.')}>Accept invitation</button></NeedsProfile>;
    if (c.membershipMode === 'directory') return <p className="box">This community is listed for information. Contact it through its own channels{c.links.length ? ' below' : ''}.</p>;
    if (c.membershipMode === 'invite') return <p className="box">Invite only. Ask an administrator of this community for an invitation link.</p>;
    if (c.membershipMode === 'open') return <NeedsProfile why="Join this community to see its private links."><button className="primary" disabled={busy} onClick={() => act(() => rpc('community_join', { p_slug: c.slug }), 'Welcome! You are now a member.')}>Join community</button></NeedsProfile>;
    return <NeedsProfile why="Ask to join this community.">
      <form className="box" onSubmit={(e) => { e.preventDefault(); void act(() => rpc('community_join', { p_slug: c.slug, p_message: msg }).then(() => track('join_requested')), 'Request sent. An administrator will review it.'); }}>
        <label>Message to the administrators (optional)<textarea maxLength={500} rows={3} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Say hello: where you are from, which shows you have been to…" /></label>
        <button className="primary" disabled={busy}>Request to join</button>
      </form></NeedsProfile>;
  };
  return <Panel title={c.name} onBack={back} wide>
    <div className="hero">
      <Monogram c={c} size={64} />
      <div>
        <p className="kicker">{c.artist.name}</p>
        <p><span aria-hidden="true">{flag(c.country)}</span> <a href={`/${c.artist.slug}/${countrySlug(c.country)}`}>{countryName(c.country)}</a>{c.city ? ' · ' + c.city : ''}</p>
        <p className="muted">{c.memberCount} {c.memberCount === 1 ? 'member' : 'members'} · {MODE_LABEL[c.membershipMode]}{c.verified ? '' : ' · Not verified'}</p>
      </div>
    </div>
    {c.verified && <p className="badge"><ShieldIcon /> Verified by We Are Here</p>}
    {c.status === 'pending_review' && <p className="box warn">Waiting for review. Only you and your team can see this page until it is approved.</p>}
    {c.status === 'suspended' && <p className="box warn">This community is suspended and hidden from the public.</p>}
    {rank(me.role) >= 2 && <a className="manage" href={'/admin/community/' + c.id}>Manage community</a>}
    {me.platformAdmin && <a className="manage" href="/admin/review">Platform review</a>}
    {c.description && <p className="desc">{c.description}</p>}
    {c.languages.length > 0 && <p className="muted">Languages: {c.languages.map(langName).join(', ')}</p>}
    {note && <p className="box ok" role="status">{note}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {joinBox()}
    {(c.links.length > 0 || c.hiddenLinks > 0) && <section><h2>Where to find them</h2>
      <ul className="links">{c.links.map((l, i) => <li key={i}><a href={l.url} target="_blank" rel="noopener noreferrer nofollow ugc">{PLATFORM_LABEL[l.platform]}{l.label && l.label !== l.platform ? ' · ' + l.label : ''}</a>{l.private && <small> · members only</small>}</li>)}</ul>
      {c.hiddenLinks > 0 && <p className="muted">{c.hiddenLinks} private {c.hiddenLinks === 1 ? 'link is' : 'links are'} shown to members only.</p>}
    </section>}
    {c.events.length > 0 && <section><h2>Upcoming</h2><ul className="events">{c.events.map((e) => <li key={e.id}><strong>{date(e.startsOn)}</strong> {e.url ? <a href={e.url} target="_blank" rel="noopener noreferrer nofollow ugc">{e.title}</a> : e.title}{e.city ? ' · ' + e.city : ''}</li>)}</ul></section>}
    {c.rules && <details className="fold" open><summary>Community rules</summary><p className="desc">{c.rules}</p></details>}
    <div className="report-row">{reporting
      ? <NeedsProfile why="Sign in to report this community."><ReportForm id={c.id} onDone={() => { setReporting(false); setNote('Thanks. The We Are Here team will review your report.'); }} /></NeedsProfile>
      : <button className="link" onClick={() => setReporting(true)}>Report this community</button>}</div>
  </Panel>;
}
function ReportForm({ id, onDone }: { id: string; onDone: () => void }) {
  const [reason, setReason] = useState('spam'), [details, setDetails] = useState(''), [error, setError] = useState('');
  return <form className="box" onSubmit={async (e) => { e.preventDefault(); try { await rpc('community_report', { p_group: id, p_reason: reason, p_details: details }); onDone(); } catch (x) { setError(message(x)); } }}>
    <label>Reason<select value={reason} onChange={(e) => setReason(e.target.value)}>
      {[['spam', 'Spam'], ['scam', 'Scam or fraud'], ['harmful', 'Harmful or hateful'], ['impersonation', 'Impersonation'], ['minors', 'Puts minors at risk'], ['other', 'Something else']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select></label>
    <label>Details (optional)<textarea rows={3} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} /></label>
    <button className="primary">Send report</button><p role="alert" className="error">{error}</p>
  </form>;
}
