// Builds public/countries-110m.json: world-atlas country outlines (Natural Earth 1:110m, public domain) with each
// geometry's id replaced by its ISO 3166-1 alpha-2 code, so the app joins community counts by country code.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const countries = require('i18n-iso-countries');
const topo = JSON.parse(readFileSync(require.resolve('world-atlas/countries-110m.json'), 'utf8'));
const byName: Record<string, string> = { Kosovo: 'XK', 'N. Cyprus': 'CY', Somaliland: 'SO' };   // no ISO number in the source
let kept = 0, dropped: string[] = [];
topo.objects.countries.geometries = topo.objects.countries.geometries.filter((g: any) => {
  const iso = (g.id && countries.numericToAlpha2(g.id)) || byName[g.properties?.name];
  if (!iso || g.properties?.name === 'Antarctica') { dropped.push(g.properties?.name); return false; }
  g.id = iso; g.properties = { name: g.properties?.name }; kept++; return true;
});
delete topo.objects.land;
writeFileSync('public/countries-110m.json', JSON.stringify(topo));
console.log(`countries: ${kept} kept, dropped: ${dropped.join(', ') || 'none'}`);
