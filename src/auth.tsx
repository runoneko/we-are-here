import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { configured } from './config';
import { rpc, supabase, type Profile } from './api';
import { authCallback, clearInvite } from './boot';
import { authReturnUrl } from './authRedirect';
interface SessionState {
  ready: boolean; userId: string | null; email: string | null; guest: boolean;
  profile: Profile | null | undefined;          // undefined = loading, null = signed in without a profile yet
  profileError: boolean;                        // the profile could not be loaded (network): show a retry, do NOT ask for a new profile
  authError: boolean;                           // a sign-in link was opened but did not work
  refreshProfile: () => Promise<void>; signOut: () => Promise<void>;
}
const Ctx = createContext<SessionState | null>(null);
export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false), [userId, setUser] = useState<string | null>(null), [email, setEmail] = useState<string | null>(null);
  const [guest, setGuest] = useState(false), [authError, setAuthError] = useState(authCallback.error);
  // A profile is stored WITH the id it belongs to and only handed out while that id is the signed-in one. When the account changes
  // there is no render in which the previous person's profile (name, initial) is still visible.
  const [owned, setOwned] = useState<{ uid: string; profile: Profile | null | 'error' } | null>(null);
  const mine = owned?.uid === userId ? owned.profile : undefined;
  const profile: Profile | null | undefined = !userId || guest ? null : mine === 'error' ? undefined : mine;
  const profileError = !!userId && !guest && mine === 'error';
  const refreshProfile = useCallback(async () => {
    const uid = userId; if (!uid) return;
    let p: Profile | null | 'error';
    try { p = await rpc<Profile | null>('community_profile'); } catch { p = 'error'; }
    setOwned({ uid, profile: p });
  }, [userId]);
  useEffect(() => {
    if (!configured()) { setReady(true); return; }
    const c = supabase();
    const apply = (s: Awaited<ReturnType<typeof c.auth.getSession>>['data']['session']) => {
      setUser(s?.user.id ?? null); setEmail(s?.user.email ?? null); setGuest(!!s?.user.is_anonymous); setReady(true);
    };
    const { data } = c.auth.onAuthStateChange((e, s) => { if (e === 'SIGNED_OUT') { clearInvite(); setOwned(null); } apply(s); });
    (async () => {
      if (authCallback.code) {                       // the one-time code was already removed from the address bar by boot.ts
        const code = authCallback.code; authCallback.code = null;
        const { error } = await c.auth.exchangeCodeForSession(code);
        if (error) setAuthError(true);
      }
      apply((await c.auth.getSession()).data.session);
    })().catch(() => setReady(true));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => { if (userId && !guest) void refreshProfile(); }, [userId, guest, refreshProfile]);
  const signOut = useCallback(async () => {
    clearInvite(); setOwned(null);
    await supabase().auth.signOut({ scope: 'local' });
  }, []);
  return <Ctx.Provider value={{ ready, userId, email, guest, profile, profileError, authError, refreshProfile, signOut }}>{children}</Ctx.Provider>;
}
export const useSession = () => { const v = useContext(Ctx); if (!v) throw Error('SessionProvider missing'); return v; };
// The redirect goes back to the domain the person signed in from (wearehe.re or the Vercel domain), on the same path, and carries nothing else:
// no invitation, no filters (the invitation waits in this browser's storage). Never localhost outside development: see authRedirect.ts.
const back = () => authReturnUrl(location, import.meta.env.VITE_AUTH_ORIGINS, !!(import.meta.env.DEV || import.meta.env.VITE_E2E_HOOKS));
export async function signInWithEmail(email: string) {
  const { error } = await supabase().auth.signInWithOtp({ email, options: { emailRedirectTo: back(), shouldCreateUser: true } });
  if (error) throw error;
}
export async function signInWithGoogle() {
  const { error } = await supabase().auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back() } });
  if (error) throw error;
}
