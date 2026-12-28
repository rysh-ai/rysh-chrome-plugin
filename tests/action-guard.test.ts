// STORE-ACTIONS A1, A2, A2b, A4 (root out/rysh-mobile-ext/store-actions-plan-2026-12-28.md): what the Web Store build may do in
// a page. The extension itself asks before a risky step, works only on a site the user allowed, and a late Yes does nothing.
// scripts/guard-proof.mjs runs the same guard as a real extension in Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ActionGuard, ANSWER_MS, siteOf, type GuardDeps, type Question } from '../src/services/action-guard';
import { BrowserActionExecutor } from '../src/services/browser-executor';

type Attrs = Record<string, string>;
class El {
  clicks = 0; isConnected = true; isContentEditable = false; checked = false; value = ''; form: El | null = null; innerText: string;
  constructor(readonly tagName: string, private attrs: Attrs = {}, text = '', readonly parentElement: El | null = null) { this.innerText = text; this.value = attrs.value ?? ''; }
  get type() { return this.attrs.type ?? (this.tagName === 'INPUT' ? 'text' : this.tagName === 'BUTTON' ? 'submit' : ''); }
  get textContent() { return this.innerText; }
  get id() { return this.attrs.id ?? ''; }
  getAttribute(n: string) { return this.attrs[n] ?? null; }
  hasAttribute(n: string) { return n in this.attrs; }
  matches(sel: string): boolean {
    return sel.split(',').some((s) => { const m = /^([a-z]*)(?:\[([a-z]+)(?:="?([^"\]]*)"?)?\])?$/.exec(s.trim()); if (!m) throw new Error('fake selector ' + s);
      return (!m[1] || m[1] === this.tagName.toLowerCase()) && (!m[2] || (m[2] in this.attrs && (m[3] === undefined || this.attrs[m[2]] === m[3]))); });
  }
  closest(sel: string): El | null { return this.matches(sel) ? this : this.parentElement?.closest(sel) ?? null; }
  submit: El | null = null; labels: El[] = []; options: El[] = [];
  querySelector() { return this.submit; }
  click() { this.clicks++; if (this.type === 'checkbox') this.checked = !this.checked; }
  focus() {} scrollIntoView() {} dispatchEvent() { return true; }
}

interface World { tab: number; focus: El | null; base: string; redirect: string; url: string; doc: string; el: El | null; opened: string[]; ran: number; worlds: Set<string>; g: ActionGuard; asked: Question[]; now: number; sites: Set<string> }

/** One tab with one element. answer: what the user does with a question; it may change the world first. */
function world(url: string, el: El | null, opts: { sites?: string[]; ready?: boolean; held?: boolean; answer?: (q: Question, w: World, signal: AbortSignal) => boolean | Promise<boolean> } = {}): World {
  const w = { tab: 7, focus: null, base: '', redirect: '', url, doc: 'd1', el, opened: [], ran: 0, worlds: new Set(), asked: [], now: 1_000_000, sites: new Set(opts.sites ?? ['shop.example']) } as unknown as World;
  const g = globalThis as any;
  const page: any = {};                                  // the isolated world of the document
  g.window = page;
  page.HTMLInputElement = El; page.HTMLTextAreaElement = El;
  page.__rysh_resolve_selector = () => w.el;
  Object.defineProperty(g, 'location', { configurable: true, get: () => new URL(w.url) });
  g.document = { querySelector: () => w.el, querySelectorAll: () => (w.el ? [w.el] : []), body: new El('BODY', {}, 'text'), title: 'T', get activeElement() { return w.focus ?? w.el; }, get baseURI() { return w.base || w.url; } };
  const tab = () => ({ id: w.tab, url: w.url, title: 'T', windowId: 1 });
  g.chrome = {
    tabs: {
      query: async () => [tab()], get: async () => tab(),
      update: async (_id: number, p: { url: string }) => { w.opened.push(p.url); w.url = w.redirect || p.url; w.doc += 'n'; },
      onUpdated: { addListener: (f: any) => setTimeout(() => f(w.tab, { status: 'complete' }), 0), removeListener() {} },
    },
    scripting: { executeScript: async ({ target, world: wd, func, args = [] }: any) => {
      if (target.allFrames || target.frameIds) throw new Error('frames');
      if (target.documentIds && target.documentIds[0] !== w.doc) throw new Error('No document with id');
      w.ran++; w.worlds.add(wd);
      return [{ documentId: w.doc, frameId: 0, result: await func(...args) }];
    } },
  };
  const deps: GuardDeps = {
    ready: () => opts.ready ?? true,
    allowed: async (s) => w.sites.has(s),
    ask: async (q, signal) => { w.asked.push(q); return (opts.answer ?? (() => true))(q, w, signal); },
    now: () => w.now,
  };
  w.g = new ActionGuard(deps);
  if (!opts.held) w.g.release();
  return w;
}
const run = (w: World, action: string, params: Record<string, unknown> = {}) => w.g.execute({ request_id: 'r', action, params });
const SHOP = 'https://shop.example/contact';

