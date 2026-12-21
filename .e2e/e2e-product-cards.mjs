import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { joinSeparatedCurrencyAmounts } from '../lib/core/md-postprocess.ts';

// Check the postprocessor independently, including preservation of code fences.
const sample = '185\n\nkr\n\n7022\nkr\n\n\x60\x60\x60text\n42\nkr\n\x60\x60\x60';
const cleaned = joinSeparatedCurrencyAmounts(sample);
assert.match(cleaned, /185 kr/);
assert.match(cleaned, /7022 kr/);
assert.ok(cleaned.includes('\x60\x60\x60text\n42\nkr\n\x60\x60\x60'), cleaned);

const html = `<!doctype html><html lang="sv"><head><title>Product card extraction</title></head><body>
<main><h1>Vedeldat Bastuaggregat Pro 36 Harvia</h1>
<section aria-label="Komplettera med">
<form method="get"><article>
  <a href="/pro26"><img alt="Vedeldat Bastuaggregat Pro 26 Harvia" src="/image.png">Harvia Pro 26</a>
  <div class="price"><span aria-hidden="true">8105</span><span>kr</span></div>
  <button type="button">Lägg i varukorg</button>
</article></form>
<form method="get"><article><a href="/stones">Bastusten Harvia</a>
  <div class="price"><span aria-hidden="true">185</span><span>kr</span></div>
  <button type="button">Lägg i varukorg</button>
</article></form>
<form method="post" action="/checkout"><input name="sku" value="ABC" aria-label="SKU">
<button type="submit">Buy</button></form>
</section></main></body></html>`;
const server=createServer((_req,res)=>{res.setHeader('content-type','text/html;charset=utf-8');res.end(html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const executable=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>p&&existsSync(p));
assert.ok(executable,'Chrome not found');
const browser=await puppeteer.launch({executablePath:executable,headless:true,pipe:process.platform==='win32',
  enableExtensions:[path.resolve(process.env.PAGE2AI_TEST_EXTENSION_DIR || '.output/chrome-mv3-e2e')]});
try {
  const target=await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('/background.js'));
  const sw=await target.worker();
  const page=await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/product`);
  await page.bringToFront();
  const tabId=await sw.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0].id);
  const extensionId=new URL(target.url()).host;
  const driver=await browser.newPage();
  await driver.goto(`chrome-extension://${extensionId}/popup.html`);
  const ack=await driver.evaluate(id=>chrome.runtime.sendMessage({
    type:'PAGE2AI_EXTRACT',tabId:id,options:{profile:'marketing'}
  }),tabId);
  assert.equal(ack?.ok,true,JSON.stringify(ack));
  const deadline=Date.now()+25000;let result;
  while(Date.now()<deadline){
    const saved=await sw.evaluate(async id=>(await chrome.storage.session.get(`result:${id}`))[`result:${id}`],tabId);
    if(saved?.result){result=saved.result;break;}
    await new Promise(resolve=>setTimeout(resolve,150));
  }
  assert.ok(result,'Extractor result not stored');
  assert.equal(result.status,'ok',result.error?.message);
  const md=result.markdown;
  assert.match(md,/Harvia Pro 26/);
  assert.match(md,/Bastusten Harvia/);
  assert.match(md,/8105 kr/);
  assert.match(md,/185 kr/);
  assert.doesNotMatch(md,/AI_STEP_MARKER: (?:185|8105)/);
  assert.doesNotMatch(md,/AI_VISUAL_ONLY/);
  assert.doesNotMatch(md,/Form \d+: \x60GET\x60/);
  assert.match(md,/Form \d+: \x60POST\x60/);
  assert.match(md,/\*\*SKU\*\*:/);
  assert.match(md,/Lägg i varukorg/);
  console.log('PASS product card prices, meaningful form, no self-GET form noise, links & content');
} finally {await browser.close();server.close();}
