#!/bin/bash
# CHROME b store package (root out/web-chrome-b-design.md §3; T2 ledger 1855 LOW-C1, 1872 RW2-5):
#   scripts/package-store.sh <version>        e.g. 0.2.31 (the joint version line)
# Builds the Chrome Web Store zip from this clean checkout and checks it. It reads no key, no .env and no store
# credential, and uploads nothing: publishing is a separate reviewed script (RW2-6) or the founder's one upload.
#  1. clean tree, version shape, load1 < 30; every RYSH_* and VITE_* unset; under credless;
#  2. rm -rf dist; VITE_RYSH_SERVER_URL=https://rysh.ai npm run build:store (https only, LOW-C1);
#  3. dist/manifest.json: version = <version>; host_permissions <all_urls> becomes https://*/* (the browser-pane
#     executor injects into https tabs; no http host at all); web_accessible_resources matches likewise;
#  4. checks (any miss exits 4, no zip kept): exactly the 6 permissions storage, activeTab, scripting, tabs,
#     sidePanel, identity; no host permission or match that is not https (http, *://, <all_urls>, file); no
#     key / update_url field; no *.map file and no sourceMappingURL in dist; no __RYSH_DEFAULT_SERVER_URL__ token
#     left; no http://localhost or http://127.0.0.1 in dist;
#  5. zip to out/rysh-chrome-store-<version>.zip, unzip -l re-checks no .map, sha256 + checks to
#     out/rysh-chrome-store-<version>.txt (login-masked, login count 0).
set -uo pipefail
VER="${1:-}"
[[ "$VER" =~ ^0\.[0-9]+\.[0-9]+$ ]] || { echo "usage: scripts/package-store.sh <0.N.M>"; exit 2; }
P="$(cd "$(dirname "$0")/.." && pwd)"
CREDLESS="$P/../../.rysh/bin/credless"
if [ "${PKS_UNDER_CREDLESS:-}" != 1 ]; then
  [ -x "$CREDLESS" ] || { echo "STOP: no credless at $CREDLESS"; exit 2; }
  U=(-u RYSH_NONE)
  for n in $(compgen -e | /usr/bin/grep -E '^(RYSH|VITE)_'); do U+=(-u "$n"); done
  exec env "${U[@]}" PKS_UNDER_CREDLESS=1 "$CREDLESS" bash "$0" "$@"
fi
cd "$P" || exit 2
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "STOP: tracked files changed"; exit 2; }
LOAD=$(sysctl -n vm.loadavg | awk '{print $2}')
awk -v l="$LOAD" 'BEGIN{exit !(l<30)}' || { echo "STOP: load1 $LOAD not under 30"; exit 2; }
mkdir -p out
ZIP="$P/out/rysh-chrome-store-$VER.zip"; REC="$P/out/rysh-chrome-store-$VER.txt"
[ -e "$ZIP" ] || [ -e "$REC" ] && { echo "STOP: $ZIP or its record exists"; exit 2; }
{ date -u +"start %FT%TZ"; echo "version $VER sha $(git rev-parse HEAD) load $LOAD"
  rm -rf dist
  VITE_RYSH_SERVER_URL=https://rysh.ai npm run build:store 2>&1 | tail -5; echo "build rc ${PIPESTATUS[0]}"
} > "$REC" 2>&1
/usr/bin/grep -q '^build rc 0$' "$REC" || { cat "$REC"; echo "STOP: build failed"; exit 3; }
node - "$VER" dist/manifest.json >> "$REC" 2>&1 <<'JS'
const fs = require('fs');
const [ver, path] = process.argv.slice(2);
const m = JSON.parse(fs.readFileSync(path, 'utf8'));
const https = (list) => (list || []).map((h) => (h === '<all_urls>' ? 'https://*/*' : h));
m.version = ver;
m.host_permissions = https(m.host_permissions);
for (const w of m.web_accessible_resources || []) w.matches = https(w.matches);
fs.writeFileSync(path, JSON.stringify(m, null, 2) + '\n');
let miss = 0;
const bad = (why) => { console.log('MISS: ' + why); miss++; };
const want = ['activeTab', 'identity', 'scripting', 'sidePanel', 'storage', 'tabs'];
const got = [...(m.permissions || [])].sort();
if (JSON.stringify(got) !== JSON.stringify(want)) bad('permissions ' + JSON.stringify(got));
if (m.optional_permissions || m.optional_host_permissions) bad('optional permissions present');
const hosts = [...(m.host_permissions || []), ...(m.web_accessible_resources || []).flatMap((w) => w.matches || [])];
for (const h of hosts) if (!/^https:\/\/[^/]+\/.*$/.test(h)) bad('not an https host: ' + h);
for (const k of ['key', 'update_url']) if (k in m) bad('manifest field ' + k);
if (m.version !== ver) bad('version ' + m.version);
console.log('manifest permissions ' + got.join(','));
console.log('manifest hosts ' + hosts.join(','));
process.exitCode = miss ? 4 : 0;
JS
mrc=$?
ok=yes; [ "$mrc" = 0 ] || ok=no
n=$(find dist -name '*.map' | wc -l | tr -d ' '); [ "$n" = 0 ] || { echo "MISS: $n .map files" >> "$REC"; ok=no; }
for s in sourceMappingURL __RYSH_DEFAULT_SERVER_URL__ http://localhost http://127.0.0.1; do
  n=$(/usr/bin/grep -r -l -F "$s" dist | wc -l | tr -d ' '); [ "$n" = 0 ] || { echo "MISS: $s in $n dist files" >> "$REC"; ok=no; }
done
if [ "$ok" = yes ]; then
  (cd dist && zip -q -X -r "$ZIP" .) || ok=no
  n=$(unzip -l "$ZIP" | /usr/bin/grep -c '\.map$' || true); [ "$n" = 0 ] || { echo "MISS: $n .map in zip" >> "$REC"; ok=no; }
  unzip -l "$ZIP" | /usr/bin/grep -q ' manifest\.json$' || { echo "MISS: no manifest.json at the zip root" >> "$REC"; ok=no; }
fi
[ "$ok" = yes ] && echo "zip sha256 $(shasum -a 256 "$ZIP" | cut -d' ' -f1)" >> "$REC" || rm -f "$ZIP"
date -u +"end %FT%TZ" >> "$REC"
L=$(id -un)
sed -i '' "s#/Users/$L#\$HOME#g; s#$L#<login>#g" "$REC"
lc=$(/usr/bin/grep -c -F "$L" "$REC" || true); [ "$lc" = 0 ] || { echo "MISS: login count $lc"; ok=no; }
cat "$REC"
echo "store package $VER as wanted: $ok"
[ "$ok" = yes ] || exit 4
