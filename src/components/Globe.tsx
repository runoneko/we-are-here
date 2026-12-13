import { useEffect, useRef, useState } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import { feature } from 'topojson-client';
import 'maplibre-gl/dist/maplibre-gl.css';
import { CENT, countryName } from '../countries';
import { token } from '../theme/theme';
import { useTheme } from '../theme/theme';

// The globe: country outlines only (no tiles, no map service, no per-community markers). Each country is shaded by how
// many published communities it has. Hover highlights on desktop, tap selects on phones; selection is driven by the URL.
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Fill expression built from the active theme's tokens. */
function landFill() {
  return ['case', ['boolean', ['feature-state', 'selected'], false], token('selected'),
    ['>', ['coalesce', ['feature-state', 'n'], 0], 0], ['interpolate', ['linear'], ['ln', ['+', 1, ['feature-state', 'n']]], 0, token('density1'), 1.5, token('density2'), 3.5, token('density3')],
    token('land')] as never;
}
export function Globe({ counts, selected, onSelect, panelOpen }: {
  counts: Record<string, number>; selected: string | null; onSelect: (iso: string) => void; panelOpen: boolean;
}) {
  const box = useRef<HTMLDivElement>(null), map = useRef<MLMap | null>(null), ready = useRef(false);
  const hover = useRef<string | null>(null), last = useRef<Record<string, number>>({});
  const [tip, setTip] = useState<{ x: number; y: number; iso: string } | null>(null), [failed, setFailed] = useState(false);
  const rethemeRef = useRef<() => void>(() => {});
  const select = useRef(onSelect); select.current = onSelect;
  const latest = useRef({ counts, selected }); latest.current = { counts, selected };   // the map loads after the first render

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [{ default: maplibre }, topo] = await Promise.all([import('maplibre-gl'), fetch('/countries-110m.json').then((r) => r.json())]);
        if (!live || !box.current) return;
        const geo = feature(topo, topo.objects.countries) as unknown as GeoJSON.FeatureCollection;
        for (const f of geo.features) f.properties = { ...f.properties, iso: String(f.id) };   // MapLibre ids must be numbers: key states by ISO code instead
        const m = new maplibre.Map({
          container: box.current, attributionControl: false, dragRotate: false, pitchWithRotate: false, maxZoom: 6, minZoom: 0.6,
          center: CENT[selected || ''] || [12, 28], zoom: innerWidth < 760 ? 0.9 : 1.6, renderWorldCopies: false,
          style: { version: 8, projection: { type: 'globe' }, sources: { countries: { type: 'geojson', data: geo, promoteId: 'iso' } as never },
            sky: { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.9, 5, 0.2] } as never,
            layers: [
              { id: 'space', type: 'background', paint: { 'background-color': token('globe-bg') } },
              { id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': landFill(), 'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0.92] } },
              { id: 'hover-glow', type: 'line', source: 'countries', paint: { 'line-color': token('hover'), 'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 1.4, 0] } },
              { id: 'borders', type: 'line', source: 'countries', paint: { 'line-color': token('outline'), 'line-width': 0.6, 'line-opacity': 0.9 } },
              // the selected country is marked by shape as well as colour: a dark/light casing under a bright line (colour-blind safe)
              { id: 'sel-casing', type: 'line', source: 'countries', paint: { 'line-color': token('outline'), 'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 5, 0] } },
              { id: 'sel-line', type: 'line', source: 'countries', paint: { 'line-color': token('selected'), 'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2.2, 0] } },
            ] } as never,
        });
        map.current = m;
        m.on('error', () => { /* ignore tile-less style noise */ });
        m.on('load', () => {
          ready.current = true; m.getCanvas().setAttribute('aria-label', 'World map of fan communities. Use the country search for keyboard access.');
          rethemeRef.current(); paint(latest.current.counts); mark(latest.current.selected);   // a direct link to a country centres it above the panel
        });
        const at = (iso: string | null) => {
          if (hover.current === iso) return;
          if (hover.current) m.setFeatureState({ source: 'countries', id: hover.current }, { hover: false });
          hover.current = iso;
          if (iso) m.setFeatureState({ source: 'countries', id: iso }, { hover: true });
          m.getCanvas().style.cursor = iso ? 'pointer' : '';
        };
        m.on('mousemove', 'land', (e) => { const iso = String(e.features?.[0]?.properties?.iso || ''); at(iso || null); setTip(iso ? { x: e.point.x, y: e.point.y, iso } : null); });
        m.on('mouseleave', 'land', () => { at(null); setTip(null); });
        m.on('click', 'land', (e) => { const iso = String(e.features?.[0]?.properties?.iso || ''); if (iso) select.current(iso); });
      } catch { if (live) setFailed(true); }
    })();
    return () => { live = false; map.current?.remove(); map.current = null; ready.current = false; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  function paint(c: Record<string, number>) {
    const m = map.current; if (!m || !ready.current) return;
    for (const iso of Object.keys(last.current)) if (!(iso in c)) m.setFeatureState({ source: 'countries', id: iso }, { n: 0 });
    for (const [iso, n] of Object.entries(c)) m.setFeatureState({ source: 'countries', id: iso }, { n });
    last.current = c;
  }
  const prev = useRef<string | null>(null);
  function mark(iso: string | null, fly = true) {
    const m = map.current; if (!m || !ready.current) return;
    if (prev.current) m.setFeatureState({ source: 'countries', id: prev.current }, { selected: false });
    prev.current = iso;
    if (!iso) return;
    m.setFeatureState({ source: 'countries', id: iso }, { selected: true });
    const c = CENT[iso]; if (!c || !fly) return;
    const desktop = innerWidth >= 760;
    m.flyTo({ center: c, zoom: Math.max(m.getZoom(), desktop ? 2.6 : 2), duration: reduced() ? 0 : 1200, essential: false,
      padding: desktop ? { right: panelOpen ? Math.min(460, innerWidth * 0.4) : 0, left: 0, top: 0, bottom: 0 } : { bottom: Math.round(innerHeight * 0.62), top: 90, left: 0, right: 0 } });
  }
  const theme = useTheme();
  const retheme = () => {   // repaint the globe in place, keeping position, selection and hover
    const m = map.current; if (!m || !ready.current) return;
    m.setPaintProperty('space', 'background-color', token('globe-bg')); m.setPaintProperty('land', 'fill-color', landFill());
    m.setPaintProperty('hover-glow', 'line-color', token('hover')); m.setPaintProperty('borders', 'line-color', token('outline'));
    m.setPaintProperty('sel-casing', 'line-color', token('outline')); m.setPaintProperty('sel-line', 'line-color', token('selected'));
  };
  rethemeRef.current = retheme;
  useEffect(retheme, [theme.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { paint(counts); }, [counts]);
  useEffect(() => { mark(selected); }, [selected]);   // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="globe" ref={box}>
    {failed && <p className="globe-failed">The globe could not load on this device. Use the country search instead.</p>}
    <div className="legend" aria-hidden="true"><span>Fewer</span><span className="ramp"><i className="none" /><i className="d1" /><i className="d2" /><i className="d3" /></span><span>More communities</span></div>
    {tip && <div className="globe-tip" style={{ left: tip.x, top: tip.y }}><strong>{countryName(tip.iso)}</strong><span>{counts[tip.iso] ? `${counts[tip.iso]} ${counts[tip.iso] === 1 ? 'community' : 'communities'}` : 'No communities yet'}</span></div>}
  </div>;
}
