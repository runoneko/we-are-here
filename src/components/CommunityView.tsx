import { useCallback, useEffect, useState } from 'react';
import { message, rank, rpc, safeHref, CATEGORY_LABEL, SCOPE_LABEL, KIND_LABEL, type CommunityPage } from '../api';
import { clearInvite, loadInvite } from '../boot';
import { useCaptcha } from '../captcha';
import { countrySlug, flag } from '../countries';
import { useSession } from '../auth';
import { MODE_LABEL, Logo, PLATFORM_LABEL, memberLabel, where } from './Directory';
import { NeedsProfile } from './Account';
import { Panel, useGoBack } from './Shell';
import { LockIcon, PlatformIcon, ShareIcon, ShieldIcon } from './Icons';
import { SaveButton } from './ui';
import { mediaUrl, useMeta } from '../seo';
import { track } from '../analytics';

const LANG = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; } })();
const langName = (l: string) => { try { return LANG?.of(l) || l; } catch { return l; } };
const date = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function CommunityView({ slug }: { slug: string }) {
  const { userId } = useSession();
  const [c, setC] = useState<CommunityPage | null | undefined>(undefined), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [note, setNote] = useState(''), [reporting, setReporting] = useState(false);
  // The invitation was moved out of the address bar by boot.ts and waits in this browser's storage, for this community only.
  const [invite, setInvite] = useState<string | null>(() => loadInvite(slug));
  useEffect(() => { const f = () => setInvite(loadInvite(slug)); f(); window.addEventListener('wah:invite', f); return () => window.removeEventListener('wah:invite', f); }, [slug]);
  const back = useGoBack('/communities');
  const load = useCallback(() => rpc<CommunityPage | null>('community_get', { p_slug: slug }).then(setC).catch((e) => setError(message(e))), [slug]);
  useEffect(() => { setC(undefined); void load(); }, [load, userId]);
  useEffect(() => { if (c) track('community_viewed', { mode: c.membershipMode }); }, [c]);
  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true); setError(''); setNote('');
    try { await fn(); if (done) setNote(done); await load(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  if (c === undefined) return <Panel title="Community" onBack={back} wide>{error
    ? <><p className="error" role="alert">{error}</p><button onClick={() => { setError(''); void load(); }}>Try again</button></>
    : <p className="muted" role="status">Loading…</p>}</Panel>;
  if (c === null) return <><Noindex /><Panel title="Community not found" onBack={back} wide><p>This community does not exist, is not public yet, or was removed.</p><a className="primary" href="/communities">Browse the directory</a></Panel></>;
  const me = c.me, member = !!me.role;
  const joinBox = () => {
    if (member) return <div className="box ok"><p>You are a {me.role} of this community.</p>
      {me.role !== 'owner' && <button disabled={busy} onClick={() => confirm('Leave this community?') && act(() => rpc('community_leave', { p_group: c.id }), 'You left the community.')}>Leave community</button>}</div>;
    if (c.status !== 'published') return null;
    if (me.request === 'pending') return <div className="box"><p>Your request is waiting for an administrator.</p><button disabled={busy} onClick={() => act(() => rpc('community_withdraw', { p_group: c.id }))}>Withdraw request</button></div>;
    if (invite) return <NeedsProfile why="Accept this invitation to join."><button className="primary" disabled={busy} onClick={() => act(() => rpc('community_join', { p_slug: c.slug, p_invite: invite }).then(() => { clearInvite(); setInvite(null); }, (e) => { if (/INVITE_INVALID/.test(String(e?.message))) { clearInvite(); setInvite(null); } throw e; }), 'Welcome! You are now a member.')}>Accept invitation</button></NeedsProfile>;
    if (c.membershipMode === 'directory') return <p className="box">This community is listed for information. Contact it through its own channels{c.links.length ? ' below' : ''}.</p>;
    if (c.membershipMode === 'invite') return <p className="box">Invite only. Ask an administrator of this community for an invitation link.</p>;
    if (c.membershipMode === 'open') return <NeedsProfile why="Join this community to see its private links."><OpenJoin slug={c.slug} busy={busy} act={act} /></NeedsProfile>;
    return <NeedsProfile why="Ask to join this community."><RequestJoin slug={c.slug} busy={busy} act={act} /></NeedsProfile>;
  };
  const listed = c.management === 'listed', publicPage = c.status === 'published' && c.visibility === 'public';
  const artists = c.artists?.length ? c.artists : c.artist ? [c.artist] : [];
  const sections = (['participation', 'information'] as const).map((p) => ({ p, ls: c.links.filter((l) => (l.purpose || 'participation') === p && safeHref(l.url)) })).filter((x) => x.ls.length);
  return <Panel title={c.name} onBack={back} wide>
    <CommunityMeta c={c} publicPage={publicPage} />
    {c.media?.banner && <img className="banner" src={mediaUrl(c.slug, 'banner', c.media.v)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />}
    <div className="hero">
      <Logo c={c} size={72} />
      <div>
        <p className="kicker">{CATEGORY_LABEL[c.category]} · {SCOPE_LABEL[c.scope]}</p>
        <p className="who">{artists.map((a, i) => <span key={a.slug}>{i > 0 && ', '}<a href={'/artists/' + a.slug}>{a.name}</a></span>)}{artists.length === 0 && <span className="muted">Open to every artist</span>}</p>
        <p><span aria-hidden="true">{c.country ? flag(c.country) : ''}</span> {c.country ? <a href={'/countries/' + countrySlug(c.country)}>{where(c)}</a> : 'International'}{c.establishedYear != null && <span className="muted"> · Est. {c.establishedYear}</span>}</p>
      </div>
    </div>
    <p className="state-line">
      {c.verified ? <span className="badge"><ShieldIcon /> Verified by We Are Here</span> : listed ? <span className="tag">Listed · not managed</span> : <span className="tag">Not verified</span>}
      {memberLabel(c.memberCount) && <span className="muted">{memberLabel(c.memberCount)}</span>}
      {!listed && <span className="muted">{MODE_LABEL[c.membershipMode]}</span>}
    </p>
    {c.status === 'pending_review' && <p className="box warn">Waiting for review. Only you and your team can see this page until it is approved.</p>}
    {c.status === 'suspended' && <p className="box warn">This community is suspended and hidden from the public.</p>}
    {c.visibility === 'unlisted' && <p className="box">Unlisted: only people with this link can see it, and search engines are asked to ignore it.</p>}
    <div className="actions" role="group" aria-label="Actions">
      <SaveButton c={c} />
      <ShareButton name={c.name} />
      {!reporting && <button className="ghost" onClick={() => setReporting(true)}><span className="sr">Report this community</span><span aria-hidden="true">Report</span></button>}
    </div>
    {rank(me.role) >= 2 && <a className="manage" href={'/admin/community/' + c.id}>Manage community</a>}
    {me.platformAdmin && <a className="manage" href="/admin/review">Platform review</a>}
    {c.description && <p className="desc">{c.description}</p>}
    {c.languages.length > 0 && <p className="muted">Languages: {c.languages.map(langName).join(', ')}</p>}
    {note && <p className="box ok" role="status">{note}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {listed ? <ListedBox c={c} onDone={(t) => setNote(t)} reload={load} /> : joinBox()}
    {(sections.length > 0 || c.hiddenLinks > 0) && <section><h2>Where to find them</h2>
      {sections.map(({ p, ls }) => <div key={p}><h3 className="sub">{p === 'participation' ? 'Join the conversation' : 'Follow for news'}</h3>
        <ul className="links">{ls.map((l, i) => <li key={i}><a href={safeHref(l.url)} target="_blank" rel="noopener noreferrer nofollow ugc"><PlatformIcon platform={l.platform} /><span>{PLATFORM_LABEL[l.platform] || l.platform}{l.label && l.label.toLowerCase() !== l.platform ? ' · ' + l.label : ''}</span>{l.private && <small className="lock"><LockIcon /> members only</small>}</a></li>)}</ul></div>)}
      {c.hiddenLinks > 0 && <p className="muted">{c.hiddenLinks} private {c.hiddenLinks === 1 ? 'link is' : 'links are'} shown to members only.</p>}
      <p className="fine">Links open the platform's own site. Joining there is up to you: We Are Here never adds you to a group.</p>
    </section>}
    {c.events.length > 0 && <section><h2>Upcoming</h2><ul className="events">{c.events.map((e) => <li key={e.id}><strong>{date(e.startsOn)}</strong> {safeHref(e.url) ? <a href={safeHref(e.url)} target="_blank" rel="noopener noreferrer nofollow ugc">{e.title}</a> : e.title}{e.city ? ' · ' + e.city : ''}{e.kind ? <span className="tag">{KIND_LABEL[e.kind]}</span> : null}{e.membersOnly ? <span className="tag">Members only</span> : null}</li>)}</ul>
      <p className="fine">Fan-organised. Not an official event by any artist.</p></section>}
    {c.rules && <details className="fold" open><summary>Community rules</summary><p className="desc">{c.rules}</p></details>}
    {reporting && <NeedsProfile why="Sign in to report this community."><ReportForm id={c.id} onDone={() => { setReporting(false); setNote('Thanks. The We Are Here team will review your report.'); }} /></NeedsProfile>}
    {listed && <p className="fine">Information on this page was collected from public sources by the We Are Here team{c.listing?.reviewedAt ? ` and last checked on ${new Date(c.listing.reviewedAt).toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}.</p>}
  </Panel>;
}
type Act = (fn: () => Promise<unknown>, done?: string) => Promise<void>;
function OpenJoin({ slug, busy, act }: { slug: string; busy: boolean; act: Act }) {
  const cap = useCaptcha('join');
  return <div>{cap.widget}<button className="primary" disabled={busy || !cap.ready} onClick={() => act(async () => { const p_ticket = await cap.ticket(); await rpc('community_join', { p_slug: slug, p_ticket }); }, 'Welcome! You are now a member.')}>Join community</button></div>;
}
function RequestJoin({ slug, busy, act }: { slug: string; busy: boolean; act: Act }) {
  const [msg, setMsg] = useState(''), cap = useCaptcha('join');
  return <form className="box" onSubmit={(e) => { e.preventDefault(); void act(async () => { const p_ticket = await cap.ticket(); await rpc('community_join', { p_slug: slug, p_message: msg, p_ticket }); track('join_requested'); }, 'Request sent. An administrator will review it.'); }}>
    <label>Message to the administrators (optional)<textarea maxLength={500} rows={3} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Say hello: where you are from, which shows you have been to…" /></label>
    {cap.widget}
    <button className="primary" disabled={busy || !cap.ready}>Request to join</button>
  </form>;
}
function ReportForm({ id, onDone }: { id: string; onDone: () => void }) {
  const [reason, setReason] = useState('spam'), [details, setDetails] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), cap = useCaptcha('report');
  return <form className="box" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); try { const p_ticket = await cap.ticket(); await rpc('community_report', { p_group: id, p_reason: reason, p_details: details, p_ticket }); onDone(); } catch (x) { setError(message(x)); } finally { setBusy(false); } }}>
    <label>Reason<select value={reason} onChange={(e) => setReason(e.target.value)}>
      {[['spam', 'Spam'], ['scam', 'Scam or fraud'], ['harmful', 'Harmful or hateful'], ['impersonation', 'Impersonation'], ['minors', 'Puts minors at risk'], ['other', 'Something else']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select></label>
    <label>Details (optional)<textarea rows={3} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} /></label>
    {cap.widget}
    <button className="primary" disabled={busy || !cap.ready}>Send report</button><p role="alert" className="error">{error}</p>
  </form>;
}

/** Title, description, canonical and robots. Anything that is not public and published is never indexable. */
function CommunityMeta({ c, publicPage }: { c: CommunityPage; publicPage: boolean }) {
  useMeta({ title: `${c.name} · We Are Here`, description: (c.description || `${c.name}: a fan community on We Are Here.`).replace(/\s+/g, ' '), path: '/communities/' + c.slug, noindex: !publicPage });
  return null;
}
function ShareButton({ name }: { name: string }) {
  const [done, setDone] = useState('');
  const url = location.origin + location.pathname;                        // never the query string or fragment: no invitation tokens or filters travel with a shared link
  return <button className="ghost" onClick={async () => {
    try { if (navigator.share) { await navigator.share({ title: name, url }); return; } await navigator.clipboard.writeText(url); setDone('Link copied'); setTimeout(() => setDone(''), 2000); } catch { /* cancelled */ }
  }}><ShareIcon /><span>{done || 'Share'}</span></button>;
}
/** Listed community: no membership here. Claim it, or ask for a correction or removal. */
function ListedBox({ c, onDone, reload }: { c: CommunityPage; onDone: (t: string) => void; reload: () => Promise<unknown> }) {
  const [mode, setMode] = useState<'' | 'claim' | 'correction' | 'removal'>('');
  return <div className="box listed">
    <p><strong>Listed, not managed.</strong> The We Are Here team added this community from public information. It has no owner here, so there is no membership, no join requests and no private links. Contact it through its own channels below.</p>
    {c.me.claim === 'pending' ? <p className="muted">Your claim is waiting for review.</p> : !mode && <div className="btns">
      {c.claimable !== false && <button className="primary" onClick={() => setMode('claim')}>Claim this community</button>}
      <button onClick={() => setMode('correction')}>Request a correction</button><button className="link" onClick={() => setMode('removal')}>Ask to remove it</button></div>}
    {mode === 'claim' && <NeedsProfile why="Sign in to claim this community."><ClaimForm id={c.id} onDone={() => { setMode(''); onDone('Claim sent. The We Are Here team will review your evidence privately.'); void reload(); }} onCancel={() => setMode('')} /></NeedsProfile>}
    {(mode === 'correction' || mode === 'removal') && <NeedsProfile why="Sign in to send a request."><ChangeForm id={c.id} kind={mode} onDone={() => { setMode(''); onDone('Thanks. The We Are Here team will look at your request.'); }} onCancel={() => setMode('')} /></NeedsProfile>}
  </div>;
}
function ClaimForm({ id, onDone, onCancel }: { id: string; onDone: () => void; onCancel: () => void }) {
  const [ev, setEv] = useState(''), [contact, setContact] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), cap = useCaptcha('claim');
  return <form className="form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); try { const p_ticket = await cap.ticket(); await rpc('community_claim_start', { p_group: id, p_evidence: ev, p_contact: contact || null, p_ticket }); onDone(); } catch (x) { setError(message(x)); } finally { setBusy(false); } }}>
    <label>How can we confirm you run this community?<textarea required minLength={20} maxLength={2000} rows={5} value={ev} onChange={(e) => setEv(e.target.value)} placeholder="For example: you are an administrator of its Instagram account, you created its group, or you can post a code on its page." /></label>
    <label>How can we reach you? (optional)<input maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} placeholder="An email address or a handle" /></label>
    <p className="fine">Only the We Are Here team reads this, and only to decide this claim. It is never shown publicly. Approval is a human decision and can be refused.</p>
    {cap.widget}<div className="btns"><button className="primary" disabled={busy || !cap.ready}>Send claim</button><button type="button" onClick={onCancel}>Cancel</button></div><p role="alert" className="error">{error}</p>
  </form>;
}
function ChangeForm({ id, kind, onDone, onCancel }: { id: string; kind: 'correction' | 'removal'; onDone: () => void; onCancel: () => void }) {
  const [msg, setMsg] = useState(''), [contact, setContact] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), cap = useCaptcha('request');
  return <form className="form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); try { const p_ticket = await cap.ticket(); await rpc('community_change_request', { p_group: id, p_kind: kind, p_message: msg, p_contact: contact || null, p_ticket }); onDone(); } catch (x) { setError(message(x)); } finally { setBusy(false); } }}>
    <label>{kind === 'removal' ? 'Why should this listing be removed?' : 'What should be corrected?'}<textarea required minLength={10} maxLength={1000} rows={4} value={msg} onChange={(e) => setMsg(e.target.value)} /></label>
    <label>How can we reach you? (optional)<input maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} /></label>
    {cap.widget}<div className="btns"><button className="primary" disabled={busy || !cap.ready}>Send request</button><button type="button" onClick={onCancel}>Cancel</button></div><p role="alert" className="error">{error}</p>
  </form>;
}

function Noindex() { useMeta({ title: 'Not found · We Are Here', noindex: true }); return null; }
