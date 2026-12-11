'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.SM_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');
(async () => {
  const html = fs.readFileSync(process.env.SM_MATH_NATIVE_HTML || '/tmp/simplememory-math-native.html', 'utf8');
  const url = file => pathToFileURL(file).href;
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1120, height: 850 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('file:///tmp/');
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8">
      <link rel="stylesheet" href="${url('/usr/share/code/resources/app/extensions/markdown-language-features/media/markdown.css')}">
      <link rel="stylesheet" href="${url('/usr/share/code/resources/app/extensions/markdown-math/notebook-out/katex.min.css')}">
      <link rel="stylesheet" href="${url(path.join(root, 'media/preview.css'))}"></head>
      <body><div class="markdown-body">${html}</div></body></html>`);
    await page.evaluate(() => {
      window.__originalMath = [...document.querySelectorAll('.katex')].map(node => ({ node, html: node.innerHTML, attributes: node.getAttributeNames().map(key => [key, node.getAttribute(key)]) }));
      window.__copies = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copies.push(text); } } });
    });
    await page.addScriptTag({ path: path.join(root, 'media/preview.js') });
    const display = page.locator('.katex-display .sm-copy-math').last();
    const latex = await display.locator('annotation').textContent();
    await display.hover();
    assert.equal(await page.locator('#sm-math-feedback').isVisible(), false, 'Hover shows no explanatory hint');
    await display.click();
    await page.waitForFunction(() => window.__copies.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__copies), [latex]);
    assert.equal(await page.locator('#sm-math-feedback').textContent(), '已复制 LaTeX');
    const inlineMath = page.locator('.sm-copy-math').filter({ has: page.locator('annotation') });
    const index = await page.evaluate(() => [...document.querySelectorAll('.sm-copy-math')].findIndex(node => !node.closest('.katex-display')));
    assert.ok(index >= 0);
    const target = inlineMath.nth(index);
    const inlineLatex = await target.locator('annotation').textContent();
    await target.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    assert.deepEqual(await page.evaluate(() => window.__copies), [latex, inlineLatex, inlineLatex]);
    // A selection is deliberate; clicking after dragging must not copy.
    await target.evaluate(node => { const range = document.createRange(); range.selectNodeContents(node.querySelector('.katex-html')); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); node.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    assert.equal(await page.evaluate(() => window.__copies.length), 3);
    await target.evaluate(node => {
      const range = document.createRange();
      range.setStart(node.closest('p').firstChild, 0);
      range.setEndAfter(node);
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
      node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    assert.equal(await page.evaluate(() => window.__copies.length), 3, 'Selection starting outside the formula is also preserved');
    await page.evaluate(() => getSelection().removeAllRanges());
    // Fallback clipboard path and failure feedback.
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw new Error('Denied'); };
      window.__exec = document.execCommand;
      document.execCommand = command => { if (command !== 'copy') return false; window.__copies.push(document.querySelector('.sm-copy-buffer').value); return true; };
    });
    await display.click();
    await page.waitForFunction(() => window.__copies.length === 4);
    assert.equal(await page.evaluate(() => window.__copies[3]), latex);
    assert.equal(await page.locator('.sm-copy-buffer').count(), 0);
    await page.evaluate(() => { document.execCommand = () => false; });
    await display.click();
    await page.waitForFunction(() => document.getElementById('sm-math-feedback').textContent === '复制失败，请重试');
    await page.evaluate(() => { document.execCommand = window.__exec; navigator.clipboard.writeText = async text => { window.__copies.push(text); }; });
    // Live rebuild/reinjection must keep one listener, preserve native math,
    // and restore original semantics when disabled.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent')));
    await page.addScriptTag({ path: path.join(root, 'media/preview.js') });
    await display.click();
    await page.waitForFunction(() => window.__copies.length === 5);
    assert.equal(await page.locator('#sm-math-feedback').count(), 1);
    assert.equal(await page.evaluate(() => window.__originalMath.every(({ node, html }) => node.innerHTML === html)), true);
    const set = values => page.evaluate(values => { Object.assign(document.querySelector('.sm-settings').dataset, values); window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent')); }, values);
    await set({ mathcopy: 'false' });
    assert.equal(await page.locator('.sm-copy-math,#sm-math-feedback').count(), 0);
    assert.equal(await page.evaluate(() => window.__originalMath.every(({ node, attributes }) => node.getAttributeNames().length === attributes.length && attributes.every(([key, value]) => node.getAttribute(key) === value))), true);
    await set({ mathcopy: 'true' });
    await display.click();
    assert.equal(await page.evaluate(() => window.__copies.length), 6);
    await set({ enabled: 'false' });
    assert.equal(await page.locator('.sm-copy-math,#sm-math-feedback').count(), 0);
    await set({ enabled: 'true', theme: 'dark' });
    await page.setViewportSize({ width: 360, height: 740 });
    if (await page.locator('#sm-toc').isVisible()) await page.locator('#sm-toc-toggle').click();
    await display.hover();
    await display.click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    const bounds = await page.locator('#sm-math-feedback').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(root, 'docs/math-copy-mobile.png') });
    assert.deepEqual(errors, []);
    console.log('PASS: exact display/inline LaTeX, keyboard, selection, fallback/failure, single listener, cleanup, native markup preservation, dark 360px tooltip.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
