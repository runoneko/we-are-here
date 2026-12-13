// Cloudflare Turnstile. The widget gives a one-time token; the Edge Function checks it with Cloudflare (server side, with the secret)
// and answers with a ONE-TIME TICKET that the database requires on create / join / report. Nothing secret is in this file.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CONFIG } from './config';
import { rpc, supabase } from './api';
export type CaptchaAction = 'create' | 'join' | 'report' | 'claim' | 'request' | 'artist';
interface TurnstileApi { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id: string) => void; remove: (id: string) => void }
declare global { interface Window { turnstile?: TurnstileApi } }

let required: Promise<boolean> | null = null;
/** Asks the database whether tickets are required. If it cannot be reached, assume yes (the safe answer). */
export const captchaRequired = () => (required ??= rpc<{ captchaRequired: boolean }>('community_config').then((c) => c.captchaRequired !== false).catch(() => { required = null; return true; }));
let loading: Promise<TurnstileApi> | null = null;
function loadScript(): Promise<TurnstileApi> {
  return (loading ??= new Promise((res, rej) => {
    if (window.turnstile) return res(window.turnstile);
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.defer = true;
    s.onload = () => (window.turnstile ? res(window.turnstile) : rej(new Error('CAPTCHA_UNAVAILABLE')));
    s.onerror = () => { loading = null; rej(new Error('CAPTCHA_UNAVAILABLE')); };
    document.head.appendChild(s);
  }));
}
async function exchange(token: string, action: CaptchaAction): Promise<string> {
  const { data } = await supabase().auth.getSession();
  if (!data.session) throw Error('AUTH_REQUIRED');
  const r = await fetch(CONFIG.SUPABASE_URL + '/functions/v1/turnstile', {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: CONFIG.SUPABASE_ANON_KEY, authorization: 'Bearer ' + data.session.access_token }, body: JSON.stringify({ token, action }),
  });
  const body = await r.json().catch(() => ({}));
  if (r.ok && typeof body.ticket === 'string') return body.ticket;
  throw Error(body.error === 'RATE_LIMITED' ? 'RATE_LIMITED' : r.status >= 500 ? 'CAPTCHA_UNAVAILABLE' : 'CAPTCHA_FAILED');
}

/** Usage: const cap = useCaptcha('join');  render {cap.widget};  disable submit until cap.ready;  rpc(..., { p_ticket: await cap.ticket() }). */
export function useCaptcha(action: CaptchaAction) {
  const [needed, setNeeded] = useState<boolean | undefined>(undefined), [token, setToken] = useState(''), [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const box = useRef<HTMLDivElement>(null), widgetId = useRef<string | undefined>(undefined);
  useEffect(() => { void captchaRequired().then(setNeeded); }, []);
  useEffect(() => {
    if (!needed) return;
    if (!CONFIG.TURNSTILE_SITE_KEY) { setState('error'); return; }
    let dead = false; setState('loading');
    loadScript().then((t) => {
      if (dead || !box.current) return;
      widgetId.current = t.render(box.current, {
        sitekey: CONFIG.TURNSTILE_SITE_KEY, action, 'refresh-expired': 'auto',
        callback: (tk: string) => { setToken(tk); setState('ready'); },
        'expired-callback': () => setToken(''), 'timeout-callback': () => setToken(''), 'error-callback': () => setState('error'),
      });
    }).catch(() => setState('error'));
    return () => { dead = true; if (widgetId.current) { try { window.turnstile?.remove(widgetId.current); } catch { /* already gone */ } widgetId.current = undefined; } };
  }, [needed, action]);
  const reset = useCallback(() => { setToken(''); if (widgetId.current) try { window.turnstile?.reset(widgetId.current); } catch { /* ignore */ } }, []);
  /** Returns the ticket to send to the database (null when tickets are switched off for local testing). A widget token works once. */
  const ticket = useCallback(async (): Promise<string | null> => {
    if (needed === undefined) throw Error('CAPTCHA_PENDING');
    if (!needed) return null;
    if (!CONFIG.TURNSTILE_SITE_KEY) throw Error('CAPTCHA_MISSING_KEY');
    if (!token) throw Error('CAPTCHA_PENDING');
    const t = token; setToken('');
    try { return await exchange(t, action); } finally { reset(); }
  }, [needed, token, action, reset]);
  const widget: ReactNode = needed ? <div className="captcha" role="group" aria-label="Security check">
    <div ref={box} />
    {state === 'loading' && !token && <p className="fine" role="status">Loading the security check…</p>}
    {state === 'error' && <p className="error" role="alert">{CONFIG.TURNSTILE_SITE_KEY ? 'The security check could not load. Check your connection, disable content blockers for this site and reload the page.' : 'The security check is not configured for this site yet.'}</p>}
  </div> : null;
  return { needed, ready: needed === false || (needed === true && !!token), ticket, reset, widget };
}
