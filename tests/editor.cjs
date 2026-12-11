'use strict';
// Exercises the actual extension host, custom webview, TextDocument and disk.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { _electron } = require(process.env.SM_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync('/tmp/simplememory-editor-');
fs.mkdirSync(path.join(directory, 'profile/User'), { recursive: true });
fs.writeFileSync(path.join(directory, 'profile/User/settings.json'), JSON.stringify({
  'update.mode': 'none',
  'background.enabled': true,
  'background.editor': { images: [path.join(root, 'media/icon.png')], style: { opacity: .25 } },
  'simpleMemory.mode': 'source', // Migrate a saved 0.7.0 preference.
  'workbench.editorAssociations': { '*.md': 'default', '*.markdown': 'default', '*.png': 'luna.editor', '*.pdf': 'keep.pdf' }
}));
let requestId = 0;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function request(action = 'state') {
  const id = ++requestId;
  fs.writeFileSync(path.join(directory, 'request.json'), JSON.stringify({ id, action }));
  for (let i = 0; i < 200; i++) {
    try {
      const response = JSON.parse(fs.readFileSync(path.join(directory, 'response.json'), 'utf8'));
      if (response.id === id) { assert.ok(!response.error, response.error); return response; }
    } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
    await wait(25);
  }
  throw new Error(`Host request timed out: ${action}`);
}
async function eventually(predicate, label) {
  for (let i = 0; i < 120; i++) { if (await predicate()) return; await wait(40); }
  throw new Error(label);
}
(async () => {
  const env = { ...process.env, SM_EDITOR_TEST_DIR: directory }; delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: '/usr/share/code/code', env, args: [
    '--no-sandbox', '--disable-gpu', '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes',
    `--user-data-dir=${directory}/profile`, `--extensions-dir=${directory}/extensions`,
    `--extensionDevelopmentPath=${root}`, `--extensionTestsPath=${path.join(__dirname, 'editor-host.cjs')}`
  ] });
  let clipboardBefore;
  try {
    clipboardBefore = await app.evaluate(({ clipboard }) => clipboard.readText());
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000));
    let frame;
    await eventually(async () => {
      for (const win of app.windows()) for (const candidate of win.frames()) {
        if (await candidate.locator('.sm-edit-block').count().catch(() => 0)
          && await candidate.evaluate(() => !document.hidden).catch(() => false)) { frame = candidate; return true; }
      }
      return false;
    }, 'Editable custom webview opened');
    const chooseBackground = async (label, value) => {
      await frame.locator('#sm-background-toggle').click();
      assert.equal(await frame.locator('#sm-background-menu button').count(), 3, 'Background menu contains exactly three presets');
      assert.equal(await page.locator('.quick-input-widget').isVisible(), false, 'No native top picker opens');
      const menuBox = await frame.locator('#sm-background-menu').boundingBox();
      const dockBox = await frame.locator('#sm-toolbar').boundingBox();
      assert.ok(menuBox.x + menuBox.width <= dockBox.x && menuBox.y > 100, 'Menu opens by the bottom-right dock');
      await frame.locator('#sm-background-menu').getByRole('button', { name: label, exact: true }).click();
      await frame.waitForFunction(value => document.body.dataset.smBackground === value && !document.getElementById('sm-background-toggle').disabled, value);
    };
    await request('clearNotifications');
    await chooseBackground('继承 VSCODE 壁纸', 'vscode');
    assert.ok((await frame.locator('#sm-scene .sm-vscode-wallpaper').getAttribute('src')).startsWith('data:image/png;base64,'));
    await frame.waitForFunction(() => Array.from(document.querySelectorAll('.sm-vscode-wallpaper')).every(n => n.complete && n.naturalWidth));
    assert.equal(await frame.locator('#sm-scene').evaluate(n => getComputedStyle(n).opacity), '0.25');
    assert.equal(await frame.locator('#sm-cover .sm-vscode-wallpaper').count(), 0, 'The cover never duplicates a scrolling wallpaper');
    assert.equal(await frame.locator('.markdown-body').evaluate(n => getComputedStyle(n).backgroundColor), 'rgba(0, 0, 0, 0)');
    const beforeScroll = await frame.locator('.sm-vscode-wallpaper').boundingBox();
    await frame.evaluate(() => window.scrollTo(0, 600));
    assert.ok(await frame.evaluate(() => scrollY > 0));
    const afterScroll = await frame.locator('.sm-vscode-wallpaper').boundingBox();
    assert.equal(afterScroll.y, beforeScroll.y);
    assert.equal(afterScroll.height, beforeScroll.height);
    const chooseBodyBackground = async enabled => {
      await frame.locator('#sm-body-background-toggle').click();
      await frame.waitForFunction(enabled => document.body.dataset.smBodyBackground === String(enabled) && !document.getElementById('sm-body-background-toggle').disabled, enabled);
      assert.equal(await frame.locator('#sm-body-background-toggle').getAttribute('aria-pressed'), String(enabled));
    };
    await chooseBodyBackground(false);
    await frame.waitForFunction(() => document.body.style.getPropertyValue('--sm-cover-visible-bottom') === '0px');
    assert.notEqual(await frame.locator('#sm-scene').evaluate(n => getComputedStyle(n).clipPath), 'none');
    await frame.evaluate(() => scrollTo(0, 0));
    await frame.waitForFunction(() => parseFloat(document.body.style.getPropertyValue('--sm-cover-visible-bottom')) > 0);
    assert.equal(await frame.locator('#sm-scene .sm-vscode-wallpaper').count(), 1, 'Disabling the body background retains the fixed cover wallpaper');
    await chooseBodyBackground(true);
    assert.equal(await frame.locator('#sm-scene').evaluate(n => getComputedStyle(n).clipPath), 'none');
    await chooseBackground('彩云浅色', 'clouds');
    await frame.evaluate(() => window.scrollTo(0, 0));
    assert.equal(await frame.evaluate(() => document.body.style.getPropertyValue('--sm-wallpaper')), '');
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const file = path.join(directory, '编辑演示.23543767.md');
    const original = fs.readFileSync(path.join(directory, 'original.md'), 'utf8');
    assert.equal(await frame.locator('.sm-cover-title').textContent(), '编辑演示');
    assert.ok(await frame.locator('#sm-toc a').count() >= 2);
    assert.equal(await frame.locator('.katex-error').count(), 0);
    await frame.waitForFunction(() => Array.from(document.images).every(img => img.complete && img.naturalWidth));
    await frame.evaluate(() => document.fonts.ready);
    assert.ok(await frame.locator('.sm-edit-block').count() >= 10, 'Headings, paragraphs, math, table, code, lists and quotes are editable blocks');
    await request('clearNotifications');
    let blocks = frame.locator('.sm-edit-block');
    const navigation = fs.readFileSync(path.join(root, 'tests/fixtures/robot-navigation.mmd'), 'utf8');
    await frame.waitForSelector('.sm-mermaid-block[data-rendered="true"] svg');
    assert.equal(await frame.locator('.sm-mermaid-canvas .node').count(), 17, 'Every node in the exact user diagram renders');
    assert.ok((await frame.locator('.sm-mermaid-canvas').textContent()).includes('Nav2 规划与控制'));
    assert.equal(await frame.locator('.sm-mermaid-block .sm-mermaid-copy').count(), 1);
    await frame.locator('.sm-mermaid-copy').click();
    await eventually(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())) === navigation, 'Mermaid copies the original diagram source');
    const paragraph = blocks.filter({ hasText: '这是可以直接修改的段落' });
    await paragraph.locator('p').click();
    let input = frame.locator('.sm-block-input');
    const changed = '中文输入与 emoji 🌸：保留 **加粗** 和 $E=mc^2$。';
    await input.fill(changed);
    await eventually(async () => (await request()).source.includes(changed), 'Typing reaches the native TextDocument');
    assert.equal((await request()).source, original.replace('这是可以直接修改的段落，保留 **加粗** 和 $E=mc^2$。', changed));
    assert.equal((await request()).dirty, true);
    assert.equal(fs.readFileSync(file, 'utf8'), original, 'Typing marks dirty without silently saving');
    await chooseBackground('彩云浅色', 'clouds');
    assert.equal((await request()).source, original.replace('这是可以直接修改的段落，保留 **加粗** 和 $E=mc^2$。', changed), 'Choosing a local background preset preserves the active input');
    assert.equal((await request()).dirty, true);
    await blocks.filter({ hasText: '中文输入与 emoji' }).first().locator('p').click();
    await input.press('Control+s');
    await eventually(async () => !(await request()).dirty, 'Ctrl+S saves all queued input');
    await frame.waitForFunction(() => document.getElementById('sm-save-status').dataset.dirty === 'false' && document.getElementById('sm-save-status').textContent.includes('已保存'));
    assert.ok(fs.readFileSync(file, 'utf8').includes(changed));
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    assert.ok(await blocks.filter({ hasText: changed.replace('**', '').replace('**', '').split('：')[0] }).locator('strong').count());
    assert.equal(await frame.locator('.katex-error').count(), 0);

    // Undo/redo go through VS Code, not a browser-only shadow document.
    await frame.getByRole('button', { name: '撤销（Ctrl+Z）', exact: true }).click();
    await eventually(async () => (await request()).source === original, 'Native undo restores the exact original CRLF text');
    await frame.getByRole('button', { name: '重做（Ctrl+Shift+Z）', exact: true }).click();
    await eventually(async () => (await request()).source.includes(changed), 'Native redo reapplies the edit');
    await frame.waitForFunction(() => document.querySelector('.sm-block-content') && !document.querySelector('.sm-block-input'));

    // Formula single-click still copies. The pencil edits its original delimiters.
    const formula = blocks.filter({ has: frame.locator('.katex-display') });
    const latex = await formula.locator('annotation').textContent();
    await formula.locator('.katex-html .base').first().click();
    await eventually(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())) === latex, 'Formula copies exact LaTeX');
    await formula.hover(); await formula.locator('.sm-block-edit').click();
    assert.match(await input.inputValue(), /^\\\[\nZ_s/);
    await input.fill('\\[\n\\frac{a}{b}=2\n\\]');
    await input.press('Control+Enter');
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    assert.ok((await request()).source.includes('\\[\r\n\\frac{a}{b}=2\r\n\\]'));
    assert.equal(await frame.locator('.katex-error').count(), 0);

    // Code gets one copy button and roundtrips the actual fence, not its HTML.
    const code = blocks.filter({ has: frame.locator('pre > code') });
    assert.equal(await code.locator('.sm-copy-code').count(), 1);
    await code.hover(); await code.locator('.sm-block-edit').click();
    assert.equal(await input.inputValue(), '```python\nprint("hello")\n```');
    await input.fill('```python\nprint("你好 🌸")\n```');
    await input.press('Escape');
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    assert.ok((await request()).source.includes('```python\r\nprint("你好 🌸")\r\n```'));

    // Editing the diagram changes only its original fence and rerenders the SVG.
    const diagram = blocks.filter({ has: frame.locator('.sm-mermaid-block') });
    await diagram.hover(); await diagram.locator('.sm-block-edit').click();
    assert.equal(await input.inputValue(), '```mermaid\n' + navigation + '```');
    const beforeDiagramEdit = (await request()).source;
    await input.fill('```mermaid\n' + navigation.replace('默认未启用运动', '默认禁止运动') + '```');
    await input.press('Control+Enter');
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    await frame.waitForSelector('.sm-mermaid-block[data-rendered="true"] svg');
    assert.ok((await frame.locator('.sm-mermaid-canvas').textContent()).includes('默认禁止运动'));
    assert.equal((await request()).source, beforeDiagramEdit.replace('默认未启用运动', '默认禁止运动'));

    // Structured blocks retain every unrelated byte, including nesting/spacing.
    for (const [selector, before, after] of [
      ['table', '98.6', '99.1'], ['ul', '第二项', '更新的第二项'], ['blockquote', '保留引用中的 Markdown', '更新引用中的 Markdown']
    ]) {
      const prior = (await request()).source;
      const block = blocks.filter({ has: frame.locator(`.sm-block-content > ${selector}`) });
      await block.hover(); await block.locator('.sm-block-edit').click();
      await input.fill((await input.inputValue()).replace(before, after));
      await input.press('Control+Enter');
      await frame.waitForSelector('.sm-block-input', { state: 'detached' });
      assert.equal((await request()).source, prior.replace(before, after), `${selector} preserves unrelated source`);
    }

    // New writing at EOF gets a paragraph separator and preserves CRLF.
    await frame.locator('#sm-add-paragraph').click();
    await input.fill('新增段落，直接继续写。');
    await input.press('Control+s');
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    assert.ok((await request()).source.endsWith('最后一段。\r\n\r\n新增段落，直接继续写。\r\n'));
    assert.equal((await request()).source.replace(/\r\n/g, '').includes('\n'), false, 'CRLF is retained throughout');

    assert.equal((await request()).mode, 'edit', 'Legacy source preference migrates to edit');
    // Two persisted modes; switching first flushes the active input.
    const findEditor = async () => {
      await eventually(async () => {
        for (const win of app.windows()) for (const candidate of win.frames()) {
          if (await candidate.locator('.sm-edit-block').count().catch(() => 0)
            && await candidate.evaluate(() => !document.hidden).catch(() => false)) { frame = candidate; return true; }
        }
        return false;
      }, 'SimpleMemory view is visible');
      blocks = frame.locator('.sm-edit-block'); input = frame.locator('.sm-block-input');
    };
    const toggleMode = async () => {
      await request('clearNotifications');
      const next = await frame.locator('#sm-mode-toggle').getAttribute('data-mode') === 'read' ? 'edit' : 'read';
      await frame.locator('#sm-mode-toggle').click();
      assert.equal(await frame.locator('#sm-mode-menu [role="menuitemradio"]').count(), 2);
      assert.equal(await frame.locator('#sm-live-toggle').count(), 0, 'Retired instant writing has no separate entry');
      await frame.locator(`#sm-mode-menu [data-mode="${next}"]`).click();
    };
    const waitMode = value => frame.waitForFunction(value => {
      const toggle = document.getElementById('sm-mode-toggle');
      return toggle?.dataset.mode === value && !toggle.disabled;
    }, value);
    await blocks.filter({ hasText: '中文输入与 emoji' }).locator('p').click();
    await input.fill(changed + ' 切换时的输入。');
    await toggleMode();
    await waitMode('read');
    const protectedSource = (await request()).source;
    assert.ok(protectedSource.includes('切换时的输入。'), 'Switching mode preserves the input without saving it implicitly');
    assert.equal((await request()).dirty, true);
    assert.equal((await request()).mode, 'read');
    assert.equal(await frame.locator('.sm-editable,.sm-block-input').count(), 0);
    assert.equal(await frame.getByRole('button', { name: '撤销（Ctrl+Z）', exact: true }).isVisible(), false);
    await blocks.filter({ hasText: '中文输入与 emoji' }).locator('p').click();
    await page.keyboard.press('Control+z');
    assert.equal(await input.count(), 0, 'Read mode does not expose an editor');
    assert.equal((await request()).source, protectedSource, 'Read mode does not undo or edit content');
    await frame.locator('.katex-display .katex-html .base').first().click();
    await eventually(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())).includes('frac'), 'Read mode keeps formula copy');
    await frame.locator('.sm-cover-title').click();
    await page.keyboard.press('Control+s');
    await waitMode('read');
    await request('reopen');
    await findEditor(); await waitMode('read');
    assert.equal(await frame.locator('body.sm-editable').count(), 0, 'Read mode persists on reopening');
    await toggleMode(); await waitMode('edit');
    await request('setting:read'); await waitMode('read');
    await toggleMode(); await waitMode('edit');
    const state = await request();
    assert.equal(state.mode, 'edit');
    assert.equal(state.associations['*.md'], 'simpleMemory.markdownEditor');
    assert.equal(state.associations['*.markdown'], 'simpleMemory.markdownEditor');
    assert.equal(state.associations['*.png'], 'luna.editor');
    assert.equal(state.associations['*.pdf'], 'keep.pdf');
    assert.equal(await frame.locator('#sm-mode-toggle').getAttribute('aria-haspopup'), 'menu');
    assert.equal(await frame.locator('#sm-mode-menu [data-mode="edit"]').getAttribute('aria-checked'), 'true');
    assert.equal(await frame.locator('#sm-mode-toggle').evaluate(node => node.tagName), 'BUTTON');
    assert.equal(await frame.locator('#sm-mode-toggle svg').count(), 1);
    assert.equal(await frame.locator('#sm-toolbar select').count(), 0);
    const sizes = await frame.evaluate(() => ['#sm-mode-toggle', '#sm-background-toggle'].map(id => document.querySelector(id).getBoundingClientRect().width));
    assert.ok(Math.abs(sizes[0] - sizes[1]) < 1, 'Mode button matches its neighboring icon buttons');
    // Native button keyboard activation supports toggling repeatedly without refocusing.
    await frame.locator('#sm-mode-toggle').focus();
    await page.keyboard.press('Enter');
    assert.equal(await frame.locator('#sm-mode-toggle').getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter'); await waitMode('read');
    assert.equal(await frame.locator('#sm-mode-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(await frame.locator('#sm-mode-toggle').evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space'); await waitMode('edit');
    await frame.locator('#sm-mode-toggle').click();
    await page.keyboard.press('Escape');
    assert.equal(await frame.locator('#sm-mode-toggle').getAttribute('aria-expanded'), 'false');
    await waitMode('edit');
    assert.equal(await frame.locator('#sm-toolbar #sm-mode-toggle').count(), 1, 'Modes share the reading toolbar');
    assert.equal(await frame.locator('#sm-editor-bar select,#sm-show-source').count(), 0);
    await request('choose');
    await page.locator('.quick-input-widget').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.quick-input-widget').getByText('3. Markdown 源码', { exact: true }).count(), 0);
    assert.equal(await page.locator('.quick-input-widget').getByText('3. 即时写作', { exact: true }).count(), 0);
    await page.locator('.quick-input-widget').getByText('2. 点击编辑', { exact: true }).click();
    await waitMode('edit');
    await request('clearNotifications');
    await frame.evaluate(() => window.scrollTo(0, 0));
    await frame.locator('#sm-mode-toggle').click();
    await page.screenshot({ path: path.join(root, 'docs', 'modes-vscode.png') });
    await page.keyboard.press('Escape');

    // The existing temporary source shortcut does not replace the saved mode.
    await frame.locator('.sm-cover-title').click();
    await page.keyboard.press('Control+Shift+v');
    await eventually(async () => (await request()).tabType === 'text', 'Temporary shortcut opens the native text editor');
    assert.equal((await request()).mode, 'edit', 'The shortcut does not change the saved mode');
    await page.keyboard.press('Control+Shift+v');
    await eventually(async () => (await request()).tabType === 'simpleMemory.markdownEditor', 'Ctrl+Shift+V returns from source to editable preview');
    await eventually(async () => {
      for (const win of app.windows()) for (const candidate of win.frames()) {
        if (await candidate.locator('.sm-edit-block').count().catch(() => 0)
          && await candidate.evaluate(() => !document.hidden).catch(() => false)) { frame = candidate; return true; }
      }
      return false;
    }, 'Return to editor');
    blocks = frame.locator('.sm-edit-block'); input = frame.locator('.sm-block-input');

    // Never overwrite a newer document with stale range offsets.
    await blocks.filter({ hasText: '最后一段。' }).locator('p').click();
    await input.fill('当前输入的段落。');
    await eventually(async () => (await request()).source.includes('当前输入的段落。'), 'Edit accepted before external change');
    // An actual unsubmitted IME draft competes with the external update.
    // A fully acknowledged edit alone no longer needs a conflict dialog.
    await input.evaluate(node => {
      node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      node.value += '尚未提交的输入';
    });
    await request('external');
    await frame.waitForSelector('#sm-editor-alert:not([hidden])');
    await input.fill('冲突后仍保留的输入。');
    await wait(200);
    const external = await request();
    assert.ok(external.source.startsWith('外部窗口的修改。\r\n\r\n'));
    assert.ok(external.source.includes('当前输入的段落。'));
    assert.ok(!external.source.includes('冲突后仍保留的输入。'));
    assert.equal(await input.inputValue(), '冲突后仍保留的输入。');
    await frame.getByRole('button', { name: '保留输入副本，载入最新文件', exact: true }).click();
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    assert.equal(await frame.locator('.sm-conflict-copy').inputValue(), '冲突后仍保留的输入。\r\n'.replace(/\r/g, ''));

    // The screenshot shows the actual editor in a native VS Code window.
    await frame.getByRole('button', { name: '核对后收起输入副本', exact: true }).click();
    await frame.evaluate(() => window.scrollTo(0, 0));
    await blocks.filter({ hasText: '中文输入与 emoji' }).locator('p').click();
    await input.fill(changed + '\n\n继续写作，当前段落就地编辑。');
    await eventually(async () => (await request()).source.includes('继续写作'), 'Screenshot draft is synchronized');
    await frame.evaluate(() => document.fonts.ready);
    await request('clearNotifications');
    await page.screenshot({ path: path.join(root, 'docs', 'editable-vscode.png') });

    // Many successive messages and IME composition retain the same textarea.
    await input.pressSequentially('  连续输入ABC', { delay: 0 });
    await input.evaluate(node => {
      node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
      node.value += ' 输入法测试';
      node.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', data: '输入法测试', isComposing: true }));
      node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '输入法测试' }));
    });
    await input.press('Control+s');
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    assert.ok(fs.readFileSync(file, 'utf8').includes('连续输入ABC 输入法测试'));

    await blocks.filter({ hasText: '新增段落，直接继续写。' }).locator('p').click();
    const beforeUndo = (await request()).source;
    await input.fill('键盘撤销测试。');
    await input.press('Control+z');
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    assert.equal((await request()).source, beforeUndo, 'Ctrl+Z while editing uses native document history');

    // Width, dark mode and narrow windows remain usable in the editable view.
    await frame.waitForSelector('.sm-mermaid-block[data-rendered="true"] svg');
    const lightDiagramStyle = await frame.locator('.sm-mermaid-canvas svg style').first().textContent();
    await frame.locator('#sm-background-toggle').click();
    await frame.locator('#sm-background-menu').getByRole('button', { name: '彩云深色', exact: true }).click();
    await frame.waitForFunction(() => document.body.dataset.smTheme === 'dark' && !document.getElementById('sm-background-toggle').disabled);
    await frame.waitForFunction(before => document.querySelector('.sm-mermaid-canvas svg style')?.textContent !== before, lightDiagramStyle);
    assert.equal(await frame.locator('.sm-mermaid-canvas svg').count(), 1, 'Theme refresh renders one diagram');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(560, 850));
    await frame.waitForFunction(() => innerWidth < 600);
    if (await frame.locator('#sm-toc-toggle').getAttribute('aria-expanded') === 'true') await frame.locator('#sm-toc-toggle').click();
    const narrowBlock = blocks.filter({ hasText: '中文输入与 emoji' }).first();
    await narrowBlock.hover(); await narrowBlock.locator('.sm-block-edit').click();
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    assert.equal(await frame.evaluate(() => getComputedStyle(document.body).colorScheme), 'dark');
    await input.press('Escape');
    assert.equal(await frame.evaluate(() => {
      const editing = document.querySelector('#sm-editor-bar').getBoundingClientRect();
      const toolbar = document.querySelector('#sm-toolbar').getBoundingClientRect();
      return editing.right > toolbar.left && editing.left < toolbar.right && editing.bottom > toolbar.top && editing.top < toolbar.bottom;
    }), false, 'Editing controls never cover the bottom reading dock');
    assert.equal(await frame.locator('#sm-masthead,.sm-brand').count(), 0);

    // A disabled reading theme still leaves both modes accessible.
    await request('style:false');
    await frame.waitForSelector('#sm-mode-toggle.sm-mode-fallback');
    await toggleMode(); await waitMode('read');
    await request('style:true');
    await frame.waitForSelector('#sm-toolbar #sm-mode-toggle');
    await toggleMode(); await waitMode('edit');

    // Empty files support writing immediately without any preexisting blocks.
    await request('empty');
    await eventually(async () => {
      for (const win of app.windows()) for (const candidate of win.frames()) {
        if (await candidate.locator('#sm-add-paragraph').count().catch(() => 0)
          && await candidate.evaluate(() => !document.hidden && document.querySelector('.sm-settings')?.dataset.filetitle === '空白').catch(() => false)) { frame = candidate; return true; }
      }
      return false;
    }, 'Empty Markdown opens in editable preview');
    await frame.locator('#sm-add-paragraph').click();
    await frame.locator('.sm-block-input').fill('# 新笔记\n\n第一段正文。');
    await frame.locator('.sm-block-input').press('Control+s');
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    assert.equal(fs.readFileSync(path.join(directory, '空白.md'), 'utf8'), '# 新笔记\n\n第一段正文。\n');
    assert.ok(await frame.locator('#sm-toc a').count());
    // Global mode changes update hidden documents without activating them.
    await toggleMode();
    await waitMode('read');
    await wait(250);
    assert.ok(decodeURIComponent((await request()).activeTabUri).endsWith('/空白.md'), 'Hidden Markdown tabs never steal focus');
    assert.equal(await frame.locator('#sm-editor-bar').isVisible(), false);
    await toggleMode();
    await waitMode('edit');
    await frame.locator('.sm-cover-title').click();
    await page.keyboard.press('Control+Shift+v');
    await eventually(async () => (await request()).tabType === 'text', 'Empty file temporarily opens source');
    assert.ok(decodeURIComponent((await request()).activeSource).endsWith('/空白.md'));
    await page.keyboard.press('Control+Shift+v');
    await eventually(async () => {
      for (const win of app.windows()) for (const candidate of win.frames()) {
        if (await candidate.locator('#sm-mode-toggle').count().catch(() => 0)
          && await candidate.evaluate(() => !document.hidden && document.querySelector('.sm-settings')?.dataset.filetitle === '空白').catch(() => false)) { frame = candidate; return true; }
      }
      return false;
    }, 'Temporary preview respects the selected file');
    assert.equal((await request()).mode, 'edit', 'Temporary shortcut keeps the saved default');
    await request('editor');
    await findEditor();
    if (await frame.locator('#sm-toc-toggle').getAttribute('aria-expanded') === 'true') await frame.locator('#sm-toc-toggle').click();
    await frame.locator('.sm-cover-title').click();
    await page.keyboard.press('Control+k');
    await page.keyboard.press('v');
    let nativeFrame;
    await eventually(async () => {
      for (const win of app.windows()) for (const candidate of win.frames()) {
        if (await candidate.locator('body:not(.sm-editor) .markdown-body .sm-settings').count().catch(() => 0)
          && await candidate.evaluate(() => !document.hidden).catch(() => false)) { nativeFrame = candidate; return true; }
      }
      return false;
    }, 'Ctrl+K V opens the native side preview');
    await nativeFrame.locator('.sm-mermaid-block').scrollIntoViewIfNeeded();
    try { await nativeFrame.waitForSelector('.sm-mermaid-block[data-rendered="true"] svg'); }
    catch (error) {
      console.error('Native Mermaid diagnostic:', await nativeFrame.evaluate(() => ({
        blocks: Array.from(document.querySelectorAll('.sm-mermaid-block')).map(n => ({ state: n.dataset.rendered, error: n.querySelector('.sm-mermaid-error')?.textContent })),
        scripts: Array.from(document.scripts).map(n => ({ src: n.src, type: n.type, hasNonce: !!n.nonce })),
        runtime: !!window.__simpleMemoryMermaid, engine: !!window.__smMermaidEngine
      })));
      throw error;
    }
    assert.deepEqual(errors, [], 'No renderer script errors');
    // Formatting shortcuts toggle cleanly instead of nesting marker pairs.
    await request('format');
    await eventually(async () => {
      for (const candidate of page.frames()) if (await candidate.locator('.sm-settings[data-filename="格式.md"]').count().catch(() => 0)
        && await candidate.locator('#sm-add-paragraph').boundingBox().catch(() => null)) { frame = candidate; return true; }
      return false;
    }, 'Formatting fixture opens');
    await frame.locator('#sm-add-paragraph').click();
    const formatInput = frame.locator('.sm-block-input');
    await formatInput.fill('格式文本'); await formatInput.evaluate(node => node.setSelectionRange(0, node.value.length));
    await formatInput.press('Control+b'); assert.equal(await formatInput.inputValue(), '**格式文本**');
    await formatInput.press('Control+b'); assert.equal(await formatInput.inputValue(), '格式文本');
    await formatInput.press('Control+i'); assert.equal(await formatInput.inputValue(), '*格式文本*');
    await formatInput.press('Control+i'); assert.equal(await formatInput.inputValue(), '格式文本');
    await formatInput.press('Control+k'); assert.equal(await formatInput.inputValue(), '[格式文本](https://)');
    await formatInput.press('Control+s');
    await frame.waitForSelector('.sm-block-input', { state: 'detached' });
    assert.equal(fs.readFileSync(path.join(directory, '格式.md'), 'utf8'), '[格式文本](https://)\n');
    // Real native webview paste -> extension host -> persistent project image.
    await frame.locator('#sm-add-paragraph').click();
    let pastedSaved = false;
    const pasted = await require('./paste-helper.cjs')(frame, frame.locator('.sm-block-input'), async () => {
      if (!pastedSaved) { pastedSaved = true; await frame.locator('.sm-block-input').press('Control+s'); }
      return fs.readFileSync(path.join(directory, '格式.md'),'utf8');
    }, directory);
    await frame.waitForFunction(() => Array.from(document.querySelectorAll('.markdown-body img')).some(img => img.complete && img.naturalWidth > 0));
    fs.unlinkSync(pasted.file);
    await request('done');
    console.log(`PASS actual VS Code: exact Chinese Mermaid flowchart, diagram copy/edit/theme, mode buttons, keyboard toggles, legacy source migration, persisted defaults, read protection, pending inputs, three-item QuickPick, math/code, native save/undo, narrow layout and conflicts. Fixtures: ${directory}`);
  } catch (error) {
    for (const page of app.windows()) await page.screenshot({ path: path.join(directory, 'failure.png') }).catch(() => {});
    console.error('Test fixtures:', directory);
    throw error;
  } finally {
    if (clipboardBefore !== undefined) await app.evaluate(({ clipboard }, value) => clipboard.writeText(value), clipboardBefore).catch(() => {});
    await app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
