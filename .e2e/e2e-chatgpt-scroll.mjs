import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({executablePath: process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'), pipe:true});
try {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', req => req.respond({contentType:'text/html', body:`<title>Thread</title><main class="thread-scroll-container" style="height:300px;overflow:auto"><div style="height:6000px;position:relative"></div></main><script>
    const pane = document.querySelector('main');
    function mount() {
      const first = Math.floor(pane.scrollTop/200);
      pane.firstChild.replaceChildren();
      for(let i=first;i<Math.min(30,first+3);i++) {
        const turn=document.createElement('div');
        turn.dataset.turnKey='turn-'+i;
        turn.style='position:absolute;top:'+i*200+'px;height:200px';
        turn.innerHTML='<p>Transcript message '+i+' marker</p>';
        if(i===15) {
          const button=document.createElement('button');
          button.textContent='Show full message';
          button.onclick=()=>{ turn.querySelector('p').textContent += ' FULL_EXPANDED_TEXT'; button.remove(); };
          turn.append(button);
        }
        pane.firstChild.append(turn);
      }
    }
    pane.scrollTop=1800;
    mount();
    pane.onscroll=mount;
  </script>`}));
  await page.goto('https://chatgpt.com/c/fixture');
  await page.addScriptTag({path:'.output/agent/page2ai-agent.js'});
  const result = await page.evaluate(()=>window.__page2aiAgent.extract({profile:'dashboard'}));
  assert.equal(result.status,'ok',result.error?.message);
  assert.deepEqual([...result.markdown.matchAll(/Transcript message (\d+) marker/g)].map(m=>Number(m[1])),Array.from({length:21},(_,i)=>i+9));
  assert.match(result.markdown,/FULL_EXPANDED_TEXT/);
  assert.equal(await page.$eval('main',e=>e.scrollTop),1800);
  await page.$eval('main',e=>e.scrollTop=0);
  const fromTop = await page.evaluate(()=>window.__page2aiAgent.extract({profile:'docs'}));
  assert.equal(fromTop.status,'ok',fromTop.error?.message);
  assert.deepEqual([...fromTop.markdown.matchAll(/Transcript message (\d+) marker/g)].map(m=>Number(m[1])),Array.from({length:30},(_,i)=>i));
  assert.match(fromTop.markdown,/FULL_EXPANDED_TEXT/);
  console.log('From the top all 30 messages are captured in order');
  console.log('All 21 requested messages exactly once in order, original position restored');
} finally { await browser.close(); }
