// The Chrome Web Store manifest (CHROME b, root out/web-chrome-b-design.md §3; T2 ledger 1872 RW2-5, 1880 SB-1):
// storeManifest(dev manifest, version) returns the manifest the store zip ships, and checkStoreManifest(m, version)
// lists every way m breaks the store rules ([] = none). scripts/package-store.sh runs both on dist/manifest.json.
'use strict';

// scripting is dev-only: the browser-pane executor is its one user and the store build leaves it out (T2 1883 LOW-S1).
const PERMISSIONS = ['activeTab', 'identity', 'sidePanel', 'storage', 'tabs'];

// Fields the store manifest never has (SB-1 Option A): no site access beyond activeTab, nothing a site can load
// or connect to, nothing injected on its own, and no self-hosting or pinned key.
const FORBIDDEN = ['host_permissions', 'optional_host_permissions', 'optional_permissions', 'web_accessible_resources',
  'content_scripts', 'externally_connectable', 'key', 'update_url'];

// The only fields a store manifest may have (ac7f9513 10604 PS-2); any other field is a miss.
const ALLOWED = ['action', 'background', 'description', 'icons', 'manifest_version', 'name', 'permissions', 'side_panel',
  'version'];

function storeManifest(dev, version) {
  const m = JSON.parse(JSON.stringify(dev));
  m.version = version;
  for (const f of FORBIDDEN) delete m[f];
  m.permissions = (m.permissions || []).filter((p) => p !== 'scripting');
  return m;
}

function checkStoreManifest(m, version) {
  const miss = [];
  const got = [...(m.permissions || [])].sort();
  if (JSON.stringify(got) !== JSON.stringify(PERMISSIONS)) miss.push('permissions ' + JSON.stringify(got));
  for (const f of FORBIDDEN) if (f in m) miss.push('field ' + f);
  for (const f of Object.keys(m)) if (!FORBIDDEN.includes(f) && !ALLOWED.includes(f)) miss.push('field ' + f);
  if (m.manifest_version !== 3) miss.push('manifest_version ' + m.manifest_version);
  if (m.version !== version) miss.push('version ' + m.version);
  return miss;
}

module.exports = { storeManifest, checkStoreManifest, PERMISSIONS };
