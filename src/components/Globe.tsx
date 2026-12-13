import { useEffect, useRef, useState } from 'react';
import type { Map as MLMap, MapMouseEvent } from 'maplibre-gl';
import { feature } from 'topojson-client';
import 'maplibre-gl/dist/maplibre-gl.css';
import { CENT, countryName } from '../countries';
import { prepare } from '../geo';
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
export function Globe({ counts, selected, onSelect, onEmptyClick, panelOpen, rotate = false }: {
  counts: Record<string, number>; selected: string | null; onSelect: (iso: string) => void; panelOpen: boolean; rotate?: boolean; onEmptyClick?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null), map = useRef<MLMap | null>(null), ready = useRef(false);
  const hover = useRef<string | null>(null), last = useRef<Record<string, number>>({});
  const [tip, setTip] = useState<{ x: number; y: number; iso: string } | null>(null), [failed, setFailed] = useState(false);
  const rethemeRef = useRef<() => void>(() => {}), touched = useRef(false);
  const select = useRef(onSelect); select.current = onSelect;
  const emptyClick = useRef(onEmptyClick);
  emptyClick.current = onEmptyClick;
  const latest = useRef({ counts, selected, panel: panelOpen }); latest.current = { counts, selected, panel: panelOpen };   // the map loads after the first render

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [{ default: maplibre }, topo] = await Promise.all([import('maplibre-gl'), fetch('/countries-110m.json').then((r) => r.json())]);
        if (!live || !box.current) return;
        const geo = feature(topo, topo.objects.countries) as unknown as GeoJSON.FeatureCollection;
        for (const f of geo.features) f.properties = { ...f.properties, iso: String(f.id) };   // MapLibre ids must be numbers: key states by ISO code instead
        const { fills, lines } = prepare(geo);   // rings that cross ±180° are cut for the fill and the outlines are drawn from a separate, seam-free source (see geo.ts)
        const m = new maplibre.Map({
          container: box.current, attributionControl: false, dragRotate: false, pitchWithRotate: false, maxZoom: 6, minZoom: 0.6,
          center: CENT[selected || ''] || [12, 28], zoom: innerWidth < 760 ? 0.9 : 1.8, renderWorldCopies: false,
          style: { version: 8, projection: { type: 'globe' }, sources: { countries: { type: 'geojson', data: fills, promoteId: 'iso' } as never, outlines: { type: 'geojson', data: lines, promoteId: 'iso' } as never },
            sky: { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.9, 5, 0.2] } as never,
            layers: [
              { id: 'space', type: 'background', paint: { 'background-color': token('globe-bg') } },
              { id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': landFill(), 'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0.92] } },
              // outlines come from their own source: country borders (always visible, widening with zoom), then hover, then the selection marked by shape as well as colour (colour-blind safe)
              { id: 'borders', type: 'line', source: 'outlines', paint: { 'line-color': token('border'), 'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.7, 3, 1, 6, 1.6], 'line-opacity': 1 } },
              { id: 'hover-glow', type: 'line', source: 'outlines', paint: { 'line-color': token('hover'), 'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 1.6, 0] } },
              { id: 'sel-casing', type: 'line', source: 'outlines', paint: { 'line-color': token('outline'), 'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 5, 0] } },
              { id: 'sel-line', type: 'line', source: 'outlines', paint: { 'line-color': token('selected'), 'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2.2, 0] } },
            ] } as never,
        });
        map.current = m;
        if (import.meta.env.VITE_E2E_HOOKS) (window as unknown as { __wahMap: MLMap }).__wahMap = m;   // test builds only: lets the browser tests project coordinates to pixels
        for (const ev of ['mousedown', 'touchstart', 'wheel', 'dragstart', 'zoomstart', 'keydown'] as const) m.on(ev as never, () => { touched.current = true; });   // any interaction ends the ambient rotation for good
        m.on('error', () => { /* ignore tile-less style noise */ });
        m.on('load', () => {
          ready.current = true; m.getCanvas().setAttribute('aria-label', 'World map of fan communities. Use the country search for keyboard access.');
          rethemeRef.current(); paint(latest.current.counts); m.setPadding(pad(latest.current.panel)); mark(latest.current.selected);   // a direct link to a country centres it above the panel
        });
        const at = (iso: string | null) => {
          if (hover.current === iso) return;
          if (hover.current) flag(hover.current, { hover: false });
          hover.current = iso;
          if (iso) flag(iso, { hover: true });
          m.getCanvas().style.cursor = iso ? 'pointer' : '';
        };
        // Reject hits outside the visible globe.
        const countryAt = (point: MapMouseEvent['point']): string | null => {
          if (!ready.current) return null;

          const transform = (m as unknown as {
            transform?: {
              isPointOnMapSurface?: (p: MapMouseEvent['point']) => boolean
            }
          }).transform;

          if (transform?.isPointOnMapSurface) {
            if (!transform.isPointOnMapSurface(point)) return null;
          } else {
            const projected = m.project(m.unproject(point));
            const distance = Math.hypot(
              projected.x - point.x,
              projected.y - point.y
            );
            if (!Number.isFinite(distance) || distance > 2) return null;
          }

          const hit = m.queryRenderedFeatures(point, {
            layers: ['land']
          })[0];

          return hit?.properties?.iso
            ? String(hit.properties.iso)
            : null;
        };

        const clearHover = () => {
          at(null);
          setTip(null);
        };

        m.on('mousemove', (e) => {
          const iso = countryAt(e.point);
          at(iso);
          setTip(iso ? {
            x: e.point.x,
            y: e.point.y,
            iso
          } : null);
        });

        m.getCanvas().addEventListener('mouseleave', clearHover);
        m.on('dragstart', clearHover);
        m.on('zoomstart', clearHover);

        m.on('click', (e) => {
          if (!ready.current) return;

          const iso = countryAt(e.point);
          clearHover();

          if (iso) {
            select.current(iso);
          } else {
            emptyClick.current?.();
          }
        });
      } catch { if (live) setFailed(true); }
    })();
    return () => { live = false; map.current?.remove(); map.current = null; ready.current = false; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  /** hover / selected live on both sources: the fill and the outlines */
  function flag(iso: string, st: { hover?: boolean; selected?: boolean }) {
    const m = map.current; if (!m) return;
    m.setFeatureState({ source: 'countries', id: iso }, st); m.setFeatureState({ source: 'outlines', id: iso }, st);
  }
  function paint(c: Record<string, number>) {
    const m = map.current; if (!m || !ready.current) return;
    for (const iso of Object.keys(last.current)) if (!(iso in c)) m.setFeatureState({ source: 'countries', id: iso }, { n: 0 });
    for (const [iso, n] of Object.entries(c)) m.setFeatureState({ source: 'countries', id: iso }, { n });
    last.current = c;
  }
  const prev = useRef<string | null>(null);
  function mark(iso: string | null, fly = true) {
    const m = map.current; if (!m || !ready.current) return;
    if (prev.current) flag(prev.current, { selected: false });
    prev.current = iso;
    if (!iso) return;
    flag(iso, { selected: true });
    const c = CENT[iso]; if (!c || !fly) return;
    m.flyTo({ center: c, zoom: Math.max(m.getZoom(), innerWidth >= 760 ? 2.6 : 2), duration: reduced() ? 0 : 1200, essential: false, padding: pad(true) });
  }
  /** Room taken by what covers the globe. Panel open: the side panel (desktop) or bottom sheet (phones). No panel: the header above and the
   *  home hint below, measured from the page, so the globe sits in the middle of what is actually visible instead of behind the buttons. */
  function pad(open: boolean) {
    const desktop = innerWidth >= 760, z = { top: 0, bottom: 0, left: 0, right: 0 };
    if (open) return desktop ? { ...z, right: Math.min(460, innerWidth * 0.4) } : { ...z, top: 90, bottom: Math.round(innerHeight * 0.62) };
    const head = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0, hint = document.querySelector('.hint')?.getBoundingClientRect().top;
    return { ...z, top: Math.round(head), bottom: hint ? Math.max(0, Math.round(innerHeight - hint)) : 0 };
  }
  useEffect(() => {   // the panel closed (or opened without a country change): re-centre the globe instead of leaving it pushed aside
    const m = map.current; if (!m || !ready.current) return;
    m.easeTo({ padding: pad(panelOpen), duration: reduced() ? 0 : 500 });
  }, [panelOpen]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {   // rotating the phone / resizing the window changes the free area
    const on = () => { const m = map.current; if (m && ready.current) m.setPadding(pad(latest.current.panel)); };
    addEventListener('resize', on); return () => removeEventListener('resize', on);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // Ambient rotation: very slow (about one turn in ten minutes), only on the bare home globe, never after the person touched it, never with reduced motion or in a hidden tab.
  const rotating = useRef(false); rotating.current = rotate;
  useEffect(() => {
    const e2e = !!import.meta.env.VITE_E2E_HOOKS && !(window as unknown as { __wahAmbient?: boolean }).__wahAmbient;
    if (!rotate || e2e) return;
    let raf = 0, t0 = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const m = map.current; if (!m || !ready.current || !rotating.current || touched.current || document.hidden || reduced() || m.getZoom() > 2.6) { t0 = 0; return; }
      const dt = t0 ? Math.min(t - t0, 100) : 0; t0 = t; if (!dt) return;
      const c = m.getCenter(); m.jumpTo({ center: [((c.lng + dt * 0.0006 + 540) % 360) - 180, c.lat] });
    };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [rotate]);
  const theme = useTheme();
  const retheme = () => {   // repaint the globe in place, keeping position, selection and hover
    const m = map.current; if (!m || !ready.current) return;
    m.setPaintProperty('space', 'background-color', token('globe-bg')); m.setPaintProperty('land', 'fill-color', landFill());
    m.setPaintProperty('hover-glow', 'line-color', token('hover')); m.setPaintProperty('borders', 'line-color', token('border'));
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
