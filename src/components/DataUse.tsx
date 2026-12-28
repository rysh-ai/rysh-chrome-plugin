import React, { useEffect } from 'react';
import { useStore } from '../store';
import { agree, agreed, DATA_USE_KEY, NEEDS_YES } from '../services/data-use';

/** True when the user has not said yes yet; then the screen below opens, and the caller does nothing. */
export function needsYes(): boolean {
  const s = useStore.getState();
  if (s.dataAgreed) return false;
  s.setDataUseOpen(true);
  return true;
}

/** What the extension sends, told once before the first message, and the user's yes to it. */
export default function DataUse() {
  const open = useStore((s) => s.dataUseOpen);
  useEffect(() => {
    // the yes can also be given, or taken back by signing out, in the panel of another window
    const load = async () => {
      const yes = await agreed();
      useStore.setState({ dataAgreed: yes, dataUseOpen: !yes });
    };
    const changed = (c: Record<string, unknown>) => { if (DATA_USE_KEY in c) void load(); };
    void load();
    chrome.storage.local.onChanged.addListener(changed);
    return () => chrome.storage.local.onChanged.removeListener(changed);
  }, []);
  if (!open) return null;

  const yes = async () => {
    await agree();
    if (await agreed()) useStore.setState({ dataAgreed: true, dataUseOpen: false, errorMessage: null });
  };
  const no = () => useStore.setState({ dataUseOpen: false, errorMessage: NEEDS_YES });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" role="dialog" aria-modal="true" aria-labelledby="data-use-title">
      <div className="bg-[#1a1a24] border-2 border-[#4f46e5] rounded-[12px] px-5 py-4 max-w-[340px] w-[92%] max-h-[92%] overflow-auto shadow-xl mx-2 text-text text-[12.5px] leading-relaxed">
        <h2 id="data-use-title" className="mb-2 text-[14px] font-semibold">What rysh sends</h2>
        <p className="mb-2">
          Each message you send in AI mode goes to rysh with the address and title of the tab you are on. On a site you allow, the text of the page goes too, also what is in its forms, and the assistant reads more pages there while it works on your task. A picture of the tab goes only when you attach one. We send it to our server and to our AI provider to answer you. If you share your pane, the people in it see the answers.
        </p>
        <p className="mb-3">
          You allow sites one by one, and can remove them in Settings.{' '}
          <a href="https://rysh.ai/privacy" target="_blank" rel="noopener noreferrer" className="underline">Privacy Policy</a>
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={no} className="px-3 py-1.5 bg-[#222232] hover:bg-[#2e2e42] border border-border rounded-lg text-[12px] font-semibold">Not now</button>
          <button type="button" onClick={() => { void yes(); }} className="px-3 py-1.5 bg-[#4f46e5] hover:bg-[#4338ca] text-white rounded-lg text-[12px] font-semibold">Agree and continue</button>
        </div>
      </div>
    </div>
  );
}
