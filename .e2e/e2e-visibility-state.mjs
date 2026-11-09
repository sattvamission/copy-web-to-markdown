import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const chrome = [process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const browser = await puppeteer.launch({executablePath:chrome,headless:true,pipe:process.platform==='win32'});
try {
  const page=await browser.newPage();
  await page.setViewport({width:1200,height:900});
  await page.setRequestInterception(true);
  page.on('request', req=>req.abort());
  await page.setContent('<main><h1>Visibility test</h1><table><tbody>'+
    '<tr><td><button id="hide">Hide</button></td><td><button id="removed">Removed</button></td>'+
    '<td><button id="zero">Zero Width</button></td><td style="position:relative"><button id="covered">Overlapped</button></td></tr>'+
    '<tr><td><button id="opacity">Opacity 0</button></td><td><button id="visibility">Visibility Hidden</button></td>'+
    '<td><button id="display">Display None</button></td><td><button id="offscreen">Offscreen</button></td></tr>'+
    '</tbody></table><div id="transparentParent"><button id="child">Hidden ancestor</button></div>'+
    '<div style="height:1300px"></div><button id="below">Below fold</button></main>');
  const agent=readFileSync('.output/agent/page2ai-agent.fn.js','utf8');
  const extract=()=>page.evaluate('('+agent+')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"off"}})');
  const pre=(await extract()).markdown;
  for (const name of ['Hide','Removed','Zero Width','Overlapped','Opacity 0','Visibility Hidden','Display None','Offscreen']) {
    assert.ok(pre.includes('Button: '+name), 'all buttons visible before: '+name);
  }
  assert.ok(!pre.includes('invisible:'), 'no false invisible marker before Hide');
  await page.evaluate(()=>{
    document.getElementById('removed').remove();
    document.getElementById('zero').style.width='0px';
    document.getElementById('zero').style.padding='0';
    document.getElementById('zero').style.border='0';
    document.getElementById('opacity').style.opacity='0';
    document.getElementById('visibility').style.visibility='hidden';
    document.getElementById('display').style.display='none';
    const far=document.getElementById('offscreen');
    far.style.position='absolute'; far.style.top='-9999px'; far.style.left='-9999px';
    document.getElementById('transparentParent').style.opacity='0';
    const covered=document.getElementById('covered'), r=covered.getBoundingClientRect();
    const layer=document.createElement('div');
    layer.id='overlay';
    Object.assign(layer.style,{position:'absolute',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',backgroundColor:'white',zIndex:'9999'});
    document.body.appendChild(layer);
  });
  const after=(await extract()).markdown;
  assert.ok(!after.includes('Button: Removed'), 'removed control gone');
  assert.ok(!after.includes('Button: Visibility Hidden'), 'visibility hidden omitted');
  assert.ok(!after.includes('Button: Display None'), 'display none omitted');
  assert.match(after,/Button: Zero Width[^\n]*invisible:zero-size/, 'zero-size annotated');
  assert.match(after,/Button: Overlapped[^\n]*obscured:overlapped/, 'covered annotated');
  assert.match(after,/Button: Opacity 0[^\n]*invisible:opacity-0/, 'opacity annotated');
  assert.match(after,/Button: Offscreen[^\n]*invisible:offscreen/, 'absolute negative offscreen annotated');
  assert.match(after,/Button: Hidden ancestor[^\n]*invisible:opacity-0/, 'ancestor opacity annotated');
  assert.match(after,/Button: Below fold/, 'normal below-the-fold content is kept');
  assert.ok(!/Button: Below fold[^\n]*invisible:offscreen/.test(after), 'normal below-fold is NOT falsely offscreen');
  assert.ok(after.includes('[Button: Hide]'), 'visible button kept without a false visibility marker');
  console.log('PASS: 8 visibility scenarios, ancestor opacity, ordinary below-fold buttons, no false flags');
} finally {await browser.close();}
