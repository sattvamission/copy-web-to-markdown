import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const browser=await puppeteer.launch({executablePath:chrome,headless:true,pipe:process.platform==='win32'});
try {
  const p=await browser.newPage();
  await p.setViewport({width:1280,height:900});
  await p.setRequestInterception(true); p.on('request',req=>req.abort());
  await p.setContent('<main><h1>Shadow component dashboard</h1><dkm-mina-sidor></dkm-mina-sidor></main>');
  await p.evaluate(()=>{
    const dash=document.querySelector('dkm-mina-sidor').attachShadow({mode:'open'});
    dash.innerHTML='<div style="padding:20px"><h2>Att göra</h2><dkm-calendar date="2026-11-12"></dkm-calendar>'+
      '<h2>Tidigare händelser</h2><section id="events"><div role="row" id="history-row">'+
      '<span>2026-09-25</span><span>Declaration submitted</span><skv-button></skv-button></div>'+
      '<div role="row" id="details-row" style="display:none"><p>Hidden existing information about the submission.</p>'+
      '<dkm-skv-link>See submitted declaration</dkm-skv-link></div></section>'+
      '<h2>Digital mailbox</h2><dkm-accordion></dkm-accordion>'+
      '<dkm-skv-link>Manage reminders</dkm-skv-link>'+
      '<a href="/home"><img alt="Official logo" src="data:image/svg+xml,'+'Z'.repeat(2100)+'"></a></div>';
    const calendar=dash.querySelector('dkm-calendar').attachShadow({mode:'open'});
    calendar.innerHTML='<a href="/tax"><skv-datebox date="2026-11-12"></skv-datebox><h3>Submit declaration</h3></a>';
    dash.querySelector('skv-button').attachShadow({mode:'open'}).innerHTML='<button aria-label="Expand row" aria-expanded="false" style="width:80px;height:42px">Expand row</button>';
    dash.querySelector('dkm-accordion').attachShadow({mode:'open'}).innerHTML='<button aria-expanded="false" aria-controls="hidden-mail">Digital mailbox</button><section id="hidden-mail" style="display:none">Not loaded</section>';
    for(const link of dash.querySelectorAll('dkm-skv-link'))link.attachShadow({mode:'open'}).innerHTML='<a href="/'+(link.textContent.includes('reminders')?'settings':'submitted')+'"><slot></slot></a>';
    calendar.querySelector('skv-datebox').attachShadow({mode:'open'}).innerHTML='<span>12 Nov</span>';
  });
  const agent=readFileSync('.output/agent/page2ai-agent.fn.js','utf8');
  const result=await p.evaluate('('+agent+')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"off"}})');
  assert.equal(result.status,'ok',JSON.stringify(result.error));
  const md=result.markdown;
  const main=md.split('<!-- AI: PAGE CONTENT END -->')[0];
  for(const fragment of ['**Date:** 2026-11-12', '[Submit declaration]','**Collapsed details (not visible):** Hidden existing information about the submission.','[See submitted declaration]','[Manage reminders]','expanded:false']){
    assert.ok(main.includes(fragment),fragment+' missing from '+main.slice(-2200));
  }
  assert.equal((main.match(/\*\*Date:\*\* 2026-11-12/g)||[]).length,1,'date should not duplicate in inner datebox');
  assert.ok(!main.includes('data:image/svg+xml'),'inline logo must not bloat output');
  assert.match(main,/\[Official logo\]\((?:https?:\/\/[^)]*)?\/home\)/,'logo alt and navigation kept');
  assert.ok(!main.includes('[Button: Expand row | obscured:overlapped]'),'shadow button must not be marked covered');
  assert.ok(main.includes('expanded:false'),'collapsed accordion remains flagged as closed');
  assert.match(md,/composed_visible_text_chars \(baseline\): \d+/,'shadow-aware quality baseline');
  console.log('PASS: semantic date, closed row existing content, slotted links, button states, shadow hit testing, compact SVG, baseline');
  console.log('QUALITY',md.split('\n').filter(x=>x.includes('baseline')||x.includes('ratio_status')).join(' | '));

  // Web-component dashboard: the light DOM contains zero text and zero
  // ordinary content blocks. A fully rendered open Shadow DOM must NOT cause
  // client_render_wait:timeout with the spurious "0 -> 0" signal.
  await p.setContent('<main><shadow-app></shadow-app></main>');
  await p.evaluate(() => {
    const root = document.querySelector('shadow-app').attachShadow({mode:'open'});
    root.innerHTML = '<section><h1>Ready Shadow Dashboard</h1><p>' +
      'A meaningful administrative dashboard has been rendered with a useful, ' +
      'stable status summary and the latest changes already visible in Shadow DOM.' +
      '</p></section>';
  });
  const readyResult = await p.evaluate('('+agent+')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"auto"}})');
  assert.equal(readyResult.status, 'ok');
  assert.ok(readyResult.markdown.includes('Ready Shadow Dashboard'));
  assert.ok(!readyResult.markdown.includes('client_render_wait: "timeout"'),
    'ready Shadow DOM must not be treated as an empty shell');
  console.log('PASS: already-rendered pure-Shadow DOM does not time out');

  // Also test genuinely delayed content and a loading indicator INSIDE the
  // Shadow DOM, not in the document's light DOM.
  await p.setContent('<main><shadow-app></shadow-app></main>');
  await p.evaluate(() => {
    const root = document.querySelector('shadow-app').attachShadow({mode:'open'});
    root.innerHTML = '<div class="loading" style="height:20px">Loading</div>';
    setTimeout(() => {
      root.innerHTML = '<section><h1>Loaded Later Through Shadow DOM</h1>' +
        '<p>Real asynchronous content from a nested component has arrived and ' +
        'is ready to be copied with no stale loading indicator.</p></section>';
    }, 450);
  });
  const late = await p.evaluate('('+agent+')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"auto",spaMaxWaitMs:4000,spaPollIntervalMs:100,spaStableSamples:2,spaMinContentChars:100}})');
  assert.equal(late.status,'ok');
  assert.ok(late.markdown.includes('Loaded Later Through Shadow DOM'),'late content should be included');
  assert.ok(!late.markdown.includes('client_render_wait: "timeout"'),'late Shadow DOM should reach ready');
  console.log('PASS: loading indicator inside Shadow DOM blocks early exit, delayed content captured');
} finally {await browser.close();}
