// CHROME b approvals (root out/web-chrome-b-design.md section 2 + amendment A1). RED stub: nothing is kept and
// nothing is answered yet.
import type { MySession, PanesDeps } from './panes';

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

export function approvalText(s: string): string {
  return s;
}

export class ApprovalStore {
  apply(_frame: unknown): boolean {
    return false;
  }
  open(): PendingApproval[] {
    return [];
  }
}

export async function answerApproval(_d: PanesDeps, _s: MySession, _a: PendingApproval, _decision: Decision): Promise<AnswerResult> {
  return { ok: false, message: 'not implemented' };
}
