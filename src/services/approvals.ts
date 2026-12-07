// CHROME b approvals (root out/web-chrome-b-design.md section 2 + amendment A1; T2 ledger 1872 RW2-3). Kept free of
// React and chrome.* so node --test drives it.
//
// - An attached session's pending tool approvals arrive as share socket frames, the owner's own socket only:
//   approval_request {pane_id, request_id, approval_type, description} and approval_resolved {pane_id, request_id}.
// - They are shown as plain text: ANSI sequences and control characters stripped, at most MAX_TEXT characters.
// - Only a click answers one, through the one write route the extension token has: POST /api/me/sessions/:id/api,
//   {kind:'ws', action:'approval_response', data:{pane_id, request_id, decision}}, decision yes (Allow once) or no
//   (Deny). Never yes_always, a reason or a choice. The token goes only to the origin that minted it.
import { allowedOrigin, type MySession, type PanesDeps } from './panes';

export const MAX_OPEN = 50;
export const MAX_TEXT = 2000;

export interface PendingApproval {
  pane_id: string;
  request_id: string;
  kind: string;
  text: string;
}

export type Decision = 'yes' | 'no';
export type AnswerResult = { ok: true } | { ok: false; message: string; gone?: true };

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
// CSI (ESC [ or the C1 CSI), OSC (ESC ] ... BEL or ST) and any other two-byte ESC sequence.
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u009b[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-_]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g;

/** The request text as plain text: ANSI sequences and control characters out, whitespace runs as one space. */
export function approvalText(s: string): string {
  return s.replace(ANSI, '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

const str = (v: unknown): v is string => typeof v === 'string';

export class ApprovalStore {
  private pending: PendingApproval[] = [];

  /** Applies one socket frame; true when the open list changed. Anything that is not a well-formed approval frame is ignored. */
  apply(frame: unknown): boolean {
    const f = frame as Record<string, unknown> | null;
    if (!f || typeof f !== 'object' || !str(f.pane_id) || !str(f.request_id) || !ID.test(f.pane_id) || !ID.test(f.request_id)) return false;
    if (f.type === 'approval_resolved') {
      const before = this.pending.length;
      this.pending = this.pending.filter((a) => a.request_id !== f.request_id);
      return this.pending.length !== before;
    }
    if (f.type !== 'approval_request' || !str(f.description) || (f.approval_type !== undefined && !str(f.approval_type))) return false;
    if (this.pending.some((a) => a.request_id === f.request_id)) return false;
    this.pending.push({ pane_id: f.pane_id, request_id: f.request_id, kind: str(f.approval_type) ? approvalText(f.approval_type).slice(0, 40) : '', text: approvalText(f.description) });
    if (this.pending.length > MAX_OPEN) this.pending = this.pending.slice(-MAX_OPEN);
    return true;
  }

  open(): PendingApproval[] {
    return this.pending.slice();
  }

  drop(requestID: string): void {
    this.pending = this.pending.filter((a) => a.request_id !== requestID);
  }
}

export async function answerApproval(d: PanesDeps, s: MySession, a: PendingApproval, decision: Decision): Promise<AnswerResult> {
  if (decision !== 'yes' && decision !== 'no') return { ok: false, message: 'Only Allow once or Deny can be sent from here.' };
  if (!ID.test(a.pane_id) || !ID.test(a.request_id)) return { ok: false, message: 'This request cannot be answered.' };
  const t = await d.getUserToken();
  if (!t) return { ok: false, message: 'Sign in to answer.' };
  const origin = allowedOrigin(t.origin);
  if (!origin) return { ok: false, message: 'The sign-in is for an address this extension does not call. Sign in again.' };
  let res: Response;
  try {
    res = await d.fetch(`${origin}/api/me/sessions/${encodeURIComponent(s.share_id)}/api`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'ws', action: 'approval_response', data: { pane_id: a.pane_id, request_id: a.request_id, decision } }),
    });
  } catch {
    return { ok: false, message: 'rysh.ai could not be reached.' };
  }
  if (res.ok) return { ok: true };
  if (res.status === 409) return { ok: false, gone: true, message: 'This request was already answered.' };
  if (res.status === 403) return { ok: false, message: 'rysh.ai does not let this sign-in answer approvals.' };
  if (res.status === 401) return { ok: false, message: 'Sign in again to answer.' };
  return { ok: false, message: `The answer was not sent (${res.status}).` };
}
