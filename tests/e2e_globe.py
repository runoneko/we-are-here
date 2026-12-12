from playwright.sync_api import sync_playwright
from PIL import Image
BASE='http://127.0.0.1:4300'
def teal(p): return p[1]>110 and p[2]>100 and p[0]<90 and p[1]-p[0]>50
with sync_playwright() as pw:
    b=pw.chromium.launch(args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    for w,h,touch in ((1280,860,False),(390,844,True)):
        ctx=b.new_context(viewport={'width':w,'height':h},is_mobile=touch,has_touch=touch); pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e: errs.append(str(e)[:120]))
        pg.goto(BASE+'/'); pg.wait_for_timeout(3500); pg.screenshot(path='/tmp/wahshots/g.png')
        im=Image.open('/tmp/wahshots/g.png').convert('RGB'); W,H=im.size; px=im.load()
        pts=[(x,y) for y in range(100,H-200,3) for x in range(0,W,3) if teal(px[x,y])]
        if not pts: print(w,'no teal country visible'); continue
        # click the middle of the biggest teal blob (approximate: median point)
        pts.sort(); x,y=pts[len(pts)//2]
        if not touch:
            pg.mouse.move(x,y); pg.wait_for_timeout(400); tip=pg.locator('.globe-tip').inner_text() if pg.locator('.globe-tip').count() else ''
            print(w,'hover tooltip:',tip.replace('\n',' · '))
            pg.mouse.click(x,y)
        else: pg.touchscreen.tap(x,y)
        pg.wait_for_timeout(2500)
        print(w,'clicked',(x,y),'→',pg.url.split('4300')[1],'| panel:',pg.locator('.panel h1').inner_text() if pg.locator('.panel h1').count() else '-','| cards:',pg.locator('.panel .card').count(),errs[:1])
        pg.screenshot(path=f'/tmp/wahshots/globe-click-{w}.png'); ctx.close()
    b.close()
