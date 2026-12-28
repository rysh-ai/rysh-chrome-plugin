// action-guard.ts: what the assistant may do in a page in the Web Store build (STORE-ACTIONS A1, A2, A4).
//
// - Only the actions in ACTIONS, only on https sites the user allowed one by one. Chrome's own site permission is the list.
// - The extension itself asks before a step that can send, buy or delete: it sees the real element, the server and the page
//   do not decide. Without a Yes in time nothing happens.
// - Every step is tied to the document it was checked in (documentIds), and runs in the isolated world, so neither a
//   redirect nor a script of the page can swap the target. The click goes to the very element the user was asked about.
import { injectSelectorResolver } from './selector-resolver';
import { BrowserActionExecutor, type BrowserActionRequest, type BrowserActionResult, type Pin } from './browser-executor';

/** The server gives up on an action 60 s after sending it (rysh-shared tools/browser_action.go); an answer must come well before. */
export const ANSWER_MS = 40_000;

const ACTIONS = ['navigate', 'back', 'forward', 'click', 'type', 'select', 'check', 'scroll', 'wait', 'press_key', 'get_text', 'get_elements', 'get_value'];
const QUIET_KEYS = ['Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'];

export type Question =
  | { kind: 'site'; site: string }
  /** label = words of the page, plain and short; sendsTo = the other site a form goes to. */
  | { kind: 'step'; site: string; what: 'click' | 'key'; label: string; sendsTo?: string };

export interface GuardDeps {
  /** This build has the rights for browser actions in its manifest. */
  ready(): boolean;
  /** Chrome says the extension may work on this site now. */
  allowed(site: string): Promise<boolean>;
  /** Show the question; the signal takes it away again when the time is up. */
  ask(q: Question, signal: AbortSignal): Promise<boolean>;
  now(): number;
}

class Refused extends Error {}
const LOST = 'The task was stopped, nothing was done';

/** The host name of an https address, null for everything else. */
export function siteOf(url: string | undefined): string | null {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'https:' && u.hostname ? u.hostname : null;
  } catch {
    return null;
  }
}

/** Chrome's permission pattern for a site. */
export const sitePattern = (site: string) => `https://${site}/*`;

/** Words of a page for the question: one line, no control or direction characters, at most 120. */
export function plain(text: string): string {
  const t = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();
  return t.length > 120 ? t.slice(0, 119) + '…' : t;
}

type Seen = { error: string } | { kind: 'field' } | { kind: 'link'; href: string } | { kind: 'ask'; token: string; label: string; action: string | null };

export class ActionGuard {
  private waiting = false;
  private lost = new AbortController();
  private held: string | null = 'The user has not asked for anything yet';

  constructor(private deps: GuardDeps) {}

  /** No action from now on (Stop, connection lost, a task of a share partner): an open question closes as No. */
  hold(why: string): void {
    this.held = why;
    this.lost.abort();
    this.lost = new AbortController();
  }

  /** The user wrote a message: its task may use the browser. */
  release(): void {
    this.held = null;
  }

