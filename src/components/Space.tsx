import { useEffect, useState } from 'react';
import { message, rank, rpc, type Community, type Role } from '../api';
import { useSession } from '../auth';
import { clearLocalSaved, localSaved, useSaved } from '../favorites';
import { useMeta } from '../seo';
import { CommunityCard } from './Directory';
import { ProfileForm, SignIn } from './Account';
import { ProfilePage } from './ProfilePage';
import { Empty, ErrorBox, Page, SaveButton, useQuery } from './ui';
import { MeetupRow, type Meetup } from './Meetups';

type Mem = Community & { role: Role; pendingRequests: number | null };
interface Space { memberships: Mem[]; requests: { group: string; slug: string; name: string; status: string; at: string }[]; claims: { id: string; status: string; at: string; note: string | null; group: { slug: string; name: string } }[]; favorites: Community[]; meetups: Meetup[] }
const TABS = [['overview', 'Overview'], ['communities', 'Communities'], ['saved', 'Saved'], ['requests', 'Requests'], ['meetups', 'Meetups'], ['settings', 'Settings']] as const;
const CLAIM_LABEL: Record<string, string> = { pending: 'Waiting for review', approved: 'Approved', rejected: 'Not approved', withdrawn: 'Withdrawn', superseded: 'Another claim was approved' };

/** My Space: private, for me only. No public profile, no followers, no friends. */
export function MySpace() {
  useMeta({ title: 'My Space · We Are Here', noindex: true });
  const { ready, userId, guest, profile } = useSession(), { params, set } = useQuery(), tab = params.get('tab') || 'overview';
  const account = !!userId && !guest;
  const [d, setD] = useState<Space | null>(null), [error, setError] = useState('');
  const load = () => { setError(''); return rpc<Space>('community_space').then(setD).catch((e) => setError(message(e))); };
  useEffect(() => { setD(null); if (account) void load(); }, [userId, account]);    // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return <Page title="My Space"><p className="muted" role="status">Loading…</p></Page>;
  if (!account) return <Page kicker="My Space" title="Your corner of We Are Here" lead="Sign in to keep your communities, saved places and meetups together. You can browse everything else without an account.">
    <div className="two"><SignIn intro="Sign in or create your account." /><DeviceSaved /></div></Page>;
  if (profile === null) return <Page kicker="My Space" title="Finish your profile" narrow><ProfileForm /></Page>;
  const admin = (d?.memberships || []).filter((m) => rank(m.role) >= 2);
  return <Page kicker="My Space" title={profile ? `Hello, ${profile.displayName}` : 'My Space'} lead="Only you can see this page.">
    <nav className="subtabs" aria-label="My Space">{TABS.map(([k, l]) => <a key={k} href={k === 'overview' ? '/my-space' : '/my-space?tab=' + k} aria-current={tab === k ? 'page' : undefined} onClick={(e) => { e.preventDefault(); set({ tab: k === 'overview' ? null : k }, false); }}>{l}</a>)}</nav>
    {error && <ErrorBox text={error} onRetry={() => void load()} />}
    {!d && !error && <p className="muted" role="status">Loading…</p>}
    {d && tab === 'overview' && <>
      <div className="stats">
        <a href="/my-space?tab=communities"><b>{d.memberships.length}</b><span>{d.memberships.length === 1 ? 'community' : 'communities'}</span></a>
        <a href="/my-space?tab=saved"><b>{d.favorites.length}</b><span>saved</span></a>
        <a href="/my-space?tab=requests"><b>{d.requests.filter((r) => r.status === 'pending').length + d.claims.filter((c) => c.status === 'pending').length}</b><span>pending</span></a>
        <a href="/my-space?tab=meetups"><b>{d.meetups.length}</b><span>meetups soon</span></a></div>
      {admin.some((a) => a.pendingRequests) && <div className="box warn"><strong>Needs you:</strong> {admin.filter((a) => a.pendingRequests).map((a) => <a key={a.id} href={'/admin/community/' + a.id}>{a.name} ({a.pendingRequests})</a>).reduce<React.ReactNode[]>((acc, x, i) => (i ? [...acc, ', ', x] : [x]), [])}</div>}
      {d.memberships.length === 0 && d.favorites.length === 0 && <Empty title="Nothing here yet"><p className="muted">Find a community, or register your own.</p><div className="empty-actions" style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 12, width: 'min(260px, 100%)', margin: '18px auto 0' }}>
        <a className="primary" href="/communities" style={{ width: '100%', minHeight: 46, margin: 0, padding: '8px 16px', borderRadius: 999, fontSize: 15, fontWeight: 600, lineHeight: 1.25, textAlign: 'center' }}>Browse communities</a>
        <a className="ghost" href="/new" style={{ width: '100%', minHeight: 46, margin: 0, padding: '8px 16px', borderRadius: 999, fontSize: 15, fontWeight: 600, lineHeight: 1.25, textAlign: 'center' }}>Register one</a>
      </div></Empty>}
      {d.meetups.length > 0 && <section><h2>Coming up</h2><ul className="meetups">{d.meetups.slice(0, 3).map((e) => <MeetupRow key={e.id} e={e} />)}</ul></section>}
      <DeviceSaved />
    </>}
    {d && tab === 'communities' && <>
      {d.memberships.length === 0 ? <Empty title="You have not joined a community yet"><a className="primary" href="/communities">Browse communities</a></Empty> : <>
        {admin.length > 0 && <section><h2>Administered</h2><div className="cards grid">{admin.map((c) => <div key={c.id} className="mine"><CommunityCard c={c} /><p className="mine-meta"><span className="role">{c.role}</span>{c.status !== 'published' && <span className="tag">{c.status === 'pending_review' ? 'In review' : c.status}</span>}<a href={'/admin/community/' + c.id}>Manage{c.pendingRequests ? ` · ${c.pendingRequests} waiting` : ''}</a></p></div>)}</div></section>}
        <section><h2>Member of</h2><div className="cards grid">{d.memberships.filter((c) => rank(c.role) < 2).map((c) => <CommunityCard key={c.id} c={c} />)}</div></section></>}
    </>}
    {d && tab === 'saved' && <SavedTab d={d} reload={load} />}
    {d && tab === 'requests' && <>
      <section><h2>Join requests</h2>{d.requests.length === 0 ? <p className="muted">No requests.</p> : <ul className="plain">{d.requests.map((r) => <li key={r.group}><a href={'/communities/' + r.slug}>{r.name}</a> · {r.status === 'pending' ? 'waiting' : 'declined'}{r.status === 'pending' && <button className="link" onClick={() => rpc('community_withdraw', { p_group: r.group }).then(load)}>Withdraw</button>}</li>)}</ul>}</section>
      <section><h2>Claims</h2>{d.claims.length === 0 ? <p className="muted">You have not claimed a community.</p> : <ul className="plain">{d.claims.map((c) => <li key={c.id}><a href={'/communities/' + c.group.slug}>{c.group.name}</a> · {CLAIM_LABEL[c.status] || c.status}{c.note && c.status === 'rejected' ? ` · “${c.note}”` : ''}
        {c.status === 'pending' && <button className="link" onClick={() => rpc('community_claim_withdraw', { p_claim: c.id }).then(load)}>Withdraw</button>}</li>)}</ul>}</section>
    </>}
    {d && tab === 'meetups' && <section><h2>Meetups for you</h2><p className="muted">From communities you belong to and communities you saved.</p>{d.meetups.length === 0 ? <Empty title="No meetups coming up"><a className="ghost" href="/meetups">See all meetups</a></Empty> : <ul className="meetups">{d.meetups.map((e) => <MeetupRow key={e.id} e={e} />)}</ul>}</section>}
    {tab === 'settings' && <div className="settings-embed"><ProfilePage embedded /></div>}
  </Page>;
}

