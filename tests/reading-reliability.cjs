'use strict';
// Browser-only regression checks. No VS Code UI or user profile is touched.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.SM_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');
const preview = path.join(root, 'media/preview.js');
const mermaid = path.join(root, 'media/mermaid.js');
const markup = `<div hidden class="sm-settings" data-enabled="true" data-theme="light" data-background="clouds" data-bodybackground="true" data-cover="false" data-toc="true" data-depth="6" data-width="900" data-fontsize="16" data-lineheight="1.8" data-mathcopy="true"></div>`;

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1800, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const source = Array.from({ length: 2048 }, (_, index) => `<h2 id="chapter-${index}">章节 ${index}</h2><p style="height:50px">正文 ${index}</p>`).join('');
    await page.setContent(`<main class="markdown-body">${markup}${source}</main>`);
    await page.evaluate(() => {
      window.bodyClones = 0;
      const body = document.querySelector('.markdown-body');
      const originalClone = body.cloneNode.bind(body);
      body.cloneNode = deep => { window.bodyClones++; return originalClone(deep); };
      window.__smReadingState = { configuredWidth: 900, temporaryWidth: 1200, expanded: false };
      window.readingEvents = [];
      addEventListener('simplememory.readingState', event => window.readingEvents.push(event.detail));
    });
    await page.addScriptTag({ path: preview });
    assert.equal(await page.evaluate(() => window.bodyClones), 0, 'Disabled cover never clones the whole document for unused statistics');
    assert.equal(await page.evaluate(() => document.body.style.getPropertyValue('--sm-content-width')), '1200px');
    assert.equal(await page.locator('#sm-toc-toggle').getAttribute('aria-expanded'), 'false');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.evaluate(() => {
      window.headingReads = 0;
      for (const heading of document.querySelectorAll('h2')) {
        const original = heading.getBoundingClientRect.bind(heading);
        heading.getBoundingClientRect = () => { window.headingReads++; return original(); };
      }
      const target = document.getElementById('chapter-1500');
      scrollTo(0, target.getBoundingClientRect().top + scrollY - 80);
      window.headingReads = 0;
    });
    await page.waitForFunction(() => document.querySelector('#sm-toc [aria-current]')?.textContent === '章节 1500');
    const reads = await page.evaluate(() => window.headingReads);
    assert.ok(reads < 60, `2048 headings use logarithmic layout reads (${reads})`);
    await page.locator('#sm-width-toggle').click();
    await page.locator('#sm-width-panel').getByRole('button', { name: '窄', exact: true }).click();
    const last = await page.evaluate(() => window.readingEvents.at(-1));
    assert.equal(last.temporaryWidth, 720); assert.equal(last.configuredWidth, 900); assert.equal(last.expanded, false);
    // A fresh view restores session reading choices; a changed configured width
    // overrides only the temporary width, leaving the explicit TOC choice intact.
    const fresh = await browser.newPage({ viewport: { width: 1800, height: 900 } });
    await fresh.setContent(`<main class="markdown-body">${markup.replace('data-width="900"', 'data-width="1080"')}<h2 id="one">第一章</h2><details><summary>展开阅读</summary><h3 id="inside">折叠章节</h3><p>折叠正文</p></details></main>`);
    await fresh.evaluate(value => { window.__smReadingState = value; }, last);
    await fresh.addScriptTag({ path: preview });
    assert.equal(await fresh.evaluate(() => document.body.style.getPropertyValue('--sm-content-width')), '1080px');
    assert.equal(await fresh.locator('#sm-toc-toggle').getAttribute('aria-expanded'), 'false');
    await fresh.locator('#sm-toc-toggle').click();
    await fresh.locator('#sm-toc a').filter({ hasText: '折叠章节' }).click();
    assert.equal(await fresh.locator('details').getAttribute('open'), '');

    await fresh.evaluate(() => {
      window.copies = [];
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => window.copies.push(value) }, configurable: true });
      const formula = document.createElement('span'); formula.className = 'katex';
      formula.setAttribute('role', 'math'); formula.setAttribute('title', 'original');
      formula.innerHTML = '<span class="katex-html">E = mc²</span><annotation encoding="application/x-tex">E=mc^2</annotation>';
      document.querySelector('.markdown-body').append(formula); window.formula = formula;
      window.dispatchEvent(new CustomEvent('simplememory.liveWidgets'));
      formula.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await fresh.waitForFunction(() => window.copies.length === 1);
    await fresh.evaluate(() => window.dispatchEvent(new CustomEvent('simplememory.liveWidgets')));
    assert.equal(await fresh.locator('#sm-math-feedback').isVisible(), true, 'Incremental widgets do not erase copy feedback');
    await fresh.evaluate(() => {
      window.formula.remove(); window.dispatchEvent(new CustomEvent('simplememory.liveWidgets'));
    });
    assert.deepEqual(await fresh.evaluate(() => [window.formula.getAttribute('role'), window.formula.getAttribute('title'), window.formula.getAttribute('tabindex')]), ['math', 'original', null]);
    await fresh.evaluate(() => {
      document.querySelector('.markdown-body').append(window.formula);
      window.dispatchEvent(new CustomEvent('simplememory.liveWidgets'));
      window.formula.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const first = document.createElement('pre'); first.innerHTML = '<code>one</code>'; document.querySelector('.markdown-body').append(first);
      window.dispatchEvent(new CustomEvent('simplememory.liveWidgets'));
      const second = document.createElement('pre'); second.innerHTML = '<code>two</code>'; document.querySelector('.markdown-body').prepend(second);
      window.dispatchEvent(new CustomEvent('simplememory.liveWidgets'));
    });
    assert.equal(await fresh.evaluate(() => window.copies.length), 2, 'Recycled formula has exactly one copy listener');
    await fresh.evaluate(() => {
      window.formula.querySelector('annotation').textContent = 'a+b';
      window.dispatchEvent(new CustomEvent('simplememory.liveWidgets'));
      window.formula.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    assert.deepEqual(await fresh.evaluate(() => window.copies), ['E=mc^2', 'E=mc^2', 'a+b'], 'In-place formula updates copy current LaTeX exactly once');
    assert.equal(await fresh.locator('.sm-copy-code').evaluateAll(nodes => new Set(nodes.map(node => node.id)).size), 2, 'Incremental code blocks keep unique control ids');

    // Deterministic delayed engine: source edits, removals and script reloads
    // while SVG work is pending must not race the shared Mermaid configuration.
    const diagrams = await browser.newPage(); diagrams.on('pageerror', error => errors.push(error.message));
    await diagrams.goto('file:///tmp/');
    await diagrams.setContent('<body style="color-scheme:light"><main class="markdown-body"></main></body>');
    await diagrams.evaluate(() => {
      window.calls = []; window.pending = []; window.running = 0; window.maximum = 0;
      const engine = {
        initialize() { if (window.running) throw new Error('Concurrent initialize'); },
        render(id, source) {
          window.calls.push(source); window.running++; window.maximum = Math.max(window.maximum, window.running);
          return new Promise(resolve => window.pending.push(() => { window.running--; resolve({ svg: `<svg data-source="${source}"></svg>` }); }));
        }
      };
      window.__smMermaidEngine = Promise.resolve(engine);
      for (const value of ['old', 'second']) {
        const block = document.createElement('section'); block.className = 'sm-mermaid-block';
        block.innerHTML = `<pre class="sm-mermaid-source">${value}</pre><div class="sm-mermaid-canvas"></div><p class="sm-mermaid-error" hidden></p>`;
        document.querySelector('main').append(block);
      }
    });
    await diagrams.addScriptTag({ url: pathToFileURL(mermaid).href }); await diagrams.waitForFunction(() => window.calls.length === 1);
    await diagrams.evaluate(() => { document.querySelector('.sm-mermaid-source').textContent = 'latest'; });
    await diagrams.addScriptTag({ url: pathToFileURL(mermaid).href });
    assert.equal(await diagrams.evaluate(() => window.calls.length), 1, 'Reload waits for previous engine work');
    await diagrams.evaluate(() => window.pending.shift()()); await diagrams.waitForFunction(() => window.calls.length === 2);
    assert.equal(await diagrams.evaluate(() => window.calls[1]), 'latest');
    await diagrams.evaluate(() => { document.querySelector('.sm-mermaid-block').remove(); window.pending.shift()(); });
    await diagrams.waitForFunction(() => window.calls.length === 3);
    await diagrams.evaluate(() => { document.querySelector('.sm-mermaid-source').firstChild.data = 'changed-in-place'; window.pending.shift()(); });
    await diagrams.waitForFunction(() => window.calls.length === 4);
    await diagrams.evaluate(() => window.pending.shift()());
    await diagrams.waitForSelector('.sm-mermaid-canvas svg[data-source="changed-in-place"]');
    assert.equal(await diagrams.evaluate(() => window.maximum), 1);
    assert.equal(await diagrams.locator('.sm-mermaid-scratch').count(), 0);
    assert.deepEqual(errors, []);
    console.log(`PASS reading reliability: ${reads} heading reads for 2048 chapters, restored width/TOC, collapsed-section navigation, recycled math feedback/listeners, unique copy controls and serialized Mermaid reload/source updates.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
