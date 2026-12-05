// CHROME a sign-in (docs/chrome-a-signin-note.md, security-lead 15724 E-1): the rysh.ai extension token lives
// only in chrome.storage.session (memory, gone when the browser closes), at its default access level, so content
// scripts cannot read it. Never chrome.storage.local, never the API key. Written by the sign-in hand-off together
// with the origin that minted it (15752 LOW-1): calls go to that origin only.

import type { UserToken } from './panes';

const KEY = 'rysh_user_jwt';

type SessionArea = {
  get: (k: string) => Promise<Record<string, unknown>>;
  set: (v: Record<string, unknown>) => Promise<void>;
  remove: (k: string) => Promise<void>;
};

const area = (): SessionArea | null =>
  (globalThis as { chrome?: { storage?: { session?: SessionArea } } }).chrome?.storage?.session ?? null;

export async function getUserToken(): Promise<UserToken | null> {
  const s = area();
  if (!s) return null;
  const v = (await s.get(KEY))[KEY] as Partial<UserToken> | undefined;
  return v && typeof v.token === 'string' && v.token !== '' && typeof v.origin === 'string' ? { token: v.token, origin: v.origin } : null;
}

/** Written only by the sign-in hand-off (signin.ts), with the origin of its own exchange (15758 N-1). */
export async function setUserToken(t: UserToken): Promise<void> {
  await area()?.set({ [KEY]: { token: t.token, origin: t.origin } });
}

export async function clearUserToken(): Promise<void> {
  await area()?.remove(KEY);
}
