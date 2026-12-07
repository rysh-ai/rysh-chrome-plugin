// CHROME b approvals (root out/web-chrome-b-design.md section 2 + amendment A1; T2 ledger 1872 RW2-3): an attached
// session's pending tool approvals arrive as share socket frames (approval_request / approval_resolved, the owner
// only). The extension shows them as plain text and, only on a click, answers one with Allow once (yes) or Deny (no)
// through the one write route the extension token gets: POST /api/me/sessions/:id/approval with {pane_id,
// request_id, decision} (amendment A2: /api stays gone from rysh.ai, WEB-FULL a R2). Never yes_always, a reason or
// a choice; nothing is sent on load; the token goes only to its own origin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attach, type MySession, type PanesDeps } from '../src/services/panes';
import { answerApproval, approvalText, ApprovalStore, MAX_OPEN, MAX_TEXT } from '../src/services/approvals';

type Call = { url: string; init?: RequestInit };

function deps(token: string | null, status = 200, origin = 'https://rysh.example'): { d: PanesDeps; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return { ok: status >= 200 && status < 300, status, json: async () => ({}) } as Response;
  }) as typeof fetch;
  return { d: { getUserToken: async () => (token ? { token, origin } : null), fetch: f }, calls };
}

const session: MySession = { share_id: 'sh-1', workspace_id: 'ws-1', session_name: 'laptop', state: 'active' };
const req = { type: 'approval_request', pane_id: 'p1', request_id: 'r1', approval_type: 'tool', description: 'Run rm -rf build/' };

test('approval_request frames are kept per request; approval_resolved drops one', () => {
  const s = new ApprovalStore();
  assert.equal(s.apply(req), true);
  assert.equal(s.apply({ ...req, request_id: 'r2', pane_id: 'p2', description: 'Write src/a.ts' }), true);
  assert.deepEqual(s.open().map((a) => a.request_id), ['r1', 'r2']);
  assert.deepEqual(s.open()[0], { pane_id: 'p1', request_id: 'r1', kind: 'tool', text: 'Run rm -rf build/' });
  assert.equal(s.apply({ type: 'approval_resolved', pane_id: 'p1', request_id: 'r1' }), true);
  assert.deepEqual(s.open().map((a) => a.request_id), ['r2']);
  // the same request twice is one entry
  assert.equal(s.apply({ ...req, request_id: 'r2', pane_id: 'p2', description: 'Write src/a.ts' }), false);
  assert.equal(s.open().length, 1);
});

test('frames that are not a well-formed approval are ignored', () => {
  const s = new ApprovalStore();
  for (const bad of [
    null, 'x', 42, { type: 'output', data: 'hi' },
    { ...req, request_id: '' }, { ...req, request_id: 7 }, { ...req, pane_id: '' }, { ...req, pane_id: null },
    { ...req, request_id: 'a'.repeat(129) }, { ...req, request_id: 'r/1' }, { ...req, pane_id: 'p 1' },
    { ...req, description: 5 },
  ]) {
    assert.equal(s.apply(bad), false, JSON.stringify(bad));
  }
  assert.deepEqual(s.open(), []);
});

test('the request text is plain: ANSI and control characters stripped, cut to MAX_TEXT', () => {
  assert.equal(approvalText('\u001b[31mRun\u001b[0m rm\u0007 -rf\r\nbuild/\u009b2J'), 'Run rm -rf build/');
  const long = approvalText('x'.repeat(MAX_TEXT + 50));
  assert.equal(long.length, MAX_TEXT);
  const s = new ApprovalStore();
  s.apply({ ...req, description: '\u001b]8;;https://evil.example\u0007click\u001b]8;;\u0007 me' });
  assert.equal(s.open()[0].text, 'click me');
});

test('at most MAX_OPEN requests are kept (the oldest go first)', () => {
  const s = new ApprovalStore();
  for (let i = 0; i < MAX_OPEN + 5; i++) s.apply({ ...req, request_id: `r${i}` });
  assert.equal(s.open().length, MAX_OPEN);
  assert.equal(s.open()[0].request_id, 'r5');
});

test('attach passes approval frames to onApproval and nothing is sent on load', async () => {
  const { d, calls } = deps('jwt-1');
  const frames: unknown[] = [];
  let sock: { onmessage?: (ev: MessageEvent) => void } = {};
  class FakeWS {
    onmessage?: (ev: MessageEvent) => void;
    onclose?: () => void;
    constructor() {
      sock = this;
    }
    close() {}
  }
  await attach(d, session, { onOutput: () => {}, onFocus: () => {}, onClose: () => {}, onApproval: (f) => frames.push(f) }, FakeWS as unknown as typeof WebSocket);
  sock.onmessage!({ data: JSON.stringify(req) } as MessageEvent);
  sock.onmessage!({ data: JSON.stringify({ type: 'approval_resolved', pane_id: 'p1', request_id: 'r1' }) } as MessageEvent);
  assert.deepEqual(frames, [req, { type: 'approval_resolved', pane_id: 'p1', request_id: 'r1' }]);
  assert.equal(calls.length, 0);
});

test('Allow once sends exactly the answer to the approval route, token to its own origin only', async () => {
  const { d, calls } = deps('jwt-1');
  const r = await answerApproval(d, session, { pane_id: 'p1', request_id: 'r1', kind: 'tool', text: 'Run' }, 'yes');
  assert.deepEqual(r, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://rysh.example/api/me/sessions/sh-1/approval');
  assert.equal(calls[0].init?.method, 'POST');
  const h = new Headers(calls[0].init?.headers);
  assert.equal(h.get('Authorization'), 'Bearer jwt-1');
  assert.equal(h.get('X-API-Key'), null);
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { pane_id: 'p1', request_id: 'r1', decision: 'yes' });
});

test('Deny sends no; any other decision is refused with no call', async () => {
  const { d, calls } = deps('jwt-1');
  assert.deepEqual(await answerApproval(d, session, { pane_id: 'p1', request_id: 'r1', kind: 'tool', text: '' }, 'no'), { ok: true });
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { pane_id: 'p1', request_id: 'r1', decision: 'no' });
  for (const bad of ['yes_always', 'no_with_explanation', 'choice_selected', '', 'YES']) {
    const r = await answerApproval(d, session, { pane_id: 'p1', request_id: 'r1', kind: 'tool', text: '' }, bad as 'yes');
    assert.equal(r.ok, false, bad);
  }
  assert.equal(calls.length, 1);
});

test('answers: 409 = already answered (gone), 403/401 explained, signed out and foreign origin make no call', async () => {
  const a = { pane_id: 'p1', request_id: 'r1', kind: 'tool', text: '' };
  assert.deepEqual(await answerApproval(deps('jwt-1', 409).d, session, a, 'yes'), { ok: false, gone: true, message: 'This request was already answered.' });
  assert.deepEqual(await answerApproval(deps('jwt-1', 403).d, session, a, 'yes'), { ok: false, message: 'rysh.ai does not let this sign-in answer approvals.' });
  assert.deepEqual(await answerApproval(deps('jwt-1', 401).d, session, a, 'yes'), { ok: false, message: 'Sign in again to answer.' });
  const out = deps(null);
  assert.equal((await answerApproval(out.d, session, a, 'yes')).ok, false);
  assert.equal(out.calls.length, 0);
  const http = deps('jwt-1', 200, 'http://rysh.example');
  assert.equal((await answerApproval(http.d, session, a, 'yes')).ok, false);
  assert.equal(http.calls.length, 0);
});
