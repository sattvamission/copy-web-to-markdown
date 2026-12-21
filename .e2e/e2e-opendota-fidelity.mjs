import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import puppeteer from 'puppeteer-core';

const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome'].find(x=>x&&existsSync(x));
const browser=await puppeteer.launch({executablePath:chrome,headless:true,pipe:process.platform==='win32'});
try{
 const page=await browser.newPage();
 await page.setRequestInterception(true);
 page.on('request',req=>req.abort());
 const asset='https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/';
 const row=(vals)=>'<tr>'+vals.map(x=>'<td>'+x+'</td>').join('')+'</tr>';
 const head=['Player','POS','LVL','K','D','A','LH','/','DN','NET','GPM','/','XPM','HD','TD','HH','Items','','','Buffs'];
 const player='<img alt="" src="'+asset+'heroes/hoodwink.png?"><a href="/players/123">sematary</a>';
 const items='<img alt="" src="'+asset+'items/black_king_bar.png"> 14:04 <img alt="image" src="'+asset+'items/blink.png"> 36:26';
 const scores=[player,'4','28','5','6','22','137','/','3','18.5k','363','/','786','21.6k','132','445',items,'','',''];
 const total=['','','145','38','29','81','2.4k','/','47','162.1k','2.9k','/','4.6k','157k','21.6k','4.3k','','','',''];
 const table='<table><thead><tr>'+head.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+row(scores)+row(total)+'</tbody></table>';
 const lead='CyberHero has won the match after 66 minutes and 54 seconds of continuous play. ';
 await page.setContent('<main><div role="tablist"><a href="#overview">Overview</a><a href="#benchmarks">Benchmarks</a><a href="#draft">Draft</a></div></main>'+
  '<h1>CyberHero Victory</h1><h2>CyberHero - Overview</h2><p>'+lead.repeat(22)+'</p>'+table+
  '<h2>Froglings - Overview</h2><p>Team statistics appear in the table above.</p>'+
  '<img alt="" src="'+asset+'abilities/hoodwink_sharpshooter.png">'+
  '<img alt="Official map" src="https://example.com/assets/map.svg">'+
  '<img alt="" src="https://example.com/assets/3ae1b6caf7deadbeef01983abc756fee.svg">');
 const agent=readFileSync('.output/agent/page2ai-agent.fn.js','utf8');
 const result=await page.evaluate('('+agent+')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"auto"}})');
 assert.equal(result.status,'ok',JSON.stringify(result.error));
 const md=result.markdown;
 assert.ok(md.includes('CyberHero - Overview'),'scoreboard heading');
 assert.ok(md.includes('| LH/DN |'),'LH/DN must be one header');
 assert.ok(md.includes('| GPM/XPM |'),'GPM/XPM must be one header');
 assert.ok(md.includes('| 137/3 |'),'last hits and denies stay paired');
 assert.ok(md.includes('| 363/786 |'),'GPM/XPM values stay paired');
 assert.ok(md.includes('| 2.4k/47 |'),'summary line stays paired');
 assert.ok(md.includes('![Hoodwink]('+asset+'heroes/hoodwink.png?)'),'hero name recovered from asset URL');
 assert.ok(md.includes('![Black King Bar]('+asset+'items/black_king_bar.png)'),'item name recovered from asset URL');
 assert.ok(md.includes('![Blink]('+asset+'items/blink.png)'),'generic alt is overridden by meaningful filename');
 assert.ok(md.includes('![Hoodwink Sharpshooter]('+asset+'abilities/hoodwink_sharpshooter.png)'),'ability recovered');
 assert.ok(md.includes('![Official map](https://example.com/assets/map.svg)'),'real alt is never overridden');
 assert.ok(md.includes('![image](https://example.com/assets/3ae1b6caf7deadbeef01983abc756fee.svg)'),'opaque asset has no invented label');
 assert.ok(!md.includes('client_render_wait: "timeout"'),'nav-only <main> must not cause false SPA timeout');
 assert.ok(!md.includes('<!-- AI: MAIN CONTENT END -->'),'navigation-only <main> must not mislabel scoreboards as outside main content');
 const normalizedHeader=md.split('\n').find(x=>x.includes('| LH/DN |'));
 assert.equal((normalizedHeader?.match(/\|/g)||[]).length, 17,'20 physical columns normalized to 16 semantic columns');
 console.log('PASS OpenDota scoreboard: meaningful image labels, combined metric columns, no false SPA timeout');
 console.log('HEADER',normalizedHeader);
 console.log('SPA',md.split('\n').filter(x=>x.includes('client_render_wait')).join(' | ')||'static');
}finally{await browser.close()}
