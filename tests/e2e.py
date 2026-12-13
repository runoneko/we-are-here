import re
import json, base64, time, sys
from playwright.sync_api import sync_playwright
U={'laura':'11111111-1111-4111-8111-111111111111','fan':'22222222-2222-4222-8222-222222222222','staff':'33333333-3333-4333-8333-333333333333','diego':'44444444-4444-4444-8444-444444444444'}
b64=lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip('=')
def session(uid,email):
    tok='.'.join([b64({'alg':'HS256','typ':'JWT'}),b64({'sub':uid,'email':email,'role':'authenticated','aud':'authenticated','exp':1830000000,'is_anonymous':False}),'sig'])
    return json.dumps({'access_token':tok,'token_type':'bearer','expires_in':3600,'expires_at':1830000000,'refresh_token':'r','user':{'id':uid,'email':email,'aud':'authenticated','role':'authenticated','app_metadata':{},'user_metadata':{},'is_anonymous':False}})
BASE='http://127.0.0.1:4300'
# stands in for Umami's script: records exactly what the app would send, with the page's FULL url as the payload default (worst case)
UMAMI_STUB="window.__um=[];window.umami={track:function(a,b){var d={url:location.pathname+location.search+location.hash,title:document.title};window.__um.push(typeof a==='function'?a(d):{name:a,data:b})}};" 
ERRS=[]
def page(p,who=None,w=1280,h=860):
    ctx=p.new_context(viewport={'width':w,'height':h},is_mobile=w<760,has_touch=w<760)
    if who: ctx.add_init_script(f"localStorage.setItem('wah_session', {json.dumps(session(U[who], who+'@example.test'))})")
    ctx.route('https://cloud.umami.is/**', lambda r: r.fulfill(status=200, content_type='text/javascript', body=UMAMI_STUB))
    pg=ctx.new_page(); pg.on('pageerror',lambda e: ERRS.append(who and who+': '+str(e)[:150] or str(e)[:150]))
    pg.on('console',lambda m: ERRS.append('console: '+m.text[:150]) if m.type=='error' and 'favicon' not in m.text and 'Failed to load resource' not in m.text else None)
    pg.on('console',lambda m: ERRS.append('CSP: '+m.text[:200]) if 'Content Security Policy' in m.text else None)
    pg.on('dialog',lambda d: d.accept())
    return ctx,pg
