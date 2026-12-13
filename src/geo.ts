// Antimeridian handling for the country outlines.
// Natural Earth rings that cross ±180° (Russia, Fiji, ...) are stored as ONE ring whose longitude jumps from +180 to -180. A globe
// draws that jump the long way round (rings around the Arctic, a band across the globe). The fix has two halves:
//  · fills:  each ring is "unwrapped" (continuous longitudes) and clipped into 360° bands, so every polygon lives on one side;
//  · lines:  outlines are cut at every jump and the artificial edges that run along ±180° are dropped, so no seam is drawn.
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';

type Ring = Position[];
const EDGE = 1e-6;
const onMeridian = (a: Position) => Math.abs(Math.abs(a[0]) - 180) < EDGE;

/** Continuous longitudes: after a jump of more than 180° the following points are shifted by ±360°. */
export function unwrap(ring: Ring): Ring {
  const out: Ring = []; let off = 0;
  for (let i = 0; i < ring.length; i++) {
    if (i > 0) { const d = ring[i][0] - ring[i - 1][0]; if (d > 180) off -= 360; else if (d < -180) off += 360; }
    out.push([ring[i][0] + off, ring[i][1]]);
  }
  return out;
}
export const crosses = (ring: Ring) => ring.some((p, i) => i > 0 && Math.abs(p[0] - ring[i - 1][0]) > 180);

/** Sutherland–Hodgman against one vertical line; keep = which side survives. */
function clip(ring: Ring, x: number, keepLess: boolean): Ring {
  const inside = (p: Position) => (keepLess ? p[0] <= x : p[0] >= x);
  const out: Ring = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) { const t = (x - a[0]) / (b[0] - a[0]); out.push([x, a[1] + t * (b[1] - a[1])]); }
  }
  return out;
}
const area = (r: Ring) => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };

/** One ring → the rings it becomes when cut into [-180,180] bands (a ring that never crosses comes back untouched). */
export function splitRing(ring: Ring): Ring[] {
  if (!crosses(ring)) return [ring];
  const open = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  const u = unwrap(open), xs = u.map((p) => p[0]);
  const lo = Math.floor((Math.min(...xs) + 180) / 360), hi = Math.floor((Math.max(...xs) + 180) / 360), out: Ring[] = [];
  for (let k = lo; k <= hi; k++) {
    let r = clip(u, 180 * (2 * k + 1), true); if (r.length) r = clip(r, 180 * (2 * k - 1), false);
    if (r.length < 3 || Math.abs(area(r)) < 1e-9) continue;
    r = r.map((p) => [p[0] - 360 * k, p[1]]);
    out.push([...r, r[0]]);
  }
  return out;
}

const polysOf = (g: Geometry): Position[][][] => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);

/** Fill geometry with no ring that crosses the antimeridian. Holes that cross are not present in the 110m data (checked by the tests). */
export function fillFeature(f: Feature): Feature {
  const polys: Position[][][] = [];
  for (const poly of polysOf(f.geometry)) {
    const [outer, ...holes] = poly;
    for (const piece of splitRing(outer)) polys.push([piece, ...holes.filter((h) => !crosses(h))]);
  }
  return { ...f, geometry: { type: 'MultiPolygon', coordinates: polys } };
}

/** Outline geometry: runs of consecutive points, cut at every antimeridian jump; edges lying ON ±180° (the artificial cut) are omitted. */
export function lineFeature(f: Feature): Feature {
  const lines: Position[][] = [];
  for (const poly of polysOf(f.geometry)) for (const ring of poly) {
    let run: Position[] = [];
    const flush = () => { if (run.length > 1) lines.push(run); run = []; };
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[i - 1];
      if (q && (Math.abs(p[0] - q[0]) > 180 || (onMeridian(p) && onMeridian(q) && Math.sign(p[0]) === Math.sign(q[0])))) flush();
      run.push(p);
    }
    flush();
  }
  return { ...f, geometry: { type: 'MultiLineString', coordinates: lines } };
}

export function prepare(geo: FeatureCollection): { fills: FeatureCollection; lines: FeatureCollection } {
  return { fills: { ...geo, features: geo.features.map(fillFeature) }, lines: { ...geo, features: geo.features.map(lineFeature) } };
}
