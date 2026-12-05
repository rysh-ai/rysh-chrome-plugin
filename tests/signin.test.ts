// CHROME a sign-in (T2 1826 CW-1..CW-6; security-lead 15758 N-1): the extension opens <origin>/mobile-auth through
// chrome.identity.launchWebAuthFlow with a PKCE S256 challenge, a fresh state and its own chromiumapp redirect;
// the user allows on that page. The returned address must be exactly the redirect with the same state and a code;
// the code is exchanged at <origin>/api/auth/handoff/exchange with redirect: 'error', and the token is stored with
// the origin of that exchange's own response (never a setting read again). https only, except a localhost dev server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { signIn, type SignInDeps } from '../src/services/signin';
import type { UserToken } from '../src/services/panes';

const REDIRECT = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/';
const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

type Call = { url: string; init?: RequestInit };

function setup(opts: {
  origin?: string;
  answer?: (started: URL) => string | undefined;
  exchange?: { status: number; body?: unknown; url?: string };
} = {}) {
  const origin = opts.origin ?? 'https://rysh.example';
  const launched: string[] = [];
  const calls: Call[] = [];
  const stored: UserToken[] = [];
  const d: SignInDeps = {
    origin,
    redirectURL: REDIRECT,
    launchWebAuthFlow: async (url) => {
      launched.push(url);
      const u = new URL(url);
      return opts.answer ? opts.answer(u) : `${REDIRECT}?code=c-1&state=${u.searchParams.get('state')}`;
    },
    fetch: (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const e = opts.exchange ?? { status: 200, body: { access_token: 'ext-1', refresh_token: '', expires_in: 900 } };
      return { ok: e.status >= 200 && e.status < 300, status: e.status, url: e.url ?? String(url), json: async () => e.body } as Response;
    }) as typeof fetch,
    randomBytes: (n) => new Uint8Array(randomBytes(n)),
    sha256: async (data) => new Uint8Array(createHash('sha256').update(data).digest()),
    store: async (t) => { stored.push(t); },
  };
  return { d, launched, calls, stored };
}

test('sign-in: PKCE through the hand-off page, exchange, token stored with its origin', async () => {
  const { d, launched, calls, stored } = setup();
  assert.deepEqual(await signIn(d), { ok: true });
  assert.equal(launched.length, 1);
  const u = new URL(launched[0]);
  assert.equal(u.origin + u.pathname, 'https://rysh.example/mobile-auth');
  assert.equal(u.searchParams.get('redirect_uri'), REDIRECT);
  const state = u.searchParams.get('state') ?? '';
  assert.match(state, /^[A-Za-z0-9_-]{22,}$/);
  const challenge = u.searchParams.get('code_challenge') ?? '';
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://rysh.example/api/auth/handoff/exchange');
  assert.equal(calls[0].init?.method, 'POST');
  assert.equal(calls[0].init?.redirect, 'error');
  assert.equal(calls[0].init?.credentials, 'omit');
  const body = JSON.parse(String(calls[0].init?.body));
  assert.equal(body.code, 'c-1');
  assert.equal(body.redirect_uri, REDIRECT);
  assert.equal(b64url(createHash('sha256').update(body.code_verifier).digest()), challenge);
  assert.deepEqual(stored, [{ token: 'ext-1', origin: 'https://rysh.example' }]);
});

test('sign-in: a fresh state and verifier every time', async () => {
  const a = setup(); const b = setup();
  await signIn(a.d); await signIn(b.d);
  const sa = new URL(a.launched[0]).searchParams; const sb = new URL(b.launched[0]).searchParams;
  assert.notEqual(sa.get('state'), sb.get('state'));
  assert.notEqual(sa.get('code_challenge'), sb.get('code_challenge'));
});

test('sign-in: the answer must be exactly the redirect with the same state and a code', async () => {
  for (const answer of [
    (u: URL) => `${REDIRECT}?code=c-1&state=other`,
    (u: URL) => `${REDIRECT}?state=${u.searchParams.get('state')}`,
    (u: URL) => `https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/x?code=c-1&state=${u.searchParams.get('state')}`,
    (u: URL) => `https://bbcdefghijklmnopabcdefghijklmnop.chromiumapp.org/?code=c-1&state=${u.searchParams.get('state')}`,
    (_u: URL) => undefined,
  ]) {
    const { d, calls, stored } = setup({ answer });
    const r = await signIn(d);
    assert.equal(r.ok, false);
    assert.equal(calls.length, 0, 'no exchange');
    assert.equal(stored.length, 0, 'nothing stored');
  }
});

test('sign-in: a refused or redirected exchange stores nothing', async () => {
  for (const exchange of [
    { status: 400, body: { error: 'invalid' } },
    { status: 200, body: { access_token: 'ext-1' }, url: 'https://evil.example/api/auth/handoff/exchange' },
    { status: 200, body: { access_token: '' } },
    { status: 200, body: {} },
  ]) {
    const { d, stored } = setup({ exchange });
    assert.equal((await signIn(d)).ok, false, JSON.stringify(exchange));
    assert.equal(stored.length, 0);
  }
});

test('sign-in: never keeps a refresh token', async () => {
  const { d, stored } = setup({ exchange: { status: 200, body: { access_token: 'ext-1', refresh_token: 'r-1', expires_in: 900 } } });
  await signIn(d);
  assert.deepEqual(stored, [{ token: 'ext-1', origin: 'https://rysh.example' }]);
});

test('sign-in: https only, except a localhost dev server', async () => {
  for (const origin of ['http://rysh.example', 'ftp://rysh.example', 'https://rysh.example/path', 'not a url']) {
    const { d, launched } = setup({ origin });
    assert.equal((await signIn(d)).ok, false, origin);
    assert.equal(launched.length, 0, origin);
  }
  const { d, stored } = setup({ origin: 'http://localhost:8080' });
  assert.deepEqual(await signIn(d), { ok: true });
  assert.deepEqual(stored, [{ token: 'ext-1', origin: 'http://localhost:8080' }]);
});

test('manifest asks for the identity permission', () => {
  const m = JSON.parse(readFileSync('manifest.json', 'utf8'));
  assert.ok(m.permissions.includes('identity'));
});
