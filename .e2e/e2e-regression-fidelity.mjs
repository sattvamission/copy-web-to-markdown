import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(x => x && existsSync(x));
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, pipe: process.platform === 'win32' });
try {
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', req => req.abort());
  const agent = readFileSync('.output/agent/page2ai-agent.fn.js', 'utf8');
  await page.setContent(
    '<title>Files C:\\notes "today"</title><main><h1>Fidelity fixture</h1>' +
    '<pre data-title="C:\\notes\\readme.txt"><code>sample code</code></pre>' +
    '<form><label for="sel">Dropdown (select)<select id="sel" name="my-select">' +
      '<option>Open this select menu</option><option selected>Two</option><option>Three</option></select></label>' +
    '<label for="on">Checked checkbox</label><input id="on" type="checkbox" checked>' +
    '<label for="off">Default checkbox</label><input id="off" type="checkbox">' +
    '<label>Nested radio<input type="radio" name="choose" checked></label>' +
    '<label for="readonly">Readonly input</label><input id="readonly" value="Readonly value" readonly>' +
    '<label for="file">File input</label><input type="file" id="file">' +
    '<label for="notes">Notes</label><textarea id="notes">Original notes</textarea>' +
    '<label for="secret">Password</label><input id="secret" type="password" value="NEVER-REVEAL">' +
    '<label>Accept <a href="/terms">terms</a><input type="checkbox" checked></label>' +
    '<button type="submit" disabled>Submit</button>' +
    '<input type="submit" value="Search"><fieldset disabled><p><input type="reset" value="Clear"></p></fieldset>' +
    '<input type="image" alt="Find" value="PRIVATE-ID" width="32" height="32">' +
    '<input type="button" value="Preview"></form>' +
    '<div role="toolbar" aria-label="Playback"><p>' +
    '<button aria-pressed="true" aria-disabled="true">Mute</button>' +
    '<button aria-haspopup="true" aria-expanded="false">More</button>' +
    '<a role="button" href="/export">Export</a>' +
    '<a role="button" href="/files" aria-haspopup="menu" aria-expanded="false">Files</a></p></div>' +
    '<div role="dialog" aria-labelledby="heading"><h2 id="heading">Settings</h2>' +
    '<span id="close" hidden>Close settings</span><button aria-labelledby="close"><svg width="16" height="16"></svg></button>' +
    '<button><svg width="16" height="16"><title>Save settings</title></svg></button>' +
    '<a role="button" aria-expanded="false">Details</a>' +
    '<button aria-label="Remove item">×</button></div>' +
    '<label for="visma">Logotype size</label>' +
    '<div class="form-group"><select id="visma"><option>Small</option><option>Medium</option></select>' +
    '<span class="holder customSelect"><span class="customSelectInner">Small</span></span></div>' +
    '<ul><li>Same item</li><li>Same item</li><li>Same item</li></ul>' +
    '<div><a href="/same">Same link</a><a href="/same">Same link</a></div>' +
    '<table><tr><th>Title</th><th>Score</th><th>Type</th><th>Progress</th></tr>' +
    '<tr><td>Finished</td><td><a href="javascript:void(0);" onclick="editScore()">' +
    '<span><span class="score-label score-7">7</span></span></a>' +
    '<div hidden><input type="button" value="HIDDEN-EDITOR"></div></td><td>TV</td><td>12</td></tr>' +
    '<tr><td>Watching</td><td><a href="javascript:void(0)"><span>-</span></a></td><td>TV</td>' +
    '<td><span><a href="javascript:void(0)"><span>1</span>/12</a></span> ' +
    '<a href="javascript:incrementEpisode()">+</a></td></tr></table>' +
    '<a href="JavaScript:void(0)">Show details<span hidden>HIDDEN-LABEL</span></a>' +
    '<table><thead><tr><th>Value</th></tr></thead><tbody>' +
    '<tr><td>Repeat row</td></tr><tr><td>Repeat row</td></tr><tr><td>Repeat row</td></tr>' +
    '<tr><td>Path C:\\|folder</td></tr></tbody></table>' +
    '<div role="tablist"><button role="tab" aria-selected="true" aria-controls="one">Alpha</button>' +
    '<button role="tab" aria-selected="false" aria-controls="two">Beta</button></div>' +
    '<div id="one" role="tabpanel">This is panel one</div>' +
    '<div id="two" role="tabpanel" hidden>This is panel two</div>' +
    '<button aria-pressed="true">Bold</button>' +
    '<nav class="nav-tabs"><a role="tab" class="active" aria-selected="true" href="#settings">Other settings</a>' +
    '<a role="tab" aria-selected="false" href="#general">General</a></nav>' +
    '<div class="carousel"><div role="tablist"><button role="tab">Go to slide 1</button>' +
    '<button role="tab">Go to slide 2</button></div></div>' +
    '</main>'
  );
  await page.evaluate(() => {
    window.actions = 0;
    for (const event of ['click', 'submit', 'reset']) document.addEventListener(event, e => {
      e.preventDefault();
      window.actions++;
    }, true);
  });
  const result = await page.evaluate('(' + agent + ')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"off",qualityCheckEnabled:false}})');
  assert.equal(result.status, 'ok', JSON.stringify(result.error));
  const md = result.markdown;
  assert.ok(md.includes('title: ' + JSON.stringify('Files C:\\notes "today"')), 'frontmatter preserves paths and quotes');
  assert.ok(md.includes('title=' + JSON.stringify('C:\\notes\\readme.txt')), 'code titles preserve file paths');
  assert.ok(md.includes('Path C:' + '\\'.repeat(3) + '|folder'), 'table cells escape backslashes before pipes');
  const main = md.split('<!-- AI: PAGE CONTENT END -->')[0];
  assert.ok(main.includes('| Finished | 7 | TV | 12 |'), 'keep the visible score in its cell');
  assert.ok(main.includes('| Watching | - | TV | 1/12 + |'), 'keep unrated marker and progress intact');
  assert.ok(main.includes('Show details'), 'keep standalone action labels');
  assert.doesNotMatch(md, /javascript:|editScore|incrementEpisode|HIDDEN-EDITOR|HIDDEN-LABEL/i);
  assert.match(main, /\*\*Dropdown \(select\)\*\*: Two/);
  assert.ok(!main.includes('Dropdown (select) Open this select menu'), 'options must not contaminate the label');
  assert.equal((main.match(/\*\*Checked checkbox\*\*: checked/g) || []).length, 1, 'label and state once');
  assert.equal((main.match(/\*\*Default checkbox\*\*: unchecked/g) || []).length, 1, 'unchecked once');
  assert.equal((main.match(/\*\*Nested radio\*\*: checked/g) || []).length, 1, 'nested label once');
  assert.match(main, /\*\*Readonly input\*\*: Readonly value \(readonly\)/);
  assert.match(main, /\*\*File input\*\*: \(no file selected\)/);
  assert.match(main, /\*\*Notes\*\*: Original notes/);
  assert.match(main, /\[terms\]\((?:https?:\/\/[^)]+)?\/terms\)/, 'nested link inside label survives');
  assert.match(main, /\*\*Password\*\*: \\?\[REDACTED\\?\]/);
  assert.ok(!md.includes('NEVER-REVEAL'), 'password never leaks');
  assert.equal(await page.evaluate(() => window.actions), 0, 'describing controls must not activate them');
  assert.match(main, /\[Button: Search \| type:submit\]/);
  assert.match(main, /\[Button: Submit \| type:submit \| disabled\]/);
  assert.match(main, /\[Button: Clear \| type:reset \| disabled\]/);
  assert.match(main, /\[Button: Find \| type:image\]/);
  assert.ok(!main.includes('PRIVATE-ID'), 'image button value is not its label');
  assert.match(main, /\[Button: Preview\]/);
  const toolbar = main.split('<!-- AI: TOOLBAR START: Playback -->')[1]?.split('<!-- AI: TOOLBAR END -->')[0] || '';
  assert.match(toolbar, /\[Toggle Button: Mute \| pressed:true \| disabled\]/);
  assert.match(toolbar, /\[Dropdown Button: More \| popup:menu \| expanded:false\]/);
  assert.match(toolbar, /\[CTA Button: Export\]\([^)]*\/export\)/);
  assert.match(toolbar, /\[Dropdown Button: Files \| popup:menu \| expanded:false\]\([^)]*\/files\)/);
  const dialog = main.split('<!-- AI: DIALOG START: Settings -->')[1]?.split('<!-- AI: DIALOG END -->')[0] || '';
  assert.match(dialog, /\[Button: Close settings\]/);
  assert.match(dialog, /\[Button: Save settings\]/);
  assert.match(dialog, /\[Button: Details \| expanded:false\]/);
  assert.match(dialog, /\[Button: Remove item\]/);
  assert.ok(!toolbar.includes('Close settings'), 'separate control groups');
  assert.equal((main.match(/\*\*Logotype size\*\*: Small/g) || []).length, 1);
  assert.ok(!main.includes('Small Small'), 'no mirrored select output');
  assert.equal((main.match(/- Same item/g) || []).length, 3, 'all identical list items retained');
  assert.equal((main.match(/Repeat row/g) || []).length, 3, 'all identical rows retained');
  assert.equal((main.match(/\[Same link\]/g) || []).length, 2, 'both links retained');
  assert.ok(!/<!-- AI: (?:repeated block|collapsed \d+ consecutive)/.test(md), 'no content-loss dedupe marker');
  assert.match(main, /\[Tab Button: Alpha \| active\]/, 'initial active tab identified');
  assert.match(main, /\[Tab Button: Beta\]/);
  assert.match(main, /\[Toggle Button: Bold \| pressed:true\]/);
  assert.match(main, /\[Other settings \(active\)\]\([^)]*#settings\)/, 'active anchor tab');
  assert.ok(!main.includes('[Tab Button: Go to slide'), 'carousel controls are not content tabs');
  assert.ok(!main.includes('- **Dropdown (select)** (select)'), 'no redundant form type inventory in body');
  assert.match(md, /### Forms \(technical layer\)/, 'technical form fields remain in appendix');
  console.log('PASS: lossless repeated DOM content, labels, native state, tab and toggles, technical appendix');

  // Match each value to its row. A number elsewhere in the page proves nothing.
  await page.setContent(`<style>.points::before, .average::after { content: attr(data-points) }</style>
    <main><h1>Review queue</h1><table>
      <tr><th>Title</th><th>Score</th><th>Status</th></tr>
      <tr><td>Numeric</td><td><button aria-label="Edit score">7</button></td><td>Done</td></tr>
      <tr><td>Zero</td><td><button aria-label="Votes">0</button></td><td>New</td></tr>
      <tr><td>Scale</td><td><button aria-label="Score out of 10">1</button></td><td>New</td></tr>
      <tr><td>Script</td><td><a href="javascript:void(0)" aria-label="6 out of 10"><svg></svg></a></td><td>Done</td></tr>
      <tr><td>Picture</td><td><a href="javascript:void(0)"><img alt="Four stars" src="/rating.png"></a></td><td>Done</td></tr>
      <tr><td>Link</td><td><a href="/detail" aria-label="Three stars"><svg></svg></a></td><td>Done</td></tr>
      <tr><td>Watched</td><td><a href="/part"><span>2</span>/14</a></td><td>New</td></tr>
      <tr><td>Stars</td><td><span role="img" aria-label="4.5 out of 5">★★★★½</span></td><td>Done</td></tr>
      <tr><td>Icon</td><td><i title="Four out of five"></i></td><td>Done</td></tr>
      <tr><td>Label</td><td><span aria-label="9 out of 10"><i></i></span></td><td>Done</td></tr>
      <tr><td>Generated</td><td><span class="points" data-points="4.9"></span></td><td>Done</td></tr>
      <tr><td>Average</td><td><span class="average" data-points="3.8"></span></td><td>Done</td></tr>
      <tr><td>Count</td><td><span>3</span>/18</td><td>New</td></tr>
      <tr><td>Unrated</td><td><span aria-hidden="true">–</span></td><td>New</td></tr>
      <tr><td>Original spacing</td><td><a href="/split">80 / 20</a></td><td>Done</td></tr>
      <tr><td>Component</td><td><item-score><span slot="count">37</span></item-score></td><td>Done</td></tr>
      <tr><td>Blank</td><td><i hidden title="PRIVATE-SCORE"></i><input type="hidden" value="PRIVATE-ID">
        <div data-ai-exporter-skip="true"><span title="PRIVATE-EXCLUDED"></span></div>
        <span data-points="PRIVATE-DATA"></span><svg aria-hidden="true"><title>Decorative</title></svg></td><td>New</td></tr>
    </table></main>`);
  await page.evaluate(() => {
    document.querySelector('item-score').attachShadow({ mode: 'open' }).innerHTML =
      '<span>8.67</span> from <slot name="count">NO-VOTES</slot> votes';
  });
  const scores = await page.evaluate('(' + agent + ')({overrides:{lazyLoadMode:"none",extractTabs:false,spaReadinessMode:"off"}})');
  assert.equal(scores.status, 'ok');
  const rows = scores.markdown.split('\n').filter(line => line.startsWith('| '));
  const expected = [
    ['Numeric', 'Edit score', '7'], ['Zero', 'Votes', '0'], ['Script', '6 out of 10'],
    ['Picture', 'Four stars'], ['Link', '[Three stars](/detail)'], ['Watched', '[2/14](/part)'],
    ['Stars', '4.5 out of 5'], ['Icon', 'Four out of five'], ['Label', '9 out of 10'],
    ['Generated', '4.9'], ['Component', '8.67 from 37 votes'],
    ['Scale', 'Score out of 10: 1'], ['Average', '3.8'], ['Count', '3/18'],
    ['Unrated', '–'], ['Original spacing', '[80 / 20](/split)'],
  ];
  const missing = expected.filter(([name, ...values]) => {
    const row = rows.find(line => line.startsWith('| ' + name + ' | '));
    return !row || !values.every(value => row.split(' | ')[1].includes(value));
  });
  assert.deepEqual(missing, [], 'rating missing from its own cell');
  assert.ok(rows.some(line => /^\| Blank \|\s*\| New \|$/.test(line)), 'empty stays empty');
  assert.doesNotMatch(scores.markdown, /PRIVATE-|Decorative|NO-VOTES|javascript:/i);
  console.log('PASS: ratings stay in their own rows across buttons, icons, links, CSS and web components');
} finally { await browser.close(); }