def ok(label,cond,extra=''): print(('PASS ' if cond else 'FAIL ')+label+(' · '+str(extra) if extra else '')); return cond
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])

    def new(who=None,w=1280,h=860): return page(b,who,w,h)
    # 1 anonymous browse
    ctx,pg=new(); pg.goto(BASE+'/'); pg.wait_for_timeout(3000)
    ok('globe canvas renders', pg.locator('.globe canvas').count()==1)
    ok('landing counts', '7 communities in 5 countries' in pg.locator('.hint').inner_text(), pg.locator('.hint').inner_text().replace('\n',' | '))
    pg.screenshot(path='/tmp/wahshots/home-desktop.png')
    pg.get_by_role('button',name='Search countries').click(); pg.keyboard.type('spa'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1500)
    ok('search → country panel URL', '/?country=spain' in pg.url, pg.url)
    ok('Spain panel lists 3 (all artists)', pg.locator('.panel .card').count()==3)
    pg.locator('.filters select').nth(0).select_option('backstreet-boys'); pg.wait_for_timeout(1000)
    ok('artist filter → URL /backstreet-boys/spain and 2 cards', pg.url.endswith('/backstreet-boys/spain') and pg.locator('.panel .card').count()==2, pg.url)
    pg.locator('.filters select').nth(1).select_option('Madrid'); pg.wait_for_timeout(800); ok('city filter Madrid → 1', pg.locator('.panel .card').count()==1)
    pg.locator('.filters select').nth(1).select_option(''); pg.locator('.filters select').nth(2).select_option('telegram'); pg.wait_for_timeout(800)
    ok('platform filter Telegram → Barcelona only', pg.locator('.panel .card').all_inner_texts()[0].startswith('B') and pg.locator('.panel .card').count()==1)
    pg.screenshot(path='/tmp/wahshots/country-desktop.png')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(500); ok('Escape closes panel → /backstreet-boys', pg.url.endswith('/backstreet-boys'), pg.url)
    pg.go_back(); pg.wait_for_timeout(800); ok('browser Back reopens the country', '/backstreet-boys/spain' in pg.url and pg.locator('.panel, .page').count()==1)
    pg.goto(BASE+'/communities/bsb-spain'); pg.wait_for_timeout(1500)
    html=pg.content()
    ok('anon: private WhatsApp link not in page', 'DEMO1234' not in html and 'chat.whatsapp' not in html)
    ok('anon: public Instagram link shown + hidden count', pg.locator('.links a').count()==1 and '1 private link is shown to members only' in pg.locator('.panel, .page').inner_text())
    ok('anon: request needs sign-in', pg.locator('.signin').count()==1)
    ok('verified badge', pg.locator('.badge').count()==1)
    for path,expect in (('/admin','Page not found'),('/no-such-artist','Page not found'),('/communities/does-not-exist','Community not found'),('/communities/bsb-estonia','Community not found')):
        pg.goto(BASE+path); pg.wait_for_timeout(1200); ok('route '+path, expect in pg.locator('.panel, .page').inner_text())
    ctx.close()
    # 2 fan: create profile (18+), request to join
    ctx,pg=new('fan'); pg.goto(BASE+'/communities/bsb-spain'); pg.wait_for_timeout(2000)
    ok('fan without profile sees profile form with 18+', pg.locator('input[autocomplete=nickname]').count()==1 and pg.get_by_label('I confirm that I am 18 or older.').count()==1)
    pg.get_by_role('button',name='Create my profile').click(); pg.wait_for_timeout(500)
    ok('profile refused without 18+ confirmation', pg.locator('input[autocomplete=nickname]').count()==1)
    pg.locator('input[autocomplete=nickname]').fill('Marta'); pg.get_by_label('I confirm that I am 18 or older.').check(); pg.get_by_role('button',name='Create my profile').click(); pg.wait_for_timeout(1500)
    pg.get_by_label('Message to the administrators (optional)').fill('Hola! From Sevilla, went to DNA 2019.'); pg.get_by_role('button',name='Request to join').click(); pg.wait_for_timeout(1500)
    ok('request sent', 'Request sent' in pg.locator('.panel, .page').inner_text() and 'waiting for an administrator' in pg.locator('.panel, .page').inner_text())
    ctx.close()
    # 3 owner approves
    ctx,pg=new('laura'); pg.goto(BASE+'/my-space?tab=communities'); pg.wait_for_timeout(1800)
    ok('owner sees pending count', '1 waiting' in pg.locator('.panel, .page').inner_text())
    pg.locator('a:has-text("1 waiting")').click(); pg.wait_for_timeout(1500)
    ok('admin panel shows request with message', 'Marta' in pg.locator('.admin').inner_text() and 'Sevilla' in pg.locator('.admin').inner_text())
    pg.screenshot(path='/tmp/wahshots/admin-desktop.png')
    pg.get_by_role('button',name='Approve').click(); pg.wait_for_timeout(1500); ok('approved', 'Marta is now a member' in pg.locator('.admin').inner_text())
    # unsafe link in admin is blocked before sending
    pg.locator('summary:has-text("Platforms and links")').click(); pg.get_by_role('button',name='Add a platform').click()
    pg.locator('.link-row input[type=url]').last.fill('https://evil.example/join'); pg.wait_for_timeout(200)
    ok('unsafe WhatsApp host flagged in the form', 'WhatsApp links must start with https://chat.whatsapp.com/' in pg.locator('.admin').inner_text() and pg.get_by_role('button',name='Save links').is_disabled())
    ctx.close()
    # 4 fan now member sees private link, then leaves
    ctx,pg=new('fan'); pg.goto(BASE+'/communities/bsb-spain'); pg.wait_for_timeout(1800)
    ok('member sees private WhatsApp link', pg.locator('a[href="https://chat.whatsapp.com/DEMO1234"]').count()==1)
    ok('external links open safely', pg.locator('a[href="https://chat.whatsapp.com/DEMO1234"]').get_attribute('rel')=='noopener noreferrer nofollow ugc')
    pg.screenshot(path='/tmp/wahshots/community-member-desktop.png')
    pg.get_by_role('button',name='Leave community').click(); pg.wait_for_timeout(1500)
    ok('left community; private link gone', pg.locator('a[href="https://chat.whatsapp.com/DEMO1234"]').count()==0)
    # 5 fan registers a community
    pg.goto(BASE+'/new?country=PT'); pg.wait_for_timeout(1500)
    pg.get_by_label('Community name').fill('Backstreet Boys Portugal'); pg.get_by_label(re.compile(r'^City')).fill('Lisboa')
    pg.get_by_role('button',name='Add a platform').click(); pg.locator('.link-row select').first.select_option('telegram'); pg.locator('.link-row input[type=url]').fill('https://t.me/+PTDEMO')
    pg.get_by_role('button',name='Register community').click(); pg.wait_for_timeout(1800)
    ok('registered, waiting for review', 'waiting for a quick review' in pg.locator('.panel, .page').inner_text())
    ctx.close()
    ctx,pg=new(); pg.goto(BASE+'/communities/backstreet-boys-portugal'); pg.wait_for_timeout(1500); ok('anon cannot see it before review', 'Community not found' in pg.locator('.panel, .page').inner_text()); ctx.close()
    # 6 staff publishes
    ctx,pg=new('staff'); pg.goto(BASE+'/admin/review'); pg.wait_for_timeout(1800)
    ok('review queue lists 2 pending', pg.locator('.req').count()==2, pg.locator('.req').count())
    pg.locator('.req:has-text("Portugal") >> button:has-text("Publish")').first.click(); pg.wait_for_timeout(1500)
    pg.goto(BASE+'/'); pg.wait_for_timeout(2500); ok('Portugal now counted', '8 communities in 6 countries' in pg.locator('.hint').inner_text(), pg.locator('.hint').inner_text().replace('\n',' | '))
    ctx.close()
    ctx,pg=new('laura'); pg.goto(BASE+'/admin/review'); pg.wait_for_timeout(1500); ok('non-staff refused review queue', 'permission' in pg.locator('.panel, .page').inner_text().lower()); ctx.close()
    # 7 invite flow
    ctx,pg=new('diego'); pg.goto(BASE+'/communities/bsb-mexico'); pg.wait_for_timeout(1500); pg.locator('a:has-text("Manage community")').click(); pg.wait_for_timeout(1500)
    pg.locator('summary:has-text("Invitations")').click(); pg.get_by_role('button',name='Create invitation link').click(); pg.wait_for_timeout(1500)
    link=pg.locator('input[aria-label="Invitation link"]').input_value(); ok('invite link created', '/communities/bsb-mexico#invite=' in link); ctx.close()
    ctx,pg=new('fan'); pg.goto(BASE+'/communities/bsb-mexico'); pg.wait_for_timeout(1500); ok('invite-only without token', 'Invite only' in pg.locator('.panel, .page').inner_text())
    pg.goto(link.replace('http://127.0.0.1:4300',BASE)); pg.wait_for_timeout(1500); pg.get_by_role('button',name='Accept invitation').click(); pg.wait_for_timeout(1500)
    ok('joined by invitation', 'You are a member' in pg.locator('.panel, .page').inner_text()); ctx.close()
    # 8 mobile
    for name,path in (('home','/'),('country','/backstreet-boys/spain'),('community','/communities/bsb-spain'),('new','/new')):
        ctx,pg=new('laura' if name in ('new',) else None,390,844); pg.goto(BASE+path); pg.wait_for_timeout(2500)
        ov=pg.evaluate('document.documentElement.scrollWidth-innerWidth')
        icons=pg.evaluate("[...document.querySelectorAll('.bar .ib')].map(e=>{const r=e.getBoundingClientRect();return [Math.round(r.left),Math.round(r.top),Math.round(r.width)]})")
        ok(f'mobile {name}: no horizontal overflow', ov==0, ov); pg.screenshot(path=f'/tmp/wahshots/{name}-mobile.png'); ctx.close()
    print('icons', icons)
    print('ERRORS', ERRS[:6])
    b.close()
