// Same strategy as Millennium Lights: Umami, cookieless, no personal data in events. Loaded only if configured.
import { CONFIG } from './config';
type Umami = { track: (name: string, data?: Record<string, string | number>) => void };
export function initAnalytics() {
  if (!CONFIG.UMAMI_SRC || !CONFIG.UMAMI_WEBSITE_ID || document.querySelector('script[data-website-id]')) return;
  const s = document.createElement('script');
  s.defer = true; s.src = CONFIG.UMAMI_SRC; s.dataset.websiteId = CONFIG.UMAMI_WEBSITE_ID; s.dataset.doNotTrack = 'true';
  document.head.appendChild(s);
}
export function track(name: string, data?: Record<string, string | number>) {
  try { (window as unknown as { umami?: Umami }).umami?.track(name, data); } catch { /* analytics must never break the app */ }
}
