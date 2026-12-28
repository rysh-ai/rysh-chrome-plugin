// The Chrome Web Store manifest (CHROME b, root out/web-chrome-b-design.md §3; T2 ledger 1872 RW2-5, 1880 SB-1):
// storeManifest(dev manifest, version) returns the manifest the store zip ships, and checkStoreManifest(m, version)
// lists every way m breaks the store rules ([] = none). scripts/package-store.sh runs both on dist/manifest.json.
'use strict';

// STORE-ACTIONS A5 (ac7f9513 13353 ST-A1): what the assistant needs to work in a page is optional only. The user gives it
// site by site from the side panel (src/services/guard-deps.ts), so an update asks people who have the extension for nothing.
const OPTIONAL = { optional_permissions: ['scripting'], optional_host_permissions: ['https://*/*'] };

const PERMISSIONS = ['activeTab', 'identity', 'sidePanel', 'storage', 'tabs'];

// Fields the store manifest never has (SB-1 Option A): no fixed site access beyond activeTab, nothing a site can load
// or connect to, nothing injected on its own, and no self-hosting or pinned key.
const FORBIDDEN = ['host_permissions', 'web_accessible_resources',
  'content_scripts', 'externally_connectable', 'key', 'update_url'];

// The only fields a store manifest may have (ac7f9513 10604 PS-2); any other field is a miss.
const ALLOWED = ['action', 'background', 'description', 'icons', 'manifest_version', 'name',
  'optional_host_permissions', 'optional_permissions', 'permissions', 'side_panel', 'version'];

function storeManifest(dev, version) {
  const m = JSON.parse(JSON.stringify(dev));
  m.version = version;
  for (const f of FORBIDDEN) delete m[f];
  m.permissions = (m.permissions || []).filter((p) => p !== 'scripting');
  return Object.assign(m, JSON.parse(JSON.stringify(OPTIONAL)));
}

function checkStoreManifest(m, version) {
  const miss = [];
  const got = [...(m.permissions || [])].sort();
  if (JSON.stringify(got) !== JSON.stringify(PERMISSIONS)) miss.push('permissions ' + JSON.stringify(got));
  for (const f of Object.keys(OPTIONAL)) if (JSON.stringify(m[f]) !== JSON.stringify(OPTIONAL[f])) miss.push(f + ' ' + JSON.stringify(m[f]));
  for (const f of FORBIDDEN) if (f in m) miss.push('field ' + f);
  for (const f of Object.keys(m)) if (!FORBIDDEN.includes(f) && !ALLOWED.includes(f)) miss.push('field ' + f);
  if (m.manifest_version !== 3) miss.push('manifest_version ' + m.manifest_version);
  if (m.version !== version) miss.push('version ' + m.version);
  return miss;
}

module.exports = { storeManifest, checkStoreManifest, PERMISSIONS };
