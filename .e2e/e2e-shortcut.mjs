import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const server=createServer((req,res)=>{res.setHeader('content-type','text/html');res.end('<title>Shortcut test</title><main><h1>Shortcut test</h1><input id="editor" value="keep this selection"><details><summary>More</summary><p>FULL-PAGE-SHORTCUT-MARKER</p></details></main>')});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await puppeteer.launch({executablePath:[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome'].find(p=>p&&existsSync(p)),headless:true,pipe:true,enableExtensions:[path.resolve('.output/chrome-mv3-e2e')]});
try{
 const target=await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('/background.js'));
 const sw=await target.worker();
 const commands=await sw.evaluate(()=>chrome.commands.getAll());
 assert.equal(commands.find(c=>c.name==='copy-page')?.shortcut,'Alt+C','Alt+C must be registered');
 const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}/docs/shortcut-test`);await page.bringToFront();
 await page.$eval('#editor',el=>{el.focus();el.setSelectionRange(2,7)});
 const tabId=await sw.evaluate(async()=> (await chrome.tabs.query({active:true,currentWindow:true}))[0].id);
 // Browser accelerators aren't delivered by CDP keyboard events. Exercise the same background pipeline.
 const extensionId=new URL(target.url()).host;
 const driver=await browser.newPage();await driver.goto(`chrome-extension://${extensionId}/popup.html`);
 await driver.waitForFunction(()=>document.querySelector('#extract')?.disabled===true);
 await page.bringToFront();
 const ack=await driver.evaluate(id=>chrome.runtime.sendMessage({type:'PAGE2AI_EXTRACT',tabId:id,options:{profile:'auto'},copyToClipboard:true}),tabId);
 assert.equal(ack?.ok,true,JSON.stringify(ack));
 // The visible notice belongs to the page, is top-centered, and never blocks clicks.
 await page.waitForSelector('[data-page2ai-progress-host]',{timeout:5000});
 const notice=await page.$eval('[data-page2ai-progress-host]',el=>{
  const rect=el.getBoundingClientRect();
  return {center:rect.left+rect.width/2,viewport:innerWidth/2,top:rect.top,events:getComputedStyle(el).pointerEvents,text:el.shadowRoot?.querySelector('[role="status"]')?.textContent};
 });
 assert.ok(Math.abs(notice.center-notice.viewport)<2,JSON.stringify(notice));
 assert.ok(notice.top>=0&&notice.top<65,JSON.stringify(notice));
 assert.equal(notice.events,'none');
 const ru=await sw.evaluate(()=>chrome.i18n.getUILanguage().startsWith('ru'));
 assert.ok(ru ? /Копирование страницы|Готово/.test(notice.text) : /Copying page|Page ready/.test(notice.text),JSON.stringify(notice));
 const deadline=Date.now()+30000;
 let badge='';
 while(Date.now()<deadline){badge=await sw.evaluate(id=>chrome.action.getBadgeText({tabId:id}),tabId);if(badge==='✓'||badge==='!')break;await new Promise(r=>setTimeout(r,200));}
 assert.equal(badge,'✓',JSON.stringify(await sw.evaluate(async id=>({cached:await chrome.storage.session.get(`result:${id}`),tabs:await chrome.tabs.query({}),title:await chrome.action.getTitle({tabId:id})}),tabId)));
 assert.equal(await page.$eval('details',el=>el.open),false);
 assert.deepEqual(await page.$eval('#editor',el=>[document.activeElement===el,el.selectionStart,el.selectionEnd]),[true,2,7]);
 // Also verify the fallback used when a page has no Clipboard API, before granting any read permission.
 await page.evaluate(()=>{const p=document.createElement('p');p.textContent='SECOND-COPY-MARKER';document.querySelector('main').append(p)});
 await sw.evaluate(async id=>{
  await chrome.action.setBadgeText({tabId:id,text:''});
  await chrome.scripting.executeScript({target:{tabId:id},func:()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true})});
 },tabId);
 await driver.evaluate(id=>chrome.runtime.sendMessage({type:'PAGE2AI_EXTRACT',tabId:id,options:{profile:'auto'},copyToClipboard:true}),tabId);
 const fallbackDeadline=Date.now()+30000;badge='';
 while(Date.now()<fallbackDeadline){badge=await sw.evaluate(id=>chrome.action.getBadgeText({tabId:id}),tabId);if(badge==='✓'||badge==='!')break;await new Promise(r=>setTimeout(r,200));}
 assert.equal(badge,'✓','fallback must copy successfully');
 assert.deepEqual(await page.$eval('#editor',el=>[document.activeElement===el,el.selectionStart,el.selectionEnd]),[true,2,7]);
 // Grant read permission only after copying succeeds, so it cannot help the write under test.
 await browser.defaultBrowserContext().overridePermissions(new URL(page.url()).origin,['clipboard-read']);
 const clipboard=await page.evaluate(()=>navigator.clipboard.readText());
 assert.ok(clipboard.includes('FULL-PAGE-SHORTCUT-MARKER'));
 assert.ok(clipboard.includes('SECOND-COPY-MARKER'));
 console.log('PASS Alt+C registration, full-copy pipeline, clipboard fallback, restored focus/selection');
}finally{await browser.close();server.close()}
