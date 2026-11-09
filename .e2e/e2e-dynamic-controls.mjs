import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p));
const browser = await puppeteer.launch({executablePath: chrome, headless: true, pipe: process.platform === 'win32'});
try {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', request => request.abort());
  const agent = readFileSync('.output/agent/page2ai-agent.fn.js','utf8');
  await page.setContent('<main><h1>Dynamic Controls</h1>' +
    '<h2>Remove/add</h2><form id="checkbox-example">' +
    '<div id="checkbox"><input type="checkbox" label="blah"> A checkbox</div>' +
    '<button id="remove" type="button">Remove</button></form>' +
    '<h2>Enable/disable</h2><form id="input-example">' +
    '<input type="text" disabled><button id="enable" type="button">Enable</button></form>' +
    '<h2>Independent content</h2><div id="complex">' +
    '<input type="checkbox"><a href="/terms">Terms</a> Shared description</div>' +
    '<div id="paired"><input type="checkbox"><input type="checkbox"> Shared options</div>' +
    '</main>');
  const extract=async()=> {
    const result=await page.evaluate('('+agent+')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"off"}})');
    assert.equal(result.status,'ok',JSON.stringify(result.error));
    return result.markdown.split('<!-- AI: PAGE CONTENT END -->')[0];
  };
  const initial=await extract();
  assert.equal((initial.match(/\*\*A checkbox\*\*: unchecked/g)||[]).length,1,
    'adjacent plain-text label is attached exactly once');
  assert.ok(!initial.includes('**Control**: unchecked'),'unhelpful generic label removed');
  assert.match(initial, /\*\*Text input \(unlabeled\)\*\*: \(empty\) \(disabled\)/);
  assert.match(initial, /\[Button: Remove\]/);
  assert.match(initial, /\[Button: Enable\]/);
  assert.match(initial, /\[Terms\]\(\/terms\)/, 'link beside a checkbox remains');
  assert.ok(initial.includes('Shared description') && initial.includes('Shared options'),
    'do not collapse more complex wrappers');
  await page.evaluate(()=>{
    document.getElementById('checkbox').remove();
    document.getElementById('remove').textContent='Add';
    const input=document.querySelector('#input-example input');
    input.disabled=false; input.value='Page2AI Test 123';
    document.getElementById('enable').textContent='Disable';
  });
  const final=await extract();
  assert.ok(!final.includes('**A checkbox**:'), 'removed checkbox disappears');
  assert.ok(!final.includes('**Control**: unchecked'), 'removed checkbox does not reappear by fallback');
  assert.match(final,/\[Button: Add\]/);
  assert.match(final,/\*\*Text input \(unlabeled\)\*\*: Page2AI Test 123/);
  assert.ok(!final.includes('Page2AI Test 123 (disabled)'), 'input enabled in current DOM');
  assert.match(final,/\[Button: Disable\]/);
  console.log('PASS dynamic controls: unlabeled checkbox caption once, asynchronous state fidelity, no content loss');
} finally {await browser.close();}
