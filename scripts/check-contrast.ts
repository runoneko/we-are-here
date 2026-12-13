// WCAG 2.2 contrast of every theme. Fails (exit 1) below the thresholds. Used by tests/unit/theme.test.ts and `npm run contrast`.
import { THEMES, type Theme } from '../src/theme/registry.ts';
const lin = (c: number) => (c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const lum = (h: string) => { const n = parseInt(h.slice(1), 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
export const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** [foreground, background, minimum ratio, why]. 4.5 = normal text, 3 = large text / UI components / graphics (WCAG 1.4.3, 1.4.11). */
export function checks(t: Theme): [string, string, number, string][] {
  const k = t.tokens;
  const out: [string, string, number, string][] = [];
  for (const bg of [k.bg, k.surface, k.surface2, k.inputBg]) out.push([k.ink, bg, 4.5, 'text']);
  for (const bg of [k.bg, k.surface, k.surface2]) out.push([k.ink2, bg, 4.5, 'secondary text'], [k.accent, bg, 4.5, 'links'], [k.highlight, bg, 4.5, 'highlight text'],
    [k.ok, bg, 4.5, 'success'], [k.warn, bg, 4.5, 'warning'], [k.danger, bg, 4.5, 'error'], [k.focus, bg, 3, 'focus ring']);
  out.push([k.btnFg, k.btnBg, 4.5, 'button label'], [k.btnBg, k.bg, 3, 'button shape on page'], [k.line2, k.bg, 1.5, 'control border (decorative; labels carry meaning)']);
  // globe: every state must be told apart from its neighbours without relying on hue alone
  out.push([k.density1, k.land, 1.15, 'smallest density vs empty country'], [k.density2, k.density1, 1.15, 'density 2 vs 1'], [k.density3, k.density2, 1.15, 'density 3 vs 2'],
    [k.density3, k.globeBg, 1.8, 'countries vs globe background'],
    // borders between countries WITHOUT communities (the large majority) must be visible on the empty-country fill and on the coast
    [k.border, k.land, 1.6, 'country border vs empty country'], [k.border, k.globeBg, 1.5, 'coast vs globe background']);
  // The selected country is NOT told apart by fill colour alone (the original teal/amber pair has equal luminance, which colour-blind users cannot separate):
  // it also gets a thick double outline: a casing in the border colour plus a bright line. Both must stand out from each other and from the hover line.
  out.push([k.selected, k.outline, 3, 'selected outline vs its casing'], [k.hover, k.outline, 3, 'hover outline vs casing']);
  return out;
}
if (process.argv[1]?.endsWith('check-contrast.ts')) {
  let bad = 0;
  for (const t of THEMES) { for (const [f, b, min, why] of checks(t)) { const r = ratio(f, b); if (r < min) { bad++; console.log(`FAIL ${t.id}: ${why} ${f} on ${b} = ${r.toFixed(2)} < ${min}`); } } console.log(`${t.id}: ${checks(t).length} pairs checked`); }
  process.exit(bad ? 1 : 0);
}
