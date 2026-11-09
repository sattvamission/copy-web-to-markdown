import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium']
 .find(p=>p&&existsSync(p));
const browser=await puppeteer.launch({executablePath:chrome,headless:true,pipe:process.platform==='win32'});
try {
 const page=await browser.newPage();
 await page.setRequestInterception(true);
 page.on('request',req=>req.abort());
 const agent=readFileSync('.output/agent/page2ai-agent.fn.js','utf8');
 await page.setContent([
  '<main><h1>ARIA controls</h1><fieldset><legend>Sandwich Condiments</legend>',
  '<div role="checkbox" aria-checked="mixed">All condiments</div>',
  '<ul><li><label><input id="lettuce" type="checkbox" checked>Lettuce</label></li>',
  '<li><label><input id="tomato" type="checkbox" checked>Tomato</label></li>',
  '<li><label><input id="mustard" type="checkbox">Mustard</label></li>',
  '<li><label><input id="sprouts" type="checkbox">Sprouts</label></li></ul></fieldset>',
  '<section role="group" aria-label="Environmental Controls">',
  '<button role="switch" aria-checked="false"><span class="label">Living Room Lights</span>',
  '<svg aria-hidden="true"><title>Decorative graphics</title></svg>',
  '<span aria-hidden="true">On Off</span></button></section>',
  '<span id="favorite-label">Favorite Fruit</span>',
  '<div role="combobox" aria-controls="fruit-options" aria-labelledby="favorite-label" aria-expanded="false">Choose a Fruit</div>',
  '<ul role="listbox" id="fruit-options" hidden>',
  '<li role="option" aria-selected="false">Apple</li><li role="option" aria-selected="true">Banana</li>',
  '<li role="option" aria-selected="false">Pear</li></ul>',
  '<div role="tablist"><button role="tab" id="t1" aria-selected="false" aria-controls="p1">First Tab</button>',
  '<button role="tab" id="t2" aria-selected="true" aria-controls="p2">Second Tab</button></div>',
  '<section role="tabpanel" id="p1" hidden>First content</section>',
  '<section role="tabpanel" id="p2">Second content</section>',
  '</main>'
 ].join(''));
 const extract=async()=> {
   const result=await page.evaluate('('+agent+')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"off"}})');
   assert.equal(result.status,'ok',JSON.stringify(result.error));
   return result.markdown.split('<!-- AI: PAGE CONTENT END -->')[0];
 };
 const first=await extract();
 assert.match(first,/\*\*All condiments\*\*: indeterminate/,'ARIA mixed state with name from text content');
 for(const [name,state] of [['Lettuce','checked'],['Tomato','checked'],['Mustard','unchecked'],['Sprouts','unchecked']])
   assert.match(first,new RegExp('\\*\\*'+name+'\\*\\*: '+state));
 assert.match(first,/\*\*Living Room Lights\*\*: unchecked/,'role=switch name excludes hidden SVG and state words');
 assert.ok(!first.includes('Living Room Lights On Off'),'ARIA hidden decorative content excluded from label');
 assert.match(first,/\*\*Favorite Fruit\*\*: Banana \(expanded:false\)/,'external listbox selected option read via aria-controls');
 assert.match(first,/\[Tab Button: Second Tab \| active\]/,'selected tab labelled');
 assert.ok(!first.includes('[Tab Button: First Tab | active]'),'unselected tab not falsely labelled');
 const after=await page.evaluate(()=>({
   selection:document.getElementById('t2').getAttribute('aria-selected'),
   group:document.querySelector('div[role=checkbox]').getAttribute('aria-checked')
 }));
 assert.equal(after.selection,'true'); assert.equal(after.group,'mixed');
 await page.evaluate(()=>{
   document.querySelector('div[role=checkbox]').setAttribute('aria-checked','true');
   for(const el of document.querySelectorAll('fieldset input')) el.checked=true;
   document.querySelector('button[role=switch]').setAttribute('aria-checked','true');
   document.querySelector('#fruit-options [aria-selected=true]').setAttribute('aria-selected','false');
   document.querySelector('#fruit-options [role=option]').setAttribute('aria-selected','true');
   document.querySelector('div[role=combobox]').textContent='Apple';
   document.querySelector('#t2').setAttribute('aria-selected','false');
   document.querySelector('#t1').setAttribute('aria-selected','true');
 });
 const second=await extract();
 assert.match(second,/\*\*All condiments\*\*: checked/);
 assert.match(second,/\*\*Mustard\*\*: checked/);
 assert.match(second,/\*\*Living Room Lights\*\*: checked/);
 assert.match(second,/\*\*Favorite Fruit\*\*: Apple \(expanded:false\)/);
 assert.match(second,/\[Tab Button: First Tab \| active\]/);
 console.log('PASS: ARIA mixed/checked groups, accessible switch name, external combobox selection, active tabs');
}finally{await browser.close();}
