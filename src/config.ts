const env: Record<string, string | undefined> = (import.meta as { env?: Record<string, string> }).env || {};   // empty under Node (tests)
export const CONFIG = {
  SUPABASE_URL: (env.VITE_SUPABASE_URL || '').replace(/\/$/, ''),
  SUPABASE_ANON_KEY: env.VITE_SUPABASE_ANON_KEY || '',
  UMAMI_SRC: env.VITE_UMAMI_SRC || '',
  UMAMI_WEBSITE_ID: env.VITE_UMAMI_WEBSITE_ID || '',
  TURNSTILE_SITE_KEY: env.VITE_TURNSTILE_SITE_KEY || '',
  GOOGLE: (env.VITE_GOOGLE_SIGNIN || 'on') !== 'off',
};
export const configured = () => !!(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY);
