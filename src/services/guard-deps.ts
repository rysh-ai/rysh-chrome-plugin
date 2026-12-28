// guard-deps.ts: Chrome and the side panel for action-guard.ts.
import { useStore } from '../store';
import { ActionGuard, sitePattern } from './action-guard';

export const actionGuard = new ActionGuard({
  // The store manifest carries these rights only from the version on that has browser actions (STORE-ACTIONS A5).
  ready: () => {
    const m = chrome.runtime.getManifest() as chrome.runtime.ManifestV3 & { optional_host_permissions?: string[] };
    return !!m.permissions?.includes('scripting') && !!m.optional_host_permissions?.includes('https://*/*');
  },
  allowed: (site) => chrome.permissions.contains({ origins: [sitePattern(site)] }),
  ask: (q, signal) => new Promise((resolve) => {
    const { setStepQuestion } = useStore.getState();
    const answer = (yes: boolean) => { setStepQuestion(null); resolve(yes); };
    signal.addEventListener('abort', () => answer(false), { once: true });
    setStepQuestion({ q, answer });
  }),
  now: () => Date.now(),
});
