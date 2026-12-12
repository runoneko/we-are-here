import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { configured } from './config';
import { rpc, supabase, type Profile } from './api';
interface SessionState {
  ready: boolean; userId: string | null; email: string | null; guest: boolean;
  profile: Profile | null | undefined;          // undefined = loading, null = signed in without a profile yet
  refreshProfile: () => Promise<void>; signOut: () => Promise<void>;
}
const Ctx = createContext<SessionState | null>(null);
export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false), [userId, setUser] = useState<string | null>(null), [email, setEmail] = useState<string | null>(null);
  const [guest, setGuest] = useState(false), [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const refreshProfile = useCallback(async () => {
    try { setProfile(await rpc<Profile | null>('community_profile')); } catch { setProfile(null); }
  }, []);
  useEffect(() => {
    if (!configured()) { setReady(true); return; }
    const c = supabase();
    const apply = (s: Awaited<ReturnType<typeof c.auth.getSession>>['data']['session']) => {
      setUser(s?.user.id ?? null); setEmail(s?.user.email ?? null); setGuest(!!s?.user.is_anonymous); setReady(true);
    };
    c.auth.getSession().then(({ data }) => apply(data.session)).catch(() => setReady(true));
    const { data } = c.auth.onAuthStateChange((_e, s) => apply(s));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => { if (userId && !guest) { setProfile(undefined); void refreshProfile(); } else setProfile(null); }, [userId, guest, refreshProfile]);
  const signOut = useCallback(async () => { await supabase().auth.signOut({ scope: 'local' }); setProfile(null); }, []);
  return <Ctx.Provider value={{ ready, userId, email, guest, profile, refreshProfile, signOut }}>{children}</Ctx.Provider>;
}
export const useSession = () => { const v = useContext(Ctx); if (!v) throw Error('SessionProvider missing'); return v; };
export async function signInWithEmail(email: string) {
  const { error } = await supabase().auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname + location.search, shouldCreateUser: true } });
  if (error) throw error;
}
export async function signInWithGoogle() {
  const { error } = await supabase().auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname + location.search } });
  if (error) throw error;
}
