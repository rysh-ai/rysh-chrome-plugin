// CHROME a (root out/web-chrome-a-design.md): the Panes tab's data half. Kept free of React and chrome.* so
// node --test drives it with a fake fetch and a fake WebSocket. RED stub: every call says "not yet".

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

export interface PanesDeps {
  serverURL: string;
  /** The rysh.ai user JWT (sign-in hand-off), never the extension's API key. */
  getUserToken: () => Promise<string | null>;
  fetch: typeof fetch;
}

export interface AttachHandlers {
  onOutput: (data: string) => void;
  onFocus: (paneID: string) => void;
  onClose: () => void;
}

export type SendResult = { ok: true } | { ok: false; message: string };

const notYet = () => { throw new Error('not yet'); };

export async function listMySessions(_d: PanesDeps): Promise<SessionsResult> { return notYet(); }

export async function attach(_d: PanesDeps, _s: MySession, _h: AttachHandlers, _ws: typeof WebSocket): Promise<{ close: () => void }> {
  return notYet();
}

export function lineProblem(_text: string): string { return notYet(); }

export async function sendLine(_d: PanesDeps, _s: MySession, _text: string, _paneID?: string): Promise<SendResult> {
  return notYet();
}
