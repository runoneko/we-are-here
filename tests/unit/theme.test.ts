import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COLLECTIONS, THEMES, TOKENS, cssVar, DEFAULT_THEME } from '../../src/theme/registry.ts';
import { checks, ratio } from '../../scripts/check-contrast.ts';

test('registry: five themes, unique ids, every token a valid hex colour, collections exist', () => {
  assert.deepEqual(THEMES.map((t) => t.id), ['original', 'millennium', 'black-blue', 'backstreets-back', 'debut']);
  for (const t of THEMES) { assert.ok(COLLECTIONS.some((c) => c.id === t.collection)); for (const k of TOKENS) assert.match(t.tokens[k], /^#[0-9a-fA-F]{6}$/, `${t.id}.${k}`); t.swatches.forEach((c) => assert.match(c, /^#[0-9a-fA-F]{6}$/)); }
  assert.equal(THEMES[0].id, DEFAULT_THEME);
});
test('Backstreet Boys palettes are exactly the five colours of the brief, in order', () => {
  const want: Record<string, string[]> = {
    millennium: ['#FFFFFF', '#DCE4EC', '#7BC8F6', '#3B82B6', '#163A5F'], 'black-blue': ['#050507', '#0A1636', '#0047AB', '#2B85FF', '#F8FAFC'],
    'backstreets-back': ['#111113', '#8E9092', '#F4F4F2', '#D9A726', '#8B3A2B'], debut: ['#B81D24', '#5E0B10', '#0B0B0D', '#FFFFFF', '#E5B887'] };
  for (const [id, sw] of Object.entries(want)) assert.deepEqual(THEMES.find((t) => t.id === id)!.swatches.map((c) => c.toUpperCase()), sw);
});
test('WCAG 2.2: every text, status, focus, button and globe pair meets its threshold in every theme', () => {
  const bad: string[] = [];
  for (const t of THEMES) for (const [f, b, min, why] of checks(t)) if (ratio(f, b) < min) bad.push(`${t.id}: ${why} ${f}/${b} ${ratio(f, b).toFixed(2)}<${min}`);
  assert.deepEqual(bad, []);
});
test('status colours stay recognisable: success is green-dominant, error red-dominant, warning red+green over blue, in every theme', () => {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  for (const t of THEMES) {
    const [or, og] = rgb(t.tokens.ok), [dr, dg, db] = rgb(t.tokens.danger), [wr, wg, wb] = rgb(t.tokens.warn);
    assert.ok(og > or, `${t.id} ok`); assert.ok(dr > dg && dr > db, `${t.id} danger`); assert.ok(wr > wb && wg > wb, `${t.id} warn`);
  }
});
test('src/theme/themes.css is in sync with the registry (run `npm run themes`)', () => {
  const css = readFileSync('src/theme/themes.css', 'utf8');
  for (const t of THEMES) for (const k of TOKENS) assert.ok(css.includes(`${cssVar(k)}: ${t.tokens[k]};`), `${t.id} ${k}`);
});
test('no component or stylesheet hard-codes a UI colour: everything goes through tokens', () => {
  const css = readFileSync('src/styles.css', 'utf8');
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g)?.filter((c) => c.toLowerCase() !== '#fff') ?? [], []);
  assert.ok(!/\brgba?\(/.test(css));
});
test('theme-init.js only accepts a safe id and the CSP stays strict (no inline script or style allowed)', () => {
  assert.match(readFileSync('public/theme-init.js', 'utf8'), /\^\[a-z-\]\{1,32\}\$/);
  const csp = JSON.parse(readFileSync('vercel.json', 'utf8')).headers[0].headers.find((h: { key: string }) => h.key === 'Content-Security-Policy').value as string;
  assert.ok(!csp.includes('unsafe-inline') && !csp.includes('unsafe-eval'));
});
