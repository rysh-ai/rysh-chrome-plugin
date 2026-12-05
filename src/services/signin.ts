// CHROME a sign-in (docs/chrome-a-signin-note.md; T2 1826 CW-1..CW-6, security-lead 15758 N-1): the extension signs
// in through the rysh.ai phone hand-off with chrome.identity.launchWebAuthFlow. It opens <origin>/mobile-auth with a
// PKCE S256 challenge, a fresh state and its own https://<id>.chromiumapp.org/ redirect; the user allows there (CW-3).
// The answer must be exactly that redirect with the same state and a code. The code is exchanged with redirect:
// 'error' and no cookies, and the token is stored with the origin of the exchange's own response, which must be the
// origin the flow started at (N-1). The server returns a 15 min extension token and no refresh token; none is kept.

import { allowedOrigin, STORE_BUILD, type UserToken } from './panes';

export interface SignInDeps {
  origin: string; // the rysh server the user chose
  redirectURL: string; // chrome.identity.getRedirectURL(): https://<extension id>.chromiumapp.org/
  launchWebAuthFlow: (url: string) => Promise<string | undefined>; // interactive; resolves the final URL
  fetch: typeof fetch;
  randomBytes: (n: number) => Uint8Array;
  sha256: (data: Uint8Array) => Promise<Uint8Array>;
  store: (t: UserToken) => Promise<void>;
  storeBuild?: boolean; // a Web Store build: https only (LOW-C1); default STORE_BUILD
}

export type SignInResult = { ok: true } | { ok: false; error: string };

const b64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const fail = (error: string): SignInResult => ({ ok: false, error });

export async function signIn(d: SignInDeps): Promise<SignInResult> {
  const origin = allowedOrigin(d.origin, d.storeBuild ?? STORE_BUILD);
  if (!origin) return fail('The rysh server must be an https address.');
  const verifier = b64url(d.randomBytes(48));
  const challenge = b64url(await d.sha256(new TextEncoder().encode(verifier)));
  const state = b64url(d.randomBytes(24));
  const start = new URL('/mobile-auth', origin);
  start.searchParams.set('code_challenge', challenge);
  start.searchParams.set('redirect_uri', d.redirectURL);
  start.searchParams.set('state', state);

  let answer: string | undefined;
  try {
    answer = await d.launchWebAuthFlow(start.toString());
  } catch {
    return fail('Sign-in was cancelled.');
  }
  let back: URL;
  try {
    back = new URL(answer ?? '');
  } catch {
    return fail('Sign-in was cancelled.');
  }
  const code = back.searchParams.get('code');
  if (back.origin + back.pathname !== d.redirectURL || back.searchParams.get('state') !== state || !code) {
    return fail('Sign-in did not finish. Try again.');
  }

  let res: Response;
  try {
    res = await d.fetch(`${origin}/api/auth/handoff/exchange`, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier, redirect_uri: d.redirectURL }),
    });
  } catch {
    return fail('Could not reach the rysh server.');
  }
  let from: string | null = null;
  try {
    from = new URL(res.url).origin;
  } catch {
    from = null;
  }
  if (!res.ok || from !== origin) return fail('Sign-in did not finish. Try again.');
  const body = (await res.json().catch(() => null)) as { access_token?: unknown } | null;
  const token = body && typeof body.access_token === 'string' ? body.access_token : '';
  if (!token) return fail('Sign-in did not finish. Try again.');
  await d.store({ token, origin: from });
  return { ok: true };
}
