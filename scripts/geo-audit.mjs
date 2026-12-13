import { readFileSync } from 'node:fs';
import { feature } from 'topojson-client';
const topo = JSON.parse(readFileSync(process.argv[2]||'public/countries-110m.json','utf8'));
const geo = feature(topo, topo.objects.countries);
let bad=0;
for (const f of geo.features) {
  const polys = f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
  polys.forEach((p,pi)=>p.forEach((ring,ri)=>{
    let jumps=[], on180=0, minx=1e9,maxx=-1e9,miny=1e9,maxy=-1e9;
    for(let i=1;i<ring.length;i++){const dx=Math.abs(ring[i][0]-ring[i-1][0]); if(dx>180) jumps.push(i);}
    for(const [x,y] of ring){ if(Math.abs(Math.abs(x)-180)<1e-6) on180++; minx=Math.min(minx,x);maxx=Math.max(maxx,x);miny=Math.min(miny,y);maxy=Math.max(maxy,y);}
    if(jumps.length||on180||(maxx-minx)>180){bad++;console.log(f.id,f.properties.name,'poly',pi,'ring',ri,'pts',ring.length,'jumps',jumps.length,'on±180',on180,'x',minx.toFixed(1),maxx.toFixed(1),'y',miny.toFixed(1),maxy.toFixed(1));}
  }));
}
console.log('rings flagged',bad);
