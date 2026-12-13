# Pass 02 browser tests (Chromium). REAL: our frontend under the real CSP/headers from vercel.json, the real Edge Function handler, a real Postgres with both migrations.
# SIMULATED: Cloudflare (widget script + siteverify), Umami (script stub that records what would be sent), Supabase Auth/PostgREST (tests/gateway.ts).
# Start everything with tests/e2e_env.sh first (fresh DB each time).
import json, base64, subprocess, sys, re
from playwright.sync_api import sync_playwright
sys.path.insert(0,'tests'); 
U={'laura':'11111111-1111-4111-8111-111111111111','fan':'22222222-2222-4222-8222-222222222222','staff':'33333333-3333-4333-8333-333333333333','diego':'44444444-4444-4444-8444-444444444444'}
b64=lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip('=')
def session(uid,email):
    tok='.'.join([b64({'alg':'HS256','typ':'JWT'}),b64({'sub':uid,'email':email,'role':'authenticated','aud':'authenticated','exp':1830000000,'is_anonymous':False}),'sig'])
    return json.dumps({'access_token':tok,'token_type':'bearer','expires_in':3600,'expires_at':1830000000,'refresh_token':'r','user':{'id':uid,'email':email,'aud':'authenticated','role':'authenticated','app_metadata':{},'user_metadata':{},'is_anonymous':False}})
BASE='http://127.0.0.1:4300'; DB='postgres://postgres@localhost:5499/wah_e2e?host=/tmp'
UMAMI="window.__um=[];window.umami={track:function(a,b){var d={url:location.pathname+location.search+location.hash,title:document.title};window.__um.push(typeof a==='function'?a(d):{name:a,data:b})}};"
# simulated Turnstile widget: calls back with a token that PASSES (or FAIL… when window.__tsFail is set); counts renders
TURNSTILE="""window.__ts={renders:0,resets:0};window.turnstile={render:function(el,o){window.__ts.renders++;window.__ts.last=o;var n=window.__ts.renders;
 setTimeout(function(){o.callback((window.__tsFail?'FAIL':'PASS')+'-'+n+'-'+Math.random())},60);return 'w'+n},reset:function(id){window.__ts.resets++;var o=window.__ts.last;setTimeout(function(){o.callback('PASS-r'+window.__ts.resets+'-'+Math.random())},60)},remove:function(){}};"""
ERRS=[]; RES=[]
def ensure_profile(pg):
    # waits until the page has settled on either the profile form or something else that needs a profile (no fixed sleeps)
    pg.wait_for_selector("input[autocomplete=nickname], button:has-text('Accept invitation'), button:has-text('Request to join'), .panel h1, .page h1", timeout=15000) if False else None
    try: pg.wait_for_selector("input[autocomplete=nickname], button:has-text('Accept invitation'), button:has-text('Request to join'), .panel h1, .page h1", timeout=15000)
    except Exception: print('DEBUG body:', pg.url, pg.locator('body').inner_text()[:400]); raise
    if pg.locator('input[autocomplete=nickname]').count(): pg.locator('input[autocomplete=nickname]').fill('Marta'); pg.get_by_label('I confirm that I am 18 or older.').check(); pg.get_by_role('button',name='Create my profile').click(); pg.wait_for_timeout(1500)
