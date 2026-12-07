import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getUserToken, setUserToken } from '../services/userToken';
import { signIn } from '../services/signin';
import { storage } from '../services/storage';
import { attach, listMySessions, sendLine, type MySession, type PanesDeps, type SessionsResult } from '../services/panes';
import { answerApproval, ApprovalStore, type Decision, type PendingApproval } from '../services/approvals';

// CHROME a (root out/web-chrome-a-design.md): your live rysh sessions and one attached pane. Host output is shown
// as plain text (ANSI stripped, never as HTML): it comes from a terminal, not from this extension.

const MAX_OUTPUT = 200_000;
// CSI, OSC (BEL or ST ended), charset and keypad sequences.
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-B]|\x1b[=>]/g;
const plain = (s: string) => s.replace(ANSI, '').replace(/\r(?!\n)/g, '');

async function deps(): Promise<PanesDeps> {
  return { getUserToken, fetch: (...a) => fetch(...a) };
}

// The server the user chose in settings (the same one the rest of the extension talks to).
async function serverOrigin(): Promise<string> {
  const v = (await storage.get('server_url')) as string | null;
  return v?.trim().replace(/\/$/, '') || __RYSH_DEFAULT_SERVER_URL__ || 'https://rysh.ai';
}

// CHROME a sign-in (T2 1826): the rysh.ai hand-off page in a Chrome sign-in window; the user allows there.
function SignIn({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    const r = await signIn({
      origin: await serverOrigin(),
      redirectURL: chrome.identity.getRedirectURL(),
      launchWebAuthFlow: (url) => chrome.identity.launchWebAuthFlow({ url, interactive: true }),
      fetch: (...a) => fetch(...a),
      randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
      sha256: async (data) => new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
      store: setUserToken,
    });
    setBusy(false);
    if (r.ok) onDone();
    else setError(r.error);
  };
  return (
    <div className="p-4 flex flex-col gap-2">
      <p className="text-[12px] text-muted">Sign in to rysh.ai to see your panes. The extension can see them for 15 minutes.</p>
      <button type="button" className="rounded-[8px] bg-surface2 px-3 py-2 text-[12.5px] text-text hover:bg-surface self-start"
        onClick={() => void go()} disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in to rysh.ai'}
      </button>
      {error && <p className="text-[12px] text-red-400">{error}</p>}
    </div>
  );
}

