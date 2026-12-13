import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { feature } from 'topojson-client';
import type { Feature, FeatureCollection, Position } from 'geojson';
import { crosses, fillFeature, lineFeature, prepare, splitRing, unwrap } from '../../src/geo.ts';

const topo = JSON.parse(readFileSync('public/countries-110m.json', 'utf8'));
const geo = feature(topo, topo.objects.countries) as unknown as FeatureCollection;
const area = (r: Position[]) => { let s = 0; for (let i = 0; i < r.length - 1; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return Math.abs(s / 2); };
const rings = (f: Feature) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : []).flatMap((p) => p);
const byId = (c: FeatureCollection, id: string) => c.features.find((f) => f.id === id)!;
const { fills, lines } = prepare(geo);

test('the source data really contains rings that cross the antimeridian (Russia, Fiji): the case this module exists for', () => {
  const bad = geo.features.filter((f) => rings(f).some(crosses)).map((f) => f.id).sort();
  assert.deepEqual(bad, ['FJ', 'RU']);
});
test('fills: no ring of any country crosses ±180° any more, and every ring is closed', () => {
  for (const f of fills.features) for (const r of rings(f)) { assert.ok(!crosses(r), `${f.id} still crosses`); assert.deepEqual(r[0], r[r.length - 1], `${f.id} not closed`); }
});
test('fills: nothing is lost or invented — the unwrapped area of every country equals the area of its pieces', () => {
  geo.features.forEach((f, i) => {   // by position: CY and SO appear twice (north Cyprus, Somaliland share the ISO code of the country)
    const before = rings(f).reduce((s, r) => s + area(unwrap(r)), 0), after = rings(fills.features[i]).reduce((s, r) => s + area(r), 0);
    assert.ok(Math.abs(before - after) < 1e-6 * Math.max(1, before), `${f.id}: ${before} vs ${after}`);
  });
});
test('fills: countries that never touch ±180° are returned geometrically unchanged', () => {
  geo.features.forEach((f, i) => { if (!rings(f).some(crosses)) assert.deepEqual(rings(fills.features[i]), rings(f), String(f.id)); });
});
test('fills: Russia and Fiji now have pieces on BOTH sides of the antimeridian, each inside [-180, 180]', () => {
  for (const id of ['RU', 'FJ']) {
    const xs = rings(byId(fills, id)).flat().map((p) => p[0]);
    assert.ok(Math.min(...xs) >= -180 - 1e-9 && Math.max(...xs) <= 180 + 1e-9, id);
    assert.ok(xs.some((x) => x > 170) && xs.some((x) => x < -170 || (id === 'FJ' && x < -178)), `${id} lacks one side`);
  }
});
test('lines: no segment jumps across the globe, and no artificial segment lies along ±180°', () => {
  for (const f of lines.features) {
    assert.equal(f.geometry.type, 'MultiLineString');
    for (const l of (f.geometry as { coordinates: Position[][] }).coordinates) for (let i = 1; i < l.length; i++) {
      assert.ok(Math.abs(l[i][0] - l[i - 1][0]) <= 180, `${f.id} jump`);
      assert.ok(!(Math.abs(Math.abs(l[i][0]) - 180) < 1e-6 && Math.abs(Math.abs(l[i - 1][0]) - 180) < 1e-6 && Math.sign(l[i][0]) === Math.sign(l[i - 1][0])), `${f.id} seam`);
    }
  }
});
test('lines: real borders are kept — a country without antimeridian rings keeps every one of its points', () => {
  const count = (f: Feature) => (f.geometry as { coordinates: Position[][] }).coordinates.reduce((s, l) => s + l.length, 0);
  for (const id of ['ES', 'DE', 'US', 'BR', 'AU']) assert.equal(count(byId(lines, id)), rings(byId(geo, id)).reduce((s, r) => s + r.length, 0), id);
});
test('every country keeps its id and ISO property in both collections (hover, selection and counts are keyed by it)', () => {
  for (const c of [fills, lines]) { assert.equal(c.features.length, geo.features.length); for (const f of c.features) assert.ok(f.id && f.properties?.name !== undefined); }
});
test('synthetic: a rectangle straddling the antimeridian becomes two closed rectangles with the same area; a ring west/east of it is untouched', () => {
  const r: Position[] = [[170, 0], [180, 0], [-170, 0], [-170, 10], [180, 10], [170, 10], [170, 0]];
  const parts = splitRing(r); assert.equal(parts.length, 2);
  assert.ok(Math.abs(parts.reduce((s, p) => s + area(p), 0) - 200) < 1e-9);
  assert.ok(parts.every((p) => p.every(([x]) => x >= -180 && x <= 180)));
  const calm: Position[] = [[10, 10], [20, 10], [20, 20], [10, 10]]; assert.deepEqual(splitRing(calm), [calm]);
  const f = fillFeature({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [r] } }); assert.equal(f.geometry.type, 'MultiPolygon');
  assert.equal((lineFeature({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [r] } }).geometry as { coordinates: unknown[] }).coordinates.length > 0, true);
});
