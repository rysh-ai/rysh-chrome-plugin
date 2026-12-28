// The store wants the data use told inside the extension, and a yes of the user before anything of the tab is handled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

type Fn = (...a: any[]) => any;
const kept: Record<string, unknown> = {};
let reads = 0; // looks at the tab, its page or its picture
let onMessage: Fn;
const TAB = { id: 1, windowId: 1, url: 'https://shop.example/', title: 'Shop' };
const event = { addListener() {}, removeListener() {} };
(globalThis as any).__RYSH_DEFAULT_SERVER_URL__ = 'https://rysh.example';
(globalThis as any).chrome = {
  storage: { local: {
    get: (k: string | string[], cb: Fn) => cb(Object.fromEntries([k].flat().filter((x) => x in kept).map((x) => [x, kept[x]]))),
    set: (d: object, cb?: Fn) => { Object.assign(kept, d); cb?.(); },
    remove: (k: string | string[], cb?: Fn) => { for (const x of [k].flat()) delete kept[x]; cb?.(); },
  } },
  runtime: { onInstalled: event, onStartup: event, onMessage: { addListener: (f: Fn) => { onMessage = f; } }, getURL: (p: string) => p, getManifest: () => ({}) },
  action: { onClicked: event },
  sidePanel: { setPanelBehavior: async () => {}, open: async () => {} },
  permissions: { contains: async () => true, getAll: async () => ({ origins: [] }) },
  tabs: { query: async () => { reads++; return [TAB]; }, create: async () => TAB, captureVisibleTab: async () => { reads++; return 'data:image/png;base64,AAAA'; } },
  scripting: { executeScript: async () => { reads++; return [{ result: { url: TAB.url, title: TAB.title, body: 'words', selected: '', description: '' } }]; } },
};
const native = new Function('u', 'return import(u)') as (u: string) => Promise<unknown>; // tsc would make it a require
const ask = async (type: string) => {
  if (!onMessage) await native(pathToFileURL(path.resolve('background.js')).href);
  return new Promise<any>((done) => onMessage({ type }, {}, done));
};
const start = () => { for (const k of Object.keys(kept)) delete kept[k]; reads = 0; };
const AGREED = { data_use_agreed: 1 };

test('before the yes the background reads no tab, no page and no picture', async () => {
  start();
  assert.equal((await ask('GET_PAGE_CONTEXT')).context, null);
  const shot = await ask('CAPTURE_SCREENSHOT');
  assert.deepEqual([shot.dataUrl, reads], [undefined, 0]);
  assert.match(shot.error, /needs your yes/);
  Object.assign(kept, AGREED);
  assert.equal((await ask('GET_PAGE_CONTEXT')).context.url, TAB.url);
  assert.match((await ask('CAPTURE_SCREENSHOT')).dataUrl, /^data:image/);
});

test('before the yes no AI or chat message leaves the extension, a ## command does', async () => {
  start();
  const { apiService } = await import('../src/services/api');
  const sent: any[] = [];
  let fetched = 0;
  (globalThis as any).fetch = async () => { fetched++; return { ok: true, json: async () => ({}) }; };
  Object.assign(apiService as any, { _paneID: 'p', _natsClient: { publish: (...a: any[]) => sent.push(a) } });
  const page = { url: TAB.url, title: TAB.title };
  for (const mode of ['prompt', 'chat'] as const) await assert.rejects(apiService.submitInput('hello', mode, 't', page), /The assistant needs your yes before you can send a message\./);
  assert.deepEqual([sent.length, fetched], [0, 0]);
  await apiService.submitInput('##help', 'rysh', 't');
  Object.assign(kept, { data_use_agreed: true });          // only the yes to this text counts
  await assert.rejects(apiService.submitInput('hello', 'chat', 't'));
  Object.assign(kept, AGREED);
  for (const mode of ['prompt', 'chat'] as const) await apiService.submitInput('hello', mode, 't', page);
  assert.deepEqual([sent.length, fetched], [2, 1]);
});

test('an update keeps no yes from before, and signing out takes it back', async () => {
  start();
  Object.assign(kept, { auth_token: 'x', auth_user: { uid: 'u' } });   // a person who comes from 0.2.34
  assert.equal((await ask('GET_PAGE_CONTEXT')).context, null);
  const { authService } = await import('../src/services/auth');
  for (const out of [() => authService.signOut(), () => ask('SIGN_OUT')]) {
    Object.assign(kept, AGREED);
    await out();
    assert.equal(kept.data_use_agreed, undefined);
  }
});

test('the words are the ones records wrote', () => {
  const flat = (f: string) => readFileSync(f, 'utf8').replace(/\s+/g, ' ');
  const screen = flat('src/components/DataUse.tsx');
  for (const w of ['What rysh sends', 'Each message you send in AI mode goes to rysh with the address and title of the tab you are on. On a site you allow, the text of the page goes too, also what is in its forms, and the assistant reads more pages there while it works on your task. A picture of the tab goes only when you attach one. We send it to our server and to our AI provider to answer you. If you share your pane, the people in it see the answers.',
    'You allow sites one by one, and can remove them in Settings.', 'https://rysh.ai/privacy', 'Privacy Policy', 'Agree and continue', 'Not now']) assert.ok(screen.includes(w), w);
  assert.ok(flat('src/components/StepQuestion.tsx').includes('The text of these pages, also what is in their forms, is sent to rysh and to our AI provider, with your messages while you are on this site and while the assistant works here. What the assistant knows from this chat can be typed into them. It asks again before it presses a button. You can remove the site in Settings.'));
  const signin = flat('auth.html');
  assert.ok(signin.includes('Your key is kept in this browser and sent only to your rysh server.'));
  assert.doesNotMatch(signin, /Privacy first|stores only/);
});
