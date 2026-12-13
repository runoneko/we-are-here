import { useState } from 'react';
import { message, rpc } from '../api';
import { useSession } from '../auth';
import { ProfileForm, SignIn } from './Account';
import { Panel, useGoBack } from './Shell';

/** We Are Here's own profile and settings. Independent from Millennium Lights and I Was There. */
export function ProfilePage({ embedded = false }: { embedded?: boolean } = {}) {
  const { ready, userId, email, guest, profile, signOut, refreshProfile } = useSession(), back = useGoBack('/');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const wrap = (title: React.ReactNode, children: React.ReactNode) => (embedded ? <>{children}</> : <Panel title={title} onBack={back}>{children}</Panel>);
  if (!ready) return <Panel title="Profile" onBack={back}><p className="muted">Loading…</p></Panel>;
  if (!userId || guest) return <Panel title="Sign in" onBack={back}><SignIn intro="Sign in to join communities and manage your own." /></Panel>;
  return wrap(profile ? profile.displayName : 'Your profile', <>
    {profile && <div className="me"><span className="avatar">{Array.from(profile.displayName)[0]?.toUpperCase()}</span><p className="muted">Signed in{email ? ' as ' + email : ''}</p></div>}
    <details className="fold" open={!profile}><summary>Personal information</summary><ProfileForm /></details>
    <details className="fold"><summary>Privacy</summary>
      <p>Your display name is shown only to administrators of communities you join or ask to join. Member lists are never public; communities show only a member count. We never show your email or location.</p></details>
    {profile?.platformAdmin && <details className="fold"><summary>We Are Here team</summary><a className="manage" href="/admin/review">Review communities and reports</a></details>}
    <details className="fold"><summary>Delete my We Are Here data</summary>
      <p>Leaves every community, withdraws your requests and deletes your profile. Communities you own pass to your highest-ranked co-administrator, or are archived if nobody else is left. Your sign-in account is shared with other ONEKO apps and is not deleted here.</p>
      <button className="danger" disabled={busy} onClick={async () => {
        if (!confirm('Delete your We Are Here profile and leave all communities?')) return;
        setBusy(true); setError(''); try { await rpc('community_delete_me'); await refreshProfile(); } catch (x) { setError(message(x)); } finally { setBusy(false); }
      }}>Delete my data</button><p role="alert" className="error">{error}</p></details>
    <div className="signout"><button onClick={() => void signOut()}>Sign out</button></div>
  </>);
}
