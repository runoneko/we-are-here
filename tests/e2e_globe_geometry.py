# Globe geometry regression (Chromium, real WebGL via SwiftShader). Needs tests/e2e_env.sh running (the build exposes window.__wahMap only when VITE_E2E_HOOKS is set).
# Covers the antimeridian bug (Russia: rings around the Arctic, Fiji: band across the globe), hover/selection/click precision, border visibility and
# centring, in the 5 themes on desktop and on a 390px touch phone. Screenshots: docs/screenshots/globe-fix/.
import sys, io, os
from playwright.sync_api import sync_playwright
from PIL import Image
sys.path.insert(0,'.')
BASE='http://127.0.0.1:4300'; OUT='docs/screenshots/globe-fix'; os.makedirs(OUT,exist_ok=True)
THEMES={'original':'#0b1015','millennium':'#EAF2F9','black-blue':'#050507','backstreets-back':'#111113','debut':'#0B0B0D'}
LAND={'original':'#1a2630','millennium':'#DCE4EC','black-blue':'#0B1330','backstreets-back':'#232326','debut':'#1C0C0F'}
RES=[]
def ok(label,cond,extra=''): RES.append(bool(cond)); print(('PASS ' if cond else 'FAIL ')+label+((' · '+str(extra)[:220]) if not cond else '')); return cond
hexrgb=lambda h:tuple(int(h[i:i+2],16) for i in (1,3,5))
def lum(c):
    f=lambda v:(v/255/12.92) if v/255<=0.03928 else ((v/255+0.055)/1.055)**2.4
    r,g,b=map(f,c[:3]); return .2126*r+.7152*g+.0722*b
def cr(a,b): la,lb=sorted((lum(a),lum(b)),reverse=True); return (la+.05)/(lb+.05)
def ready(pg):
    for _ in range(160):
        if pg.evaluate("!!(window.__wahMap && window.__wahMap.loaded())"): break
        pg.wait_for_timeout(250)
    pg.wait_for_timeout(700)
def jump(pg,c,z):
    pg.evaluate(f"window.__wahMap.jumpTo({{center:{c},zoom:{z},padding:{{top:0,bottom:0,left:0,right:0}}}})")
    for _ in range(40):   # wait for the tiles of the new view
        if pg.evaluate("window.__wahMap.loaded() && !window.__wahMap.isMoving()"): break
        pg.wait_for_timeout(100)
    pg.wait_for_timeout(300)
def proj(pg,ll): return pg.evaluate(f"(()=>{{const p=window.__wahMap.project({ll});return [p.x,p.y]}})()")
def feats(pg,ll,layer='land'):
    return pg.evaluate(f"window.__wahMap.queryRenderedFeatures(window.__wahMap.project({ll}),{{layers:['{layer}']}}).map(f=>f.properties.iso)")
def flag(pg,iso,st): pg.evaluate(f"(()=>{{const m=window.__wahMap;for(const s of ['countries','outlines'])m.setFeatureState({{source:s,id:'{iso}'}},{st})}})()"); pg.wait_for_timeout(500)
def shot(pg): return Image.open(io.BytesIO(pg.screenshot())).convert('RGB')
def clean(im,pg,pts,bg,tol=14):
    """every sampled point must still be the empty globe background (a stray ring or band would not be)"""
    W,H=im.size; bad=[]
    for ll in pts:
        x,y=proj(pg,ll)
        if 2<=x<W-2 and 2<=y<H-2:
            c=im.getpixel((int(x),int(y)))
            if max(abs(c[i]-bg[i]) for i in range(3))>tol: bad.append((ll,c))
    return bad
