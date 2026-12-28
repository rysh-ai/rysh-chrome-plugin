import React from 'react';
import { useStore } from '../store';
import { siteRights } from '../services/guard-deps';

/** The question before the assistant works on a new site or takes a step that can send, buy or delete (action-guard.ts). */
export default function StepQuestion() {
  const open = useStore((s) => s.stepQuestion);
  if (!open) return null;
  const { q, answer } = open;

  // Chrome shows its own question for a site; it must be asked straight from this click.
  const yes = () => {
    if (q.kind === 'step') return answer(true);
    chrome.permissions.request(siteRights(q.site)).then(answer, () => answer(false));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" role="alertdialog" aria-label="The assistant asks">
      <div className="bg-[#1a1a24] border-2 border-[#4f46e5] rounded-[12px] px-5 py-4 max-w-[340px] w-[92%] shadow-xl mx-2 text-text text-[12.5px] leading-relaxed">
        {q.kind === 'site' ? (
          <>
            <p className="mb-2">May the assistant read and use pages on <b className="break-words">{q.site}</b>?</p>
            <p className="mb-3 text-muted text-[11.5px]">The text of these pages is sent to rysh. It asks again before it presses a button. You can remove the site in Settings.</p>
          </>
        ) : (
          <>
            <p className="mb-2">{q.what === 'click' ? 'May the assistant press this on' : 'May the assistant press this key on'} <b className="break-words">{q.site}</b>?</p>
            <p className="mb-2 px-2 py-1.5 bg-[#111] border border-border rounded break-words" dir="ltr">{q.label}</p>
            {q.sendsTo && <p className="mb-2 text-yellow-400">The form is sent to another site: <b className="break-words">{q.sendsTo}</b></p>}
            <p className="mb-3 text-muted text-[11.5px]">The words in the box come from the page. It may send, buy or delete something.</p>
          </>
        )}
        <div className="flex gap-2">
          <button type="button" onClick={() => answer(false)} className="px-3 py-1.5 bg-[#222232] hover:bg-[#2e2e42] border border-border rounded-lg text-[12px] font-semibold">No</button>
          <button type="button" onClick={yes} className="px-3 py-1.5 bg-[#4f46e5] hover:bg-[#4338ca] text-white rounded-lg text-[12px] font-semibold">{q.kind === 'site' ? 'Allow this site' : 'Yes, press it'}</button>
        </div>
      </div>
    </div>
  );
}
