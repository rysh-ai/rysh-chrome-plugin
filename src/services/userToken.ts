// CHROME a sign-in (docs/chrome-a-signin-note.md, security-lead 15724 E-1): the rysh.ai user JWT lives only in
// chrome.storage.session (memory, gone when the browser closes), at its default access level, so content
// scripts cannot read it. Never chrome.storage.local, never the API key. Written by the sign-in hand-off.

const KEY = 'rysh_user_jwt';

type SessionArea = { get: (k: string) => Promise<Record<string, unknown>>; remove: (k: string) => Promise<void> };

const area = (): SessionArea | null =>
  (globalThis as { chrome?: { storage?: { session?: SessionArea } } }).chrome?.storage?.session ?? null;

export async function getUserToken(): Promise<string | null> {
  const s = area();
  if (!s) return null;
  const v = (await s.get(KEY))[KEY];
  return typeof v === 'string' && v !== '' ? v : null;
}

export async function clearUserToken(): Promise<void> {
  await area()?.remove(KEY);
}
