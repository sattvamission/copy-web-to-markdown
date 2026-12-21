// Page2AI popup e2e: exercises the real user flow — toolbar click opens the
// popup, Extract runs against a fixture tab, the result renders, and a
// re-opened popup recovers the cached result from storage.session.
//
// Run:  npm i --no-save puppeteer-core
//       npx wxt build --mode e2e
//       node .e2e/e2e-popup.mjs

import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import puppeteer from 'puppeteer-core';

const EXT_PATH = path.resolve('.output/chrome-mv3-e2e');

// CHROME_PATH first so CI can point at whatever the runner installed; the
// Windows paths stay for local runs on the development machine.
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
].filter(Boolean);

const TEST_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Page2AI Popup Fixture</title>
<meta name="description" content="Fixture for the popup e2e test."></head>
<body>
<main>
  <h1>Getting Started</h1>
  <p>Some <strong>content</strong> with a <a href="https://example.com/x">link</a>.</p>
  <pre><code>npm install page2ai</code></pre>
  <ul><li>Alpha</li><li>Beta</li></ul>
  <img src="/red.svg" alt="Signal path"><img src="/red.svg" alt="Repeated">
  <img hidden src="/green.svg" alt="Not displayed">
  <img src="/blue.svg" alt="Output mixer" loading="lazy">
  <img src="/missing.png" width="240" height="140" alt="Unavailable graph">
</main>
</body>
</html>`;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const chromePath = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chromePath || !existsSync(path.join(EXT_PATH, 'manifest.json'))) {
  console.error('FATAL: chrome or e2e build output missing');
  process.exit(2);
}

const server = createServer((req, res) => {
  if (req.url === '/missing.png') return res.writeHead(404).end();
  if (req.url.endsWith('.svg')) {
    res.setHeader('content-type', 'image/svg+xml');
    return res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140">
      <rect width="100%" height="100%" fill="${req.url.slice(1, -4)}"/></svg>`);
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(TEST_HTML);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const pageUrl = `http://127.0.0.1:${port}/docs/popup-fixture`;

async function launch(headless) {
  return puppeteer.launch({
    executablePath: chromePath,
    headless,
    pipe: true,
    enableExtensions: [EXT_PATH],
    args: ['--no-first-run', '--lang=ru-RU'],
  });
}

let browser;
try {
  browser = await launch(true);
} catch (e) {
  console.warn(`headless launch failed (${e.message}); retrying headful`);
  browser = await launch(false);
}

const openPopup = async (page, ext) => {
  await page.bringToFront();
  await page.triggerExtensionAction(ext);
  const target = await browser.waitForTarget(
    (t) => t.type() === 'page' && t.url().includes('popup.html'),
    { timeout: 10000 },
  );
  const popup = (await target.page()) ?? (await target.asPage());
  // Wait for async init() to finish (version filled + button state settled).
  await popup.waitForFunction(
    () => document.querySelector('#version')?.textContent?.startsWith('v'),
    { timeout: 5000 },
  );
  return popup;
};

// Read the formats a real paste event exposes to a chat editor.
async function paste(page) {
  await page.bringToFront();
  await page.evaluate(() => {
    window.pasted = new Promise(resolve => document.addEventListener('paste', async e => {
      e.preventDefault();
      const text = e.clipboardData.getData('text/plain').replace(/\r\n/g, '\n');
      const file = e.clipboardData.files[0];
      const colors = new Set();
      if (file?.type === 'image/png') {
        const image = await createImageBitmap(file);
        const c = new OffscreenCanvas(image.width, image.height).getContext('2d');
        c.drawImage(image, 0, 0);
        const data = c.getImageData(0, 0, image.width, image.height).data;
        for (let i = 0; i < data.length; i += 32) colors.add(data.slice(i, i + 3).join(','));
        image.close();
      }
      resolve({ text, image: file?.type, colors: [...colors] });
    }, { once: true }));
  });
  await page.keyboard.down('Control');
  await page.keyboard.press('v');
  await page.keyboard.up('Control');
  return page.evaluate(() => window.pasted);
}

