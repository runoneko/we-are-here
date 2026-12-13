import { useState } from 'react';
import { message, rpc } from '../api';
import { signInWithEmail, signInWithGoogle, useSession } from '../auth';
import { CONFIG } from '../config';

/** Sign in with an email link or Google. No passwords are stored by We Are Here. */
export function SignIn({ intro }: { intro?: string }) {
  const [email, setEmail] = useState(''), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const { authError } = useSession();
  if (sent) return <div className="box"><p><strong>Check your inbox.</strong> We sent a sign-in link to {email}. Open it in this same browser.</p></div>;
  return <div className="box signin">
    {authError && <p className="error" role="alert">That sign-in link did not work. It may have expired or been opened in another browser. Request a new one.</p>}
    {intro && <p>{intro}</p>}
    <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); try { await signInWithEmail(email.trim()); setSent(true); } catch (x) { setError(message(x)); } finally { setBusy(false); } }}>
      <label>Email<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <button className="primary" disabled={busy}>Email me a sign-in link</button>
    </form>
    {CONFIG.GOOGLE && <button onClick={() => signInWithGoogle().catch((x) => setError(message(x)))}>Continue with Google</button>}
    <p role="alert" className="error">{error}</p>
    <p className="fine">Use the same account on Millennium Lights and I Was There when shared sign-in arrives. Sessions are not shared between sites yet.</p>
  </div>;
}

/** Display name + 18+ confirmation. Required before creating or joining. */
export function ProfileForm({ onDone }: { onDone?: () => void }) {
  const { profile, refreshProfile } = useSession();
  const [name, setName] = useState(profile?.displayName || ''), [adult, setAdult] = useState(!!profile), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <form className="box" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await rpc('community_profile_save', { p_display_name: name, p_adult: adult }); await refreshProfile(); onDone?.(); } catch (x) { setError(message(x)); } finally { setBusy(false); }
  }}>
    <label>Display name<input required minLength={2} maxLength={40} autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} /></label>
    <p className="fine">Shown to administrators of the communities you ask to join, never publicly in member lists.</p>
    {!profile && <label className="check"><input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} required /> I confirm that I am 18 or older.</label>}
    <button className="primary" disabled={busy}>{profile ? 'Save' : 'Create my profile'}</button>
    <p role="alert" className="error">{error}</p>
  </form>;
}

/** Wraps any action that needs a signed-in adult with a profile. */
export function NeedsProfile({ children, why }: { children: React.ReactNode; why: string }) {
  const { ready, userId, guest, profile, profileError, refreshProfile } = useSession();
  if (profileError) return <div className="box"><p role="alert" className="error">We could not load your profile. Check your connection and try again.</p><button onClick={() => void refreshProfile()}>Try again</button></div>;
  if (!ready || (userId && profile === undefined)) return <p className="muted" role="status">Loading…</p>;
  if (!userId || guest) return <SignIn intro={why} />;
  if (!profile) return <><p>{why} First, set up your profile.</p><ProfileForm /></>;
  return <>{children}</>;
}
