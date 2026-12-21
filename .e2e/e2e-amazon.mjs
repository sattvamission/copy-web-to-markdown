import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && existsSync(p)), headless: true, pipe: process.platform === 'win32' });
try {
 const page = await browser.newPage();
 await page.setRequestInterception(true);
 const html = `<title>Product</title><header>ACCOUNT-UI-NOISE</header><div id="dp"><h1 id="productTitle">Power cable</h1><p>Price 96.51</p>
 <div class="a-expander-container"><a class="a-expander-header" data-action="a-expander-toggle" aria-expanded="false" href="javascript:void(0)"><span class="a-expander-prompt">Item details</span></a><div class="a-expander-content" style="display:none"><table><tr><th>Model Number</th><td>MK3661</td></tr><tr><th>Country of Origin</th><td>China</td></tr><tr><th>Document</th><td><a href="https://example.com/manual.pdf">Manual</a></td></tr></table>
 <div class="a-expander-container"><a data-action="a-expander-toggle">More</a><div class="a-expander-content" style="display:none"><p>NESTED-DESCRIPTION</p></div></div></div></div>
 <ul><li><div><script>window.JS_NOISE_MARKER=1;</script><style>.CSS_NOISE_MARKER{color:red}</style><p>MEANINGFUL-TEXT</p></div></li><li><p>LIST-FIRST</p><p>LIST-CONTINUATION</p></li></ul>
 <table><tr><th>Multiline</th></tr><tr><td><p>First line</p><p>Second line</p>Break<br>here</td></tr></table>
 <ol>${Array.from({length:9},(_,i)=>`<li>Item ${i+1}</li>`).join('')}<li><p>TENTH-FIRST</p><p>TENTH-CONTINUATION</p></li></ol>
 <div aria-hidden="true"><span>VISIBLE-BADGE</span><script>ARIA_SCRIPT_NOISE()</script><style>.ARIA_CSS_NOISE{}</style></div>
 <div class="a-truncate"><span class="a-truncate-cut">Short...</span><span class="a-truncate-full" style="display:none">COMPLETE-LONG-DESCRIPTION</span></div>
 <div id="imageBlock"><div style="display:none"><img alt="Full photo description of Euro plug and C7 socket \\[front]" src="https://example.com/photo.jpg"><div role="img" aria-description="ACCESSIBLE-PHOTO-DESCRIPTION"></div><div aria-label="A long accessible description of a power plug with detailed dimensions and connector markings."></div></div></div><form><p>SELLER-DATA</p><input type="hidden" name="csrf_token" value="FORM-SECRET"></form>
 <ul><div data-hook="review"><span class="a-profile-name">Reader</span><a data-hook="review-title" href="/gp/customer-reviews/RTEST/ref=abc?ref_=tracking">Good cable</a><span data-hook="review-date">Reviewed on 3 November 2026</span><span data-hook="review-star-rating">5 out of 5</span><div data-hook="review-body"><p>REVIEW-PARAGRAPH-ONE</p><p>REVIEW-PARAGRAPH-TWO</p></div><div data-hook="helpfulVoteWidget">HELPFUL-UI-NOISE</div></div></ul>
 <ul><li><span><div data-hook="review"><span data-hook="review-title">Wrapped review</span><div data-hook="review-body"><p>WRAPPED-REVIEW-ONE</p><p>WRAPPED-REVIEW-TWO</p></div></div></span></li></ul>
 <a href="https://www.amazon.se/dp/B07Y1SG9VT/ref=abc?psc=1&amp;pd_rd_w=noise&amp;tag=adtag">Product link</a>
 <a href="/sspa/click?spc=AD-TRACKING-SECRET&amp;url=%2Fdp%2FB000000002%2Fref%3Dcampaign%3Fpd_rd_w%3Dnoise%26psc%3D1"><img alt="Identical recommendation title" src="https://example.com/recommendation.jpg">Identical recommendation title</a></div>`;
 page.on('request', r => r.isNavigationRequest() ? r.respond({ status:200,contentType:'text/html',body:html }) : r.abort());
 await page.goto('https://www.amazon.se/dp/B07Y1SG9VT');
 const before = await page.$$eval('.a-expander-content', els => els.map(el => el.getAttribute('style')));
 const agent=readFileSync('.output/agent/page2ai-agent.fn.js','utf8');
 const result=await page.evaluate(`(${agent})({overrides:{lazyLoadMode:'none',extractTabs:false,spaReadinessMode:'none'}})`);
 assert.equal(result.status,'ok');
 for(const marker of ['MK3661','China','NESTED-DESCRIPTION','MEANINGFUL-TEXT','VISIBLE-BADGE','Full photo description of Euro plug and C7 socket','https://example.com/manual.pdf','COMPLETE-LONG-DESCRIPTION','SELLER-DATA','ACCESSIBLE-PHOTO-DESCRIPTION','A long accessible description of a power plug with detailed dimensions and connector markings.']) assert.ok(result.markdown.includes(marker),`lost ${marker}`);
 for(const marker of ['JS_NOISE_MARKER','CSS_NOISE_MARKER','ARIA_SCRIPT_NOISE','ARIA_CSS_NOISE','ACCOUNT-UI-NOISE','HELPFUL-UI-NOISE','javascript:','pd_rd_w=','adtag','Short...','FORM-SECRET','FORM START','## Appendix','AD-TRACKING-SECRET','sspa/click']) assert.ok(!result.markdown.includes(marker),`leaked ${marker}`);
 assert.ok(result.markdown.includes('C7 socket ' + '\\'.repeat(3) + '[front\\]]('), 'image labels preserve backslashes before brackets');
 assert.match(result.markdown,/### Good cable/);
 assert.match(result.markdown,/### Wrapped review/);
 assert.match(result.markdown,/WRAPPED-REVIEW-ONE\s*\n\s*\n\s*WRAPPED-REVIEW-TWO/);
 assert.match(result.markdown,/^- LIST-FIRST\n+ {3}LIST-CONTINUATION/m);
 assert.match(result.markdown,/^10\. TENTH-FIRST\n+ {4}TENTH-CONTINUATION/m);
 assert.match(result.markdown,/First line(?:<br>)+Second line(?:<br>)+Break<br>here/);
 assert.match(result.markdown,/REVIEW-PARAGRAPH-ONE\s*\n\s*\n\s*REVIEW-PARAGRAPH-TWO/);
 assert.ok(result.markdown.includes('https://www.amazon.se/dp/B07Y1SG9VT?psc=1'));
 assert.ok(result.markdown.includes('https://www.amazon.se/dp/B000000002?psc=1'));
 assert.equal(result.markdown.split('Identical recommendation title').length-1,1);
 assert.deepEqual(await page.$$eval('.a-expander-content', els=>els.map(el=>el.getAttribute('style'))),before);
 console.log('PASS Amazon: nested specs, images, review structure, clean scripts/CSS/UI/links and restored state');
} finally {await browser.close()}
