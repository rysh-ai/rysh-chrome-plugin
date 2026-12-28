// guard-deps.ts: Chrome and the side panel for action-guard.ts.
import { useStore } from '../store';
import { ActionGuard, sitePattern } from './action-guard';

/** The rights the user gives with a site. scripting is optional too, so that an update asks nobody for more. */
export const siteRights = (site: string): chrome.permissions.Permissions => ({ permissions: ['scripting'], origins: [sitePattern(site)] });

/** The sites the user allowed, as Chrome has them. */
export const allowedSites = async (): Promise<string[]> => (await chrome.permissions.getAll()).origins ?? [];
export const removeSite = (origin: string): Promise<boolean> => chrome.permissions.remove({ origins: [origin] });

/** This build has browser actions with allowed sites: the store manifest from STORE-ACTIONS A5 on. */
export function actionsReady(): boolean {
  const m = chrome.runtime.getManifest() as { optional_permissions?: string[]; optional_host_permissions?: string[] };
  return !!m.optional_permissions?.includes('scripting') && !!m.optional_host_permissions?.includes('https://*/*');
}

export const actionGuard = new ActionGuard({
  ready: actionsReady,
  allowed: (site) => chrome.permissions.contains(siteRights(site)),
  ask: (q, signal) => new Promise((resolve) => {
    const { setStepQuestion } = useStore.getState();
    const mine = { q, answer: (yes: boolean) => {
      if (useStore.getState().stepQuestion === mine) setStepQuestion(null); // a late answer leaves a newer question alone
      resolve(yes);
    } };
    signal.addEventListener('abort', () => mine.answer(false), { once: true });
    setStepQuestion(mine);
  }),
  now: () => Date.now(),
});