/** Communities saved on THIS device while signed out. Offered, never imported silently. */
function DeviceSaved() {
  const { account } = useSaved(), [slugs, setSlugs] = useState(localSaved()), [cards, setCards] = useState<Community[]>([]), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { const f = () => setSlugs(localSaved()); addEventListener('wah:saved', f); return () => removeEventListener('wah:saved', f); }, []);
  useEffect(() => { if (slugs.length) rpc<Community[]>('community_cards', { p_slugs: slugs.slice(0, 50) }).then(setCards).catch(() => setCards([])); else setCards([]); }, [slugs.join(',')]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!slugs.length) return null;
  return <section className="device"><h2>Saved on this device</h2>
    <p className="muted">{account ? 'These were saved before you signed in. They are not part of your account unless you add them.' : 'Only this browser knows about them. Sign in to keep them with your account.'}</p>
    {cards.length > 0 && <div className="cards grid">{cards.map((c) => <CommunityCard key={c.id} c={c} saved={<SaveButton c={c} label={false} />} />)}</div>}
    {note && <p className="box ok" role="status">{note}</p>}
    {account && <div className="btns"><button className="primary" disabled={busy} onClick={async () => { setBusy(true); try { const r = await rpc<{ added: number }>('community_favorites_import', { p_slugs: slugs }); clearLocalSaved(); setNote(`${r.added} added to your account.`); } catch (e) { setNote(message(e)); } finally { setBusy(false); } }}>Add to my account</button>
      <button disabled={busy} onClick={() => { clearLocalSaved(); }}>Forget them on this device</button></div>}
  </section>;
}
function SavedTab({ d, reload }: { d: Space; reload: () => Promise<unknown> }) {
  const { toggle } = useSaved();
  return <section><h2>Saved communities</h2><p className="muted">Private: nobody else can see what you save.</p>
    {d.favorites.length === 0 ? <Empty title="Nothing saved yet"><p className="muted">Tap the heart on a community to keep it here.</p><a className="primary" href="/communities">Browse communities</a></Empty>
      : <div className="cards grid">{d.favorites.map((c) => <CommunityCard key={c.id} c={c} saved={<button className="save on" aria-label={'Remove from saved: ' + c.name} onClick={async () => { await toggle(c); void reload(); }}>♥</button>} />)}</div>}
    <DeviceSaved /></section>;
}
