import React from 'react';

interface Props {
  action: string | null;
  onStop: () => void;
}

/**
 * BrowserActionIndicator — shows when the AI is executing a browser action.
 * Displayed in the chat screen between the header and the output, until the task ends; Stop ends the task and
 * every further action until the user writes again.
 */
export default function BrowserActionIndicator({ action, onStop }: Props) {
  if (!action) return null;
  return (
    <div className="flex items-center gap-1.5 px-3 py-1.5 mx-2 mt-1 bg-blue-900/40 border border-blue-800/50 rounded text-xs text-blue-300 shrink-0" role="status">
      <span className="inline-block w-2 h-2 bg-blue-400 rounded-full animate-pulse" />
      <span className="font-medium">Working on this page:</span>
      <span className="text-blue-200 flex-1 truncate">{action}</span>
      <button type="button" onClick={onStop} className="px-2 py-0.5 rounded bg-blue-800 hover:bg-blue-700 text-white font-semibold">Stop</button>
    </div>
  );
}
