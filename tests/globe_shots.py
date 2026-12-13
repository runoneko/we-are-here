# Globe geometry screenshots: hovers and selects countries that touch the antimeridian. Usage: python3 tests/globe_shots.py PREFIX [themes...]  (needs tests/e2e_env.sh running)
import sys, os
from playwright.sync_api import sync_playwright
BASE='http://127.0.0.1:4300'; PREFIX=sys.argv[1]; THEMES=sys.argv[2:] or ['original']; OUT='docs/screenshots/globe-fix'; os.makedirs(OUT,exist_ok=True)
CASES=[('russia',[100,61],[100,62],1.9),('russia-chukotka',[-178,66],[-175,66.5],3.2),('fiji',[178.5,-17],[178.0,-17.8],5),('alaska',[-152,63],[-152,65],2.6),('wrangel',[179,70],[179.5,71.2],4)]
args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']
def ready(pg):
    for _ in range(120):   # polling from Python: wait_for_function would need eval, which the page CSP forbids
        if pg.evaluate("!!(window.__wahMap && window.__wahMap.loaded())"): break
        pg.wait_for_timeout(250)
    pg.wait_for_timeout(600)
def aim(pg,center,pt,zoom):
    pg.evaluate(f"window.__wahMap.jumpTo({{center:{center},zoom:{zoom},padding:{{top:0,bottom:0,left:0,right:0}}}})"); pg.wait_for_timeout(900)
    return pg.evaluate(f"(()=>{{const p=window.__wahMap.project({pt});return [p.x,p.y]}})()")
with sync_playwright() as pw:
    b=pw.chromium.launch(args=args)
    for theme in THEMES:
        for dev,(w,h,mob) in {'desktop':(1280,860,False),'mobile':(390,844,True)}.items():
            ctx=b.new_context(viewport={'width':w,'height':h},is_mobile=mob,has_touch=mob); ctx.add_init_script(f"localStorage.setItem('wah_theme','{theme}')")
            pg=ctx.new_page(); pg.goto(BASE+'/'); ready(pg)
            for name,center,pt,zoom in CASES:
                z=zoom-0.7 if mob else zoom
                xy=aim(pg,center,pt,z)
                if not mob:
                    pg.mouse.move(xy[0]-30,xy[1]-30); pg.mouse.move(*xy); pg.wait_for_timeout(500)
                    pg.screenshot(path=f'{OUT}/{PREFIX}-{theme}-desktop-{name}-hover.png'); pg.mouse.move(5,300); pg.wait_for_timeout(200)
                if name in ('russia','fiji','alaska'):
                    if mob: pg.touchscreen.tap(*xy)
                    else: pg.mouse.click(*xy)
                    pg.wait_for_timeout(2600); pg.screenshot(path=f'{OUT}/{PREFIX}-{theme}-{dev}-{name}-selected.png')
                    pg.goto(BASE+'/'); ready(pg)
            ctx.close()
    b.close()
print('done')
