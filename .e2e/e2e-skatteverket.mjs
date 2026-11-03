import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p)),
  headless: true, pipe: process.platform === 'win32',
});
try {
  const page = await browser.newPage();
  await page.goto('https://www.skatteverket.se/foreningar/andra.4.70ac421612e2a997f85800030595.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForSelector('.accordion-module .panel-collapse');
  const panels = await page.$$eval('.accordion-module .panel-collapse', els => els.map(el => ({
    id: el.id, className: el.className, style: el.getAttribute('style') || '',
    paragraphs: [...el.querySelectorAll('p,li')].map(p => p.textContent.trim()).filter(Boolean),
  })));
  assert.ok(panels.length >= 8, 'page must have all eight disclosure panels');
  const agent = readFileSync('.output/agent/page2ai-agent.fn.js', 'utf8');
  const result = await page.evaluate(`(${agent})()`);
  assert.equal(result.status, 'ok');
  const normalize = text => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`\\]/g, '').replace(/\s+/g, ' ').trim();
  const markdown = normalize(result.markdown);
  let count = 0;
  for (const panel of panels) {
    for (const paragraph of panel.paragraphs) {
      assert.ok(markdown.includes(normalize(paragraph)), `missing paragraph from ${panel.id}: ${paragraph.slice(0, 90)}`);
      count++;
    }
    const after = await page.$eval(`#${panel.id}`, el => ({className: el.className, style: el.getAttribute('style') || ''}));
    assert.equal(after.className, panel.className, 'panel open state must be restored');
    assert.equal(after.style, panel.style, 'panel inline style must be restored');
  }
  mkdirSync('work', {recursive: true});
  writeFileSync('work/skatteverket-full.md', result.markdown);
  writeFileSync('work/skatteverket-verification.json', JSON.stringify({ panels: panels.length, paragraphs: count, markdownChars: result.markdown.length, status: 'PASS' }, null, 2));
  console.log(`PASS live Skatteverket: ${panels.length} panels, ${count} paragraphs/list items, state restored, ${result.markdown.length} Markdown characters`);
} finally { await browser.close(); }
