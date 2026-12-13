# Sign-in redirect regression (Chromium). Needs tests/e2e_env.sh running. The page is served AS IF it lived on each authorised domain
# (Playwright answers https://wearehe.re/** and https://we-are-here-oneko.vercel.app/** from the local static server) and the Supabase Auth
# requests are captured, not sent. SIMULATED: Supabase Auth and Google; what is verified is the address the app ASKS Supabase to return to.
# NOT verifiable from here: the Redirect URLs list of the Supabase project (dashboard setting) — see PREVIEW-DEPLOYMENT.md.
import sys, json, urllib.parse
from playwright.sync_api import sync_playwright
BASE='http://127.0.0.1:4300'; GW='http://127.0.0.1:54398'
RES=[]
def ok(label,cond,extra=''): RES.append(bool(cond)); print(('PASS ' if cond else 'FAIL ')+label+((' · '+str(extra)[:240]) if not cond else '')); return cond
CORS={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}
def serve_as(ctx,origin):
    def h(route):
        u=route.request.url; r=route.fetch(url=BASE+u[len(origin):]); route.fulfill(response=r)
    ctx.route(origin+'/**',h)
def run(b,origin,path,must_work=True):
    ctx=b.new_context(viewport={'width':1100,'height':800}); cap={'otp':[], 'authorize':[], 'other':[]}
    ctx.route('https://cloud.umami.is/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body=''))
    ctx.route('https://challenges.cloudflare.com/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body=''))
    def auth(route):
        rq=route.request
        if rq.method=='OPTIONS': return route.fulfill(status=204,headers=CORS)
        u=rq.url
        (cap['otp'] if '/auth/v1/otp' in u else cap['authorize'] if '/auth/v1/authorize' in u else cap['other']).append((u,rq.post_data or ''))
        route.fulfill(status=200,headers=CORS,content_type='application/json',body='{}' if '/otp' in u else 'ok')
    ctx.route(GW+'/auth/v1/**',auth)
    serve_as(ctx,origin)
    pg=ctx.new_page(); pg.goto(origin+path); pg.wait_for_timeout(2500); return ctx,pg,cap
def rd(u,body=''):
    q=urllib.parse.parse_qs(urllib.parse.urlsplit(u).query); return q.get('redirect_to',[None])[0], q
with sync_playwright() as pw:
    b=pw.chromium.launch()
    for origin in ('https://wearehe.re','https://www.wearehe.re','https://we-are-here-sigma.vercel.app','https://we-are-here-oneko.vercel.app'):
        for path in ('/my-space','/profile'):
            tag=f'{origin} {path}'
            # email link
            ctx,pg,cap=run(b,origin,path)
            pg.get_by_label('Email').fill('fan@example.test'); pg.get_by_role('button',name='Email me a sign-in link').click(); pg.wait_for_timeout(1200)
            ok(f'{tag}: email sign-in asks to return to the same domain and route', len(cap['otp'])==1 and rd(cap['otp'][0][0])[0]==origin+path, cap['otp'])
            body=json.loads(cap['otp'][0][1]) if cap['otp'] and cap['otp'][0][1] else {}
            ok(f'{tag}: email sign-in keeps PKCE (code challenge S256)', body.get('code_challenge') and body.get('code_challenge_method','').lower()=='s256', body)
            ok(f'{tag}: the confirmation is shown', pg.get_by_text('Check your inbox').count()==1)
            ctx.close()
            # google
            ctx,pg,cap=run(b,origin,path)
            pg.get_by_role('button',name='Continue with Google').click(); pg.wait_for_timeout(1500)
            u=cap['authorize'][0][0] if cap['authorize'] else ''; to,q=rd(u) if u else (None,{})
            ok(f'{tag}: Google sign-in asks to return to the same domain and route', to==origin+path, u)
            ok(f'{tag}: Google sign-in keeps PKCE (code_challenge, method s256)', q.get('code_challenge') and q.get('code_challenge_method',[''])[0].lower()=='s256', q)
            ok(f'{tag}: provider is google and nothing else rides along (no invitation, no query)', q.get('provider')==['google'] and '?' not in (to or '?') and '#' not in (to or ''), u)
            ctx.close()
    # an address that is not one of ours must not start a sign-in at all (it would be sent to the project's Site URL)
    for origin in ('https://some-other-preview.vercel.app',):
        ctx,pg,cap=run(b,origin,'/profile')
        pg.get_by_label('Email').fill('fan@example.test'); pg.get_by_role('button',name='Email me a sign-in link').click(); pg.wait_for_timeout(1000)
        ok(f'{origin}: email sign-in refused with an explanation, no request sent', not cap['otp'] and 'not enabled on this address' in pg.locator('p.error').inner_text(), pg.locator('p.error').inner_text())
        pg.get_by_role('button',name='Continue with Google').click(); pg.wait_for_timeout(800)
        ok(f'{origin}: Google sign-in refused, no request sent', not cap['authorize'] and 'not enabled on this address' in pg.locator('p.error').inner_text())
        ctx.close()
    b.close()
print(f'\n{sum(RES)}/{len(RES)} passed'); sys.exit(0 if all(RES) else 1)
