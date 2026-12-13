// Supabase Edge Function entry (Deno). Deploy with:  supabase functions deploy community-media --no-verify-jwt
// (--no-verify-jwt because GET serves public images; every write verifies the user's token itself through Supabase Auth.)
// Secrets: supabase secrets set ALLOWED_ORIGINS=https://wearehe.re,https://www.wearehe.re,https://we-are-here-sigma.vercel.app
// Optional schedule for cleanup: call  POST …/community-media?gc=1  with the service role key (e.g. pg_cron + pg_net, or any cron service).
import { handle } from './handler.ts';
import { codecs } from './codecs.ts';
declare const Deno: { serve: (h: (r: Request) => Response | Promise<Response>) => void; env: { toObject: () => Record<string, string> } };
Deno.serve((req) => handle(req, Deno.env.toObject(), { fetch, codecs }));
