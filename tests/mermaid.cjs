'use strict';
// Real Mermaid bundle under nonce-only CSP, including async updates and errors.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.SM_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');
const navigation = fs.readFileSync(path.join(__dirname, 'fixtures/robot-navigation.mmd'), 'utf8');
const md = { renderer: { rules: { fence: () => '<pre>ordinary code</pre>' } },
  utils: { escapeHtml: value => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]) } };
require('../mermaid-blocks')(md);
const fence = source => md.renderer.rules.fence([{ info: 'mermaid', content: source, map: [3, 30] }], 0);
assert.equal(md.renderer.rules.fence([{ info: 'python' }], 0), '<pre>ordinary code</pre>');
assert.ok(fence('</pre><script>bad()</script>').includes('&lt;/pre&gt;&lt;script&gt;'));
const sequence = 'sequenceDiagram\n  participant U as 用户\n  U->>B: 导航目标\n  B-->>U: 定位结果\n';
const invalid = 'this is not a diagram <script>bad()</script>';
const adversarial = `%%{init: {"securityLevel":"loose", "htmlLabels":true, "flowchart":{"htmlLabels":true}}}%%
flowchart LR
  A["<img src='https://mermaid-test.invalid/image' onerror='window.pwned=1'>"] --> B[结束]
  click B call alert()
`;
const all = fence(navigation) + fence(sequence) + fence(invalid) + fence(adversarial);
const url = relative => pathToFileURL(path.join(root, relative)).href;
const html = `<!doctype html><html><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-sm-test'; style-src file: 'unsafe-inline'; img-src data:; connect-src 'none'; font-src file:;">
  <link rel="stylesheet" href="${url('media/preview.css')}">
  <link rel="stylesheet" href="${url('media/mermaid.css')}">
  </head><body class="sm-preview" data-sm-theme="light"><main class="markdown-body">${all}</main>
  <script nonce="sm-test" src="${url('media/mermaid.js')}"></script></body></html>`;
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    const errors = [], remote = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/^https?:/.test(request.url())) remote.push(request.url()); });
    const fixture = path.join(fs.mkdtempSync('/tmp/simplememory-mermaid-'), 'index.html');
    fs.writeFileSync(fixture, html);
    await page.goto(pathToFileURL(fixture).href);
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.sm-mermaid-block')).every(n => n.dataset.rendered));
    const blocks = page.locator('.sm-mermaid-block');
    assert.equal(await blocks.nth(0).locator('.node').count(), 17);
    assert.ok((await blocks.nth(0).locator('svg').textContent()).includes('真实速度与航向反馈'));
    assert.ok(await blocks.nth(1).locator('svg').count(), 'Sequence diagrams also render');
    assert.equal(await blocks.nth(2).getAttribute('data-rendered'), 'error');
    assert.equal(await blocks.nth(2).locator('.sm-mermaid-source').textContent(), invalid);
    assert.equal(await blocks.nth(2).locator('.sm-mermaid-source').isVisible(), true);
    assert.equal(await blocks.nth(3).getAttribute('data-rendered'), 'true', 'Invalid blocks do not stop following diagrams');
    assert.equal(await page.locator('.sm-mermaid-canvas script,.sm-mermaid-canvas foreignObject,.sm-mermaid-canvas img').count(), 0);
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    assert.deepEqual(remote, [], 'Rendering never needs a remote library or font');
    await blocks.nth(0).screenshot({ path: path.join(root, 'docs/mermaid.png') });
    const light = await blocks.nth(0).locator('svg style').textContent();
    await page.evaluate(() => { document.body.dataset.smTheme = 'dark'; });
    await page.waitForFunction(before => document.querySelector('.sm-mermaid-canvas svg style').textContent !== before, light);
    await page.setViewportSize({ width: 360, height: 850 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'Large flowcharts fit narrow pages');
    await page.evaluate(next => {
      window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'));
      // Model native content arriving after the notification, without a second event.
      document.querySelector('.markdown-body').innerHTML = next;
    }, fence(navigation.replace('底盘控制器', '更新后的控制器')));
    await page.waitForSelector('.sm-mermaid-block[data-rendered="true"] svg');
    assert.ok((await page.locator('.sm-mermaid-canvas').textContent()).includes('更新后的控制器'));
    assert.equal(await page.locator('.sm-mermaid-canvas svg').count(), 1);
    await page.evaluate(src => new Promise(resolve => {
      const script = document.createElement('script'); script.nonce = 'sm-test'; script.src = src;
      script.onload = resolve; document.head.append(script);
    }), url('media/mermaid.js'));
    await page.waitForFunction(() => !document.querySelector('.sm-mermaid-scratch'));
    assert.equal(await page.locator('.sm-mermaid-copy').count(), 1, 'Script reload never duplicates controls');
    assert.deepEqual(errors, []);
    console.log('PASS Mermaid: exact user flowchart, Chinese, sequence diagrams, nonce CSP/offline, syntax fallback, strict directives, theme, 360px, late native content and script reload.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