try {
  const page = await browser.newPage();
  await page.goto(pageUrl, { waitUntil: 'load' });

  await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/background.js'));
  const extensions = await browser.extensions();
  const ext = [...extensions.values()][0];
  check('extension registered', Boolean(ext), ext?.id);

  // --- First popup: run a full extraction ---
  const popup = await openPopup(page, ext);
  check('popup opened', Boolean(popup), popup.url());
  const identity = await popup.evaluate(async () => {
    const icon = document.querySelector('header img');
    await icon?.decode();
    return {
      name: chrome.runtime.getManifest().name,
      heading: document.querySelector('h1')?.textContent.trim(),
      action: document.querySelector('#extract')?.textContent.trim(),
      lang: document.documentElement.lang,
      images: document.querySelector('.image-option span > span')?.textContent.trim(),
      icon: icon?.naturalWidth,
      fits: document.documentElement.scrollWidth <= window.innerWidth,
    };
  });
  check('manifest and popup identify Copy Web to Markdown',
    identity.name === 'Copy Web to Markdown' && identity.heading === identity.name);
  check('popup icon loads and controls fit', identity.icon > 0 && identity.fits);
  check('popup stays in English across browser locales', identity.lang === 'en' && identity.images === 'Include images');
  check('primary action names the clipboard format', identity.action === 'Copy as Markdown');

  const host = await popup.$eval('#page-host', (n) => n.textContent);
  check('popup shows page host', host === '127.0.0.1', `host=${host}`);

  const disabled = await popup.$eval('#extract', (n) => n.disabled);
  check('extract button enabled', !disabled);

  await popup.click('#extract');
  await popup.waitForFunction(
    () => !document.querySelector('#result')?.hidden,
    { timeout: 90000, polling: 300 },
  );
  const stats = await popup.$eval('#stats', (n) => n.textContent);
  const status = await popup.$eval('#status', (n) => `${n.dataset.tone}: ${n.textContent}`);
  const preview = await popup.$eval('#preview-text', (n) => n.value);
  const logCount = await popup.$eval('#log-count', (n) => Number(n.textContent));

  check('stats mention docs profile', (stats ?? '').includes('profile: docs'), stats ?? '');
  check('markdown preview has h1', preview.includes('# Getting Started'));
  check('normal Markdown omits debug branding', !/^extractor:/m.test(preview));
  check('markdown preview has fence', preview.includes('```'));
  check('progress log populated', logCount > 0, `${logCount} entries`);
  check(
    'final status is ok/warn (copied or copy-hint)',
    /^(ok|warn):/.test(status ?? ''),
    status ?? '',
  );

  // --- Second popup: cached-result recovery ---
  await popup.close();
  const plain = await paste(page);
  check('default paste is plain Markdown only', plain.text === preview && !plain.image);
  const popup2 = await openPopup(page, ext);
  await popup2.waitForFunction(
    () => !document.querySelector('#result')?.hidden,
    { timeout: 5000, polling: 200 },
  );
  const status2 = await popup2.$eval('#status', (n) => n.textContent);
  const preview2 = await popup2.$eval('#preview-text', (n) => n.value);
  check('reopened popup recovers cached result', preview2.includes('# Getting Started'));
  check(
    'cached status says previous extraction',
    (status2 ?? '').includes('previous extraction'),
    status2 ?? '',
  );
  const shortcutLabel=await popup2.$eval('#shortcut-label',el=>el.textContent);
  check('shortcut label shows actual Alt+C binding',shortcutLabel.includes('Alt+C'),shortcutLabel);
  const images = await popup2.$('#with-images');
  check('images are opt in', Boolean(images) && !(await images.evaluate(el => el.checked)));
  if (images) {
    await images.click();
    await popup2.click('#copy');
    await popup2.waitForFunction(() => ['ok','warn','error'].includes(document.querySelector('#status').dataset.tone));
    const report = await popup2.$eval('#status', el => el.textContent);
    check('reports the missing image and two copied', report.includes('2 of 3'), report);
    await popup2.close();
    const rich = await paste(page);
    check('rich paste preserves Markdown', rich.text === preview);
    check('paste includes both pictures, excludes hidden image', rich.image === 'image/png' &&
      rich.colors.includes('255,0,0') && rich.colors.includes('0,0,255') && !rich.colors.includes('0,128,0'));
    await page.evaluate(() => document.querySelectorAll('img').forEach(img => img.remove()));
    const empty = await openPopup(page, ext);
    await empty.click('#with-images');
    await empty.click('#extract');
    await empty.waitForFunction(() => document.querySelector('#status').dataset.tone === 'warn');
    const text = await empty.$eval('#preview-text', el => el.value);
    await empty.close();
    const fallback = await paste(page);
    check('no images: Markdown still copied, no stale picture', text.includes('# Getting Started') &&
      fallback.text === text && !fallback.image);
  } else {
    await popup2.close();
  }
  const settings = await openPopup(page, ext);
  await settings.click('#configure-shortcut');
  const shortcuts=await browser.waitForTarget(t=>t.url()==='chrome://extensions/shortcuts');
  check('Configure shortcut opens browser shortcut settings',Boolean(shortcuts));
} finally {
  await browser.close().catch(() => {});
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
