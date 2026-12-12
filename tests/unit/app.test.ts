import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, RESERVED } from '../../src/route';
import { countryFromSlug, countrySlug, flag, searchCountries } from '../../src/countries';
import { linkProblem, slugify } from '../../src/components/Forms';

test('routes: artists are dynamic, system routes are reserved', () => {
  assert.deepEqual(parse('/'), { name: 'globe', artist: null, country: null });
  assert.deepEqual(parse('/backstreet-boys'), { name: 'globe', artist: 'backstreet-boys', country: null });
  assert.deepEqual(parse('/nsync/spain'), { name: 'globe', artist: 'nsync', country: 'spain' });
  assert.deepEqual(parse('/community/bsb-spain'), { name: 'community', slug: 'bsb-spain' });
  assert.equal(parse('/admin/community/2c3aa874-e584-4d17-98cc-dbedfd2e1788').name, 'admin');
  for (const p of ['/admin', '/profile/x', '/community', '/community/../x', '/BSB', '/a/b/c', '/new/x']) assert.notEqual(parse(p).name, 'globe', p);
  for (const r of ['community', 'my-communities', 'profile', 'settings', 'admin', 'new']) assert.ok(RESERVED.has(r));
  assert.equal(parse('/settings').name, 'profile');
});
test('countries: slugs round-trip, flags, search', () => {
  for (const c of ['ES', 'US', 'GB', 'CI', 'XK', 'PH']) assert.equal(countryFromSlug(countrySlug(c)), c);
  assert.equal(countrySlug('CI'), 'cote-d-ivoire');
  assert.equal(countryFromSlug('es'), 'ES');
  assert.equal(countryFromSlug('atlantis'), null);
  assert.equal(flag('ES'), '🇪🇸');
  assert.equal(searchCountries('spa')[0].code, 'ES');
  assert.equal(searchCountries('mexi')[0].code, 'MX');
});
test('links: same rules as the database allow-list', () => {
  const L = (platform: string, url: string) => linkProblem({ platform, url, label: '', private: true });
  assert.equal(L('whatsapp', 'https://chat.whatsapp.com/ABC'), '');
  assert.equal(L('telegram', 'https://t.me/+x'), '');
  assert.equal(L('website', 'https://example.org/x'), '');
  for (const [p, u] of [['whatsapp', 'https://evil.example/x'], ['website', 'http://example.org'], ['website', 'https://u:p@example.org'], ['website', 'https://10.0.0.1'], ['website', 'javascript:alert(1)'], ['telegram', 'https://t.me.evil.example/x'], ['website', 'https://example.org:8443/x']])
    assert.notEqual(L(p, u), '', u);
  assert.equal(slugify('Backstreet Boys España!'), 'backstreet-boys-espana');
});