# empty ocean that the bug used to cross with lines: Arctic cap east of Siberia, the sea along the latitude of Fiji
ARCTIC=[[lo,la] for lo in range(120,171,8) for la in (78,80,82,84,86)]
FIJI_SEA=[[lo,-16.6] for lo in list(range(148,161,3))+list(range(-170,-153,4))]
with sync_playwright() as pw:
    b=pw.chromium.launch(args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    for theme,bgc in {k:v for k,v in THEMES.items() if k in os.environ.get('THEMES','').split(',') or not os.environ.get('THEMES')}.items():
        bg=hexrgb(bgc)
        for dev,(w,h,mob) in {k:v for k,v in {'desktop':(1280,860,False),'mobile':(390,844,True)}.items() if k in os.environ.get('DEVICES','desktop,mobile')}.items():
            tag=f'{theme}/{dev}'
            ctx=b.new_context(viewport={'width':w,'height':h},is_mobile=mob,has_touch=mob); ctx.add_init_script(f"localStorage.setItem('wah_theme','{theme}')")
            ctx.route('https://cloud.umami.is/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body=''))
            pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e: errs.append(str(e)[:120])); pg.goto(BASE+'/'); ready(pg)
            # ── Russia: hover/selected ring check over the Arctic
            jump(pg,[110,62],1.5 if not mob else 0.9)
            flag(pg,'RU',"{hover:true,selected:true}"); im=shot(pg)
            bad=clean(im,pg,[p for p in ARCTIC],bg)
            ok(f'{tag} Russia hovered+selected: no rings or lines over the empty Arctic ocean ({len(ARCTIC)} probes)', not bad, bad[:3])
            if dev=='desktop' and theme in ('original','millennium'): im.save(f'{OUT}/regression-{theme}-russia.png')
            flag(pg,'RU',"{hover:false,selected:false}")
            # ── Fiji
            jump(pg,[179,-17],2.3 if not mob else 1.6)
            flag(pg,'FJ',"{hover:true,selected:true}"); im=shot(pg)
            bad=clean(im,pg,FIJI_SEA,bg)
            ok(f'{tag} Fiji hovered+selected: no band across the globe ({len(FIJI_SEA)} probes along its latitude)', not bad, bad[:3])
            if dev=='desktop' and theme in ('original','millennium'): im.save(f'{OUT}/regression-{theme}-fiji.png')
            flag(pg,'FJ',"{hover:false,selected:false}")
            # ── Alaska and the Aleutians region: selected, plus Wrangel Island belongs to Russia
            jump(pg,[-165,62],2.0 if not mob else 1.3); flag(pg,'US',"{hover:true,selected:true}"); im=shot(pg)
            bad=clean(im,pg,[[lo,86] for lo in range(-170,-100,10)],bg)
            ok(f'{tag} Alaska hovered+selected: clean', not bad, bad[:3]); flag(pg,'US',"{hover:false,selected:false}")
            # ── precision: what is under a point (same query the click handler uses)
            jump(pg,[179,60],1.4 if not mob else 0.9)
            probes=[([100,62],'RU','Siberia'),([-175,66.5],'RU','Chukotka east of 180°'),([177,68],'RU','Chukotka west of 180°'),([179.5,71.3],'RU','Wrangel Island'),([-152,65],'US','Alaska'),([-172,-16.7],None,'sea near Fiji')]
            for ll,exp,name in probes:
                jump(pg,ll if exp else [179,-17],3.0 if mob else 3.4); got=feats(pg,ll)
                ok(f'{tag} point query {name}: {exp or "nothing"}', (got==[exp]) if exp else got==[], got)
            for ll,name in (([178.0,-17.8],'Viti Levu'),([179.2,-16.6],'Vanua Levu west of 180°'),([-179.9,-16.3],'Fiji island east of 180°')):
                jump(pg,ll,5.2); got=feats(pg,ll); ok(f'{tag} point query Fiji {name}', set(got)=={'FJ'}, got)
            jump(pg,[110,70],1.4 if not mob else 0.9); got=feats(pg,[130,85]); ok(f'{tag} Arctic ocean is not a country (was inside the ring)', got==[], got)
            # ── real pointer: click Chukotka east of the antimeridian → Russia opens; click empty Arctic → nothing
            jump(pg,[-175,66],3.6 if not mob else 3.0); x,y=proj(pg,[-175,66.5])
            (pg.touchscreen.tap if mob else pg.mouse.click)(x,y); pg.wait_for_timeout(1800)
            ok(f'{tag} {"tap" if mob else "click"} on Chukotka (east of 180°) opens Russia', 'country=russia' in pg.url, pg.url)
            if not mob:
                pg.goto(BASE+'/'); ready(pg); jump(pg,[110,70],1.4); x,y=proj(pg,[130,85])
                pg.mouse.move(x,y); pg.wait_for_timeout(300); ok(f'{tag} hovering the empty Arctic shows no tooltip', pg.locator('.globe-tip').count()==0)
                pg.mouse.click(x,y); pg.wait_for_timeout(600); ok(f'{tag} clicking the empty Arctic selects nothing', pg.url.rstrip('/')==BASE)
            # ── Fiji by pointer across 180°
            pg.goto(BASE+'/'); ready(pg); jump(pg,[-179.9,-16.3],5.6); x,y=proj(pg,[-179.9,-16.3])
            if not mob: pg.mouse.move(x-20,y-20); pg.mouse.move(x,y); pg.wait_for_timeout(500); ok(f'{tag} hover the Fiji island east of 180° names Fiji', 'Fiji' in (pg.locator('.globe-tip').inner_text() if pg.locator('.globe-tip').count() else ''))
            (pg.touchscreen.tap if mob else pg.mouse.click)(x,y); pg.wait_for_timeout(1800); ok(f'{tag} {"tap" if mob else "click"} the Fiji island east of 180° opens Fiji', 'country=fiji' in pg.url, pg.url)
            # ── rotation + zoom stay clean (drag the globe, zoom in/out, hover Russia again)
            pg.goto(BASE+'/'); ready(pg); jump(pg,[160,60],1.6 if not mob else 1.0)
            for z in (0.8,2.4,5.0,1.4):
                jump(pg,[170,64],z if not mob else z-0.4); flag(pg,'RU',"{hover:true}"); bad=clean(shot(pg),pg,[[lo,87] for lo in range(100,170,10)],bg); flag(pg,'RU',"{hover:false}")
                if bad: break
            ok(f'{tag} rotation/zoom 0.8→5 over the antimeridian with Russia hovered: no artefacts', not bad, bad[:3])
            # ── borders between countries WITHOUT communities are visible (pixel contrast across a real border vertex of Chad)
            jump(pg,[18,15],3.2 if not mob else 2.6)
            v=pg.evaluate("(()=>{const m=window.__wahMap;let best=null,bd=1e9;for(const f of m.querySourceFeatures('outlines',{filter:['==',['get','iso'],'TD']})){const g=f.geometry;const ls=g.type==='MultiLineString'?g.coordinates:[g.coordinates];for(const l of ls)for(const p of l){const d=Math.hypot(p[0]-18,p[1]-15);if(d>1&&d<bd){bd=d;best=p}}}if(!best)return null;const q=m.project(best);return [q.x,q.y]})()")   # the border vertex of Chad nearest to the view centre: on screen in both layouts
            if v:
                im=shot(pg); xs=[im.getpixel((int(v[0])+dx,int(v[1])+dy)) for dx in range(-4,5) for dy in range(-4,5)]
                best=max(cr(a,c) for a in xs for c in xs); ok(f'{tag} country border visible on empty countries (max contrast in a 9px patch {best:.2f} ≥ 1.25)', best>=1.25, best)
            else: ok(f'{tag} border vertex found',False)
            # ── centring with no panel: padding follows the header and the hint, globe centre lies between them
            pg.goto(BASE+'/'); ready(pg); pad=pg.evaluate("window.__wahMap.getPadding()"); hint=pg.evaluate("document.querySelector('.hint').getBoundingClientRect().top"); head=pg.evaluate("document.querySelector('header').getBoundingClientRect().bottom")
            cy=pg.evaluate("(()=>{const m=window.__wahMap;const c=m.getCenter();return m.project(c).y})()"); mid=(head+hint)/2
            ok(f'{tag} home: globe centre y={cy:.0f} is the middle of the free area ({mid:.0f}±3)', abs(cy-mid)<=3, (cy,mid,pad))
            if dev=='desktop': im=shot(pg); im.save(f'{OUT}/home-{theme}-desktop.png')
            else: shot(pg).save(f'{OUT}/home-{theme}-mobile.png')
            # closing the panel re-centres
            pg.goto(BASE+'/backstreet-boys/spain'); ready(pg); pg.wait_for_timeout(2200); pad1=pg.evaluate("window.__wahMap.getPadding()")
            pg.get_by_role('button',name='Close').first.click(); pg.wait_for_timeout(1500); pad2=pg.evaluate("window.__wahMap.getPadding()")
            ok(f'{tag} opening a country pads the globe, closing it restores the centring', (pad1['right']>0 or pad1['bottom']>0) and pad2['right']==0 and abs(pad2['top']-head)<=2, (pad1,pad2))
            ok(f'{tag} no page errors', not errs, errs[:2]); ctx.close()
    b.close()
print(f'\n{sum(RES)}/{len(RES)} passed'); sys.exit(0 if all(RES) else 1)
