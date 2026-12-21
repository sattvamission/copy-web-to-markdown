import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync} from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const links=Array.from({length:35},(_,i)=>{
 const url='https://example.com/reference/'+i+'?very-long-legitimate-link='.padEnd(170,'x');
 return '<p><a href="'+url+'">Documentation item '+i+'</a> gives instructions for this category.</p>';
}).join('');
const html='<!doctype html><html><head><title>Link-rich knowledge</title></head><body><main><h1>Reference Links</h1>'+
 '<p>Links are page content, not over-extraction noise.</p>'+links+'</main></body></html>';
const server=createServer((_req,res)=>{res.setHeader('content-type','text/html;charset=utf-8');res.end(html)});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await puppeteer.launch({executablePath:['C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync),
 headless:true,pipe:process.platform==='win32',enableExtensions:[path.resolve('.output/chrome-mv3-e2e')]});
try{
 const target=await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('/background.js'));
 const sw=await target.worker();
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port+'/reference');
 await page.bringToFront();
 const tabId=await sw.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0].id);
 const extensionId=new URL(target.url()).host;
 const driver=await browser.newPage();
 await driver.goto('chrome-extension://'+extensionId+'/popup.html');
 const ack=await driver.evaluate(id=>chrome.runtime.sendMessage({type:'PAGE2AI_EXTRACT',tabId:id,options:{profile:'marketing'}}),tabId);
 assert.equal(ack?.ok,true,JSON.stringify(ack));
 const deadline=Date.now()+25000;let result;
 while(Date.now()<deadline){
  const stored=await sw.evaluate(async id=>(await chrome.storage.session.get('result:'+id))['result:'+id],tabId);
  if(stored?.result){result=stored.result;break;}
  await new Promise(r=>setTimeout(r,150));
 }
 assert.ok(result,'No result');
 assert.equal(result.status,'ok');
 assert.match(result.markdown,/Documentation item 34/);
 assert.ok(result.quality.ratio>2.5,'Test needs a real markup inflation > threshold: '+result.quality.ratio);
 assert.equal(result.quality.ratioStatus,'OK','Link URLs must not produce a false over-extraction alarm');
 assert.match(result.markdown,/<!-- semantic_to_body_ratio:/);
 console.log('PASS link-rich page raw ratio='+result.quality.ratio+' quality='+result.quality.ratioStatus);
}finally{await browser.close();server.close()}