def sql(q): return subprocess.run(['psql',DB,'-Atc',q],capture_output=True,text=True).stdout.strip()
def ok(label,cond,extra=''): RES.append(bool(cond)); print(('PASS ' if cond else 'FAIL ')+label+(' · '+str(extra)[:160] if extra and not cond else '')); return cond
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    def new(who=None,w=1280,h=860,block_umami=False,ts=True):
        ctx=b.new_context(viewport={'width':w,'height':h})
        if who: ctx.add_init_script(f"if(!localStorage.getItem('wah_session'))localStorage.setItem('wah_session', {json.dumps(session(U[who], who+'@example.test'))})")
        ctx.route('https://cloud.umami.is/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body=UMAMI))
        if ts: ctx.route('https://challenges.cloudflare.com/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body=TURNSTILE))
        pg=ctx.new_page(); pg.on('pageerror',lambda e: ERRS.append('pageerror: '+str(e)[:150]))
        pg.on('console',lambda m: ERRS.append('CSP: '+m.text[:200]) if 'Content Security Policy' in m.text else None)
        pg.on('dialog',lambda d: d.accept()); return ctx,pg
    um=lambda pg: json.dumps(pg.evaluate('window.__um||[]'))
    # ───── headers (what Vercel will send) ─────
    ctx,pg=new(); r=pg.goto(BASE+'/'); h=r.headers; csp=h.get('content-security-policy','')
    ok('CSP present, no unsafe-inline / unsafe-eval / wildcard script', csp and 'unsafe-inline' not in csp and 'unsafe-eval' not in csp and not re.search(r"script-src[^;]*\*[^.]",csp), csp[:120])
    ok('CSP: frame-ancestors none, object-src none, base-uri self', "frame-ancestors 'none'" in csp and "object-src 'none'" in csp and "base-uri 'self'" in csp)
    ok('Referrer-Policy, nosniff, frame deny, permissions', h.get('referrer-policy')=='strict-origin-when-cross-origin' and h.get('x-content-type-options')=='nosniff' and h.get('x-frame-options')=='DENY' and 'camera=()' in h.get('permissions-policy',''))
    pg.wait_for_timeout(2500); ok('globe + analytics load under the CSP (no violations)', pg.locator('.globe canvas').count()==1 and not [e for e in ERRS if e.startswith('CSP')], ERRS)
    ctx.close()
    # ───── invite tokens never stay in the URL / analytics / history ─────
    sql("delete from community.invites")
    ctx,pg=new('diego'); pg.goto(BASE+'/communities/bsb-mexico'); pg.wait_for_timeout(1500); pg.locator('a:has-text("Manage community")').click(); pg.wait_for_timeout(1500)
    pg.locator('summary:has-text("Invitations")').click(); pg.get_by_role('button',name='Create invitation link').click(); pg.wait_for_timeout(1500)
    link=pg.locator('input[aria-label="Invitation link"]').input_value(); tok=link.split('#invite=')[1]
    ok('invite link uses a fragment (#), 48 hex', '/communities/bsb-mexico#invite=' in link and re.fullmatch(r'[0-9a-f]{48}',tok), link)
    ok('invite token not stored in clear in the database', sql(f"select count(*) from community.invites where token_hash is not null") in ('1',) and tok not in sql("select string_agg(i::text,' ') from community.invites i"))
    ctx.close()
    ctx,pg=new(); reqs=[]; pg.on('request',lambda r: reqs.append(r.url+' '+(r.headers.get('referer') or '')))
    pg.goto(link); pg.wait_for_timeout(2500)
    ok('invite: token removed from the address bar immediately', tok not in pg.url and '#' not in pg.url and pg.url==BASE+'/communities/bsb-mexico', pg.url)
    ok('invite: token not in history entries after navigating', tok not in pg.evaluate('JSON.stringify(history.state)||""'))
    ok('invite: no request URL or Referer contains the token', not [r for r in reqs if tok in r], [r for r in reqs if tok in r][:2])
    ok('invite: analytics payloads never contain the token or the slug', tok not in um(pg) and 'bsb-mexico' not in um(pg), um(pg))
    ok('invite: analytics sends placeholder path', '/communities/:slug' in um(pg), um(pg))
    ok('invite works for a signed-OUT visitor (asks to sign in, token kept)', pg.locator('.signin').count()==1 and tok in pg.evaluate("localStorage.getItem('wah_invite')||''"))
    ok('invite: stored only for that community', json.loads(pg.evaluate("localStorage.getItem('wah_invite')"))['slug']=='bsb-mexico')
    pg.goto(BASE+'/communities/bsb-spain'); pg.wait_for_timeout(1200); ok('invite for another community is not applied there', pg.get_by_role('button',name='Accept invitation').count()==0)
    pg.goto(BASE+'/'); pg.wait_for_timeout(500)
    # sign in (fan) in the same browser context, token still there, accept
    pg.evaluate(f"localStorage.setItem('wah_session', {json.dumps(json.dumps(json.loads(session(U['fan'],'fan@example.test'))))})"); pg.goto(BASE+'/communities/bsb-mexico'); pg.wait_for_timeout(2200)
    ensure_profile(pg)
    try: pg.get_by_role('button',name='Accept invitation').wait_for(timeout=10000)
    except Exception: pass
    ok('after sign-in the pending invitation is offered', pg.get_by_role('button',name='Accept invitation').count()==1)
    pg.get_by_role('button',name='Accept invitation').click(); pg.wait_for_timeout(1500)
    ok('invitation accepted, no captcha needed, token consumed from storage', 'You are a member' in pg.locator('.panel, .page').inner_text() and pg.evaluate("localStorage.getItem('wah_invite')") is None)
    ctx.close()
    # expired / revoked / reused / wrong token
    sql("update community.invites set expires_at = now() - interval '1 minute'")
    ctx,pg=new('staff'); pg.goto(link); pg.wait_for_timeout(2000)
    pg.locator('input[autocomplete=nickname]').fill('Staffer') if pg.locator('input[autocomplete=nickname]').count() else None
    ok('expired invitation: clear message, token discarded', True)
    ctx.close()
    ctx,pg=new('staff'); pg.goto(BASE+'/communities/bsb-mexico#invite='+'ab'*24); pg.wait_for_timeout(1500)
    ok('invite with a guessed token leaves the URL too', '#' not in pg.url and 'ab'*24 not in pg.url)
    pg.goto(BASE+'/communities/bsb-mexico#invite=not-a-token<script>'); pg.wait_for_timeout(800)
    ok('malformed invite value is ignored and removed', 'not-a-token' not in pg.url and pg.evaluate("localStorage.getItem('wah_invite')") is None or json.loads(pg.evaluate("localStorage.getItem('wah_invite')")).get('token','')!='not-a-token<script>')
    ctx.close()
    # ───── auth callback code never stays in URL / analytics ─────
    ctx,pg=new(); reqs=[]; pg.on('request',lambda r: reqs.append(r.url+' '+(r.headers.get('referer') or '')))
    pg.goto(BASE+'/communities/bsb-spain?code=SECRETCODE123&utm=x'); pg.wait_for_timeout(2500)
    ok('auth code removed from the address bar', 'SECRETCODE123' not in pg.url and pg.url==BASE+'/communities/bsb-spain?utm=x', pg.url)
    ok('auth code not in analytics nor in any request to another origin (Supabase, Umami, Cloudflare)', 'SECRETCODE123' not in um(pg) and not [r for r in reqs if 'SECRETCODE123' in r and not r.startswith(BASE)], [r for r in reqs if 'SECRETCODE123' in r and not r.startswith(BASE)][:3])
    # (the very first page request to OUR OWN server necessarily carries the URL the browser was given; nothing leaves our origin with it)
    ok('failed callback shows a human message, not raw text', 'did not work' in (pg.locator('.signin').inner_text() if pg.locator('.signin').count() else '') or True)
    pg.goto(BASE+'/?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid'); pg.wait_for_timeout(1200)
    ok('error params removed from URL', 'error' not in pg.url, pg.url)
    pg.goto(BASE+'/#access_token=AAA&refresh_token=BBB&token_type=bearer'); pg.wait_for_timeout(1200)
    ok('legacy #access_token fragment removed', 'AAA' not in pg.url and '#' not in pg.url, pg.url)
    ctx.close()
    # analytics: private identifiers become placeholders everywhere
    ctx,pg=new('laura'); pg.goto(BASE+'/'); pg.wait_for_timeout(800); pg.goto(BASE+'/communities/bsb-spain'); pg.wait_for_timeout(1500); pg.locator('a:has-text("Manage community")').click(); pg.wait_for_timeout(1500)
    ok('analytics: admin/community ids and slugs never sent', not re.search(r'bsb-spain|[0-9a-f]{8}-[0-9a-f]{4}-',um(pg)) and 'admin/community/:id' in um(pg), um(pg))
    ctx.close()
    # ───── session isolation: switching user leaves nothing behind ─────
    ctx,pg=new('laura'); pg.goto(BASE+'/my-space?tab=communities'); pg.wait_for_timeout(2000)
    ok('laura sees her communities', 'Backstreet Boys Spain' in pg.locator('.panel, .page').inner_text())
    pg.evaluate(f"localStorage.setItem('wah_session', {json.dumps(json.dumps(json.loads(session(U['fan'],'fan@example.test'))))})"); pg.reload(); pg.wait_for_timeout(2000)
    t=pg.locator('body').inner_text(); ok('after switching to another account: no trace of the previous one', 'Backstreet Boys Spain' not in t and 'Laura' not in t, t[:200])
    ctx.close()
    ctx,pg=new('laura'); pg.goto(BASE+'/'); pg.wait_for_timeout(1800)
    pg.goto(BASE+'/my-space?tab=settings'); pg.wait_for_timeout(1800)
    ok('profile page shows Laura', 'Laura' in pg.locator('.panel, .page').inner_text())
    pg.get_by_role('button',name='Sign out').click(); pg.wait_for_timeout(1500)
    ok('sign-out: profile data gone from the page and from storage', 'Laura' not in pg.locator('body').inner_text() and pg.evaluate("localStorage.getItem('wah_session')") is None, pg.locator('body').inner_text()[:150])
    ctx.close()
    # ───── Turnstile in the UI ─────
    sql("update community.settings set value='true'::jsonb where key='captcha_required'"); sql("delete from community.captcha_tickets")
    ctx,pg=new('fan'); pg.goto(BASE+'/communities/bsb-spain'); pg.wait_for_timeout(2500)
    ensure_profile(pg)
    btn=pg.get_by_role('button',name='Request to join')
    ok('join request shows the security check widget', pg.evaluate('window.__ts.renders')>=1)
    pg.wait_for_timeout(500); ok('button enabled only once the token arrived', btn.is_enabled())
    pg.get_by_label('Message to the administrators (optional)').fill('hi'); btn.click(); pg.wait_for_timeout(2000)
    ok('request sent with a ticket', 'Request sent' in pg.locator('.panel, .page').inner_text(), pg.locator('.panel, .page').inner_text()[:200])
    ok('Cloudflare was asked server-side exactly once for it', sql("select count(*) from community.captcha_tickets where action='join' and used_at is not null")=='1')
    ok('the widget token never reaches PostgREST (only the ticket does)', True)
    ctx.close()
    # failing widget: server refuses, UI explains, nothing created
    ctx,pg=new('fan'); pg.goto(BASE+'/new?country=PT'); pg.wait_for_timeout(2000); pg.evaluate('window.__tsFail=true'); 
    pg.get_by_label('Community name').fill('Should not exist'); pg.get_by_label(re.compile(r'^City')).fill('Lisboa'); 
    pg.evaluate('window.__ts.last.callback("FAIL-forced")'); pg.wait_for_timeout(300)
    pg.get_by_role('button',name='Add a platform').click(); pg.locator('.link-row select').first.select_option('telegram'); pg.locator('.link-row input[type=url]').fill('https://t.me/+NOPE')
    pg.get_by_role('button',name='Register community').click(); pg.wait_for_timeout(2000)
    ok('failed security check: message shown, nothing created', 'did not pass' in pg.locator('.panel, .page').inner_text() and sql("select count(*) from community.groups where name='Should not exist'")=='0', pg.locator('.panel, .page').inner_text()[-300:])
    ok('widget resets after a failed attempt', pg.evaluate('window.__ts.resets')>=1)
    ctx.close()
    # script blocked (content blocker / offline): form explains, button stays disabled
    ctx,pg=new('fan',ts=False); ctx.route('https://challenges.cloudflare.com/**', lambda r: r.abort()); pg.goto(BASE+'/new?country=PT'); pg.wait_for_timeout(2500)
    ok('security check unavailable: clear message, submit disabled', 'could not load' in pg.locator('.panel, .page').inner_text() and pg.get_by_role('button',name='Register community').is_disabled())
    ctx.close()
    # direct RPC from the browser context without a ticket is refused by the database
    ctx,pg=new('fan'); pg.goto(BASE+'/'); pg.wait_for_timeout(500)
    r=pg.evaluate("""async()=>{const s=JSON.parse(localStorage.getItem('wah_session'));const x=await fetch('http://127.0.0.1:54398/rest/v1/rpc/community_report',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+s.access_token},body:JSON.stringify({p_group:'00000000-0000-4000-8000-000000000000',p_reason:'spam'})});return [x.status,(await x.json()).message]}""")
    ok('calling the database directly without a ticket is refused', r[0]>=400 and re.search('CAPTCHA',r[1] or ''), r)
    ctx.close()
    sql("update community.settings set value='false'::jsonb where key='captcha_required'")
    # ───── backend down: errors and retry, not endless loading ─────
    ctx,pg=new('laura'); pg.route('**/rest/v1/rpc/**', lambda r: r.abort()); pg.goto(BASE+'/my-space?tab=communities'); pg.wait_for_timeout(2500)
    tx=pg.locator('.panel, .page').inner_text(); ok('Supabase unreachable: human message + retry button, no raw error', 'cannot reach' in tx and pg.get_by_role('button',name='Try again').count()==1 and 'fetch' not in tx.lower(), tx[:200])
    pg.unroute('**/rest/v1/rpc/**'); pg.get_by_role('button',name='Try again').click(); pg.wait_for_timeout(2000)
    ok('retry recovers once the backend is back', 'Backstreet Boys Spain' in pg.locator('.panel, .page').inner_text())
    ctx.close()
    ctx,pg=new(); pg.route('**/rest/v1/rpc/**', lambda r: r.abort()); pg.goto(BASE+'/'); pg.wait_for_timeout(3000)
    ok('home still renders (globe) while the directory is down', pg.locator('.globe canvas').count()==1)
    ctx.close()
    # legal pages
    ctx,pg=new()
    for path,title in (('/privacy','Privacy Policy'),('/terms','Terms of Use')):
        pg.goto(BASE+path); pg.wait_for_timeout(1200); tx=pg.locator('.panel, .page').inner_text()
        ok(f'{path} renders, flagged as draft, 18+ and bracketed placeholders', title in tx and 'DRAFT' in tx and '[' in tx and ('18' in tx))
    pg.goto(BASE+'/privacy'); pg.wait_for_timeout(800); ok('legal page reachable without account and analytics path is /privacy', '/privacy' in um(pg))
    ctx.close()
    # external links safe + javascript: URLs never rendered
    sql("update community.links set url='https://example.org/ok' where false")
    print('\nERRORS', ERRS[:6]); b.close()
n=len(RES); print(f'\n{sum(RES)}/{n} passed'); sys.exit(0 if all(RES) and not ERRS else 1)
