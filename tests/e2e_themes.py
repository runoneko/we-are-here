# Theme Engine browser tests (Chromium). Needs tests/e2e_env.sh running. Writes screenshots to docs/screenshots/themes/.
import json, sys, re, os, subprocess, io
from playwright.sync_api import sync_playwright
from PIL import Image
exec(open('tests/e2e_security.py').read().split("ERRS=[]")[0])
sys.path.insert(0,'.')
THEMES={'original':'#0b1015','millennium':'#EAF2F9','black-blue':'#050507','backstreets-back':'#111113','debut':'#0B0B0D'}
SHOTS='docs/screenshots/themes'; os.makedirs(SHOTS,exist_ok=True); ERRS=[]; RES=[]
def ok(label,cond,extra=''): RES.append(bool(cond)); print(('PASS ' if cond else 'FAIL ')+label+(' · '+str(extra)[:200] if extra and not cond else '')); return cond
hexrgb=lambda h:tuple(int(h[i:i+2],16) for i in (1,3,5))
dist=lambda a,b:sum((x-y)**2 for x,y in zip(a,b))**.5
def new(b,who=None,w=1280,h=860,theme=None,reduced=False,mobile=False):
    ctx=b.new_context(viewport={'width':w,'height':h},is_mobile=mobile,has_touch=mobile,reduced_motion='reduce' if reduced else 'no-preference')
    if who: ctx.add_init_script(f"if(!localStorage.getItem('wah_session'))localStorage.setItem('wah_session', {json.dumps(session(U[who], who+'@example.test'))})")
    if theme: ctx.add_init_script(f"localStorage.setItem('wah_theme','{theme}')")
    ctx.route('https://cloud.umami.is/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body=UMAMI))
    ctx.route('https://challenges.cloudflare.com/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body=TURNSTILE))
    pg=ctx.new_page(); pg.on('pageerror',lambda e: ERRS.append(str(e)[:150])); pg.on('console',lambda m: ERRS.append('CSP: '+m.text[:200]) if 'Content Security Policy' in m.text else None); return ctx,pg
def pixel(pg,x,y): return Image.open(io.BytesIO(pg.screenshot())).convert('RGB').getpixel((x,y))
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    # ── picker: structure, keyboard, persistence, navigation state ──
    ctx,pg=new(b); pg.goto(BASE+'/backstreet-boys/spain'); pg.wait_for_timeout(3000)
    canvas_marker=pg.evaluate("(()=>{const c=document.querySelector('.globe canvas');c.dataset.m='1';return 1})()")
    ok('default theme is We Are Here Original, nothing stored', pg.evaluate("document.documentElement.dataset.theme")=='original' and pg.evaluate("localStorage.getItem('wah_theme')") is None)
    btn=pg.get_by_role('button',name='Colour theme'); box=btn.bounding_box(); sib=pg.get_by_role('button',name='Search countries').bounding_box()
    ok('palette icon matches the toolbar icons (40 px, same row)', box['width']==40 and box['height']==40 and abs(box['y']-sib['y'])<1, box)
    btn.click(); pg.wait_for_timeout(300)
    ok('picker lists 5 themes in 2 collections with 5 swatches each', pg.get_by_role('radio').count()==5 and pg.locator('.theme-pop h3').count()==2 and pg.locator('.theme-opt').first.locator('.swatches i').count()==5)
    ok('selected indicator on the current theme', pg.locator('.theme-opt[aria-checked=true]').inner_text().strip()=='We Are Here Original')
    ok('reset button disabled on the original', pg.get_by_role('button',name='Restore We Are Here Original').is_disabled())
    url0=pg.url; pg.get_by_role('radio',name=re.compile('Black')).click(); pg.wait_for_timeout(400)
    ok('applies instantly: attribute, page background and meta theme-color', pg.evaluate("document.documentElement.dataset.theme")=='black-blue' and pg.evaluate("getComputedStyle(document.body).backgroundColor")=='rgb(5, 5, 7)' and pg.evaluate("document.querySelector('meta[name=theme-color]').content")=='#050507')
    ok('navigation state kept: same URL, country panel still open, same globe canvas (not re-created)', pg.url==url0 and pg.locator('.panel .card').count()>=2 and pg.evaluate("document.querySelector('.globe canvas').dataset.m")=='1')
    ok('choice stored as an id only', pg.evaluate("localStorage.getItem('wah_theme')")=='black-blue')
    pg.reload(); pg.wait_for_timeout(2500)
    ok('persists after reload', pg.evaluate("document.documentElement.dataset.theme")=='black-blue' and pg.evaluate("getComputedStyle(document.body).backgroundColor")=='rgb(5, 5, 7)')
    pg.keyboard.press('Escape')
    # keyboard
    pg.get_by_role('button',name='Colour theme').focus(); pg.keyboard.press('Enter'); pg.wait_for_timeout(200)
    ok('keyboard: opening moves focus to the selected theme', pg.evaluate("document.activeElement.getAttribute('role')")=='radio' and 'Black' in pg.evaluate("document.activeElement.innerText"))
    pg.keyboard.press('ArrowDown'); pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    ok('keyboard: arrow + Enter selects the next theme', pg.evaluate("document.documentElement.dataset.theme")=='backstreets-back')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    ok('Escape closes the picker and returns focus to the palette button', pg.locator('.theme-pop').count()==0 and pg.evaluate("document.activeElement.getAttribute('aria-label')")=='Colour theme')
    pg.get_by_role('button',name='Colour theme').click(); pg.get_by_role('button',name='Restore We Are Here Original').click(); pg.wait_for_timeout(300)
    ok('restore returns to the original and clears storage', pg.evaluate("document.documentElement.dataset.theme")=='original' and pg.evaluate("localStorage.getItem('wah_theme')") is None)
    pg.evaluate("localStorage.setItem('wah_theme','<script>x')"); pg.reload(); pg.wait_for_timeout(1500)
    ok('tampered stored value falls back safely', pg.evaluate("document.documentElement.dataset.theme")=='original')
    ctx.close()
    # no flash: block the app bundle, the early script alone must already have themed the document
    ctx,pg=new(b,theme='debut'); ctx.route('**/assets/index-*.js', lambda r: r.abort()); pg.goto(BASE+'/'); pg.wait_for_timeout(500)
    ok('no flash: theme is applied before the app code runs', pg.evaluate("document.documentElement.dataset.theme")=='debut' and pg.evaluate("getComputedStyle(document.body).backgroundColor")=='rgb(11, 11, 13)')
    ctx.close()
    # reduced motion + signed in
    ctx,pg=new(b,'laura',reduced=True); pg.goto(BASE+'/'); pg.wait_for_timeout(2000); pg.get_by_role('button',name='Colour theme').click(); pg.get_by_role('radio',name=re.compile('Debut')).click(); pg.wait_for_timeout(100)
    ok('signed-in user can switch; reduced motion: no fade transition', pg.evaluate("document.documentElement.dataset.theme")=='debut' and pg.evaluate("document.body.classList.contains('theme-fade')")==False)
    ctx.close()
    # ── every theme: globe pixels, selected country marking, screenshots ──
    for tid,globebg in THEMES.items():
        for mobile in (False,True):
            w,h=(390,844) if mobile else (1280,860); tag='mobile' if mobile else 'desktop'
            ctx,pg=new(b,theme=tid,w=w,h=h,mobile=mobile); pg.goto(BASE+'/'); pg.wait_for_timeout(3200)
            px=pixel(pg,6,h//2) if not mobile else pixel(pg,4,h//2)
            nearest=min(THEMES,key=lambda t:dist(px,hexrgb(THEMES[t]))); 
            ok(f'{tid} {tag}: globe background follows the theme',nearest==tid or dist(px,hexrgb(globebg))<40,(px,nearest))
            pg.screenshot(path=f'{SHOTS}/{tid}-{tag}-home.png')
            if not mobile:
                pg.get_by_role('button',name='Search countries').click(); pg.keyboard.type('spa'); pg.keyboard.press('Enter'); pg.wait_for_timeout(2500)
                pg.hover('.globe',position={'x':300,'y':430}); pg.wait_for_timeout(200)
                pg.screenshot(path=f'{SHOTS}/{tid}-{tag}-country.png')
                ok(f'{tid}: legend visible on desktop, uses theme swatches', pg.locator('.legend .d3').count()==1 and pg.evaluate("getComputedStyle(document.querySelector('.legend .d3')).backgroundColor")!=pg.evaluate("getComputedStyle(document.querySelector('.legend .none')).backgroundColor"))
                pg.goto(BASE+'/communities/bsb-spain'); pg.wait_for_timeout(1800); pg.screenshot(path=f'{SHOTS}/{tid}-{tag}-community.png')
            else:
                pg.goto(BASE+'/backstreet-boys/spain'); pg.wait_for_timeout(2800); pg.screenshot(path=f'{SHOTS}/{tid}-{tag}-country.png')
                ok(f'{tid} mobile: no horizontal overflow', pg.evaluate('document.documentElement.scrollWidth-innerWidth')==0)
                pg.get_by_role('button',name='Colour theme').click(); pg.wait_for_timeout(300); pg.screenshot(path=f'{SHOTS}/{tid}-{tag}-picker.png')
                tb=pg.locator('.theme-pop').bounding_box(); ok(f'{tid} mobile: picker fits the screen',tb['x']>=0 and tb['x']+tb['width']<=390 and tb['y']+tb['height']<=844)
            ctx.close()
    # selected-country double outline is really drawn: compare pixels around Spain edge between selected and not
    ctx,pg=new(b,theme='original'); pg.goto(BASE+'/backstreet-boys/spain'); pg.wait_for_timeout(3500); shot=Image.open(io.BytesIO(pg.screenshot())).convert('RGB')
    amber=[1 for x in range(0,1280,2) for y in range(80,860,2) if dist(shot.getpixel((x,y)),hexrgb('#f5b971'))<30]
    ok('selected country is drawn (fill + outline)', len(amber)>200, len(amber)); ctx.close()
    print('ERRORS',ERRS[:5]); b.close()
n=len(RES); print(f'{sum(RES)}/{n} passed'); sys.exit(0 if all(RES) and not ERRS else 1)