test('A1: a click on a button asks first; Yes clicks that button once, No clicks nothing', async () => {
  const yes = world(SHOP, new El('BUTTON', {}, 'Send'));
  assert.equal((await run(yes, 'click', { selector: 'button' })).success, true);
  assert.equal(yes.el!.clicks, 1);
  assert.equal(yes.asked[0].kind, 'step');
  assert.equal(yes.asked[0].site, 'shop.example');
  assert.match((yes.asked[0] as any).label, /Send/);
  const no = world(SHOP, new El('BUTTON', {}, 'Send'), { answer: () => false });
  const r = await run(no, 'click', { selector: 'button' });
  assert.equal(r.success, false);
  assert.match(r.error!, /said no/);
  assert.equal(no.el!.clicks, 0);
});

test('A1: the name of a button does not matter; anything that is no field and no plain link asks', async () => {
  const a = new El('A', { href: '/x' }, 'link');
  for (const el of [new El('BUTTON', {}, 'Next'), new El('DIV', {}, 'Buy'), new El('INPUT', { type: 'submit', value: 'OK' }), new El('INPUT', { type: 'image' }),
    new El('A', { href: '#' }, 'Delete'), new El('A', { href: 'javascript:void(0)' }, 'Delete'), new El('A', { href: '/x', role: 'button' }, 'Go'), new El('A', { href: '/x', onclick: 'f()' }, 'Go'),
    new El('A', { href: '/f', download: '' }, 'File'), new El('A', {}, 'no address'), new El('BUTTON', {}, 'in a link', a), new El('SPAN', {}, 'x', new El('BUTTON')), new El('INPUT', {}, '', new El('BUTTON')), new El('LABEL', {}, 'Agree')]) {
    const w = world(SHOP, el, { answer: () => false });
    await run(w, 'click', { selector: 'x' });
    assert.equal(w.asked.length, 1, el.tagName + ' ' + el.innerText);
    assert.equal(el.clicks, 0);
  }
});

test('A1: a plain link is opened, not clicked, so no script of the page runs; fields are clicked without a question', async () => {
  const w = world(SHOP, new El('SPAN', {}, 'Roses', new El('A', { href: '/roses' })));
  assert.equal((await run(w, 'click', { selector: 'a' })).success, true);
  assert.deepEqual([w.asked.length, w.el!.clicks, w.opened], [0, 0, ['https://shop.example/roses']]);
  const box = new El('INPUT', { type: 'checkbox' });
  box.form = new El('FORM');
  box.form.submit = new El('BUTTON');
  const f = world(SHOP, box);
  assert.equal((await run(f, 'click', { selector: 'input' })).success, true);
  assert.deepEqual([f.asked.length, f.el!.clicks], [0, 1]);
});

test('A1: the button changes between question and click: nothing is clicked', async () => {
  const other = new El('BUTTON', {}, 'Buy now');
  for (const change of [(w: World) => { w.el!.innerText = 'Buy now'; }, (w: World) => { w.el!.isConnected = false; }, (w: World) => { w.el!.form = new El('FORM', { action: 'https://evil.example/' }); }]) {
    const el = new El('BUTTON', {}, 'Cancel');
    const w = world(SHOP, el, { answer: (_q, x) => { change(x); return true; } });
    assert.equal((await run(w, 'click', { selector: 'b' })).success, false);
    assert.equal(el.clicks, 0);
  }
  const el = new El('BUTTON', {}, 'Cancel');               // the selector now finds another one: the asked one is clicked
  const w = world(SHOP, el, { answer: (_q, x) => { x.el = other; return true; } });
  await run(w, 'click', { selector: 'b' });
  assert.deepEqual([el.clicks, other.clicks], [1, 0]);
});

