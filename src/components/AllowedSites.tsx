import React, { useEffect, useState } from 'react';
import { actionsReady, allowedSites, removeSite } from '../services/guard-deps';

/** Settings: the sites the assistant may work on, each with Remove. Chrome keeps the list. */
export default function AllowedSites() {
  const [sites, setSites] = useState<string[]>([]);
  useEffect(() => {
    if (!actionsReady()) return;
    const load = () => { void allowedSites().then(setSites); };
    load();
    // @types/chrome leaves out removeListener here
    const events = [chrome.permissions.onAdded, chrome.permissions.onRemoved] as unknown as chrome.events.Event<() => void>[];
    events.forEach((e) => e.addListener(load));
    return () => events.forEach((e) => e.removeListener(load));
  }, []);
  if (!actionsReady()) return null;

  return (
    <div className="mb-4">
      <div className="text-[11px] text-muted mb-1">Sites the assistant may use</div>
      {sites.length === 0 && <p className="text-[11px] text-muted">None. It asks when it needs one.</p>}
      <ul className="max-h-[140px] overflow-auto">
        {sites.map((s) => {
          const name = s.replace(/^https:\/\/(.*)\/\*$/, '$1');
          return (
            <li key={s} className="flex items-center gap-2 py-1 text-[12px] text-text">
              <span className="flex-1 break-all">{name}</span>
              <button type="button" aria-label={`Remove ${name}`} onClick={() => { void removeSite(s); }} className="px-2 py-0.5 rounded border border-border text-[11px] hover:bg-surface3">Remove</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
