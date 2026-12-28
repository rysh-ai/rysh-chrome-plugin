// CHROME b SB-1 Option A (T2 ledger 1880/1881): the Web Store build carries no host permission at all (activeTab
// only; since STORE-ACTIONS A5 scripting and https sites are optional, given by the user), no web-accessible resource any site can load, and no content script; the browser-pane executor is left
// behind the guard (action-guard.ts). scripts/package-store.sh refuses a store manifest that has any of them, an extra or missing
// permission, a key or update_url field, other optional permissions, or another version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Manifest = Record<string, unknown> & { permissions?: string[] };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sm = require(resolve(process.cwd(), 'scripts/store-manifest.cjs')) as {
  storeManifest: (dev: Manifest, version: string) => Manifest;
  checkStoreManifest: (m: Manifest, version: string) => string[];
};

const dev = JSON.parse(readFileSync('manifest.json', 'utf8')) as Manifest;

test('store manifest: no host permission, no web-accessible match, no content script; the 5 permissions', () => {
  const m = sm.storeManifest(dev, '0.2.31');
  assert.equal(m.version, '0.2.31');
  assert.deepEqual([...(m.permissions ?? [])].sort(), ['activeTab', 'identity', 'sidePanel', 'storage', 'tabs']);
  assert.ok(!('host_permissions' in m) || (m.host_permissions as unknown[]).length === 0, JSON.stringify(m.host_permissions));
  assert.ok(!('web_accessible_resources' in m), JSON.stringify(m.web_accessible_resources));
  assert.ok(!('content_scripts' in m), JSON.stringify(m.content_scripts));
  assert.deepEqual(sm.checkStoreManifest(m, '0.2.31'), []);
});

test('STORE-ACTIONS A5: the rights for browser actions are optional only, so an update asks nobody for more (ST-A1)', () => {
  const m = sm.storeManifest(dev, '0.2.31');
  assert.deepEqual([m.optional_permissions, m.optional_host_permissions], [['scripting'], ['https://*/*']]);
  assert.deepEqual(sm.checkStoreManifest(m, '0.2.31'), []);
});

test('store manifest check refuses every broad or extra field', () => {
  const ok = sm.storeManifest(dev, '0.2.31');
  const cases: Array<[string, Manifest]> = [
    ['https host permission', { ...ok, host_permissions: ['https://*/*'] }],
    ['rysh host permission', { ...ok, host_permissions: ['https://*.rysh.ai/*'] }],
    ['all urls', { ...ok, host_permissions: ['<all_urls>'] }],
    ['web accessible to rysh', { ...ok, web_accessible_resources: [{ resources: ['auth.html'], matches: ['https://*.rysh.ai/*'] }] }],
    ['web accessible to an extension', { ...ok, web_accessible_resources: [{ resources: ['auth.html'], extension_ids: ['*'] }] }],
    ['content script', { ...ok, content_scripts: [{ matches: ['https://*/*'], js: ['x.js'] }] }],
    ['optional http host', { ...ok, optional_host_permissions: ['https://*/*', 'http://*/*'] }],
    ['optional all urls', { ...ok, optional_host_permissions: ['<all_urls>'] }],
    ['optional permission', { ...ok, optional_permissions: ['scripting', 'downloads'] }],
    ['no optional rights', { ...ok, optional_permissions: undefined, optional_host_permissions: undefined }],
    ['extra permission', { ...ok, permissions: [...(ok.permissions ?? []), 'cookies'] }],
    ['scripting', { ...ok, permissions: [...(ok.permissions ?? []), 'scripting'] }],
    ['missing permission', { ...ok, permissions: (ok.permissions ?? []).filter((p) => p !== 'identity') }],
    ['key', { ...ok, key: 'MIIB' }],
    ['update_url', { ...ok, update_url: 'https://evil.test/u.xml' }],
    ['externally connectable', { ...ok, externally_connectable: { matches: ['https://*.rysh.ai/*'] } }],
    // ac7f9513 10604 PS-2: only the fields the store build needs; anything else is refused.
    ['commands', { ...ok, commands: { open: { suggested_key: { default: 'Ctrl+Shift+Y' } } } }],
    ['sandbox', { ...ok, sandbox: { pages: ['auth.html'] } }],
    ['declarative net request', { ...ok, declarative_net_request: { rule_resources: [] } }],
    ['manifest v2', { ...ok, manifest_version: 2 }],
  ];
  for (const [name, m] of cases) {
    assert.notDeepEqual(sm.checkStoreManifest(m, '0.2.31'), [], name);
  }
  assert.notDeepEqual(sm.checkStoreManifest(ok, '0.2.32'), [], 'another version');
});

test('the store build refuses the browser-pane executor without the guard', () => {
  const src = readFileSync('src/services/browser-executor.ts', 'utf8');
  assert.match(src, /if \(STORE_BUILD\) \{\s*return \{ request_id: req\.request_id, success: false, error: 'browser actions are not in the Web Store build' \};/);
});