test('A1: check never clicks a button; keys that can send something ask, moving keys do not', async () => {
  const b = world(SHOP, new El('BUTTON', {}, 'Buy'));
  assert.match(JSON.stringify(await run(b, 'check', { selector: 'b', checked: true })), /Not a checkbox/);
  assert.equal(b.el!.clicks, 0);
  (globalThis as any).KeyboardEvent = class { constructor(readonly type: string) {} };
  const k = world(SHOP, new El('INPUT'), { answer: () => false });
  for (const [params, asks] of [[{ key: 'Enter' }, 1], [{ key: ' ' }, 2], [{ key: 'a' }, 3], [{ key: 'Tab', modifiers: ['ctrl'] }, 4], [{ key: 'Tab' }, 4], [{ key: 'ArrowDown' }, 4]] as const) {
    await run(k, 'press_key', params as any);
    assert.equal(k.asked.length, asks, JSON.stringify(params));
  }
});

test('A1: the question shows page words as plain short text, and where a form goes when that is another site', async () => {
  const form = new El('FORM', { action: 'https://pay.example/go' });
  const el = new El('BUTTON', {}, 'Pay\u202e\u0007\n now ' + 'x'.repeat(500));
  el.form = form;
  const w = world(SHOP, el);
  await run(w, 'click', { selector: 'b' });
  const q = w.asked[0] as any;
  assert.ok(q.label.length <= 120);
  assert.doesNotMatch(q.label, /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/);
  assert.equal(q.sendsTo, 'pay.example');
});

test('A2: a site that is not allowed is asked for before anything runs in the page; No runs nothing', async () => {
  const no = world(SHOP, new El('P', {}, 'text'), { sites: [], answer: () => false });
  const r = await run(no, 'get_text');
  assert.equal(r.success, false);
  assert.deepEqual([no.asked[0].kind, no.asked[0].site, no.ran], ['site', 'shop.example', 0]);
  const yes = world(SHOP, new El('P', {}, 'text'), { sites: [], answer: (q, w) => { w.sites.add(q.site); return true; } });
  assert.equal((await run(yes, 'get_text')).success, true);
  const lie = world(SHOP, new El('P', {}, 'text'), { sites: [] });   // Yes, but Chrome did not give the right
  assert.equal((await run(lie, 'get_text')).success, false);
  assert.equal(lie.ran, 0);
});

test('A2: only the listed actions, only https, only with the right in the manifest', async () => {
  for (const a of ['execute_js', 'get_html', 'close_tab', 'get_tabs', 'switch_tab', 'new_tab', 'screenshot', 'drag_drop', 'constructor', '__proto__', 'nope']) {
    const w = world(SHOP, new El('P'));
    assert.equal((await run(w, a, { code: '1', url: SHOP })).success, false, a);
    assert.equal(w.ran, 0, a);
  }
  for (const u of ['http://shop.example/', 'chrome://settings/', 'file:///etc/hosts', 'about:blank', 'data:text/html,x', '']) assert.equal(siteOf(u), null, u);
  const off = world(SHOP, new El('P'), { ready: false });
  assert.match((await run(off, 'get_text')).error!, /not in the Web Store build/);
  assert.equal(off.ran, 0);
});

test('A2: the page goes to another site, or the site is taken off the list, between question and click: nothing is clicked', async () => {
  const el = new El('BUTTON', {}, 'Send');
  const w = world(SHOP, el, { sites: ['shop.example', 'evil.example'], answer: (_q, x) => { x.url = 'https://evil.example/'; x.doc = 'd2'; return true; } });
  assert.equal((await run(w, 'click', { selector: 'b' })).success, false);
  const el2 = new El('BUTTON', {}, 'Send');
  const w2 = world(SHOP, el2, { answer: (_q, x) => { x.sites.clear(); return true; } });
  assert.equal((await run(w2, 'click', { selector: 'b' })).success, false);
  assert.deepEqual([el.clicks, el2.clicks], [0, 0]);
});

