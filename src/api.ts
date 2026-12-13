import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CONFIG, configured } from './config';
import { AuthOriginError } from './authRedirect';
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
  DUPLICATE_LINK: 'Another community already uses one of these links. Ask its administrators, or request a correction if it is yours.',
  LISTED_ONLY: 'This community is listed for information and has no members on We Are Here.',
  LISTED_NOT_VERIFIABLE: 'Listed communities cannot be verified. They have to be claimed first.',
  SELF_REVIEW: 'You cannot approve or verify a community you belong to. Another reviewer has to do it.',
  ALREADY_PENDING: 'You already have a pending request for this.',
  NOT_CLAIMABLE: 'This community cannot be claimed.',
  ARTIST_EXISTS: 'That artist is already in the list.',
  IMAGE_TOO_LARGE: 'The image is too large. Use a PNG or JPEG up to 2 MB and 4096 pixels per side.',
  IMAGE_TOO_SMALL: 'The image is too small. Use at least 64 × 64 pixels.',
  UNSUPPORTED_TYPE: 'Only PNG and JPEG images are accepted.',
  INVALID_IMAGE: 'This image could not be read. Try exporting it again as PNG or JPEG.',
  TOO_LARGE: 'The file is larger than 2 MB.',
  CAPTCHA_MISSING_KEY: 'The security check is not configured for this site yet.',
};
const UNREACHABLE = /failed to fetch|networkerror|load failed|network request failed|aborterror|aborted|timeout|fetch failed/i;
export const unreachable = (e: unknown) => UNREACHABLE.test(e instanceof Error ? e.message : String((e as { message?: string })?.message || e));
export const message = (e: unknown) => {
  if (e instanceof AuthOriginError) return e.message;   // sign-in started from an address that is not one of ours: say so, do not pretend it was a glitch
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
export type Scope = 'local' | 'regional' | 'national' | 'international';
export type Category = 'fan_club' | 'local_community' | 'global_community' | 'concert_community' | 'tour_community' | 'fan_project' | 'collector_community' | 'fan_media' | 'other';
export type Management = 'managed' | 'listed';
export interface Artist { slug: string; name: string }
export interface Media { logo: boolean; banner: boolean; v: number }
export interface Community {
  establishedYear?: number | null;
  id: string; slug: string; name: string; description: string; rules: string; country: string | null; city: string | null; region?: string | null; languages: string[];
  membershipMode: Mode; visibility: 'public' | 'unlisted'; status: 'pending_review' | 'published' | 'suspended' | 'archived';
  verified: boolean; artist: Artist | null; artists: Artist[]; memberCount: number | null; platforms: string[];
  scope: Scope; category: Category; categories: Category[]; management: Management; media: Media;
}
/** Only https links are ever rendered as links (the database enforces it too; this is the second lock). */
export const safeHref = (u: string | null | undefined) => { try { const x = new URL(u || ''); return x.protocol === 'https:' ? x.href : undefined; } catch { return undefined; } };
export type Purpose = 'participation' | 'information';
export interface Link { id?: string; platform: string; url: string; label: string; private: boolean; purpose?: Purpose }
export type EventKind = 'fan_meetup' | 'community_activity' | 'online_event';
export interface Event { id: string; title: string; startsOn: string; city: string | null; url: string | null; kind?: EventKind; format?: 'in_person' | 'online'; membersOnly?: boolean; country?: string | null }
export interface CommunityPage extends Community {
  links: Link[]; hiddenLinks: number; events: Event[];
  me: { role: Role | null; request: 'pending' | 'approved' | 'rejected' | 'withdrawn' | null; platformAdmin: boolean; claim?: 'pending' | null; favorite?: boolean };
  listing?: { reviewedAt: string | null } | null; claimable?: boolean;
}
export interface Page<T> { total: number; page: number; perPage: number; items: T[] }
export const CATEGORY_LABEL: Record<Category, string> = { fan_club: 'Fan club', local_community: 'Local community', global_community: 'Global community', concert_community: 'Concert community', tour_community: 'Tour community', fan_project: 'Fan project', collector_community: 'Collectors', fan_media: 'Fan media', other: 'Other' };
export const SCOPE_LABEL: Record<Scope, string> = { local: 'Local', regional: 'Regional', national: 'National', international: 'International' };
export const KIND_LABEL: Record<EventKind, string> = { fan_meetup: 'Fan meetup', community_activity: 'Community activity', online_event: 'Online event' };
export interface Profile { displayName: string; adult: boolean; since: string; platformAdmin: boolean }
export const rank = (r: Role | null | undefined) => ({ owner: 4, admin: 3, moderator: 2, member: 1 } as Record<string, number>)[r || ''] || 0;
