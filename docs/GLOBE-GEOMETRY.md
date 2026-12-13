# Globe geometry: antimeridian, outlines, centring

## Cause
`public/countries-110m.json` (Natural Earth 1:110m) stores countries that cross ±180° as a single ring whose longitude jumps from +180 to −180
(`scripts/geo-audit.mjs` lists them: Russia — two rings, Wrangel Island — and Fiji; Alaska and the Aleutians are not affected at this resolution).
MapLibre's globe joins consecutive points by the shortest line on the *map*, so that jump became a line around the whole planet:
- Russia: concentric rings around the Arctic, and an unfilled polar cap (hover-glow, borders and selection lines all drew the jump).
- Fiji: a horizontal band across the globe.
Hiding the outlines would have hidden the symptom only; the fill was wrong as well.

## Fix (`src/geo.ts`, used by `Globe.tsx`; data file unchanged)
- **Fill source `countries`:** every ring is unwrapped to continuous longitudes and clipped into 360° bands, so each polygon lies on one side of the antimeridian.
- **Outline source `outlines`:** lines are cut at every jump and the artificial edges lying on ±180° are dropped, so no seam is drawn. `borders`, `hover-glow`, `sel-casing`, `sel-line` use it; hover/selected feature state is set on both sources.
- Clicks and hover still resolve through the fill layer, keyed by ISO code, so a country made of several pieces (Fiji, Russia) highlights as one.

## Borders and centring
- Theme token `border`: a line colour distinct from `land` and `globeBg` in every theme (contrast checked by `npm run contrast`). Width 0.7 → 1.6 px with zoom.
- No panel open: the camera padding equals the header height (top) and the home hint (bottom), measured from the page, so the globe is centred in what is visible. Panel open: unchanged (side panel / bottom sheet). Resize and rotation recompute it.

## Tests
- `tests/unit/geo.test.ts` — on the real data: only RU and FJ cross; no fill ring crosses after the fix; area conserved per country; untouched countries identical; no line jumps or seam edges; synthetic rectangle.
- `tests/e2e_globe_geometry.py` — real WebGL in Chromium, 5 themes × desktop and 390 px touch: pixel probes over the empty Arctic and along Fiji's latitude with the countries hovered+selected, point queries on both sides of 180°, real click/tap on Chukotka and Fiji, empty Arctic not selectable, zoom 0.8→5, border contrast on a real border, centring with and without panel.
- Screenshots before/after: `docs/screenshots/globe-fix/`.
- `window.__wahMap` exists only in builds made with `VITE_E2E_HOOKS=1` (the test environment). Production builds do not define it.
