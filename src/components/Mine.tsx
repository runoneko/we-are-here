import { useEffect, useState } from 'react';
import { message, rank, rpc, type Community, type Role } from '../api';
import { useSession } from '../auth';
import { CommunityCard } from './Directory';
import { SignIn, ProfileForm } from './Account';
import { Panel, useGoBack } from './Shell';

type Mine = { memberships: (Community & { role: Role; pendingRequests: number | null })[]; requests: { group: string; slug: string; name: string; status: string; at: string }[] };
export function MyCommunities() {
  const { userId, guest, profile } = useSession(), back = useGoBack('/');
  const [d, setD] = useState<Mine | null>(null), [error, setError] = useState('');
  const load = () => rpc<Mine>('community_mine').then(setD).catch((e) => setError(message(e)));
  useEffect(() => { if (userId && !guest) void load(); }, [userId, guest]);
  return <Panel title="My communities" onBack={back}>
    {!userId || guest ? <SignIn intro="Sign in to see the communities you belong to." /> : profile === null ? <ProfileForm /> : <>
      {error && <div role="alert"><p className="error">{error}</p><button onClick={() => { setError(''); void load(); }}>Try again</button></div>}
      {!d ? (!error && <p className="muted" role="status">Loading…</p>) : <>
        {d.memberships.length === 0 && <div className="empty"><p>You have not joined any community yet.</p><a className="primary" href="/">Explore the globe</a></div>}
        {d.memberships.map((c) => <div className="mine" key={c.id}>
          <CommunityCard c={c} />
          <p className="mine-meta"><span className="role">{c.role}</span>{c.status !== 'published' && <span className="tag">{c.status === 'pending_review' ? 'In review' : c.status}</span>}
            {rank(c.role) >= 2 && <a href={'/admin/community/' + c.id}>Manage{c.pendingRequests ? ` · ${c.pendingRequests} waiting` : ''}</a>}</p>
        </div>)}
        {d.requests.length > 0 && <section><h2>Requests</h2><ul className="plain">{d.requests.map((r) => <li key={r.group}>
          <a href={'/community/' + r.slug}>{r.name}</a> · {r.status === 'pending' ? 'waiting' : 'declined'}
          {r.status === 'pending' && <button className="link" onClick={() => rpc('community_withdraw', { p_group: r.group }).then(load)}>Withdraw</button>}
        </li>)}</ul></section>}
      </>}
    </>}
  </Panel>;
}
