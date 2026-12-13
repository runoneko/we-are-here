# axe-core (WCAG 2.2 A/AA rules) over the main pages. axe is installed outside the repo: (cd /tmp/axe && npm i axe-core)
import json, sys, base64
from playwright.sync_api import sync_playwright
sys.argv=[sys.argv[0]]; exec(open('tests/e2e_security.py').read().split("ERRS=[]")[0])
AXE=open('/tmp/axe/node_modules/axe-core/axe.min.js').read(); bad=0
TH=['original','millennium','black-blue','backstreets-back','debut']
pages=[('home','/',None),('country','/backstreet-boys/spain',None),('community','/communities/bsb-spain',None),('new','/new?country=PT','fan'),('mine','/my-space?tab=communities','laura'),('admin','/admin/community/ID','laura'),('review','/admin/review','staff'),('communities','/communities',None),('communities-filtered','/communities?country=ES&category=fan_club',None),('artist','/artists/backstreet-boys',None),('country-page','/countries/es',None),('meetups','/meetups',None),('space','/my-space','laura'),('space-anon','/my-space',None),('privacy','/privacy',None),('terms','/terms',None),('profile','/profile','laura'),('picker-open','/','PICKER'),('signin','/profile',None),('error-404','/nope-nope/xx',None)]
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    for theme in TH:
     print('== theme',theme)
     for name,path,who in pages:
          ctx=b.new_context(viewport={'width':1280,'height':860})
          ctx.add_init_script(f"localStorage.setItem('wah_theme','{theme}')")
          if who and who!='PICKER': ctx.add_init_script(f"localStorage.setItem('wah_session', {json.dumps(session(U[who], who+'@example.test'))})")
          ctx.route('https://challenges.cloudflare.com/**', lambda r: r.fulfill(status=200,content_type='text/javascript',body="window.turnstile={render:function(e,o){setTimeout(function(){o.callback('PASS')},50);return 1},reset:function(){},remove:function(){}};"))
          pg=ctx.new_page()
          if 'ID' in path:
              import subprocess; gid=subprocess.run(['psql','postgres://postgres@localhost:5499/wah_e2e?host=/tmp','-Atc',"select id from community.groups where slug='bsb-spain'"],capture_output=True,text=True).stdout.strip(); path=path.replace('ID',gid)
          pg.goto(BASE+path); pg.wait_for_timeout(2500)
          if who=='PICKER': pg.get_by_role('button',name='Colour theme').click(); pg.wait_for_timeout(300)
          pg.evaluate(AXE)
          r=pg.evaluate("axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa','best-practice']}}).then(r=>r.violations.map(v=>({id:v.id,impact:v.impact,n:v.nodes.length,t:v.nodes[0].target.join(' '),h:v.help})))")
          print(theme,name, 'violations:', len(r)); [print('  ',x) for x in r]; bad+=len([x for x in r if x['impact'] in ('serious','critical')])
          ctx.close()
    b.close()
print('serious/critical:',bad)
