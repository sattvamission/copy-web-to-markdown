import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p)),
  headless: true, pipe: process.platform === 'win32',
});
try {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', request => request.abort());
  const agent = readFileSync('.output/agent/page2ai-agent.fn.js', 'utf8');
  await page.setContent([
    '<main><h1>Company settings</h1>',
    '<section class="form-group"><label for="vatPeriodDropDown">VAT period</label>',
    '<span class="select-wrapper"><select id="vatPeriodDropDown" style="opacity:0;position:absolute">',
    '<option value="Never">Not liable to taxation</option><option value="Year">Annually</option>',
    '<option value="Quarter">Quarterly</option><option value="Month">Monthly</option></select>',
    '<span class="holder customSelect"><span class="customSelectInner">Quarterly</span></span></span></section>',
    '<section class="form-group"><label for="cost">Use cost centres</label><input id="cost" type="checkbox"></section>',
    '<section class="form-group"><label for="projects">Use projects</label><input id="projects" type="checkbox" checked></section>',
    '<section class="form-group"><label for="note">Description</label><textarea id="note">old default</textarea></section>',
    '<div role="switch" aria-label="Automatic updates" aria-checked="true"></div>',
    '<div role="combobox" aria-label="Currency"><div role="option">SEK</div>',
    '<div role="option" aria-selected="true">EUR</div></div>',
    '<div class="form-group"><label for="multi">Languages</label>',
    '<select multiple id="multi"><option>English</option><option>Swedish</option><option>Finnish</option></select></div>',
    '<form><label for="approval">Approval mode</label><select id="approval"><option>Manual</option>',
    '<option selected>Automatic</option></select></form>',
    '<label for="pw">Password</label><input type="password" id="pw" value="DO-NOT-LEAK">',
    '<input type="hidden" name="csrf_token" value="SECRET-TOKEN">',
    '</main>',
  ].join(''));
  await page.evaluate(() => {
    document.getElementById('vatPeriodDropDown').value = 'Quarter';
    document.getElementById('cost').checked = true;
    document.getElementById('projects').checked = false;
    document.getElementById('note').value = 'new unsaved text';
    const opts = document.getElementById('multi').options;
    opts[1].selected = true; opts[2].selected = true;
  });
  const result = await page.evaluate('(' + agent + ')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"off"}})');
  assert.equal(result.status, 'ok');
  const md = result.markdown;
  assert.match(md, /\*\*VAT period\*\*: Quarterly/, 'select uses live selected option, including opacity:0 native select');
  assert.ok(!md.includes('Not liable to taxation'), 'unselected options must not be misrepresented');
  assert.match(md, /\*\*Use cost centres\*\*: checked/, 'live checked state');
  assert.match(md, /\*\*Use projects\*\*: unchecked/, 'live unchecked overrides checked attribute');
  assert.match(md, /\*\*Description\*\*: new unsaved text/, 'textarea uses live value');
  assert.match(md, /\*\*Automatic updates\*\*: checked/, 'ARIA switch state');
  assert.match(md, /\*\*Currency\*\*: EUR/, 'ARIA selected option');
  assert.match(md, /\*\*Languages\*\*: Swedish, Finnish/, 'multi-select');
  assert.match(md, /\*\*Approval mode\*\*: Automatic/, 'state inside form');
  assert.ok(!md.includes('DO-NOT-LEAK') && !md.includes('SECRET-TOKEN'), 'secrets must be masked');
  console.log('PASS: live native and ARIA form states, out-of-form controls, secrets');
} finally { await browser.close(); }