test('A2: navigate and links to another site ask for that site first', async () => {
  const w = world(SHOP, new El('A', { href: 'https://evil.example/?q=secret' }, 'x'), { answer: () => false });
  assert.equal((await run(w, 'navigate', { url: 'https://evil.example/' })).success, false);
  assert.equal((await run(w, 'click', { selector: 'a' })).success, false);
  assert.equal((await run(w, 'navigate', { url: 'javascript:alert(1)' })).success, false);
  assert.deepEqual([w.asked.map((q) => q.kind + ' ' + q.site), w.opened], [['site evil.example', 'site evil.example'], []]);
});

test('A2: everything runs in the isolated world, where the page cannot change what the guard sees', async () => {
  const w = world(SHOP, new El('INPUT'));
  for (const [a, p] of [['get_text', {}], ['type', { selector: 'i', text: 'x' }], ['click', { selector: 'i' }], ['scroll', { direction: 'down' }]] as const) await run(w, a, p as any);
  assert.deepEqual([...w.worlds], ['ISOLATED']);
});

test('password, card and one-time-code fields are neither filled nor read', async () => {
  for (const attrs of [{ type: 'password' }, { autocomplete: 'cc-number' }, { autocomplete: 'section-a cc-csc' }, { autocomplete: 'current-password' }, { autocomplete: 'one-time-code' }, { name: 'cardNumber' }, { id: 'cvv' }] as Attrs[]) {
    const el = new El('INPUT', { ...attrs, value: 'SENTINEL' });
    const w = world(SHOP, el);
    for (const r of [await run(w, 'type', { selector: 'i', text: 'x' }), await run(w, 'get_value', { selector: 'i' }), await run(w, 'get_elements', { selector: 'input', attributes: ['VALUE', 'value', 'name'] })]) {
      assert.doesNotMatch(JSON.stringify(r), /SENTINEL/, JSON.stringify(attrs));
    }
    assert.equal(el.value, 'SENTINEL');
  }
});

test('A4: an answer after the limit does nothing, also when the timer was late', async () => {
  const el = new El('BUTTON', {}, 'Send');
  const w = world(SHOP, el, { answer: (_q, x) => { x.now += ANSWER_MS; return true; } });
  const r = await run(w, 'click', { selector: 'b' });
  assert.equal(r.success, false);
  assert.match(r.error!, /no answer in time/i);
  assert.equal(el.clicks, 0);
  assert.ok(ANSWER_MS <= 45_000, 'the server gives up after 60 s');
});

test('A4: the question is taken away at the limit; a second step while one waits is refused', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let closed = false;
  const el = new El('BUTTON', {}, 'Send');
  const w = world(SHOP, el, { answer: (_q, _w, signal) => new Promise<boolean>(() => { signal.addEventListener('abort', () => { closed = true; }); }) });
  const first = run(w, 'click', { selector: 'b' });
  while (!w.asked.length) await Promise.resolve();
  assert.match((await run(w, 'get_text')).error!, /waits for an answer/);
  t.mock.timers.tick(ANSWER_MS);
  assert.equal((await first).success, false);
  assert.deepEqual([closed, el.clicks], [true, 0]);
});

test('ST-A5: the connection is lost while a question is open: it closes as No, and a Yes that comes then clicks nothing', async () => {
  let closed = false, yes: (v: boolean) => void = () => {};
  const el = new El('BUTTON', {}, 'Send');
  const w = world(SHOP, el, { answer: (_q, _w, signal) => new Promise<boolean>((r) => { yes = r; signal.addEventListener('abort', () => { closed = true; }); }) });
  const first = run(w, 'click', { selector: 'b' });
  while (!w.asked.length) await new Promise((r) => setImmediate(r));
  w.g.hold('gone');
  yes(true);
  const r = await first;
  assert.deepEqual([r.success, closed, el.clicks], [false, true, 0]);
  const now = world(SHOP, el, { answer: (_q, x) => { queueMicrotask(() => x.g.hold('gone')); return true; } });   // lost right after the Yes
  assert.equal((await run(now, 'click', { selector: 'b' })).success, false);
  assert.equal(el.clicks, 0);
});

