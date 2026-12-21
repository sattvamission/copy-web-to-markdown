import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p));
const browser = await puppeteer.launch({ executablePath, headless: true, pipe: process.platform === 'win32' });
const agent = readFileSync('.output/agent/page2ai-agent.fn.js', 'utf8');
let count = 0;
const snapshot = el => {
  const visit = node => ({
    tag: node.nodeName,
    text: node.nodeType === 3 ? node.nodeValue : null,
    attributes: node.attributes ? [...node.attributes].filter(a => a.name !== 'style' || a.value).map(a => [a.name, a.value]).sort() : [],
    children: [...node.childNodes].map(visit),
    shadow: node.shadowRoot ? visit(node.shadowRoot) : null,
  });
  return visit(el);
};
try {
  const page = await browser.newPage();
  async function check(name, html, markers, setup, profile = 'auto') {
    await page.setContent(`<main><h1>Full copy test</h1>${html}</main>`);
    if (setup) await page.evaluate(setup);
    const before = await page.$eval('main', snapshot);
    await page.evaluate(() => { window.clicks = 0; document.addEventListener('click', () => window.clicks++); });
    const result = await page.evaluate(`(${agent})({profile:${JSON.stringify(profile)},overrides:{lazyLoadMode:'none',extractTabs:false,spaReadinessMode:'none'}})`);
    assert.equal(result.status, 'ok', name);
    for (const marker of markers) assert.ok(result.markdown.includes(marker), `${name}: lost ${marker}`);
    assert.equal(await page.evaluate(() => window.clicks), 0, `${name}: must not click controls`);
    assert.deepEqual(await page.$eval('main', snapshot), before, `${name}: must restore markup`);
    assert.ok(!result.markdown.includes('UNRELATED-MODAL'), `${name}: hidden dialog must stay hidden`);
    console.log(`PASS ${name}`); count++;
  }
  await check('SiteVision collapse2', `<style>.collapse2:not(.in){display:none}</style><h3><button aria-expanded="false" aria-controls="sv" data-toggle="collapse2" data-target="#sv">Address</button></h3><div class="collapse2" id="sv"><p>SKATTEVERKET-HIDDEN-BODY</p></div>`, ['SKATTEVERKET-HIDDEN-BODY']);
  await check('ARIA hidden attribute and nested CSS panels', `<style>.closed{display:none!important}</style><button aria-expanded="false" aria-controls="outer">Outer</button><section id="outer" hidden aria-hidden="true"><p>ARIA-OUTER</p><button aria-expanded="false" aria-controls="inner">Inner</button><section id="inner" class="closed" style="color: red"><table><tr><th>Name</th></tr><tr><td>NESTED-TABLE</td></tr></table><a href="https://example.com/document.pdf">PDF-DOCUMENT</a></section></section><div role="dialog" style="display:none">UNRELATED-MODAL</div>`, ['ARIA-OUTER', 'NESTED-TABLE', 'https://example.com/document.pdf']);
  await check('Bootstrap 3, 5 and native details in form', `<style>.collapse:not(.show):not(.in){display:none}</style><form><p>FORM-DATA</p><a data-toggle="collapse" href="#bs3">Old</a><div class="collapse" id="bs3"><p>BOOTSTRAP-THREE</p></div><span data-bs-toggle="collapse" data-bs-target="#bs5">New</span><div class="collapse" id="bs5"><details><summary>More</summary><p>NATIVE-DETAILS</p></details></div><input type="hidden" name="csrf_token" value="SECRET-TOKEN"></form>`, ['FORM-DATA', 'BOOTSTRAP-THREE', 'NATIVE-DETAILS']);
  await check('Open shadow DOM disclosures', '<div id="host"></div>', ['SHADOW-DISCLOSURE'], () => { document.getElementById('host').attachShadow({mode:'open'}).innerHTML='<button aria-expanded="false" aria-controls="panel">More</button><div id="panel" hidden><p>SHADOW-DISCLOSURE</p></div>'; });
  await check('Content root owns its shadow DOM', '', ['ROOT-SHADOW-PANEL'], () => { document.querySelector('main').attachShadow({mode:'open'}).innerHTML='<button aria-expanded="false" aria-controls="panel">More</button><div id="panel" hidden><p>ROOT-SHADOW-PANEL</p></div>'; });
  await check('Long paragraph without silent truncation', `<p>${'Ordinary readable text. '.repeat(350)}LONG-PARAGRAPH-END</p>`, ['LONG-PARAGRAPH-END']);
  await check('Dashboard static disclosures', '<details><summary>Details</summary><p>DASHBOARD-DETAILS</p></details><button aria-expanded="false" aria-controls="data">Data</button><div id="data" hidden>DASHBOARD-PANEL</div>', ['DASHBOARD-DETAILS', 'DASHBOARD-PANEL'], undefined, 'dashboard');
  await check('Navigation and modal triggers stay untouched', `<nav><button aria-expanded="false" aria-controls="navpanel">Menu</button><div id="navpanel" hidden>MENU-ONLY</div></nav><button aria-expanded="false" aria-controls="modal" aria-haspopup="dialog">Dialog</button><div role="dialog" id="modal" hidden>UNRELATED-MODAL</div><p>VISIBLE-ARTICLE</p>`, ['VISIBLE-ARTICLE']);
  await check('Native dialogs, Bootstrap modals and hidden triggers stay hidden', '<button aria-expanded="false" aria-controls="dlg">Dialog</button><dialog id="dlg">UNRELATED-MODAL-NATIVE</dialog><button aria-expanded="false" aria-controls="bsmodal">Modal</button><div class="modal" id="bsmodal" style="display:none">UNRELATED-MODAL-BOOTSTRAP</div><button hidden aria-expanded="false" aria-controls="private">Hidden</button><div id="private" hidden>UNRELATED-MODAL-HIDDEN-TRIGGER</div><p>PUBLIC-ARTICLE</p>', ['PUBLIC-ARTICLE']);
  await check('Navigation exclusion crosses shadow boundary', '<nav id="navhost"></nav><p>PUBLIC-SHADOW-PAGE</p>', ['PUBLIC-SHADOW-PAGE'], () => { document.getElementById('navhost').attachShadow({mode:'open'}).innerHTML='<button aria-expanded="false" aria-controls="panel">Menu</button><div id="panel" hidden>UNRELATED-MODAL-SHADOW-NAV</div>'; });
  // A disclosure above the viewport changes scrollY through browser scroll anchoring.
  await page.setContent(`<main>
    <details><summary>Notice</summary><div style="height:249px">NOTICE-TEXT</div></details>
    <div style="height:700px"></div><button id="action">Actions</button>
    <div style="height:2400px"></div></main>`);
  const position = () => page.evaluate(() => [scrollY, document.querySelector('#action').getBoundingClientRect().top]);
  await page.evaluate(() => { document.querySelector('#action').focus(); scrollTo(0, 526); });
  const start = await position();
  assert.equal(start[0], 526);
  for (let i = 0; i < 2; i++) {
    const r = await page.evaluate(`(${agent})({overrides:{lazyLoadMode:'safe',extractTabs:false,spaReadinessMode:'off'}})`);
    assert.equal(r.status, 'ok');
    assert.ok(r.markdown.includes('NOTICE-TEXT'));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await page.$eval('details', d => d.open), false);
    assert.deepEqual(await position(), start, 'restore the viewport from before expanding disclosures');
  }
  console.log('PASS repeated export keeps the same viewport below closed details'); count++;
  console.log(`${count}/${count} full-copy scenarios passed`);
} finally { await browser.close(); }
