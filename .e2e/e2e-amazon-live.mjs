import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
const browser=await puppeteer.launch({executablePath:[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome'].find(p=>p&&existsSync(p)),headless:true,pipe:process.platform==='win32'});
try{
 const page=await browser.newPage();
 const snapshot=process.argv[2];
 if(snapshot){
  // Keep script bodies in the DOM to test that extraction excludes them, but do not execute them.
  const html=readFileSync(snapshot,'utf8').replace(/<script\b([^>]*)>/gi,(_,attributes)=>`<script${attributes.replace(/\s+type\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,'')} type="application/x-pagefullcopy-disabled">`);
  await page.setRequestInterception(true);
  page.on('request',request=>{
   if(request.isNavigationRequest()&&request.frame()===page.mainFrame()) return request.respond({status:200,contentType:'text/html',body:html});
   if(request.resourceType()==='stylesheet'&&new URL(request.url()).hostname==='m.media-amazon.com') return request.continue();
   return request.abort();
  });
 }
 await page.goto('https://www.amazon.se/-/en/dp/B07Y1SG9VT',{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForSelector('#productDetails_feature_div');
 await page.waitForSelector('[data-hook="review"]');
 const expected=await page.evaluate(()=>({
  cells:[...document.querySelectorAll('#productDetails_feature_div th,#productDetails_feature_div td')].map(el=>{const copy=el.cloneNode(true);copy.querySelectorAll('script,style,noscript,svg').forEach(e=>e.remove());return copy.textContent.trim()}).filter(Boolean),
  images:[...document.querySelectorAll('#imageBlock img,#aplus img,#productDescription img')].map(el=>el.alt).filter(t=>t&&t.length>20),
  descriptions:[...document.querySelectorAll('#productDescription p,#productDescription li,#aplus p,#aplus li')].map(el=>el.textContent.trim()).filter(Boolean),
  reviews:[...document.querySelectorAll('[data-hook="reviewRichContentContainer"], [data-hook="review-body"]')].map(el=>el.textContent.trim()).filter(Boolean),
  styles:[...document.querySelectorAll('#dp .a-expander-container,#dp .a-expander-content')].map(el=>el.getAttribute('style')||''),
 }));
 const agent=readFileSync('.output/agent/page2ai-agent.fn.js','utf8');
 const result=await page.evaluate(`(${agent})()`);
 assert.equal(result.status,'ok');
 const output=snapshot?'amazon-user':'amazon';
 mkdirSync('work',{recursive:true});writeFileSync(`work/${output}-full.md`,result.markdown);
 const normalize=t=>t.replace(/<br\s*\/?>/g,' ').replace(/\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/[\s|*`\\\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'');
 const markdown=normalize(result.markdown);
 for(const value of expected.cells) {
  // Amazon repeats the rating for screen readers. Check rating and count without requiring the duplicate.
  const values = /out of 5 stars/.test(value) ? value.match(/\d(?:[.,]\d)? out of 5 stars|\([\d,.]+\)/g) || [value] : [value];
  for (const content of values) assert.ok(markdown.includes(normalize(content)),`missing product detail: ${content.slice(0,120)}`);
 }
 for(const value of expected.images) assert.ok(markdown.includes(normalize(value)),`missing image description: ${value.slice(0,90)}`);
 for(const value of expected.descriptions) assert.ok(markdown.includes(normalize(value)),`missing product description: ${value.slice(0,90)}`);
 for(const value of expected.reviews) assert.ok(markdown.includes(normalize(value)),`missing review text: ${value.slice(0,90)}`);
 assert.ok(result.markdown.includes('MK3661'));
 for(const noise of ['FirebirdSpRendering','function logTechTermAssistMetric','window.P.','.atc-faceout','javascript:','Forms (technical layer)']) assert.ok(!result.markdown.includes(noise),`leaked ${noise}`);
 assert.deepEqual(await page.$$eval('#dp .a-expander-container,#dp .a-expander-content',els=>els.map(el=>el.getAttribute('style')||'')),expected.styles);
 mkdirSync('work',{recursive:true});writeFileSync(`work/${output}-full.md`,result.markdown);
 const report={status:'PASS',details:expected.cells.length,imageDescriptions:expected.images.length,descriptionBlocks:expected.descriptions.length,reviews:expected.reviews.length,markdownChars:result.markdown.length,quality:result.quality};
 writeFileSync(`work/${output}-verification.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser.close()}
