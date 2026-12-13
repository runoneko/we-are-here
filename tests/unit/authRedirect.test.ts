import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthOriginError, allowedOrigins, authReturnUrl, safePath } from '../../src/authRedirect.ts';

const PROD = false, DEV = true;
test('production: the sign-in returns to the domain it started from, on the same path — both authorised domains', () => {
  for (const origin of ['https://wearehe.re', 'https://www.wearehe.re', 'https://we-are-here-sigma.vercel.app', 'https://we-are-here-oneko.vercel.app']) {
    assert.equal(authReturnUrl({ origin, pathname: '/' }, undefined, PROD), origin + '/');
    assert.equal(authReturnUrl({ origin, pathname: '/community/some-fans' }, undefined, PROD), origin + '/community/some-fans');
    assert.equal(authReturnUrl({ origin, pathname: '/my-space' }, undefined, PROD), origin + '/my-space');
  }
});
test('production: localhost and every other host are refused, never silently accepted', () => {
  for (const origin of ['http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:4300', 'https://localhost', 'https://evil.example', 'https://wearehe.re.evil.example', 'http://wearehe.re', 'https://evil.wearehe.re', 'https://other-preview-abc.vercel.app', 'https://millenniumlights.example'])
    assert.throws(() => authReturnUrl({ origin, pathname: '/' }, undefined, PROD), AuthOriginError, origin);
});
test('development only: loopback is accepted, but still not arbitrary hosts', () => {
  assert.equal(authReturnUrl({ origin: 'http://localhost:5173', pathname: '/x' }, undefined, DEV), 'http://localhost:5173/x');
  assert.equal(authReturnUrl({ origin: 'http://127.0.0.1:4300', pathname: '/' }, undefined, DEV), 'http://127.0.0.1:4300/');
  assert.throws(() => authReturnUrl({ origin: 'http://evil.example', pathname: '/' }, undefined, DEV), AuthOriginError);
  assert.throws(() => authReturnUrl({ origin: 'http://localhost.evil.example', pathname: '/' }, undefined, DEV), AuthOriginError);
});
test('extra origins from VITE_AUTH_ORIGINS must be https and exact; garbage is ignored', () => {
  const l = allowedOrigins('https://staging.we-are-here.example, http://insecure.example, not a url, https://x.example/path, https://ok.example/', PROD);
  assert.deepEqual(l, ['https://wearehe.re', 'https://www.wearehe.re', 'https://we-are-here-sigma.vercel.app', 'https://we-are-here-oneko.vercel.app', 'https://staging.we-are-here.example', 'https://ok.example']);
  assert.equal(authReturnUrl({ origin: 'https://staging.we-are-here.example', pathname: '/' }, 'https://staging.we-are-here.example', PROD), 'https://staging.we-are-here.example/');
});
test('the return path keeps the route only: no query, no fragment, no protocol-relative or traversal tricks', () => {
  assert.equal(safePath('/communities'), '/communities');
  assert.equal(safePath('//evil.example/x'), '/');
  assert.equal(safePath('/a/../b'), '/');
  assert.equal(safePath('/a\\b'), '/');
  assert.equal(safePath('/a b'), '/');
  assert.equal(safePath(''), '/');
  assert.equal(authReturnUrl({ origin: 'https://wearehe.re', pathname: '//evil.example' }, undefined, PROD), 'https://wearehe.re/');
});