function SessionList({ onOpen }: { onOpen: (s: MySession) => void }) {
  const [res, setRes] = useState<SessionsResult | null>(null);
  const load = useCallback(async () => setRes(await listMySessions(await deps())), []);
  useEffect(() => { void load(); }, [load]);

  if (!res) return <p className="text-[12px] text-muted p-4">Loading your sessions…</p>;
  if (res.state === 'signed_out') return <SignIn onDone={() => void load()} />;
  if (res.state === 'relay_off') return <p className="text-[12px] text-muted p-4">Session relay is off on this server.</p>;
  if (res.state === 'error') return <p className="text-[12px] text-red-400 p-4">{res.message}</p>;
  if (res.sessions.length === 0) {
    return <p className="text-[12px] text-muted p-4">No live sessions. Run <code>##share</code> in rysh to see one here.</p>;
  }
  return (
    <ul className="flex flex-col gap-1 p-2 overflow-y-auto">
      {res.sessions.map((s) => (
        <li key={s.share_id}>
          <button type="button" className="w-full text-left rounded-[8px] bg-surface2 px-3 py-2 hover:bg-surface" onClick={() => onOpen(s)}>
            <span className="block text-[12.5px] text-text">{s.alias || s.session_name}</span>
            <span className="block text-[10.5px] text-dim">{s.session_name} · {s.state}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// CHROME b (root out/web-chrome-b-design.md A1): the attached session's pending approvals, plain text, answered only
// by a click (Allow once or Deny; never "always" from here).
function Approvals({ session, items, onDone }: { session: MySession; items: PendingApproval[]; onDone: (id: string) => void }) {
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  if (items.length === 0) return null;
  const answer = async (a: PendingApproval, d: Decision) => {
    setBusy(a.request_id);
    const r = await answerApproval(await deps(), session, a, d);
    setBusy('');
    if (r.ok || r.gone) onDone(a.request_id);
    setNote(r.ok ? '' : r.message);
  };
  return (
    <div className="flex flex-col gap-1 p-2 border-b border-border">
      {items.map((a) => (
        <div key={a.request_id} className="rounded-[8px] bg-surface2 px-3 py-2">
          <span className="block text-[10.5px] text-dim">Approval{a.kind ? ` · ${a.kind}` : ''} · pane {a.pane_id}</span>
          <span className="block text-[12px] text-text whitespace-pre-wrap break-words">{a.text}</span>
          <div className="flex gap-3 mt-1">
            <button type="button" className="text-[12px] text-primary-light" disabled={busy !== ''} onClick={() => void answer(a, 'yes')}>Allow once</button>
            <button type="button" className="text-[12px] text-red-400" disabled={busy !== ''} onClick={() => void answer(a, 'no')}>Deny</button>
          </div>
        </div>
      ))}
      {note && <p className="text-[11px] text-red-400">{note}</p>}
    </div>
  );
}

function AttachView({ session, onBack }: { session: MySession; onBack: () => void }) {
  const [output, setOutput] = useState('');
  const [focus, setFocus] = useState('');
  const [closed, setClosed] = useState(false);
  const [line, setLine] = useState('');
  const [note, setNote] = useState('');
  const outRef = useRef<HTMLPreElement>(null);
  const store = useRef(new ApprovalStore());
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);

  useEffect(() => {
    let handle: { close: () => void } | null = null;
    let live = true;
    void (async () => {
      try {
        const h = await attach(await deps(), session, {
          onOutput: (d) => setOutput((o) => (o + plain(d)).slice(-MAX_OUTPUT)),
          onFocus: setFocus,
          onClose: () => setClosed(true),
          onApproval: (f) => { if (store.current.apply(f)) setApprovals(store.current.open()); },
        }, WebSocket);
        if (live) handle = h; else h.close();
      } catch (e) {
        setNote((e as Error).message);
      }
    })();
    return () => { live = false; handle?.close(); };
  }, [session]);

  useEffect(() => { if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight; }, [output]);

  const send = async () => {
    const r = await sendLine(await deps(), session, line, focus || undefined);
    if (r.ok) { setLine(''); setNote(''); } else setNote(r.message);
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border">
        <button type="button" className="text-[11px] text-primary-light" onClick={onBack}>← Sessions</button>
        <span className="text-[12px] text-text truncate">{session.alias || session.session_name}</span>
        <span className="text-[10.5px] text-dim ml-auto">{closed ? 'ended' : focus ? `pane ${focus}` : 'waiting for output'}</span>
      </div>
      <Approvals session={session} items={approvals}
        onDone={(id) => { store.current.drop(id); setApprovals(store.current.open()); }} />
      <pre ref={outRef} className="pane-output flex-1 overflow-auto whitespace-pre-wrap">{output}</pre>
      {note && <p className="text-[11px] text-red-400 px-3 py-1">{note}</p>}
      <form className="flex gap-2 p-2 border-t border-border" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input className="flex-1 bg-surface2 rounded-[6px] px-2 py-1 text-[12px] text-text" value={line}
          onChange={(e) => setLine(e.target.value)} placeholder="Type a line for the followed pane" disabled={closed} />
        <button type="submit" className="text-[12px] text-primary-light" disabled={closed || line.trim() === ''}>Send</button>
      </form>
    </div>
  );
}

export default function PanesTab() {
  const [open, setOpen] = useState<MySession | null>(null);
  return open ? <AttachView session={open} onBack={() => setOpen(null)} /> : <SessionList onOpen={setOpen} />;
}
