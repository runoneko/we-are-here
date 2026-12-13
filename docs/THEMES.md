# Theme Engine

## How it works
- `src/theme/registry.ts` lists **collections** and **themes**. A theme only provides values for the semantic tokens (`bg`, `surface`, `surface2`, `ink`, `ink2`, `accent`, `accentHover`, `highlight`, `btnBg`, `btnFg`, `line`, `line2`, `focus`, `inputBg`, `globeBg`, `land`, `outline`, `border`, `density1..3`, `selected`, `hover`, `ok`, `warn`, `danger`).
- `npm run themes` (also part of `npm run build`) generates `src/theme/themes.css`: one static block per theme, `:root[data-theme="id"]`. No inline styles, no runtime style injection: the CSP stays strict (no `unsafe-inline`).
- Components and `styles.css` use only `var(--token)`. A unit test fails if a hex or `rgb()` colour is hard-coded in the stylesheet.
- Before first paint `public/theme-init.js` (a same-origin classic script, allowed by the CSP) reads `localStorage.wah_theme`, accepts only `^[a-z-]{1,32}$`, and sets `data-theme`. The app then validates it against the registry. Missing, blocked or tampered storage falls back to the default.
- The choice is a browser preference only (`localStorage`, key `wah_theme`, the default is stored as nothing). It works for visitors and signed-in users, is not synced to the database and is shared between tabs (`storage` event).
- The globe reads the same tokens (`getComputedStyle`) and repaints in place with `setPaintProperty`: position, selection and hover are untouched and the WebGL map is not recreated.
- The selected country is marked by shape, not only colour: a casing line in the outline colour plus a bright line. (In the original theme the teal and amber fills have equal luminance; colour-blind users would not tell them apart by fill alone.)

## Themes
| Collection | Theme | Palette (brief order) |
|---|---|---|
| We Are Here | Original (default) | current look |
| Backstreet Boys | Millennium | #FFFFFF #DCE4EC #7BC8F6 #3B82B6 #163A5F |
| | Black & Blue | #050507 #0A1636 #0047AB #2B85FF #F8FAFC |
| | Backstreet’s Back | #111113 #8E9092 #F4F4F2 #D9A726 #8B3A2B |
| | Debut | #B81D24 #5E0B10 #0B0B0D #FFFFFF #E5B887 |

Derived tones (lighter/darker steps for text contrast, density ramps, surfaces) are used where a raw palette colour would fail WCAG, for example the Millennium link colour `#2A6A9A` instead of `#3B82B6`, or Black & Blue buttons with dark text on `#2B85FF`. The raw colours are what the picker shows as swatches. No album covers, photos or official logos are used.

## Adding a collection (or a theme)
1. Add `{ id, name, note? }` to `COLLECTIONS` and one or more themes to `THEMES` with `collection: '<id>'`, `scheme: 'dark' | 'light'`, five `swatches` and all tokens.
2. `npm run themes && npm run contrast` (contrast must pass: text 4.5:1, focus/graphics 3:1, globe states distinguishable).
3. `npm test` (checks tokens, sync with the generated CSS, contrast, status-colour recognisability).
4. The picker groups by collection automatically. Done: no component changes.

## Reuse by I Was There / Millennium Lights
`src/theme/` (registry, runtime, generated css) plus `public/theme-init.js`, `scripts/build-themes.ts` and `scripts/check-contrast.ts` have **no imports from the rest of the app**. Copy them into another repository and register that product's collections there. Nothing in this repository imports from, or modifies, those products.

## Accessibility checks
- `npm run contrast`: 34 pairs per theme.
- axe-core on every main page in each theme (`tests/a11y.py`).
- Keyboard: palette button → Enter opens, focus lands on the current theme, arrows/Home/End move, Enter selects, Escape closes and returns focus. Radio group semantics with a visible check mark.
- `prefers-reduced-motion`: no colour fade.