  async execute(req: BrowserActionRequest): Promise<BrowserActionResult> {
    const deadline = this.deps.now() + ANSWER_MS;
    const lost = this.lost.signal;
    try {
      if (!this.deps.ready()) throw new Refused('browser actions are not in the Web Store build');
      if (!ACTIONS.includes(req.action)) throw new Refused(`This version of the extension does not do: ${req.action}`);
      if (this.held) throw new Refused(this.held);
      if (this.waiting) throw new Refused('Another step waits for an answer of the user');
      return { request_id: req.request_id, success: true, result: await this.step(req, deadline, lost) };
    } catch (err) {
      return { request_id: req.request_id, success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async step({ request_id, action, params: p }: BrowserActionRequest, deadline: number, lost: AbortSignal): Promise<unknown> {
    const tab = await new BrowserActionExecutor().getActiveTab();
    if (action === 'navigate') return this.open(tab, String(p.url ?? ''), deadline, lost);

    const site = siteOf(tab.url);
    if (!site) throw new Refused('The assistant works only on https pages');
    await this.needSite(site, deadline, lost);
    const pin = await this.pin(tab, site);
    const inPage = async <A extends unknown[], R>(func: (...a: A) => R, ...args: A): Promise<Awaited<R>> =>
      (await chrome.scripting.executeScript({ ...pin.place, func, args }))[0]?.result as Awaited<R>;
    const run = async (params = p) => {
      const r = await new BrowserActionExecutor(pin).run({ request_id, action, params });
      if (!r.success) throw new Refused(r.error ?? 'failed');
      return r.result;
    };
    const confirm = async (q: Question) => {
      await this.ask(q, deadline, lost);
      if (!(await this.deps.allowed(site))) throw new Refused(`The user does not allow ${site} any more`);
      if (lost.aborted) throw new Refused(LOST);
    };

    switch (action) {
      case 'click': {
        await injectSelectorResolver(tab.id!, pin.place);
        const seen = await inPage(look, String(p.selector ?? ''), p.text ?? null, p.index ?? 0);
        if (!seen) throw new Refused('The page did not answer');
        if ('error' in seen) throw new Refused(seen.error);
        if (seen.kind === 'link') return this.open(tab, seen.href, deadline, lost);
        if (seen.kind === 'field') return run();
        const to = seen.action === null ? null : new URL(seen.action, tab.url).host;
        await confirm({ kind: 'step', site, what: 'click', label: plain(seen.label) || 'a button without a name', ...(to !== null && to !== new URL(tab.url!).host ? { sendsTo: plain(to || seen.action!) } : {}) });
        const done = await inPage(press, seen.token);
        if (!done) throw new Refused('The page did not answer');
        if ('error' in done) throw new Refused(done.error);
        return done;
      }
      case 'press_key': {
        const mods = Array.isArray(p.modifiers) ? p.modifiers.map(String) : [];
        if (!QUIET_KEYS.includes(p.key) || mods.some((m) => m !== 'shift')) {
          await confirm({ kind: 'step', site, what: 'key', label: plain([...mods, p.key === ' ' ? 'Space' : String(p.key ?? '')].join(' + ')) });
        }
        return run();
      }
      case 'type':
      case 'get_value': {
        await injectSelectorResolver(tab.id!, pin.place);
        const field = await inPage(readField, String(p.selector ?? ''));
        if (!field) throw new Refused('The page did not answer');
        if ('error' in field) throw new Refused(field.error);
        return action === 'type' ? run() : field;
      }
      case 'get_elements':
        return run({ ...p, attributes: (Array.isArray(p.attributes) ? p.attributes : []).filter((a: unknown) => String(a).toLowerCase() !== 'value') });
      default:
        return run();
    }
  }

  /** Opens an https address in the tab; asks first when its site is not allowed yet. */
  private async open(tab: chrome.tabs.Tab, url: string, deadline: number, lost: AbortSignal): Promise<unknown> {
    const site = siteOf(url);
    if (!site) throw new Refused('The assistant opens only https addresses');
    await this.needSite(site, deadline, lost);
    const r = await new BrowserActionExecutor({ tab, place: { target: { tabId: tab.id! }, world: 'ISOLATED' } }).run({ request_id: '', action: 'navigate', params: { url } });
    if (!r.success) throw new Refused(r.error ?? 'failed');
    return r.result;
  }

  private async needSite(site: string, deadline: number, lost: AbortSignal): Promise<void> {
    if (await this.deps.allowed(site)) return;
    await this.ask({ kind: 'site', site }, deadline, lost);
    if (!(await this.deps.allowed(site))) throw new Refused(`The user does not allow ${site}`);
    if (lost.aborted) throw new Refused(LOST);
  }

  /** Ties the step to the document that is in the tab now, if it is still a page of the checked site. */
  private async pin(tab: chrome.tabs.Tab, site: string): Promise<Pin> {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id! }, world: 'ISOLATED', func: () => location.href });
    if (!r?.documentId || siteOf(r.result) !== site) throw new Refused('The page changed, look again');
    return { tab, place: { target: { tabId: tab.id!, documentIds: [r.documentId] }, world: 'ISOLATED' } };
  }

