// CHROME b LOW-C1 (T2 ledger 1855): the Web Store build of the extension talks to https servers only, a localhost
// dev server included; a dev build keeps http for localhost. The store build is `vite build --mode store`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allowedOrigin } from '../src/services/panes';
import { signIn, type SignInDeps } from '../src/services/signin';

test('store build: https only, localhost refused; dev build keeps http for localhost', () => {
  for (const o of ['http://localhost:8080', 'http://127.0.0.1:8080', 'http://[::1]:8080']) {
    assert.equal(allowedOrigin(o, true), null, o);
    assert.equal(allowedOrigin(o, false), o, o);
  }
  assert.equal(allowedOrigin('https://rysh.ai', true), 'https://rysh.ai');
  assert.equal(allowedOrigin('http://rysh.ai', false), null);
});

test('store build: sign-in to a localhost server is refused before anything opens', async () => {
  let launched = 0;
  let fetched = 0;
  const d: SignInDeps = {
    origin: 'http://localhost:8080',
    redirectURL: 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/',
    launchWebAuthFlow: async () => { launched++; return undefined; },
    fetch: (async () => { fetched++; return {} as Response; }) as typeof fetch,
    randomBytes: (n) => new Uint8Array(n),
    sha256: async () => new Uint8Array(32),
    store: async () => {},
    storeBuild: true,
  };
  const r = await signIn(d);
  assert.equal(r.ok, false);
  assert.equal(launched, 0);
  assert.equal(fetched, 0);
});

test('the store build is vite build --mode store, which sets __RYSH_STORE_BUILD__', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(pkg.scripts['build:store'], 'vite build --mode store');
  const vite = readFileSync('vite.config.ts', 'utf8');
  assert.match(vite, /__RYSH_STORE_BUILD__:\s*JSON\.stringify\(mode === 'store'\)/);
});

test('store build: a message of a share partner takes no page address, title or text along', () => {
  const src = readFileSync('src/services/api.ts', 'utf8');
  assert.match(src, /if \(!token \|\| STORE_BUILD\) \{[\s\S]{0,300}\{ request_id: crypto\.randomUUID\(\), prompt \},\s*\);\s*return;/);
});

test('store build: no debug bar and no debug lines; the summary the store shows is the one records wrote', () => {
  assert.match(readFileSync('src/components/ChatScreen.tsx', 'utf8'), /\{!STORE_BUILD && <DebugOverlay \/>\}/);
  assert.match(readFileSync('src/services/debug-log.ts', 'utf8'), /export function debugLog\(msg: string\) \{\n  if \(STORE_BUILD\) return;/);
  const { description } = JSON.parse(readFileSync('manifest.json', 'utf8'));
  assert.equal(description, "Chat with rysh in Chrome's side panel, let it use pages on sites you allow, and follow and answer your rysh panes.");
  assert.ok(description.length <= 132);
});