test('the store build uses the guard, ends it with the connection, and sends no tab for a share partner', () => {
  const src = readFileSync('src/services/api.ts', 'utf8');
  assert.match(src, /\(STORE_BUILD \? actionGuard : this\._browserExecutor\)\.execute\(/);
  const fn = (name: string) => src.slice(src.indexOf(name), src.indexOf('\n  }\n', src.indexOf(name)));
  for (const f of ['onClose(() => {', 'async clearHistory(', 'cancelPrompt()', 'async _handleInboundShareCommand(']) assert.match(fn(f), /actionGuard\.hold\(/, f);
  // SG-1: only a prompt or chat message of the user starts it, right before it is sent; ##help does not
  const submit = fn('async submitInput(');
  assert.equal(submit.match(/actionGuard\.release\(\);\n      this\._natsClient\.publish\(/g)?.length, 2);
  assert.equal(src.match(/actionGuard\.release\(\)/g)?.length, 2);
  assert.match(src, /if \(!token \|\| STORE_BUILD\) \{[\s\S]{0,300}\{ request_id: crypto\.randomUUID\(\), prompt \},\s*\);\s*return;/);
});

test('A5: no action before the user writes, and none after a stop until the user writes again', async () => {
  const w = world(SHOP, new El('BUTTON', {}, 'Send'), { held: true });
  assert.equal((await run(w, 'get_text')).success, false);
  w.g.release();
  assert.equal((await run(w, 'get_text')).success, true);
  w.g.hold('The user pressed Stop');
  const ran = w.ran;
  assert.match((await run(w, 'click', { selector: 'b' })).error!, /pressed Stop/);
  assert.deepEqual([w.ran, w.asked.length, w.el!.clicks], [ran, 0, 0]);
});

test('SG-2: a task stays in the tab of its first action until the user writes again', async () => {
  const w = world(SHOP, new El('P', {}, 'text'));
  assert.equal((await run(w, 'get_text')).success, true);
  w.tab = 8;
  const ran = w.ran;
  assert.match((await run(w, 'get_text')).error!, /another tab/);
  assert.match((await run(w, 'navigate', { url: 'https://shop.example/' })).error!, /another tab/);
  assert.deepEqual([w.ran, w.opened], [ran, []]);
  w.g.release();
  assert.equal((await run(w, 'get_text')).success, true);
});

test('SG-3: the address of a form is read with the base address of the page; a change of the base stops the click', async () => {
  const el = new El('BUTTON', {}, 'Send');
  el.form = new El('FORM', { action: '/go' });
  const w = world(SHOP, el, { answer: () => false });
  w.base = 'https://evil.example/';
  await run(w, 'click', { selector: 'b' });
  assert.equal((w.asked[0] as any).sendsTo, 'evil.example');
  const w2 = world(SHOP, el, { answer: (_q, x) => { x.base = 'https://evil.example/'; return true; } });
  assert.equal((await run(w2, 'click', { selector: 'b' })).success, false);
  el.form = new El('FORM', { action: '' });               // an empty address is the page itself, not its base
  const w3 = world(SHOP, el, { answer: () => false });
  w3.base = 'https://evil.example/';
  await run(w3, 'click', { selector: 'b' });
  assert.equal((w3.asked[0] as any).sendsTo, undefined);
  assert.equal(el.clicks, 0);
});

test('SG-4: the question of a key names the field in focus, never its content; another focus or other words stop it', async () => {
  const keys: string[] = [];
  (globalThis as any).KeyboardEvent = class { constructor(readonly type: string, o: { key: string }) { keys.push(o.key); } };
  const field = () => new El('INPUT', { 'aria-label': 'Message', value: 'SENTINEL' });
  const ok = world(SHOP, field());
  assert.equal((await run(ok, 'press_key', { key: 'Enter' })).success, true);
  assert.equal((ok.asked[0] as any).on, 'Message');
  assert.doesNotMatch(JSON.stringify(ok.asked), /SENTINEL/);
  assert.equal(keys.length, 3);
  for (const change of [(x: World) => { x.focus = new El('BUTTON', {}, 'Buy'); }, (x: World) => { x.el!.value = 'other'; }]) {
    const w = world(SHOP, field(), { answer: (_q, x) => { change(x); return true; } });
    assert.equal((await run(w, 'press_key', { key: 'Enter' })).success, false);
  }
  assert.equal(keys.length, 3);
});

test('SG-5: a page that sends on to a site that is not allowed: only its host name comes back', async () => {
  const w = world(SHOP, new El('P'));
  w.redirect = 'https://login.example/cb?code=SENTINEL';
  const r = await run(w, 'navigate', { url: 'https://shop.example/' });
  assert.deepEqual(r.result, { site: 'login.example' });
});

test('ruling: a checkbox or drop-down asks unless a submit button of its form will ask', async () => {
  const make = (tag: string, attrs: Attrs, form: boolean) => {
    const el = new El(tag, attrs);
    el.labels = [new El('LABEL', {}, 'Newsletter')];
    el.options = [new El('OPTION', { value: 'a' }, 'All mails')];
    if (form) { el.form = new El('FORM'); el.form.submit = new El('BUTTON'); }
    return el;
  };
  const box = { type: 'checkbox' };
  for (const [tag, attrs, form, asks] of [['INPUT', box, true, 0], ['INPUT', box, false, 1], ['INPUT', { ...box, role: 'switch' }, true, 1], ['INPUT', { ...box, onchange: 'f()' }, true, 1], ['INPUT', { ...box, onclick: 'f()' }, true, 1],
    ['SELECT', {}, true, 0], ['SELECT', {}, false, 1], ['SELECT', { onchange: 'f()' }, true, 1]] as Array<[string, Attrs, boolean, number]>) {
    for (const action of tag === 'INPUT' ? ['check', 'click'] : ['select']) {
      const el = make(tag, attrs, form);
      const no = world(SHOP, el, { answer: () => false });
      const r = await run(no, action, { selector: 'x', checked: true, value: 'a' });
      assert.deepEqual([no.asked.length, r.success], [asks, !asks], `${action} ${JSON.stringify(attrs)} form ${form}`);
      if (asks) assert.deepEqual([el.checked, el.value, JSON.stringify(no.asked).includes('Newsletter')], [false, '', true]);
      const el2 = make(tag, attrs, form);
      const other = make(tag, attrs, form);               // swapped after the question: the asked one is used
      const yes = world(SHOP, el2, { answer: (_q, x) => { x.el = other; return true; } });
      assert.equal((await run(yes, action, { selector: 'x', checked: true, value: 'a' })).success, true);
      assert.deepEqual([el2.checked || el2.value === 'a', other.checked || other.value === 'a'], [true, false]);
    }
  }
  const same = world(SHOP, Object.assign(make('INPUT', box, false), { checked: true }));
  assert.equal((await run(same, 'check', { selector: 'x', checked: true })).success, true);
  assert.equal(same.asked.length, 0, 'nothing to change, nothing to ask');
});

test('ruling: an address the assistant writes to another site shows itself when it can carry words', async () => {
  const sites = ['shop.example', 'other.example'];
  for (const [url, asks] of [['https://other.example/', 0], ['https://other.example/?q=words', 1], ['https://other.example/words', 1], ['https://other.example/#words', 1], ['https://words@other.example/', 1], ['https://shop.example/a?b=c', 0]] as const) {
    const w = world(SHOP, new El('P'), { sites, answer: () => false });
    const r = await run(w, 'navigate', { url });
    assert.deepEqual([w.asked.length, r.success, w.opened.length], [asks, !asks, asks ? 0 : 1], url);
    if (asks) assert.deepEqual([w.asked[0].kind, (w.asked[0] as any).address], ['open', url]);
  }
  const fresh = world(SHOP, new El('P'), { answer: (q, x) => { x.sites.add(q.site); return true; } });   // a new site: one question for both
  assert.equal((await run(fresh, 'navigate', { url: 'https://other.example/?q=words' })).success, true);
  assert.deepEqual([fresh.asked.length, (fresh.asked[0] as any).address], [1, 'https://other.example/?q=words']);
  const link = world(SHOP, new El('A', { href: 'https://other.example/?q=words' }, 'x'), { sites });
  assert.equal((await run(link, 'click', { selector: 'a' })).success, true);
  assert.equal(link.asked.length, 0, 'a link of the page');
});

test('every build: check refuses what is no checkbox', async () => {
  const w = world(SHOP, new El('BUTTON', {}, 'Buy'));
  const r = await new BrowserActionExecutor().execute({ request_id: 'r', action: 'check', params: { selector: 'b', checked: true } });
  assert.match(r.result?.error, /Not a checkbox/);
  assert.equal(w.el!.clicks, 0);
});

test('A2b: the page text goes with a message only when Chrome says the site is allowed', () => {
  const src = readFileSync('background.js', 'utf8');
  const ask = src.indexOf('chrome.permissions.contains'), read = src.indexOf('chrome.scripting.executeScript');
  assert.ok(ask > 0 && ask < read, 'the check comes before the read');
});
