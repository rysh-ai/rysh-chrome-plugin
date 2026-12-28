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
  /** address = what the assistant wrote itself and wants to open there. */
  | { kind: 'site'; site: string; address?: string }
  | { kind: 'open'; site: string; address: string }
  /** label and on = words of the page, plain and short: what is pressed or chosen, and the field; sendsTo = the other site a form goes to. */
  | { kind: 'step'; site: string; what: 'click' | 'key' | 'tick' | 'untick' | 'choose'; label: string; on?: string; sendsTo?: string };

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

type Seen = { error: string } | { kind: 'field' } | { kind: 'link'; href: string } | { kind: 'ask'; token: string; label: string; action: string | null; checked: boolean; option: string | null };

/** The answer of a page function, or the reason why there is none. */
function sure<T extends object>(r: T | null | undefined): Exclude<T, { error: string }> {
  if (!r) throw new Refused('The page did not answer');
  if ('error' in r) throw new Refused(String(r.error));
  return r as Exclude<T, { error: string }>;
}

/** The other site a form goes to, for the question. */
function sendsTo(action: string | null, site: string): { sendsTo?: string } {
  if (action === null || siteOf(action) === site) return {};
  let host = '';
  try { host = new URL(action).host; } catch { /* shown as it is */ }
  return { sendsTo: plain(host || action) };
}

