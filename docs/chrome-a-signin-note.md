# CHROME a: how the extension may reach your panes (design note, t3w-reach, 2026-12-05)

Row: `out/rysh-sprint-0.2.29-impl.md` `### CHROME a` (root origin/dev), merged sprint 0.2.30; split with web
(99ece3d7): t3w-reach = Panes tab + per-pane approvals, web = attach view.

## The gap
- The extension signs in with a server **API key** (`src/services/auth.ts:74` `signInWithServerKey`, stored as
  `auth_token` in `chrome.storage`).
- The panes it must list live behind design 119 S3 "My sessions": `GET /api/me/sessions` and the WEB-FULL a relay
  call `POST /api/me/sessions/:shareId/api` take a **user JWT in the Authorization header only, never an API key**
  (rysh-server `internal/api/my_sessions_handler.go:17-21`, ledgers 1350/1352; WEB-FULL a design note step 2).
- So with today's credential the extension gets 401 on every pane read. Widening those routes to API keys is the
  thing the ledgers ruled out, and an API key never expires.

## Recommended (rule 0k: taken unless the security leads rule otherwise)
1. **Sign-in, not a key, for the Panes tab.** "Sign in to see your panes" opens rysh.ai's sign-in with
   `chrome.identity.launchWebAuthFlow` and receives a **user JWT** on the extension's own redirect
   (`https://<extension-id>.chromiumapp.org/`), the same hand-off shape as the phone's `/mobile-auth`.
   The server side is one allow-listed redirect for the published extension id (boat-web's old half, if needed).
2. **Storage:** the JWT lives in `chrome.storage.session` (memory, gone when the browser closes), never in
   `chrome.storage.local` and never in a page; the existing API key keeps doing what it does today (its own
   browser pane) and is never sent to `/api/me/*`.
3. **Calls:** `GET /api/me/sessions` for the list; per session the WEB-FULL a relay call for the pane snapshot
   and `approval_response` (its allow-list unchanged: reads on any sign-in, the approval answer under the
   control-take rule). No new server read.
4. **Relay off** (`RYSH_SELF_SHARE` off: 404) and **not signed in** show plainly; nothing falls back to the key.

## Depends on
- WEB-FULL a (t3w-relay branch `t3w-relay-webfull`, not landed): the relay call and the pane snapshot over it.
- The R2 relay-origin ruling (row 15700) is about pages; the extension is its own origin (`chrome-extension://`),
  so it calls rysh.ai with the bearer as the WEB-FULL a app does. The security leads confirm or refuse that.

## RED first (written next, light, on a rysh-sprinter GO)
- `tests/panes.test.ts`: `panes list shows my sessions' panes` (JWT only; the API key is never sent to /api/me),
  `relay off shows plainly`, `not signed in asks for sign-in`.
- `tests/approval.test.ts`: `approval for a non-own pane carries pane id` (relay `approval_response` with pane id).
