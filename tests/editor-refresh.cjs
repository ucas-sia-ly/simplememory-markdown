'use strict';
// Delay host acknowledgements while exercising the actual block-editor runtime.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.SM_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<body class="sm-editor"><main class="markdown-body"></main></body>');
    await page.evaluate(() => {
      window.sent = []; window.saved = {};
      window.acquireVsCodeApi = () => ({ getState: () => window.saved,
        setState: value => { window.saved = value; }, postMessage: value => window.sent.push(value) });
    });
    await page.addScriptTag({ path: path.join(root, 'media/source-text.js') });
    await page.addScriptTag({ path: path.join(root, 'media/editor.js') });
    const source = '第一行\r\n中间不改\n末行\r';
    const snapshot = { type: 'document', source, eol: '\r\n', version: 1, mode: 'edit', dirty: false,
      html: '<div hidden class="sm-settings"></div><span hidden data-sm-block-start="0" data-sm-block-end="3"></span><p>第一行<br>中间不改<br>末行</p><span hidden data-sm-block-close></span>' };
    const send = value => page.evaluate(data => dispatchEvent(new MessageEvent('message', { data })), value);
    await send(snapshot);
    await page.locator('.sm-block-content p').click();
    const input = page.locator('.sm-block-input');
    await input.fill('第一行已改\n中间不改\n末行');
    await input.fill('第一行已改\n中间不改\n末行也改');
    assert.equal(await page.evaluate(() => window.sent.filter(value => value.type === 'edit').at(-1).value),
      '第一行已改\r\n中间不改\n末行也改\r', 'Sequential edits preserve untouched mixed separators inside the block');
    await send(snapshot);
    assert.equal(await input.inputValue(), '第一行已改\n中间不改\n末行也改', 'A same-version refresh cannot overwrite an unacknowledged input');
    await input.press('End'); await input.press('!');
    assert.equal(await input.inputValue(), '第一行已改\n中间不改\n末行也改!');
    await send({ ...snapshot, version: 2, source: '外部新内容\n' });
    assert.equal(await page.locator('#sm-editor-alert').isVisible(), true);
    assert.equal(await input.inputValue(), '第一行已改\n中间不改\n末行也改!', 'External updates keep the local draft for recovery');
    const edits = await page.evaluate(() => window.sent.filter(value => value.type === 'edit').length);
    await input.fill('冲突后保留的副本');
    assert.equal(await page.evaluate(() => window.sent.filter(value => value.type === 'edit').length), edits, 'Conflict blocks further host writes');
    assert.equal(await page.evaluate(() => window.saved.draft.value), '冲突后保留的副本\r');
    // A confirmed finish snapshot is the explicit boundary for replacing a draft.
    await send({ ...snapshot, version: 3, finish: true, source: '已确认\n' });
    assert.equal(await page.locator('.sm-block-input').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS editor refresh: pending draft survives same-version replay, mixed separators survive sequential edits, external conflict preserves input and blocks writes.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