export class ActionGuard {
  private waiting = false;
  private lost = new AbortController();
  /** The tab of the running task: its first action chooses it (SG-2). */
  private tab: number | null = null;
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
    this.tab = null;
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
    this.tab ??= tab.id!;
    if (tab.id !== this.tab) throw new Refused('The user is in another tab now, this task stays in the tab where it started');
    if (action === 'navigate') return this.open(tab, String(p.url ?? ''), deadline, lost, true);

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
        const seen = sure(await inPage(look, 'click', String(p.selector ?? ''), p.text ?? null, p.index ?? 0));
        if (seen.kind === 'link') return this.open(tab, seen.href, deadline, lost);
        if (seen.kind === 'field') return run();
        await confirm({ kind: 'step', site, what: 'click', label: plain(seen.label) || 'a button without a name', ...sendsTo(seen.action, site) });
        return sure(await inPage(press, seen.token));
      }
      case 'check':
      case 'select': {
        await injectSelectorResolver(tab.id!, pin.place);
        const seen = sure(await inPage(look, action === 'check' ? 'check' : 'choose', String(p.selector ?? ''), null, 0, [p.value ?? null, p.text ?? null]));
        if (seen.kind !== 'ask' || (action === 'check' && seen.checked === (p.checked ?? false))) return run();
        const on = plain(seen.label) || 'a field without a name';
        await confirm(action === 'check'
          ? { kind: 'step', site, what: p.checked ? 'tick' : 'untick', label: on }
          : { kind: 'step', site, what: 'choose', label: plain(seen.option ?? String(p.text ?? p.value ?? '')) || 'the empty choice', on });
        sure(await inPage(keep, seen.token));
        return run();
      }
      case 'press_key': {
        const mods = Array.isArray(p.modifiers) ? p.modifiers.map(String) : [];
        if (QUIET_KEYS.includes(p.key) && mods.every((m) => m === 'shift')) return run();
        const key = String(p.key ?? '');
        const seen = sure(await inPage(look, 'key', '', null, 0));
        if (seen.kind !== 'ask') throw new Refused('The page did not answer');
        await confirm({ kind: 'step', site, what: 'key', label: plain([...mods, key === ' ' ? 'Space' : key].join(' + ')), on: plain(seen.label) || 'a field without a name', ...sendsTo(seen.action, site) });
        return sure(await inPage(sendKey, seen.token, key, mods));
      }
      case 'type':
      case 'get_value': {
        await injectSelectorResolver(tab.id!, pin.place);
        const field = sure(await inPage(readField, String(p.selector ?? '')));
        return action === 'type' ? run() : field;
      }
      case 'get_elements':
        return run({ ...p, attributes: (Array.isArray(p.attributes) ? p.attributes : []).filter((a: unknown) => String(a).toLowerCase() !== 'value') });
      default:
        return run();
    }
  }

  /** Opens an https address in the tab; asks first when its site is not allowed yet, or when the assistant wrote an
   *  address to another site that can carry words there. */
  private async open(tab: chrome.tabs.Tab, url: string, deadline: number, lost: AbortSignal, written = false): Promise<unknown> {
    const site = siteOf(url);
    if (!site) throw new Refused('The assistant opens only https addresses');
    const u = new URL(url);
    const carries = written && site !== siteOf(tab.url) && `${u.origin}/` !== u.href;
    if (!(await this.needSite(site, deadline, lost, carries ? plain(u.href) : undefined)) && carries) {
      await this.ask({ kind: 'open', site, address: plain(u.href) }, deadline, lost);
      if (!(await this.deps.allowed(site))) throw new Refused(`The user does not allow ${site} any more`);
      if (lost.aborted) throw new Refused(LOST);
    }
    const r = await new BrowserActionExecutor({ tab, place: { target: { tabId: tab.id! }, world: 'ISOLATED' } }).run({ request_id: '', action: 'navigate', params: { url } });
    if (!r.success) throw new Refused(r.error ?? 'failed');
    // Sent on to a site that is not allowed: its address and title stay here, they can hold a sign-in code.
    const end = siteOf(r.result?.url);
    if (end && (await this.deps.allowed(end))) return r.result;
    let host = 'a page that is not https';
    try { host = new URL(r.result?.url).hostname || host; } catch { /* no address */ }
    return { site: host };
  }

  /** Asks for the site when it is not allowed yet; true = asked now. */
  private async needSite(site: string, deadline: number, lost: AbortSignal, address?: string): Promise<boolean> {
    if (await this.deps.allowed(site)) return false;
    await this.ask({ kind: 'site', site, ...(address ? { address } : {}) }, deadline, lost);
    if (!(await this.deps.allowed(site))) throw new Refused(`The user does not allow ${site}`);
    if (lost.aborted) throw new Refused(LOST);
    return true;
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

/** Finds the element of a step, says whether it needs a question and with which words, and keeps it for press/keep/sendKey. */
function look(how: 'click' | 'check' | 'choose' | 'key', selector: string, text: string | null, index: number, want: [string | null, string | null] = [null, null]): Seen {
  const el = (how === 'key' ? document.activeElement ?? document.body : (window as any).__rysh_resolve_selector?.(selector, text ?? undefined, index)) as any;
  if (!el) return { error: `Element not found: ${selector}` };
  const button = how === 'click' ? el.closest('button,summary,label,[role=button],input[type=submit],input[type=image],input[type=button],input[type=reset],input[type=file]') : null;
  if (how === 'check' && el.type !== 'checkbox' && el.type !== 'radio') return { error: `Not a checkbox: ${selector}` };
  if (how === 'choose' && !el.matches('select')) return { error: `Not a drop-down: ${selector}` };
  if (how !== 'key' && !button) {
    if (el.matches('input,textarea,select') && !el.closest('a')) {
      // A checkbox or drop-down can act at once, unless a submit button of its form comes after it.
      const acts = el.type === 'checkbox' || el.type === 'radio' || el.matches('select');
      const waits = el.form?.querySelector('button:not([type]),button[type=submit],input[type=submit],input[type=image]');
      if (!acts || (waits && !el.closest('[role=switch],[onchange],[onclick]'))) return { kind: 'field' };
    }
    const a = el.closest('a');
    const href = a?.getAttribute('href')?.trim() ?? '';
    if (a && href && !href.startsWith('#') && !a.hasAttribute('role') && !a.hasAttribute('onclick') && !a.hasAttribute('download') && !a.hasAttribute('ping')) {
      try {
        const u = new URL(href, document.baseURI);
        if (u.protocol === 'https:') return { kind: 'link', href: u.href };
      } catch { /* no address: ask */ }
    }
  }
  const target = button ?? el;
  const isField = target.isContentEditable || (target.matches('input,textarea,select') && !target.matches('input[type=submit],input[type=image],input[type=button],input[type=reset]'));
  // The words of a field are its label, never what is in it.
  const label = (): string => (isField ? target.labels?.[0]?.innerText?.trim() : target === document.body ? 'the page' : target.innerText?.trim() || target.getAttribute('value'))
    || ['aria-label', 'placeholder', 'title', 'alt', 'name', 'id'].map((n) => target.getAttribute(n)).find(Boolean) || '';
  // Where the form goes, as the browser reads it: an empty address is the page itself, others count from the base address.
  const action = (): string | null => {
    const to = target.getAttribute('formaction') ?? target.form?.getAttribute('action') ?? null;
    if (to === null) return null;
    try { return to.trim() ? new URL(to, document.baseURI).href : location.href; } catch { return to; }
  };
  const state = () => JSON.stringify([label(), action(), how === 'key' && isField ? (target.isContentEditable ? target.innerText : target.value) : null]);
  const token = crypto.randomUUID();
  (window as any).__rysh_asked = { token, el, state, was: state(), label: label() };
  const option = how === 'choose' ? Array.from(el.options as HTMLOptionElement[]).find((o) => (want[0] || want[1] === null ? o.value === want[0] : (o.textContent ?? '').trim() === want[1])) : null;
  return { kind: 'ask', token, label: label().slice(0, 1000), action: action(), checked: !!el.checked, option: option?.textContent?.trim() ?? null };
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

/** Makes the next step in this document use the element look() kept, whatever its selector finds by then. */
function keep(token: string): { error: string } | { kept: true } {
  const w = window as any;
  const asked = w.__rysh_asked;
  delete w.__rysh_asked;
  if (!asked || asked.token !== token || !asked.el.isConnected || asked.state() !== asked.was) return { error: 'The field changed after the question, nothing was done' };
  const find = w.__rysh_resolve_selector;
  w.__rysh_resolve_selector = () => { w.__rysh_resolve_selector = find; return asked.el; };
  return { kept: true };
}

/** Sends a key to the element look() kept, if it still has the focus, the same words and the same content. */
function sendKey(token: string, key: string, mods: string[]): { error: string } | { key: string; modifiers: string[]; sent: true } {
  const asked = (window as any).__rysh_asked;
  delete (window as any).__rysh_asked;
  if (!asked || asked.token !== token || (document.activeElement ?? document.body) !== asked.el || asked.state() !== asked.was) return { error: 'The field in focus changed after the question, no key was sent' };
  const has = (m: string) => mods.includes(m);
  const opts = { key, bubbles: true, cancelable: true, ctrlKey: has('ctrl'), shiftKey: has('shift'), altKey: has('alt'), metaKey: has('meta') };
  for (const type of ['keydown', 'keypress', 'keyup']) asked.el.dispatchEvent(new KeyboardEvent(type, opts));
  return { key, modifiers: mods, sent: true };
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
