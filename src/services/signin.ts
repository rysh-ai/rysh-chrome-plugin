// CHROME a sign-in (docs/chrome-a-signin-note.md; T2 1826 CW-1..CW-6, security-lead 15758 N-1): the extension signs
// in through the rysh.ai phone hand-off with chrome.identity.launchWebAuthFlow. RED stub: not implemented.

import type { UserToken } from './panes';

export interface SignInDeps {
  origin: string; // the rysh server the user chose
  redirectURL: string; // chrome.identity.getRedirectURL(): https://<extension id>.chromiumapp.org/
  launchWebAuthFlow: (url: string) => Promise<string | undefined>; // interactive; resolves the final URL
  fetch: typeof fetch;
  randomBytes: (n: number) => Uint8Array;
  sha256: (data: Uint8Array) => Promise<Uint8Array>;
  store: (t: UserToken) => Promise<void>;
}

export type SignInResult = { ok: true } | { ok: false; error: string };

export async function signIn(_d: SignInDeps): Promise<SignInResult> {
  return { ok: false, error: 'not implemented' };
}
