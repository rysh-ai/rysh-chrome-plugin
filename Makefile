# Rysh AI Chrome Extension — Makefile
# ─────────────────────────────────────────────────────────────────────────────
# Automates icon generation, validation and packaging. It holds no store key and
# uploads nothing (CHROME b SB-2, T2 ledger 1880): the Web Store zip is built and
# checked by scripts/package-store.sh, and a store upload is a separate reviewed
# script or the founder's own upload in the store console.
# ─────────────────────────────────────────────────────────────────────────────

# ── Internal paths ────────────────────────────────────────────────────────────
ZIP_FILE       := rysh-chrome-plugin-dev-not-for-store.zip
TEST_ZIP_FILE  := rysh-chrome-plugin-test-not-for-store.zip
BUILD_DIR      := .build

# ── Deployment target server URLs (baked into the build at build time) ───────
# The build reads VITE_RYSH_SERVER_URL; the env-specific targets set it below.
#   prod → https://rysh.ai          (Chrome Web Store build)
#   test → local rysh-server stack  (rysh-server docker-compose.local.yml: the
#          nginx entry point is exposed at HOST_IP:34080, where HOST_IP is the
#          loopback alias defined in rysh-server/.env.local).
#          Override: make build-test SERVER_URL_TEST=http://host:port
SERVER_URL_PROD := https://rysh.ai
SERVER_URL_TEST ?= http://127.0.5.251:34080

# ── Chrome Web Store API endpoints ───────────────────────────────────────────
CWS_DASHBOARD   := https://chrome.google.com/webstore/devconsole

# ── Files excluded from the ZIP ──────────────────────────────────────────────
# Source / dev artefacts that must not be shipped to the store.
ZIP_EXCLUDES := \
	"*.git*" \
	".env" \
	".env.*" \
	"$(ZIP_FILE)" \
	"$(TEST_ZIP_FILE)" \
	"$(BUILD_DIR)/*" \
	"icons/generate-icons.js" \
	"package.json" \
	"Makefile" \
	"README.md" \
	"*.map" \
	"node_modules/*"

# ── Phony targets ─────────────────────────────────────────────────────────────
.PHONY: help icons validate pack clean open check-deps build \
        build-prod build-test deploy-test

# ─────────────────────────────────────────────────────────────────────────────
# Help
# ─────────────────────────────────────────────────────────────────────────────
help: ## Show available targets
	@echo ""
	@echo "  Rysh AI Chrome Extension — build & package"
	@echo ""
	@grep -hE '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'
	@echo ""
	@echo "  Web Store zip: scripts/package-store.sh <version> (uploads nothing)."
	@echo ""

# ─────────────────────────────────────────────────────────────────────────────
# React build (produces dist/)
# ─────────────────────────────────────────────────────────────────────────────
build: ## Install npm deps and build the React popup into dist/
	npm install
	npm run build
	@echo "✓ Built → dist/ (server: $${VITE_RYSH_SERVER_URL:-https://rysh.ai})"

# ─────────────────────────────────────────────────────────────────────────────
# Environment-specific builds (server URL baked in at build time)
# ─────────────────────────────────────────────────────────────────────────────
# Target-specific `export` propagates VITE_RYSH_SERVER_URL to the `build`
# prerequisite (and, for deploy-prod, to the sub-make pipeline) so Vite bakes
# the right default server URL into the bundle, auth.js, and auth.html.

build-prod: export VITE_RYSH_SERVER_URL := $(SERVER_URL_PROD)
build-prod: build ## Build dist/ for PRODUCTION (server: https://rysh.ai)
	@echo "✓ PROD build ready → $(SERVER_URL_PROD)"

build-test: export VITE_RYSH_SERVER_URL := $(SERVER_URL_TEST)
build-test: build ## Build dist/ for the LOCAL test server (override: SERVER_URL_TEST=http://localhost:PORT)
	@echo "✓ TEST build ready → $(SERVER_URL_TEST)"

