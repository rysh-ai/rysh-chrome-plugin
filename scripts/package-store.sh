#!/bin/bash
# CHROME b store package (root out/web-chrome-b-design.md §3; T2 ledger 1855 LOW-C1, 1872 RW2-5):
#   scripts/package-store.sh <version>        e.g. 0.2.31 (the joint version line)
# Builds the Chrome Web Store zip from this clean checkout and checks it. It reads no key, no .env and no store
# credential, and uploads nothing: publishing is a separate reviewed script (RW2-6) or the founder's one upload.
#  1. clean tree, version shape, load1 < 30; every RYSH_* and VITE_* unset; under credless;
#  2. rm -rf dist; VITE_RYSH_SERVER_URL=https://rysh.ai npm run build:store (https only, LOW-C1);
#  3. dist/manifest.json becomes scripts/store-manifest.cjs storeManifest(): version = <version>, and (T2 1880 SB-1
#     Option A) no host_permissions, web_accessible_resources, content_scripts,
#     externally_connectable, key or update_url; optional only: scripting and https://*/*, which the user gives site
#     by site (STORE-ACTIONS A5; browser actions go through src/services/action-guard.ts);
#  4. checks (any miss exits 4, no zip kept): checkStoreManifest() = [] (exactly the 5 permissions storage,
#     activeTab, tabs, sidePanel, identity ; exactly the two optional rights; none of the fields above; the version); no *.map file and no
#     sourceMappingURL in dist; no __RYSH_DEFAULT_SERVER_URL__ token left; no http://localhost or http://127.0.0.1; no eval( or new Function( (CWS-RYSH 5770566f: no remote code);
#  5. zip to out/rysh-chrome-store-<version>.zip, unzip -l re-checks no .map, sha256 + checks to
#     out/rysh-chrome-store-<version>.txt (login-masked, login count 0).
set -uo pipefail
VER="${1:-}"
[[ "$VER" =~ ^0\.[0-9]+\.[0-9]+$ ]] || { echo "usage: scripts/package-store.sh <0.N.M>"; exit 2; }
P="$(cd "$(dirname "$0")/.." && pwd)"
# The rysh-ai checkout's credless, from the plugin's main checkout or any worktrees/<name> (15837 S-1).
CREDLESS=""; d="$P"
while [ "$d" != / ]; do d=$(dirname "$d"); [ -x "$d/.rysh/bin/credless" ] && { CREDLESS="$d/.rysh/bin/credless"; break; }; done
if [ "${PKS_UNDER_CREDLESS:-}" != 1 ]; then
  [ -n "$CREDLESS" ] || { echo "STOP: no .rysh/bin/credless above $P"; exit 2; }
  U=(-u RYSH_NONE)
  for n in $(compgen -e | /usr/bin/grep -E '^(RYSH|VITE)_'); do U+=(-u "$n"); done
  exec env "${U[@]}" PKS_UNDER_CREDLESS=1 "$CREDLESS" bash "$0" "$@"
fi
cd "$P" || exit 2
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "STOP: tracked files changed"; exit 2; }
# PS-1 (ac7f9513 10604): vite --mode store reads .env, .env.local, .env.store, .env.store.local and copies public/,
# so no untracked or ignored path may sit outside the install, build and output dirs (.env* included).
X=$(git status --porcelain --ignored --untracked-files=all | cut -c4- | /usr/bin/grep -v -E '^(node_modules|dist|out|\.build-test)/' || true)
n=$(printf '%s' "$X" | /usr/bin/grep -c . || true)
echo "untracked or ignored paths outside node_modules/ dist/ out/ .build-test/: $n"
[ "$n" = 0 ] || { printf '%s\n' "$X" | head -20; echo "STOP: remove them before a store build"; exit 2; }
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
node - "$VER" dist/manifest.json "$P/scripts/store-manifest.cjs" >> "$REC" 2>&1 <<'JS'
const fs = require('fs');
const [ver, path, mod] = process.argv.slice(2);
const { storeManifest, checkStoreManifest } = require(mod);
const m = storeManifest(JSON.parse(fs.readFileSync(path, 'utf8')), ver);
fs.writeFileSync(path, JSON.stringify(m, null, 2) + '\n');
const miss = checkStoreManifest(JSON.parse(fs.readFileSync(path, 'utf8')), ver);
for (const x of miss) console.log('MISS: ' + x);
console.log('manifest permissions ' + [...m.permissions].sort().join(','));
console.log('manifest optional ' + [...m.optional_permissions, ...m.optional_host_permissions].join(','));
console.log('manifest fields ' + Object.keys(m).sort().join(','));
process.exitCode = miss.length ? 4 : 0;
JS
mrc=$?
ok=yes; [ "$mrc" = 0 ] || ok=no
n=$(find dist -name '*.map' | wc -l | tr -d ' '); [ "$n" = 0 ] || { echo "MISS: $n .map files" >> "$REC"; ok=no; }
for s in sourceMappingURL __RYSH_DEFAULT_SERVER_URL__ http://localhost http://127.0.0.1 "eval(" "new Function("; do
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
lc=$(/usr/bin/grep -c -F "$L" "$REC" || true); [ "$lc" = 0 ] || { echo "MISS: login count $lc"; ok=no; rm -f "$ZIP"; }
cat "$REC"
echo "store package $VER as wanted: $ok"
[ "$ok" = yes ] || exit 4
