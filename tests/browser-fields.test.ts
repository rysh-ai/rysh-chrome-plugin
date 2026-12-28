// EXT-TEXTAREA (rysh-lead 12-28): type, select and get_value on the four kinds of field a page has. The value setters
// below throw on another kind of element, as Chrome's do ("Illegal invocation"): the old code called the one-line input's
// setter on a text area, so nothing was typed on any site. scripts/fields-proof.mjs runs the same actions in real Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserActionExecutor } from '../src/services/browser-executor';

class FakeEl {
  events: string[] = [];
  isContentEditable = false;
  innerText = '';
  parentElement: FakeEl | null = null;
  constructor(readonly tagName: string) {}
  focus() { this.events.push('focus'); }
  dispatchEvent(e: { type: string }) { this.events.push(e.type); return true; }
}
class FakeInput extends FakeEl {
  #v = '';
  type = 'text';
  constructor() { super('INPUT'); }
  get value() { return this.#v; }
  set value(v: string) { this.#v = v; }
}
class FakeTextArea extends FakeEl {
  #v = '';
  type = 'textarea';
  constructor() { super('TEXTAREA'); }
  get value() { return this.#v; }
  set value(v: string) { this.#v = v; }
}
class FakeSelect extends FakeEl {
  value = '';
  options = [{ value: '', textContent: 'Choose' }, { value: 'returns', textContent: ' Returns ' }];
  constructor() { super('SELECT'); }
}

/** Runs one action the way Chrome does: the function goes to the page, here a page with only `el`. An editable box takes
 *  text through execCommand; refuse = an editor that ignores it. */
async function act(action: string, params: Record<string, unknown>, el: FakeEl | null, refuse = false) {
  let picked: 'all' | 'end' | null = null;
  const g = globalThis as any;
  g.window = {
    HTMLInputElement: FakeInput, HTMLTextAreaElement: FakeTextArea,
    __rysh_resolve_selector: () => el,
    getSelection: () => ({ selectAllChildren: () => { picked = 'all'; }, collapseToEnd: () => { picked = 'end'; } }),
  };
  g.document = {
    querySelector: () => el,
    execCommand: (cmd: string, _ui?: boolean, text = '') => {
      if (!el || refuse) return false;
      const box = el.isContentEditable ? el : el.parentElement!;
      box.innerText = (picked === 'end' ? box.innerText : '') + (cmd === 'insertText' ? text : '');
      return true;
    },
  };
  g.chrome = {
    tabs: { query: async () => [{ id: 1, url: 'https://shop.example/contact' }] },
    // Chrome: a function that throws gives no result, and the call itself does not fail.
    scripting: { executeScript: async ({ func, args = [] }: any) => { try { return [{ result: await func(...args) }]; } catch { return [{ result: null }]; } } },
  };
  return (await new BrowserActionExecutor().execute({ request_id: 'r', action, params })).result;
}
const editable = (text = '') => Object.assign(new FakeEl('DIV'), { isContentEditable: true, innerText: text });

test('type into a one-line input still works, clear or add', async () => {
  const el = new FakeInput();
  assert.equal((await act('type', { selector: '#name', text: 'Test' }, el))?.value, 'Test');
  assert.equal((await act('type', { selector: '#name', text: ' Visitor', clear: false }, el))?.value, 'Test Visitor');
});

test('type into a text area: the text arrives, with input and change events', async () => {
  const el = new FakeTextArea();
  assert.equal((await act('type', { selector: '#message', text: 'One\nTwo' }, el))?.value, 'One\nTwo');
  assert.equal(el.value, 'One\nTwo');
  assert.deepEqual(el.events.slice(-2), ['input', 'change']);
  assert.equal((await act('type', { selector: '#message', text: '!', clear: false }, el))?.value, 'One\nTwo!');
});

test('type into an editable box: replaces or adds, and an empty text clears it', async () => {
  const el = editable('old');
  assert.equal((await act('type', { selector: '#box', text: 'new' }, el))?.value, 'new');
  assert.equal((await act('type', { selector: '#box', text: ' more', clear: false }, el))?.value, 'new more');
  assert.equal((await act('type', { selector: '#box', text: '' }, el))?.value, '');
  assert.ok(el.events.includes('focus'));
});

test('an editable box that does not take the text is an error, not a success', async () => {
  assert.match((await act('type', { selector: '#box', text: 'new' }, editable('old'), true))?.error, /did not take the text/);
});

test('type into something that is no text field says so', async () => {
  assert.match((await act('type', { selector: '#topic', text: 'Returns' }, new FakeSelect()))?.error, /select action/);
  assert.match((await act('type', { selector: 'h1', text: 'x' }, new FakeEl('H1')))?.error, /not a text field/i);
});

test('select: by value, by text, the empty choice; input then change as a browser sends them', async () => {
  const el = new FakeSelect();
  assert.deepEqual(await act('select', { selector: '#topic', value: 'returns' }, el), { selected: 'returns', text: 'Returns' });
  assert.deepEqual(el.events, ['input', 'change']);
  assert.equal((await act('select', { selector: '#topic', value: '' }, el))?.selected, '');
  assert.equal((await act('select', { selector: '#topic', text: 'Returns' }, el))?.selected, 'returns');
  assert.match((await act('select', { selector: '#topic', value: 'nope' }, el))?.error, /Option not found: nope/);
});

test('select on something that is no drop-down says so', async () => {
  assert.match((await act('select', { selector: '#name', value: 'x' }, new FakeInput()))?.error, /not a drop-down/i);
});

test('get_value reads an editable box too', async () => {
  assert.equal((await act('get_value', { selector: '#box' }, editable('hello')))?.value, 'hello');
  const el = new FakeTextArea();
  el.value = 'x';
  assert.deepEqual(await act('get_value', { selector: '#message' }, el), { value: 'x', type: 'textarea', tag: 'textarea' });
});
