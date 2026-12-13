import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CONFIG, configured } from './config';
// One client for the whole app. Its own storage key: a We Are Here session never collides with Millennium Lights,
// and sessions are not assumed to be shared across domains.
let client: SupabaseClient | null = null;
/** Every request gets a deadline, so an unreachable Supabase shows an error instead of an endless "Loading…". */
const TIMEOUT_MS = 15000;
export const timeoutFetch: typeof fetch = (input, init) => {
  const c = new AbortController(), t = setTimeout(() => c.abort(), TIMEOUT_MS);
  init?.signal?.addEventListener('abort', () => c.abort(), { once: true });
  return fetch(input, { ...init, signal: c.signal }).finally(() => clearTimeout(t));
};
export function supabase() {
  if (!configured()) throw Error('We Are Here is not connected to its database yet.');
  // detectSessionInUrl is OFF on purpose: src/boot.ts removes the auth code from the address bar before anything else runs
  // (analytics included) and hands it to the session provider, which exchanges it explicitly.
  return (client ??= createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { storageKey: 'wah_session', persistSession: true, detectSessionInUrl: false, flowType: 'pkce' },
    global: { fetch: timeoutFetch },
  }));
}
const MESSAGES: Record<string, string> = {
  AUTH_REQUIRED: 'Sign in to continue.',
  ACCOUNT_REQUIRED: 'Sign in with your email or Google to continue.',
  PROFILE_REQUIRED: 'Finish your profile first: choose a display name and confirm you are 18 or older.',
  ADULT_REQUIRED: 'We Are Here is for adults. Confirm that you are 18 or older.',
  INVALID_NAME: 'Use 2 to 40 characters for your display name.',
  INVALID_INPUT: 'Check the information you entered.',
  INVALID_SLUG: 'Choose another web address: 3 to 60 lowercase letters, numbers and dashes.',
  SLUG_TAKEN: 'That web address is already taken.',
  INVALID_ARTIST: 'Choose an artist from the list.',
  UNSAFE_URL: 'One of the links is not allowed. Use https links from the platform you selected.',
  RATE_LIMITED: 'Too many requests. Try again later.',
  NOT_FOUND: 'This community is not available.',
  FORBIDDEN: 'You do not have permission to do that.',
  INVITE_REQUIRED: 'This community is invite only. Ask an administrator for an invitation link.',
  INVITE_INVALID: 'This invitation is not valid any more.',
  DIRECTORY_ONLY: 'This community is listed for information only. Contact it through its own channels.',
  RECENTLY_REJECTED: 'Your last request was declined recently. You can ask again in a few days.',
  OWNER_MUST_TRANSFER: 'Transfer ownership before leaving this community.',
  ALREADY_DECIDED: 'Someone has already answered this request.',
  SUSPENDED: 'This community is suspended. Its settings cannot be changed until the We Are Here team reviews it.',
  ARCHIVED: 'This community is archived.',
  CAPTCHA_REQUIRED: 'Please complete the security check first.',
  CAPTCHA_PENDING: 'Please complete the security check first.',
  CAPTCHA_INVALID: 'The security check expired. Please try again.',
  CAPTCHA_FAILED: 'The security check did not pass. Please try again.',
  CAPTCHA_UNAVAILABLE: 'The security check is not available right now. Please try again in a moment.',
  CAPTCHA_MISSING_KEY: 'The security check is not configured for this site yet.',
};
const UNREACHABLE = /failed to fetch|networkerror|load failed|network request failed|aborterror|aborted|timeout|fetch failed/i;
export const unreachable = (e: unknown) => UNREACHABLE.test(e instanceof Error ? e.message : String((e as { message?: string })?.message || e));
export const message = (e: unknown) => {
  const m = e instanceof Error ? e.message : String((e as { message?: string })?.message || e);
  const code = Object.keys(MESSAGES).find((k) => m.includes(k));
  if (code) return MESSAGES[code];
  if (unreachable(e)) return 'We cannot reach We Are Here right now. Check your connection and try again.';
  return 'Something went wrong. Please try again.';   // never show raw database or network text
};
export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase().rpc(fn, args);
  if (error) throw Error(error.message);
  return data as T;
}

export type Mode = 'open' | 'request' | 'invite' | 'directory';
export type Role = 'owner' | 'admin' | 'moderator' | 'member';
export interface Artist { slug: string; name: string }
export interface Community {
  id: string; slug: string; name: string; description: string; rules: string; country: string; city: string | null; languages: string[];
  membershipMode: Mode; visibility: 'public' | 'unlisted'; status: 'pending_review' | 'published' | 'suspended' | 'archived';
  verified: boolean; artist: Artist; memberCount: number; platforms: string[];
}
/** Only https links are ever rendered as links (the database enforces it too; this is the second lock). */
export const safeHref = (u: string | null | undefined) => { try { const x = new URL(u || ''); return x.protocol === 'https:' ? x.href : undefined; } catch { return undefined; } };
export interface Link { id?: string; platform: string; url: string; label: string; private: boolean }
export interface Event { id: string; title: string; startsOn: string; city: string | null; url: string | null }
export interface CommunityPage extends Community {
  links: Link[]; hiddenLinks: number; events: Event[];
  me: { role: Role | null; request: 'pending' | 'approved' | 'rejected' | 'withdrawn' | null; platformAdmin: boolean };
}
export interface Profile { displayName: string; adult: boolean; since: string; platformAdmin: boolean }
export const rank = (r: Role | null | undefined) => ({ owner: 4, admin: 3, moderator: 2, member: 1 } as Record<string, number>)[r || ''] || 0;
