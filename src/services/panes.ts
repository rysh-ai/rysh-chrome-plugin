// CHROME a (root out/web-chrome-a-design.md): the Panes tab's data half. Kept free of React and chrome.* so
// node --test drives it with a fake fetch and a fake WebSocket.
//
// - The list is the caller's own session shares, GET /api/me/sessions (design 119 S3): a user JWT in the
//   Authorization header only. The extension's API key is never sent here; with no sign-in nothing is called.
// - Attach is the signed-in share viewer socket (SC-C4): the JWT rides only as the rysh.bearer.<jwt>
//   subprotocol next to rysh.share.v2, never in the URL. Frames: output, focus (the sharer's pane), presence.
// - Typing is submit_input on the share's /command route, aimed at the followed pane; the server allows it only
//   for the share's controller (the take), so a 403 says "take control to type".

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
  /** RED: the old code still calls this base and ignores the token's origin. */
  serverURL?: string;
  /** The rysh.ai extension token (sign-in hand-off), never the extension's API key. */
  getUserToken: () => Promise<UserToken | null>;
  fetch: typeof fetch;
}

export interface AttachHandlers {
  onOutput: (data: string) => void;
  onFocus: (paneID: string) => void;
  onClose: () => void;
}

export type SendResult = { ok: true } | { ok: false; message: string };

export const SHARE_V2 = 'rysh.share.v2';
export const MAX_LINE_BYTES = 4096;
// C0 (incl. CR, LF, tab, ESC), DEL and C1: typed into a terminal they can do more than the line says.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

const base = (d: PanesDeps) => (d.serverURL ?? '').trim().replace(/\/+$/, '');
const sharePath = (s: MySession) =>
  `/api/workspaces/${encodeURIComponent(s.workspace_id)}/shares/${encodeURIComponent(s.share_id)}`;

const isSession = (v: unknown): v is MySession => {
  const x = v as Partial<MySession> | null;
  return !!x && typeof x.share_id === 'string' && x.share_id !== '' && typeof x.workspace_id === 'string'
    && x.workspace_id !== '' && typeof x.session_name === 'string' && typeof x.state === 'string';
};

export async function listMySessions(d: PanesDeps): Promise<SessionsResult> {
  const jwt = (await d.getUserToken())?.token;
  if (!jwt) return { state: 'signed_out' };
  let res: Response;
  try {
    res = await d.fetch(`${base(d)}/api/me/sessions`, { headers: { Authorization: `Bearer ${jwt}` } });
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
  const jwt = (await d.getUserToken())?.token;
  if (!jwt) throw new Error('Sign in to see your panes.');
  const url = base(d).replace(/^http/, 'ws') + sharePath(s) + '/ws';
  const ws = new WS(url, [SHARE_V2, `rysh.bearer.${jwt}`]);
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
  const jwt = (await d.getUserToken())?.token;
  if (!jwt) return { ok: false, message: 'Sign in to type.' };
  const body: Record<string, string> = { command: 'submit_input', payload: text };
  if (paneID) body.target_pane_id = paneID;
  let res: Response;
  try {
    res = await d.fetch(`${base(d)}${sharePath(s)}/command`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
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
