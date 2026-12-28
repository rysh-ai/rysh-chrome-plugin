import React, { useRef } from 'react';
import { useStore } from '../store';
import type { Question } from '../services/action-guard';
import { siteRights } from '../services/guard-deps';

/** A click meant for something else must not answer a question that just appeared. */
const QUIET_MS = 500;

const ASKS = { click: 'press this on', key: 'press this key on', tick: 'tick this on', untick: 'untick this on', choose: 'choose this on' };

/** Words of the page or an address of the assistant, set apart from ours. */
const Box = ({ children }: { children: string }) => (
  <p className="mb-2 px-2 py-1.5 bg-[#111] border border-border rounded break-words" dir="ltr">{children}</p>
);

function Words({ q }: { q: Question }) {
  const site = <b className="break-words">{q.site}</b>;
  if (q.kind === 'site') {
    return (
      <>
        <p className="mb-2">May the assistant read and use pages on {site}?</p>
        {q.address && <><p className="mb-1">It wants to open:</p><Box>{q.address}</Box></>}
        <p className="mb-3 text-muted text-[11.5px]">The text of these pages, also what is in their forms, is sent to rysh and to our AI provider, with your messages while you are on this site and while the assistant works here. What the assistant knows from this chat can be typed into them. It asks again before it presses a button. You can remove the site in Settings.</p>
      </>
    );
  }
  if (q.kind === 'open') {
    return (
      <>
        <p className="mb-2">May the assistant open this address on {site}?</p>
        <Box>{q.address}</Box>
        <p className="mb-3 text-muted text-[11.5px]">The assistant wrote this address. It can carry words from this chat or another page.</p>
      </>
    );
  }
  return (
    <>
      <p className="mb-2">May the assistant {ASKS[q.what]} {site}?</p>
      <Box>{q.label}</Box>
      {q.on && <><p className="mb-1">In:</p><Box>{q.on}</Box></>}
      {q.sendsTo && <p className="mb-2 text-yellow-400">The form is sent to another site: <b className="break-words">{q.sendsTo}</b></p>}
      <p className="mb-3 text-muted text-[11.5px]">{q.what === 'key' ? 'The name of the field comes' : 'The words in the box come'} from the page. It may send, buy or delete something.</p>
    </>
  );
}

/** The question before the assistant works on a new site or takes a step that can send, buy or delete (action-guard.ts). */
export default function StepQuestion() {
  const open = useStore((s) => s.stepQuestion);
  const shown = useRef({ open, at: 0 });
  if (!open) return null;
  if (shown.current.open !== open) shown.current = { open, at: Date.now() };
  const { q, answer } = open;

  const press = (yes: boolean) => () => {
    if (Date.now() - shown.current.at < QUIET_MS) return;
    if (!yes || q.kind !== 'site') return answer(yes);
    // Chrome shows its own question for a site; it must be asked straight from this click.
    chrome.permissions.request(siteRights(q.site)).then(answer, () => answer(false));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" role="alertdialog" aria-label="The assistant asks">
      <div className="bg-[#1a1a24] border-2 border-[#4f46e5] rounded-[12px] px-5 py-4 max-w-[340px] w-[92%] shadow-xl mx-2 text-text text-[12.5px] leading-relaxed">
        <Words q={q} />
        <div className="flex gap-2">
          <button type="button" onClick={press(false)} className="px-3 py-1.5 bg-[#222232] hover:bg-[#2e2e42] border border-border rounded-lg text-[12px] font-semibold">No</button>
          <button type="button" onClick={press(true)} className="px-3 py-1.5 bg-[#4f46e5] hover:bg-[#4338ca] text-white rounded-lg text-[12px] font-semibold">{q.kind === 'site' ? 'Allow this site' : q.kind === 'open' ? 'Yes, open it' : 'Yes, do it'}</button>
        </div>
      </div>
    </div>
  );
}
