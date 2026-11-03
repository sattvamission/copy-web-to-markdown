import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p)),
  headless: true, pipe: process.platform === 'win32',
});
try {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', r => r.abort());
  const agent = readFileSync('.output/agent/page2ai-agent.fn.js', 'utf8');
  async function extract(html) {
    await page.setContent(html);
    return page.evaluate(`(${agent})({overrides:{lazyLoadMode:'none',extractTabs:false,spaReadinessMode:'off'}})`);
  }
  const fixture = `<style>.collapse:not(.show),.modal{display:none}</style><main><form>
    <h1>Vehicle record</h1><p>Registration: TEST123</p>
    <span data-bs-toggle="collapse" data-bs-target="#insurance">Insurance</span>
    <div id="insurance" class="collapse"><p>Policy: FULL-COVER</p>
      <span data-toggle="collapse" data-target="#nested">History</span>
      <div id="nested" class="collapse"><p>Started: 2020-01-02</p></div>
    </div><button type="submit">Submit</button>
    <label for="registration">Registration input</label><input id="registration" name="reg">
    <input type="hidden" name="csrf_token" value="SECRET-TOKEN">
    <div class="modal">HIDDEN-MODAL</div></form></main>`;
  const result = await extract(fixture);
  assert.equal(result.status, 'ok');
  assert.match(result.markdown, /TEST123/, 'form content must survive');
  assert.match(result.markdown, /FULL-COVER/, 'collapsed content must survive');
  assert.match(result.markdown, /2020-01-02/, 'nested collapsed content must survive');
  assert.match(result.markdown, /Registration input/, 'existing control labels must survive');
  assert.ok(!result.markdown.includes('SECRET-TOKEN'), 'hidden secrets must remain masked');
  assert.ok(!result.markdown.includes('HIDDEN-MODAL'), 'unrelated hidden dialogs stay excluded');
  assert.equal(await page.$eval('#insurance', el => el.className), 'collapse');
  assert.equal(await page.$eval('#nested', el => el.className), 'collapse');
  console.log('PASS: form content, nested accordions, state restore, masked secrets, hidden dialogs');
} finally { await browser.close(); }
