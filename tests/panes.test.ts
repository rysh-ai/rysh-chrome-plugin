// CHROME a (root out/web-chrome-a-design.md): the Panes tab lists the caller's own session shares
// (GET /api/me/sessions, user JWT only) and attaches to one through the share viewer socket
// (rysh.share.v2 + rysh.bearer.<jwt> subprotocols, never a token in the URL); typing goes as
// submit_input to the followed pane, which the server allows only for the share's controller.
// Security-lead 15752: the extension token is refused on /api/workspaces/* (T2 1826/1837), so every call is
// an /api/me/sessions route; the token goes only to the origin that minted it, over https/wss (http/ws only
// for a localhost dev server).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attach, lineProblem, listMySessions, sendLine, type MySession, type PanesDeps } from '../src/services/panes';

type Call = { url: string; init?: RequestInit };

function deps(token: string | null, reply: (c: Call) => { status: number; body?: unknown }, origin = 'https://rysh.example'): { d: PanesDeps; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const c = { url: String(url), init };
    calls.push(c);
    const r = reply(c);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body } as Response;
  }) as typeof fetch;
  return { d: { getUserToken: async () => (token ? { token, origin } : null), fetch: f }, calls };
}

const header = (c: Call, name: string) => new Headers(c.init?.headers).get(name);

const session: MySession = { share_id: 'sh-1', workspace_id: 'ws-1', session_name: 'laptop', alias: 'build', state: 'active' };

test('panes list shows my sessions (user JWT only, never the API key)', async () => {
  const { d, calls } = deps('jwt-1', () => ({ status: 200, body: { sessions: [session] } }));
  const r = await listMySessions(d);
  assert.deepEqual(r, { state: 'ok', sessions: [session] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://rysh.example/api/me/sessions');
  assert.equal(header(calls[0], 'Authorization'), 'Bearer jwt-1');
  assert.equal(header(calls[0], 'X-API-Key'), null);
  assert.equal(calls[0].url.includes('?'), false);
});

test('not signed in asks for sign-in and makes no call', async () => {
  const { d, calls } = deps(null, () => ({ status: 200 }));
  assert.deepEqual(await listMySessions(d), { state: 'signed_out' });
  assert.equal(calls.length, 0);
});

test('relay off shows plainly on 404, an expired sign-in on 401', async () => {
  assert.deepEqual(await listMySessions(deps('jwt-1', () => ({ status: 404 })).d), { state: 'relay_off' });
  assert.deepEqual(await listMySessions(deps('jwt-1', () => ({ status: 401 })).d), { state: 'signed_out' });
});

class FakeWebSocket {
  static last: FakeWebSocket | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  constructor(public url: string, public protocols?: string | string[]) { FakeWebSocket.last = this; }
  send() {}
  close() { this.closed = true; this.onclose?.(); }
}

test('attach streams output and follows focus over the share socket', async () => {
  const { d } = deps('jwt-1', () => ({ status: 200 }));
  const out: string[] = [];
  const focus: string[] = [];
  const a = await attach(d, session, { onOutput: (s) => out.push(s), onFocus: (p) => focus.push(p), onClose: () => {} },
    FakeWebSocket as unknown as typeof WebSocket);
  const ws = FakeWebSocket.last!;
  assert.equal(ws.url, 'wss://rysh.example/api/me/sessions/sh-1/ws');
  assert.deepEqual(ws.protocols, ['rysh.share.v2', 'rysh.bearer.jwt-1']);
  ws.onmessage?.({ data: JSON.stringify({ type: 'output', data: 'hello' }) });
  ws.onmessage?.({ data: JSON.stringify({ type: 'focus', pane_id: 'p-2' }) });
  ws.onmessage?.({ data: 'not json' });
  ws.onmessage?.({ data: JSON.stringify({ type: 'output', data: 7 }) });
  assert.deepEqual(out, ['hello']);
  assert.deepEqual(focus, ['p-2']);
  a.close();
  assert.equal(ws.closed, true);
});

test('attach sends input as submit_input to the followed pane', async () => {
  const { d, calls } = deps('jwt-1', () => ({ status: 202 }));
  assert.deepEqual(await sendLine(d, session, 'ls -la', 'p-2'), { ok: true });
  assert.equal(calls[0].url, 'https://rysh.example/api/me/sessions/sh-1/command');
  assert.equal(calls[0].init?.method, 'POST');
  assert.equal(header(calls[0], 'Authorization'), 'Bearer jwt-1');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { command: 'submit_input', payload: 'ls -la', target_pane_id: 'p-2' });
});

test('without the take, input says take control to type', async () => {
  const { d } = deps('jwt-1', () => ({ status: 403 }));
  const r = await sendLine(d, session, 'ls', 'p-2');
  assert.equal(r.ok, false);
  assert.match((r as { message: string }).message, /take control to type/i);
});

test('a line with a newline or control character is refused before any call', async () => {
  const { d, calls } = deps('jwt-1', () => ({ status: 202 }));
  assert.notEqual(lineProblem('rm -rf /\nls'), '');
  assert.notEqual(lineProblem('a\u001b[2Jb'), '');
  assert.notEqual(lineProblem('x'.repeat(4097)), '');
  assert.equal(lineProblem('git status'), '');
  assert.equal((await sendLine(d, session, 'a\u0007b', 'p-2')).ok, false);
  assert.equal(calls.length, 0);
});

test('the client never calls a /api/workspaces path', async () => {
  const { d, calls } = deps('jwt-1', () => ({ status: 200, body: { sessions: [session] } }));
  await listMySessions(d);
  await sendLine(d, session, 'ls', 'p-2');
  await attach(d, session, { onOutput: () => {}, onFocus: () => {}, onClose: () => {} }, FakeWebSocket as unknown as typeof WebSocket);
  const urls = [...calls.map((c) => c.url), FakeWebSocket.last!.url];
  for (const u of urls) {
    assert.equal(new URL(u).pathname.startsWith('/api/me/sessions'), true, u);
  }
});

test('the token goes only to the origin that minted it', async () => {
  const { d, calls } = deps('jwt-1', () => ({ status: 200, body: { sessions: [] } }), 'https://other.example');
  await listMySessions(d);
  await sendLine(d, session, 'ls');
  for (const c of calls) assert.equal(new URL(c.url).origin, 'https://other.example');
});

test('no http or ws except a localhost dev server', async () => {
  const plain = deps('jwt-1', () => ({ status: 200, body: { sessions: [] } }), 'http://rysh.example');
  assert.equal((await listMySessions(plain.d)).state, 'error');
  assert.equal((await sendLine(plain.d, session, 'ls')).ok, false);
  await assert.rejects(attach(plain.d, session, { onOutput: () => {}, onFocus: () => {}, onClose: () => {} }, FakeWebSocket as unknown as typeof WebSocket));
  assert.equal(plain.calls.length, 0);
  const local = deps('jwt-1', () => ({ status: 200, body: { sessions: [] } }), 'http://localhost:8080');
  assert.equal((await listMySessions(local.d)).state, 'ok');
  await attach(local.d, session, { onOutput: () => {}, onFocus: () => {}, onClose: () => {} }, FakeWebSocket as unknown as typeof WebSocket);
  assert.equal(FakeWebSocket.last!.url, 'ws://localhost:8080/api/me/sessions/sh-1/ws');
});
