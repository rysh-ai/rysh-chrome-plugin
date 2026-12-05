// The Chrome Web Store manifest (CHROME b, root out/web-chrome-b-design.md §3; T2 ledger 1872 RW2-5, 1880 SB-1):
// storeManifest(dev manifest, version) returns the manifest the store zip ships, and checkStoreManifest(m, version)
// lists every way m breaks the store rules ([] = none). scripts/package-store.sh runs both on dist/manifest.json.
'use strict';

const PERMISSIONS = ['activeTab', 'identity', 'scripting', 'sidePanel', 'storage', 'tabs'];

function storeManifest(dev, version) {
  const m = JSON.parse(JSON.stringify(dev));
  m.version = version;
  const https = (list) => (list || []).map((h) => (h === '<all_urls>' ? 'https://*/*' : h));
  m.host_permissions = https(m.host_permissions);
  for (const w of m.web_accessible_resources || []) w.matches = https(w.matches);
  return m;
}

function checkStoreManifest(m, version) {
  const miss = [];
  const got = [...(m.permissions || [])].sort();
  if (JSON.stringify(got) !== JSON.stringify(PERMISSIONS)) miss.push('permissions ' + JSON.stringify(got));
  if (m.version !== version) miss.push('version ' + m.version);
  return miss;
}

module.exports = { storeManifest, checkStoreManifest, PERMISSIONS };
