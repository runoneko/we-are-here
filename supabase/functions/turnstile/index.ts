// Supabase Edge Function entry (Deno). Deploy with:  supabase functions deploy turnstile
// Secrets:  supabase secrets set TURNSTILE_SECRET_KEY=... ALLOWED_ORIGINS=https://your-domain TURNSTILE_ALLOWED_HOSTNAMES=your-domain
// (SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are injected by Supabase.)
import { handle } from './handler.ts';
declare const Deno: { serve: (h: (r: Request) => Response | Promise<Response>) => void; env: { toObject: () => Record<string, string> } };
Deno.serve((req) => handle(req, Deno.env.toObject(), { fetch }));
