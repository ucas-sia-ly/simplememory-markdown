'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { _electron, chromium } = require(process.env.SM_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync('/tmp/simplememory-workbench-');
fs.mkdirSync(path.join(directory, 'profile/User'), { recursive: true });
const wallpaper = { images: [path.join(root, 'media/icon.png')], style: { opacity: .25 } };
fs.writeFileSync(path.join(directory, 'profile/User/settings.json'), JSON.stringify({
  'update.mode': 'none', 'workbench.colorTheme': 'Default Dark Modern', 'files.simpleDialog.enable': true,
  'background.enabled': true, 'background.editor': wallpaper, 'simpleMemory.mode': 'read'
}));
let requestId = 0;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function request(action = 'state') {
  const id = ++requestId;
  fs.writeFileSync(path.join(directory, 'request.json'), JSON.stringify({ id, action }));
  for (let i = 0; i < 240; i++) {
    let response;
    try { response = JSON.parse(fs.readFileSync(path.join(directory, 'response.json'), 'utf8')); } catch {}
    if (response?.id === id) { assert.ok(!response.error, response.error); return response; }
    await wait(30);
  }
  throw new Error(`Host timed out: ${action}`);
}
async function eventually(predicate, label) {
  for (let i = 0; i < 160; i++) { if (await predicate()) return; await wait(50); }
  throw new Error(label);
}
(async () => {
  const env = { ...process.env, SM_WORKBENCH_TEST_DIR: directory }; delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: '/usr/share/code/code', env, args: [
    '--no-sandbox', '--disable-gpu', '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes',
    `--user-data-dir=${directory}/profile`, `--extensions-dir=${directory}/extensions`,
    `--extensionDevelopmentPath=${root}`, `--extensionTestsPath=${path.join(__dirname, 'workbench-host.cjs')}`
  ] });
  let browser, clipboardBefore;
  try {
    clipboardBefore = await app.evaluate(({ clipboard }) => clipboard.readText());
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1050));
    let frame;
    await eventually(async () => {
      for (const candidate of page.frames()) if (await candidate.locator('#start-title').count().catch(() => 0)) { frame = candidate; return true; }
      return false;
    }, 'Workbench opens');
    await request('clear');
    await request('show');
    await eventually(async () => (await page.locator('.part.sidebar').boundingBox())?.width >= 200, 'Sidebar startup layout is visible');
    const resizeSidebar = async width => {
      const box = await page.locator('.part.sidebar').boundingBox();
      await page.mouse.move(box.x + box.width, box.y + box.height / 2); await page.mouse.down();
      await page.mouse.move(box.x + width, box.y + box.height / 2, { steps: 10 }); await page.mouse.up();
    };
    await resizeSidebar(408);
    await frame.locator('[data-action="launch-vscode"]').waitFor({ state: 'visible' });
    const assertTransparent = async () => {
      const result = await frame.evaluate(() => ({
        colors: [document.documentElement, document.body, document.querySelector('.hero'), document.querySelector('.document-card'), document.querySelector('.secondary')].map(node => getComputedStyle(node).backgroundColor),
        images: [document.documentElement, document.body, document.querySelector('.hero')].map(node => getComputedStyle(node).backgroundImage),
        localWallpapers: document.querySelectorAll('#wallpaper,#wallpaper-image,img,.orbit').length
      }));
      assert.deepEqual(result.colors, Array(5).fill('rgba(0, 0, 0, 0)'), 'All workbench surfaces expose the native sidebar');
      assert.deepEqual(result.images, Array(3).fill('none'));
      assert.equal(result.localWallpapers, 0, 'No copied wallpaper, cloud cover or duplicate image layer');
    };
    const compareExplorerBackdrop = async label => {
      await assertTransparent();
      const box = await page.locator('.part.sidebar').boundingBox();
      // Above Explorer's bottom Outline/Timeline headers, below our footer.
      const clip = { x: Math.round(box.x + 24), y: Math.round(box.y + box.height - 212), width: Math.floor(box.width - 48), height: 64 };
      const workbenchImage = path.join(directory, `${label}-workbench-background.png`);
      const explorerImage = path.join(directory, `${label}-explorer-background.png`);
      await page.screenshot({ path: workbenchImage, clip });
      await request('explorer');
      await page.locator('.explorer-viewlet').waitFor({ state: 'visible' });
      await page.screenshot({ path: explorerImage, clip });
      const difference = Number(execFileSync('python3', ['-c',
        'from PIL import Image, ImageChops, ImageStat; import sys; a=Image.open(sys.argv[1]).convert("RGB"); b=Image.open(sys.argv[2]).convert("RGB"); print(sum(ImageStat.Stat(ImageChops.difference(a,b)).mean)/3)', workbenchImage, explorerImage], { encoding: 'utf8' }).trim());
      assert.ok(difference < 1, `${label}: workbench uses Explorer's actual backdrop (mean pixel difference ${difference})`);
      await request('show');
      await frame.locator('[data-action="launch-vscode"]').waitFor({ state: 'visible' });
    };
    await compareExplorerBackdrop('dark');
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    assert.equal(await frame.locator('.launch-card').count(), 2);
    assert.equal(await frame.getByRole('button', { name: /在 VS Code 中启动/ }).count(), 1);
    assert.equal(await frame.getByRole('button', { name: /在浏览器中启动/ }).count(), 1);
    assert.equal(await frame.locator('[data-action="mode"],[data-action="settings"],#appearance-toggle,.body-option,.presets').count(), 0, 'Workbench contains launch entries, not in-document settings');
    await frame.locator('[data-action="launch-vscode"]').click();
    await eventually(async () => {
      const state = await request(); return state.tabType === 'simpleMemory.markdownEditor' && state.tabUri?.startsWith('untitled:');
    }, 'VS Code launch creates a new Markdown when none is selected');
    await frame.waitForFunction(() => !document.body.hasAttribute('aria-busy'));
    const previousTab = (await request()).tabUri;
    await frame.locator('[data-action="pick"]').click();
    await page.locator('.quick-input-widget input').waitFor({ state: 'visible' });
    await page.locator('.quick-input-widget input').fill(path.join(directory, '研究笔记.23543767.md'));
    await page.locator('.quick-input-widget input').press('Enter');
    await frame.waitForFunction(() => document.querySelector('#document-name').textContent === '研究笔记.23543767.md' && !document.body.hasAttribute('aria-busy'));
    assert.equal((await request()).tabUri, previousTab, 'Selecting a document leaves the launch choice to the user');
    await frame.locator('[data-action="launch-vscode"]').click();
    await eventually(async () => (await request()).tabUri?.endsWith('.23543767.md'), 'VS Code launch uses the selected manuscript');
    let documentFrame;
    await eventually(async () => {
      for (const candidate of page.frames()) if (await candidate.locator('.sm-edit-block').count().catch(() => 0)
        && await candidate.locator('.sm-edit-block').first().boundingBox().catch(() => null)) { documentFrame = candidate; return true; }
      return false;
    }, 'Native Markdown editor renders');
    await documentFrame.locator('.sm-edit-block').filter({ hasText: '继续写作的第一段' }).locator('p').click();
    await documentFrame.locator('.sm-block-input').fill('没有保存的修改，也要保留。');
    await documentFrame.locator('.sm-block-input').press('Control+Enter');
    await eventually(async () => (await request()).dirty, 'Native draft is dirty');
    const address = (await request('browser')).browserUrl;
    assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\/$/);
    browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const web = await context.newPage(); web.on('pageerror', error => errors.push(error.message));
    const requests = []; web.on('requestfailed', event => requests.push(`${event.method()} ${event.url()}: ${event.failure()?.errorText}`));
    await web.goto(address);
    await web.waitForSelector('.sm-edit-block');
    await web.waitForFunction(() => document.querySelector('.sm-cover-title')?.textContent === '研究笔记');
    assert.ok(await web.locator('.markdown-body').textContent().then(text => text.includes('没有保存的修改，也要保留。')), 'Browser opens the unsaved native buffer');
    await web.locator('.sm-edit-block').filter({ hasText: '没有保存的修改，也要保留' }).locator('p').click();
    await web.locator('.sm-block-input').fill('浏览器的中文输入 🌸，回到 VS Code 继续写。');
    await eventually(async () => (await request()).source.includes('浏览器的中文输入 🌸'), 'Browser edits reach the same native TextDocument');
    await web.locator('.sm-block-input').press('Control+s');
    await eventually(async () => !(await request()).dirty, 'Browser Ctrl+S saves through VS Code');
    await web.waitForFunction(() => document.getElementById('sm-save-status').dataset.dirty === 'false' && document.getElementById('sm-save-status').textContent.includes('已保存'));
    assert.ok(fs.readFileSync(path.join(directory, '研究笔记.23543767.md'), 'utf8').includes('浏览器的中文输入 🌸'));
    await web.locator('.katex-html .base').first().click();
    await eventually(async () => (await web.evaluate(() => navigator.clipboard.readText())).includes('mc^2'), 'Browser formula copy works');
    await web.locator('.sm-mermaid-block').scrollIntoViewIfNeeded();
    await web.waitForSelector('.sm-mermaid-block[data-rendered="true"] svg');
    assert.equal(await web.locator('.sm-mermaid-canvas .node').count(), 3);
    await web.locator('img[data-sm-source]').scrollIntoViewIfNeeded();
    await web.waitForFunction(() => Array.from(document.querySelectorAll('img[data-sm-source]')).every(image => image.complete && image.naturalWidth));
    await web.locator('#sm-mode-toggle').click();
    assert.equal(await web.locator('#sm-mode-menu [role="menuitemradio"]').count(), 2);
    assert.equal(await web.locator('#sm-live-toggle').count(), 0);
    await web.keyboard.press('Escape');
    await web.locator('#sm-add-paragraph').click();
    const beforeTyping = (await request()).source;
    await web.keyboard.insertText('浏览器点击编辑的末段。');
    await eventually(async () => (await request()).source.includes('浏览器点击编辑的末段。'), 'Block editing works in the browser');
    await request('other');
    await web.keyboard.press('Control+z');
    await eventually(async () => (await request()).source === beforeTyping, 'Browser undo targets its own file even when another native tab is selected');
    assert.equal((await request()).otherSource, '# 其他文稿\n\n不要修改这里。\n');
    await web.keyboard.press('Control+Shift+z');
    await eventually(async () => (await request()).source.includes('浏览器点击编辑的末段。'), 'Browser redo targets the same document');
    await web.locator('#sm-background-toggle').click();
    await web.locator('#sm-background-menu').getByRole('button', { name: '继承 VSCODE 壁纸', exact: true }).click();
    await web.waitForFunction(() => document.body.dataset.smBackground === 'vscode' && !document.querySelector('#sm-background-toggle').disabled);
    assert.equal(await web.evaluate(() => getComputedStyle(document.body).colorScheme), 'dark', 'Inherited browser background follows the VS Code theme kind');
    await assertTransparent();
    assert.deepEqual((await request()).backgroundEditor, wallpaper);
    // Loopback access is capability scoped, origin checked and media restricted.
    const origin = new URL(address).origin;
    assert.equal((await context.request.get(origin + '/invalid/')).status(), 404);
    assert.equal((await context.request.get(address + 'local/etc/passwd')).status(), 403);
    fs.writeFileSync(path.join(directory, 'not-public.json'), '{"private":true}');
    assert.equal((await context.request.get(address + 'local' + directory + '/not-public.json')).status(), 403);
    assert.equal((await context.request.post(address + 'message', { data: { type: 'ready' }, headers: { Origin: 'https://example.invalid' } })).status(), 403);
    assert.equal((await context.request.get(address, { headers: { Host: 'example.invalid' } })).status(), 403);
    assert.equal(requests.length, 0, `All local CSS, fonts, images and scripts load: ${requests.join(', ')}`);
    await web.locator('#sm-background-toggle').click();
    await web.locator('#sm-background-menu').getByRole('button', { name: '彩云浅色', exact: true }).click();
    await web.waitForFunction(() => document.body.dataset.smTheme === 'light' && !document.querySelector('#sm-background-toggle').disabled);
    // Width, directory visibility and reading position survive a page reload,
    // independently of any saved editing draft.
    await web.locator('#sm-width-toggle').click();
    await web.locator('#sm-width-slider').evaluate(node => { node.value = '1100'; node.dispatchEvent(new Event('input', { bubbles: true })); });
    await web.keyboard.press('Escape');
    await web.evaluate(() => scrollTo(0, 550));
    await web.waitForTimeout(300);
    await web.reload();
    await web.waitForFunction(() => document.querySelector('.sm-edit-block') && getComputedStyle(document.body).getPropertyValue('--sm-content-width') === '1100px');
    await web.waitForFunction(() => scrollY >= 500 && scrollY <= 600);
    assert.ok((await request()).source.includes('浏览器点击编辑的末段。'), 'Reloading the view keeps the native document');
    await web.evaluate(() => scrollTo(0, 0));
    await web.screenshot({ path: path.join(root, 'docs/browser.png') });
    await frame.waitForFunction(() => !document.body.hasAttribute('aria-busy'));
    await frame.locator('html').screenshot({ path: path.join(root, 'docs/workbench.png') });
    await request('light'); await frame.waitForFunction(() => document.body.classList.contains('vscode-light'));
    await compareExplorerBackdrop('light');
    await frame.locator('html').screenshot({ path: '/tmp/simplememory-workbench-light.png' });
    await resizeSidebar(200);
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'Narrow sidebar fits');
    await frame.locator('html').screenshot({ path: '/tmp/simplememory-workbench-narrow.png' });
    assert.deepEqual(errors, []);
    // Browser block editing uses the same disk store and authorized media route.
    await web.locator('#sm-add-paragraph').click();
    const pasted = await require('./paste-helper.cjs')(web, web.locator('.sm-block-input'), async () => (await request()).source, directory);
    await web.locator('#sm-mode-toggle').click();
    await web.locator('#sm-mode-menu [data-mode="read"]').click();
    await web.waitForFunction(() => Array.from(document.querySelectorAll('.markdown-body img')).some(img => img.complete && img.naturalWidth > 0 && img.src.includes('paste-')));
    await web.locator('#sm-mode-toggle').click();
    await web.locator('#sm-mode-menu [data-mode="edit"]').click();
    fs.unlinkSync(pasted.file);
    await web.keyboard.press('Control+s');
    await eventually(async () => !(await request()).dirty, 'Save before closing the linked document');
    await web.waitForFunction(() => document.getElementById('sm-save-status').dataset.dirty === 'false' && document.getElementById('sm-save-status').textContent.includes('已保存'));
    const closed = await request('close');
    if (!closed.documentOpen) {
      await web.waitForSelector('#sm-editor-alert:not([hidden])');
      assert.ok((await web.locator('#sm-editor-alert').textContent()).includes('会话已结束'), 'Released document sessions end with the input preserved');
    } else {
      // VS Code may retain a document model after its last visible tab closes.
      // The browser can continue to edit that model while the host owns it.
      await web.locator('#sm-add-paragraph').click(); await web.keyboard.insertText('关闭标签后继续写作。');
      await eventually(async () => (await request()).source?.includes('关闭标签后继续写作。'), 'Browser remains usable while the host retains its document');
      await web.keyboard.press('Control+s');
      await eventually(async () => !(await request()).dirty, 'Retained documents still save');
    }
    await web.close(); await browser.close(); browser = undefined;
    await request('done');
    console.log('PASS launcher workbench and loopback browser: file selection, native launch, shared unsaved buffer, Markdown editing, two modes, save/history isolation, offline formula/Mermaid/images, access checks, wallpaper and dark/light/narrow layout.');
  } catch (error) {
    await (await app.firstWindow()).screenshot({ path: '/tmp/simplememory-workbench-failure.png' }).catch(() => {});
    if (browser) for (const context of browser.contexts()) for (const web of context.pages()) await web.screenshot({ path: '/tmp/simplememory-browser-failure.png' }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    if (clipboardBefore !== undefined) await app.evaluate(({ clipboard }, value) => clipboard.writeText(value), clipboardBefore).catch(() => {});
    await app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
