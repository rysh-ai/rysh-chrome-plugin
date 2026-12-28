// fields-proof.mjs: the type / select / get_value actions of browser-executor in a real headless Chrome, on a made-up page
// with no network. Only chrome.tabs/scripting are stood in for; the page functions are sent over as Chrome sends them.
//   npm test   (compiles to .build-test)
//   node scripts/fields-proof.mjs <abs dir with node_modules/puppeteer-core> [abs dir of the compiled extension, default .build-test]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [web, build = path.resolve('.build-test')] = process.argv.slice(2);
if (!web) { console.log('usage: fields-proof.mjs <abs dir with node_modules/puppeteer-core> [compiled dir]'); process.exit(2); }
const puppeteer = (await import(pathToFileURL(path.join(web, 'node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js')).href)).default;
const { BrowserActionExecutor } = createRequire(import.meta.url)(path.join(build, 'src/services/browser-executor.js'));
const umd = (f) => readFileSync(path.resolve('node_modules', f), 'utf8');

const HTML = `<!doctype html><title>Contact</title><input id="name"><textarea id="message"></textarea>
<select id="topic"><option value="">Choose</option><option value="returns">Returns</option></select>
<div id="box" contenteditable="true">old text</div><div id="own" contenteditable="true">old text</div><h1 id="title">Contact</h1><div id="react"></div>`;

const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, pipe: true, args: ['--no-first-run'] });
let bad = 0;
try {
  const page = await browser.newPage();
  await page.setContent(HTML);
  await page.evaluate(umd('react/umd/react.production.min.js'));
  await page.evaluate(umd('react-dom/umd/react-dom.production.min.js'));
  await page.evaluate(() => {
    // a React form: the state shows only what React itself was told
    const { createElement: h, useState } = window.React;
    const Form = () => { const [m, setM] = useState('old'); const [t, setT] = useState('');
      return h('div', null, h('textarea', { id: 'rmsg', value: m, onChange: (e) => setM(e.target.value) }),
        h('select', { id: 'rtopic', value: t, onChange: (e) => setT(e.target.value) }, h('option', { value: '' }, 'Choose'), h('option', { value: 'returns' }, 'Returns')),
        h('p', { id: 'state' }, m + '|' + t)); };
    window.ReactDOM.createRoot(document.getElementById('react')).render(h(Form));
    // an editor that stops the browser's own typing and draws the text itself a moment later
    const own = document.getElementById('own');
    own.addEventListener('beforeinput', (e) => { e.preventDefault(); setTimeout(() => { own.textContent = e.data ?? ''; }, 5); });
    window.events = [];
    for (const t of ['input', 'change']) document.getElementById('message').addEventListener(t, () => window.events.push(t));
  });
  await page.waitForSelector('#rmsg');
  globalThis.chrome = {
    tabs: { query: async () => [{ id: 1, url: 'https://shop.example/contact' }] },
    scripting: { executeScript: async ({ func, args = [] }) => { try { return [{ result: await page.evaluate(func, ...args) }]; } catch { return [{ result: null }]; } } },
  };
  const act = async (action, params) => (await new BrowserActionExecutor().execute({ request_id: 'r', action, params })).result;
  const see = (sel, prop) => page.$eval(sel, (e, p) => e[p], prop);
  const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };

  await act('type', { selector: '#name', text: 'Test Visitor' });
  check('one-line input', await see('#name', 'value'), 'Test Visitor');
  await act('type', { selector: '#message', text: 'Line one\nLine two' });
  check('text area', await see('#message', 'value'), 'Line one\nLine two');
  await act('type', { selector: '#message', text: '!', clear: false });
  check('text area, add', await see('#message', 'value'), 'Line one\nLine two!');
  check('text area events', (await page.evaluate(() => window.events)).slice(-2), ['input', 'change']);
  await act('type', { selector: '#rmsg', text: 'new' });
  await act('select', { selector: '#rtopic', value: 'returns' });
  check('React text area and select: React has both', await see('#state', 'textContent'), 'new|returns');
  await act('select', { selector: '#topic', text: 'Returns' });
  check('select', await see('#topic', 'value'), 'returns');
  await act('type', { selector: '#box', text: 'hello' });
  check('editable box, replace', await see('#box', 'innerText'), 'hello');
  await act('type', { selector: '#box', text: ' world', clear: false });
  check('editable box, add', await see('#box', 'innerText'), 'hello world');
  check('editable box, two lines: no error', (await act('type', { selector: '#box', text: 'a\nb' }))?.error, undefined);
  check('editable box, get_value', (await act('get_value', { selector: '#box' }))?.value?.split(/\n+/), ['a', 'b']);
  await act('type', { selector: '#box', text: '' });
  check('editable box, clear', (await see('#box', 'innerText')).trim(), '');
  check('editor that draws itself: seen as typed', (await act('type', { selector: '#own', text: 'mine' }))?.value, 'mine');
  check('a heading is refused', (await act('type', { selector: '#title', text: 'x' }))?.error, 'Not a text field: #title is <h1>');
} finally {
  await browser.close();
}
console.log(bad ? `fields-proof: ${bad} FAIL` : 'fields-proof: PASS');
process.exit(bad ? 1 : 0);