  private async ask(q: Question, deadline: number, lost: AbortSignal): Promise<void> {
    const late = 'No answer in time, nothing was done';
    const left = deadline - this.deps.now();
    if (left <= 0) throw new Refused(late);
    const gone = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.waiting = true;
    try {
      const yes = await Promise.race([
        this.deps.ask(q, gone.signal),
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), left); }),
        new Promise<false>((resolve) => lost.addEventListener('abort', () => resolve(false), { once: true })),
      ]);
      // The clock decides, not the timer: a sleeping computer or a busy panel fires timers late.
      if (yes === null || this.deps.now() >= deadline) throw new Refused(late);
      if (lost.aborted) throw new Refused(LOST);
      if (!yes) throw new Refused(q.kind === 'site' ? `The user does not allow ${q.site}` : 'The user said no, nothing was done');
    } finally {
      clearTimeout(timer);
      this.waiting = false;
      gone.abort();
    }
  }
}

// ── Sent into the page (isolated world): each function must stand alone ─────────────────────────────────────────────────

/** Finds the element of a click and says what a click on it is; keeps the element for press(). */
function look(selector: string, text: string | null, index: number): Seen {
  const el = (window as any).__rysh_resolve_selector?.(selector, text ?? undefined, index) as HTMLElement | null | undefined;
  if (!el) return { error: `Element not found: ${selector}` };
  const button = el.closest('button,summary,label,[role=button],input[type=submit],input[type=image],input[type=button],input[type=reset],input[type=file]') as HTMLElement | null;
  if (!button) {
    if (el.matches('input,textarea,select') && !el.closest('a')) return { kind: 'field' };
    const a = el.closest('a') as HTMLElement | null;
    const href = a?.getAttribute('href')?.trim() ?? '';
    if (a && href && !href.startsWith('#') && !a.hasAttribute('role') && !a.hasAttribute('onclick') && !a.hasAttribute('download') && !a.hasAttribute('ping')) {
      try {
        const u = new URL(href, location.href);
        if (u.protocol === 'https:') return { kind: 'link', href: u.href };
      } catch { /* no address: ask */ }
    }
  }
  const target = button ?? el;
  const label = () => target.innerText?.trim() || target.getAttribute('value') || target.getAttribute('aria-label') || target.getAttribute('title') || target.getAttribute('alt') || '';
  const action = () => target.getAttribute('formaction') ?? (target as HTMLButtonElement).form?.getAttribute('action') ?? null;
  const state = () => JSON.stringify([label(), action()]);
  const token = crypto.randomUUID();
  (window as any).__rysh_asked = { token, el, state, was: state(), label: label() };
  return { kind: 'ask', token, label: label().slice(0, 1000), action: action() };
}

/** Clicks the element look() kept, if it is still there with the same words and form address. */
function press(token: string): { error: string } | { tag: string; text: string; clicked: true } {
  const asked = (window as any).__rysh_asked;
  delete (window as any).__rysh_asked;
  if (!asked || asked.token !== token || !asked.el.isConnected || asked.state() !== asked.was) return { error: 'The button changed after the question, nothing was clicked' };
  asked.el.scrollIntoView({ block: 'center', behavior: 'instant' });
  asked.el.click();
  return { tag: asked.el.tagName.toLowerCase(), text: String(asked.label).slice(0, 200), clicked: true };
}

/** The value of a field; refuses fields for passwords, cards and one-time codes. */
function readField(selector: string): { error: string } | { value: string; type: string; tag: string } {
  const el = (window as any).__rysh_resolve_selector?.(selector) as HTMLInputElement | null | undefined;
  if (!el) return { error: `Element not found: ${selector}` };
  const auto = (el.getAttribute('autocomplete') ?? '').toLowerCase();
  const names = ['name', 'id', 'aria-label', 'placeholder'].map((n) => el.getAttribute(n) ?? '').join(' ');
  if (el.type === 'password' || /(^|\s)(cc-|current-password|new-password|one-time-code)/.test(auto) ||
      /passw|passcode|card.?(num|no\b)|\bcv[vc]2?\b|security.?code|one.?time.?code|\botp\b/i.test(names)) {
    return { error: 'The assistant does not use password, card or one-time-code fields' };
  }
  return { value: el.isContentEditable ? el.innerText : el.value, type: el.type, tag: el.tagName.toLowerCase() };
}
