# Screenshot set of the main screens. Usage: python3 tests/shots.py OUTDIR [theme] [--mobile-only|--desktop-only]
import json, sys, subprocess
from playwright.sync_api import sync_playwright
exec(open('tests/e2e_security.py').read().split("ERRS=[]")[0])
out=sys.argv[1]; theme=sys.argv[2] if len(sys.argv)>2 and not sys.argv[2].startswith('--') else 'original'
import os; os.makedirs(out,exist_ok=True)
gid=subprocess.run(['psql',DB,'-Atc',"select id from community.groups where slug='bsb-spain'"],capture_output=True,text=True).stdout.strip()
SCREENS=[('home','/',None),('country','/backstreet-boys/spain',None),('community','/communities/bsb-spain',None),('community-member','/communities/bsb-spain','laura'),
 ('signin','/profile',None),('profile','/profile','laura'),('mine','/my-space?tab=communities','laura'),('new','/new?country=PT','fan'),('admin',f'/admin/community/{gid}','laura'),('review','/admin/review','staff'),('communities','/communities',None),('communities-filtered','/communities?country=ES',None),('artist','/artists/backstreet-boys',None),('country-page','/countries/es',None),('meetups','/meetups',None),('space','/my-space','laura'),('privacy','/privacy',None),('error-404','/nope-nope/xx',None)]
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    for tag,(w,h,mob) in (('desktop',(1280,860,False)),('mobile',(390,844,True))):
        if '--'+('mobile' if not mob else 'desktop')+'-only' in sys.argv: continue
        for name,path,who in SCREENS:
            ctx=b.new_context(viewport={'width':w,'height':h},is_mobile=mob,has_touch=mob)
            ctx.add_init_script(f"localStorage.setItem('wah_theme','{theme}')")
            if who: ctx.add_init_script(f"localStorage.setItem('wah_session', {json.dumps(session(U[who], who+'@example.test'))})")
            ctx.route('https://cloud.umami.is/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body=UMAMI))
            ctx.route('https://challenges.cloudflare.com/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body=TURNSTILE))
            pg=ctx.new_page(); pg.goto(BASE+path); pg.wait_for_timeout(3000)
            pg.screenshot(path=f'{out}/{name}-{tag}.png'); ctx.close()
    b.close()
print('shots in',out)