deploy-test: export VITE_RYSH_SERVER_URL := $(SERVER_URL_TEST)
deploy-test: validate ## Deploy TEST: build for the local rysh-server and package for local load-unpacked (no CWS upload)
	@rm -f $(TEST_ZIP_FILE)
	@cd dist && zip -qr ../$(TEST_ZIP_FILE) .
	@echo ""
	@echo "✓ TEST deploy ready — server URL baked in: $(SERVER_URL_TEST)"
	@echo "  Packaged → $(TEST_ZIP_FILE)"
	@echo ""
	@echo "  Load in Chrome (unpacked):"
	@echo "    1. chrome://extensions  →  enable Developer mode"
	@echo "    2. Load unpacked  →  $(CURDIR)/dist"
	@echo ""
	@echo "  Make sure a local rysh-server is running at $(SERVER_URL_TEST)"
	@echo "  (override the port with: make deploy-test SERVER_URL_TEST=http://localhost:PORT)"

# ─────────────────────────────────────────────────────────────────────────────
# Dependency check
# ─────────────────────────────────────────────────────────────────────────────
check-deps: ## Check that required tools are installed
	@command -v node  >/dev/null 2>&1 || { echo "✗ node not found (required for icon generation)"; exit 1; }
	@command -v zip   >/dev/null 2>&1 || { echo "✗ zip not found"; exit 1; }
	@echo "✓ All required tools found"

# ─────────────────────────────────────────────────────────────────────────────
# Icon generation
# ─────────────────────────────────────────────────────────────────────────────
icons: ## Generate icons/icon{16,48,128}.png via Node.js (no external deps)
	node icons/generate-icons.js
	@echo "✓ Icons generated"

# ─────────────────────────────────────────────────────────────────────────────
# Validation
# ─────────────────────────────────────────────────────────────────────────────
validate: build ## Build first, then validate the dist/ extension
	@echo "Validating extension in dist/..."

	@# Check manifest.json is valid JSON
	@node -e "JSON.parse(require('fs').readFileSync('dist/manifest.json','utf8'))" \
		&& echo "  ✓ manifest.json is valid JSON" \
		|| { echo "  ✗ manifest.json is invalid JSON"; exit 1; }

	@# Check manifest_version is 3
	@node -e " \
		const m = JSON.parse(require('fs').readFileSync('dist/manifest.json','utf8')); \
		if (m.manifest_version !== 3) { console.error('  ✗ manifest_version must be 3'); process.exit(1); } \
		console.log('  ✓ manifest_version: 3'); \
	"

	@# Check required manifest fields
	@node -e " \
		const m = JSON.parse(require('fs').readFileSync('dist/manifest.json','utf8')); \
		['name','version','description'].forEach(f => { \
			if (!m[f]) { console.error('  ✗ manifest.' + f + ' is missing'); process.exit(1); } \
			console.log('  ✓ manifest.' + f + ':', m[f]); \
		}); \
	"

	@# Check icon files exist
	@for size in 16 48 128; do \
		f="dist/icons/icon$${size}.png"; \
		if [ -f "$$f" ]; then echo "  ✓ $$f exists"; \
		else echo "  ✗ $$f missing — run: make build"; exit 1; fi; \
	done

	@# Check core dist files exist
	@for f in popup.html background.js auth.html auth.js authService.js storage.js; do \
		if [ -f "dist/$$f" ]; then echo "  ✓ dist/$$f exists"; \
		else echo "  ✗ dist/$$f missing"; exit 1; fi; \
	done

	@echo "✓ Validation passed"

# ─────────────────────────────────────────────────────────────────────────────
# Packaging
# ─────────────────────────────────────────────────────────────────────────────
pack: validate ## Dev zip of dist/, NOT a Web Store zip (dev manifest); the store zip is scripts/package-store.sh
	@rm -f $(ZIP_FILE)
	@cd dist && zip -r ../$(ZIP_FILE) .
	@echo "✓ Packed → $(ZIP_FILE) ($$(du -h $(ZIP_FILE) | cut -f1))"

# ─────────────────────────────────────────────────────────────────────────────
# Utilities
# ─────────────────────────────────────────────────────────────────────────────
open: ## Open the Chrome Web Store Developer Dashboard in the browser
	@open "$(CWS_DASHBOARD)" 2>/dev/null \
		|| xdg-open "$(CWS_DASHBOARD)" 2>/dev/null \
		|| echo "Open: $(CWS_DASHBOARD)"

clean: ## Remove build artefacts (ZIPs)
	rm -f $(ZIP_FILE) $(TEST_ZIP_FILE)
	rm -rf $(BUILD_DIR)
	@echo "✓ Cleaned"
