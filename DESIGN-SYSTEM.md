# DESIGN-SYSTEM — We Are Here (Pass 04–05)

**Direction:** minimalist and editorial. No glassmorphism, no gradients as decoration, no artist logos/photos/covers. The globe is the stage; text is typographic.

## Identity
- Wordmark `wearehe.re` (typographic, the final "." as accent), plus a small geometric mark (`src/components/Brand.tsx`, `public/`). Accessible name: "wearehe.re, We Are Here home".
- Display face: Instrument Serif (self-hosted in `public/fonts`, falls back to Georgia/serif); body: system sans.

## Tokens (all colours come from the Theme Engine; nothing hard-coded)
`--bg --surface --surface2 --ink --ink2 --accent --accent-hover --highlight --line --line2 --focus --btn-bg --btn-fg --danger --amber --teal --tint --panel-bg --input-bg`, density scale `--density1..3`, `--selected`, `--border`. Spacing/size helpers `--safeT --safeB --tabH`. Five themes (Original, Millennium, Black & Blue, Backstreet's Back, Debut) are generated from `src/theme/registry.ts`; `npm run contrast` verifies 34 WCAG pairs × 5 themes. Logo monogram tones `.logo.t0–t4` are `color-mix()` of tokens.

## Components
| Component | Notes |
|---|---|
| App header | wordmark + 4 areas (tabs ≥ 760 px, bottom tab bar below), tools: search, themes, about, account |
| `Page` | full-width editorial page over the globe (kicker, h1, lead, actions) |
| `Panel` | side panel / bottom sheet (country panel, forms) |
| Community card | logo/initials, name, place, artists, category, platforms (icons), state; Save button |
| Chips / filters | 36 px min, `aria-pressed`, filters in the URL; drawer on mobile |
| Skeletons, empty, error | shimmer disabled under reduced motion; errors always have "Try again" |
| Buttons | `.primary` (44 px), `.ghost`, `.chip`, `.save`; focus ring `--focus` |
| Platform icons | own monoline glyphs, 20 px, not brand logos |
| Meetup row | date block + title + tags (kind, online/in person, community) |

## Interaction
Hover/press states ≤ 150 ms; save heart scales on press; ambient globe rotation ≈ 1 turn / 10 min, stops on interaction, off with `prefers-reduced-motion`. All animation is disabled under reduced motion.

## Mobile-first
Designed at 320–430 px: single column, 44 px targets, iOS safe areas (`env(safe-area-inset-*)`), bottom tab bar, filters in a drawer, no horizontal overflow (checked in the browser suites at 390 px; 320 px was **not** separately screenshotted).

## Accessibility
axe-core (WCAG 2.2 A/AA + best-practice) runs over every page × 5 themes (`tests/a11y.py`); results in `docs/test-results-pass04-05.txt`.
