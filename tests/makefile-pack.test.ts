// CHROME b SB-3 (T2 ledger 1883, security-lead-rysh-code 15841 N-1): the Makefile's zips are dev zips built from the
// dev manifest (<all_urls>, web-accessible auth.html), so none of them may look like a Web Store submission. Every
// zip it names says not-for-store, pack says so in its help line and names scripts/package-store.sh, and nothing in
// it talks to the Chrome Web Store API. Only the zip whose sha256 is in a package-store.sh record is ever uploaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const mk = readFileSync('Makefile', 'utf8');

test('every Makefile zip is named not-for-store', () => {
  const zips = [...mk.matchAll(/^[A-Z_]+\s*:=\s*(\S+\.zip)\s*$/gm)].map((m) => m[1]);
  assert.ok(zips.length >= 2, JSON.stringify(zips));
  for (const z of zips) assert.match(z, /-not-for-store\.zip$/, z);
});

test('make pack says it is a dev zip and names package-store.sh', () => {
  const line = mk.split('\n').find((l) => l.startsWith('pack:'));
  assert.ok(line, 'no pack target');
  assert.match(line, /## .*NOT a Web Store zip/);
  assert.match(line, /scripts\/package-store\.sh/);
});

test('the Makefile never talks to the Chrome Web Store API', () => {
  assert.doesNotMatch(mk, /chromewebstore\.googleapis\.com|oauth2\.googleapis\.com|REFRESH_TOKEN|CLIENT_SECRET/);
});
