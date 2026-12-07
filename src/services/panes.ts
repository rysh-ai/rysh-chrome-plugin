// CHROME a (root out/web-chrome-a-design.md): the Panes tab's data half. Kept free of React and chrome.* so
// node --test drives it with a fake fetch and a fake WebSocket.
//
// - Every call is an /api/me/sessions route (T2 1826/1837: the extension token is refused anywhere else), sent
//   only to the origin that minted the token, over https/wss (http/ws only for a localhost dev server).
// - The list is the caller's own session shares, GET /api/me/sessions: the token in the Authorization header
//   only. The extension's API key is never sent; with no sign-in nothing is called.
// - Attach is GET /api/me/sessions/:id/ws: the token rides only as the rysh.bearer.<token> subprotocol next to
//   rysh.share.v2, never in the URL. Frames: output, focus (the sharer's pane), presence.
// - Typing is submit_input on POST /api/me/sessions/:id/command, aimed at the followed pane; the server allows
//   it only while this extension holds the take, so a 403 says "take control to type".

export interface MySession {
  share_id: string;
  workspace_id: string;
  session_name: string;
  alias?: string;
  state: string;
  last_heartbeat_at?: string;
}

export type SessionsResult =
  | { state: 'signed_out' }
  | { state: 'relay_off' }
  | { state: 'ok'; sessions: MySession[] }
  | { state: 'error'; message: string };

/** The extension token and the origin that minted it (the sign-in hand-off); calls go to that origin only. */
export interface UserToken {
  token: string;
  origin: string;
}

export interface PanesDeps {
  /** The rysh.ai extension token (sign-in hand-off), never the extension's API key. */
  getUserToken: () => Promise<UserToken | null>;
  fetch: typeof fetch;
}

export interface AttachHandlers {
  onOutput: (data: string) => void;
  onFocus: (paneID: string) => void;
  onClose: () => void;
  /** CHROME b: approval_request / approval_resolved frames (the owner's own socket only). */
  onApproval?: (frame: unknown) => void;
}

export type SendResult = { ok: true } | { ok: false; message: string };

export const SHARE_V2 = 'rysh.share.v2';
export const MAX_LINE_BYTES = 4096;
// C0 (incl. CR, LF, tab, ESC), DEL and C1: typed into a terminal they can do more than the line says.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

// Security-lead 15752 LOW-2: https only, http just for a localhost dev server.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The token's own origin when it is safe to call, else null (LOW-1: nothing goes anywhere else). */
// CHROME b LOW-C1 (T2 1855): a Web Store build (vite build --mode store) talks https only, localhost included.
// Undefined outside a vite build (the node tests), so tests pass storeBuild themselves.
declare const __RYSH_STORE_BUILD__: boolean | undefined;
export const STORE_BUILD: boolean = typeof __RYSH_STORE_BUILD__ !== 'undefined' && __RYSH_STORE_BUILD__ === true;

/** origin itself when it is a bare https origin (http only for a localhost dev server, never in a store build), else null. */
export function allowedOrigin(origin: string, storeBuild: boolean = STORE_BUILD): string | null {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return null;
  }
  if (u.origin !== origin) return null;
  if (u.protocol === 'https:' || (!storeBuild && u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname))) return u.origin;
  return null;
}

function originOf(t: UserToken | null): string | null {
  return t ? allowedOrigin(t.origin) : null;
}

// MED-1: the extension token is taken only by /api/me/sessions routes (T2 1826/1837).
const sessionPath = (s: MySession) => `/api/me/sessions/${encodeURIComponent(s.share_id)}`;

const isSession = (v: unknown): v is MySession => {
  const x = v as Partial<MySession> | null;
  return !!x && typeof x.share_id === 'string' && x.share_id !== '' && typeof x.workspace_id === 'string'
    && x.workspace_id !== '' && typeof x.session_name === 'string' && typeof x.state === 'string';
};

export async function listMySessions(d: PanesDeps): Promise<SessionsResult> {
  const t = await d.getUserToken();
  if (!t) return { state: 'signed_out' };
  const origin = originOf(t);
  if (!origin) return { state: 'error', message: 'The sign-in is for an address this extension does not call. Sign in again.' };
  let res: Response;
  try {
    res = await d.fetch(`${origin}/api/me/sessions`, { headers: { Authorization: `Bearer ${t.token}` } });
  } catch {
    return { state: 'error', message: 'rysh.ai could not be reached.' };
  }
  if (res.status === 401) return { state: 'signed_out' };
  if (res.status === 404) return { state: 'relay_off' };
  if (!res.ok) return { state: 'error', message: `rysh.ai answered ${res.status}.` };
  const body = (await res.json().catch(() => null)) as { sessions?: unknown } | null;
  const list = Array.isArray(body?.sessions) ? body!.sessions.filter(isSession) : [];
  return { state: 'ok', sessions: list };
}

export async function attach(d: PanesDeps, s: MySession, h: AttachHandlers, WS: typeof WebSocket): Promise<{ close: () => void }> {
  const t = await d.getUserToken();
  if (!t) throw new Error('Sign in to see your panes.');
  const origin = originOf(t);
  if (!origin) throw new Error('The sign-in is for an address this extension does not call. Sign in again.');
  const url = origin.replace(/^http/, 'ws') + sessionPath(s) + '/ws';
  const ws = new WS(url, [SHARE_V2, `rysh.bearer.${t.token}`]);
  ws.onmessage = (ev: MessageEvent) => {
    let f: { type?: unknown; data?: unknown; pane_id?: unknown };
    try {
      f = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (!f || typeof f !== 'object') return;
    if (f.type === 'output' && typeof f.data === 'string') h.onOutput(f.data);
    else if (f.type === 'focus' && typeof f.pane_id === 'string' && f.pane_id) h.onFocus(f.pane_id);
    else if ((f.type === 'approval_request' || f.type === 'approval_resolved') && h.onApproval) h.onApproval(f);
  };
  ws.onclose = () => h.onClose();
  return { close: () => ws.close() };
}

export function lineProblem(text: string): string {
  if (text.trim() === '') return 'The line is empty.';
  if (/[\r\n]/.test(text)) return 'Send one line at a time.';
  if (CONTROL.test(text)) return 'The line holds a control character.';
  if (new TextEncoder().encode(text).length > MAX_LINE_BYTES) return `The line is too long (at most ${MAX_LINE_BYTES} bytes).`;
  return '';
}

export async function sendLine(d: PanesDeps, s: MySession, text: string, paneID?: string): Promise<SendResult> {
  const problem = lineProblem(text);
  if (problem) return { ok: false, message: problem };
  const t = await d.getUserToken();
  if (!t) return { ok: false, message: 'Sign in to type.' };
  const origin = originOf(t);
  if (!origin) return { ok: false, message: 'The sign-in is for an address this extension does not call. Sign in again.' };
  const body: Record<string, string> = { command: 'submit_input', payload: text };
  if (paneID) body.target_pane_id = paneID;
  let res: Response;
  try {
    res = await d.fetch(`${origin}${sessionPath(s)}/command`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: 'rysh.ai could not be reached.' };
  }
  if (res.ok) return { ok: true };
  if (res.status === 403) return { ok: false, message: 'Take control to type.' };
  if (res.status === 401) return { ok: false, message: 'Sign in again to type.' };
  return { ok: false, message: `The line was not sent (${res.status}).` };
}
