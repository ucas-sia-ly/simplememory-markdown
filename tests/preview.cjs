'use strict';

// Requires Playwright and the default HTML emitted by tests/vscode.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.SM_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');

(async () => {
  const nativeHtml = fs.readFileSync(process.env.SM_NATIVE_HTML || '/tmp/simplememory-native.html', 'utf8');
  const codeMedia = process.env.SM_CODE_MEDIA || '/usr/share/code/resources/app/extensions/markdown-language-features/media';
  const createFixture = (html = nativeHtml) => `<!doctype html><html><head><meta charset="utf-8">
    <link rel="stylesheet" href="${pathToFileURL(path.join(codeMedia, 'markdown.css'))}">
    <link rel="stylesheet" href="${pathToFileURL(path.join(codeMedia, 'highlight.css'))}">
    <link rel="stylesheet" href="${pathToFileURL(path.join(root, 'media/preview.css'))}">
    <link rel="stylesheet" href="file:///usr/share/code/resources/app/extensions/markdown-math/notebook-out/katex.min.css">
    </head><body class="vscode-dark"><div class="markdown-body">${html}</div>
    <script>
      window.__smInitialTitle = document.querySelector('.markdown-body > h1');
      window.__smInitialTitleSnapshot = window.__smInitialTitle && {
        id: window.__smInitialTitle.id,
        html: window.__smInitialTitle.innerHTML,
        codeLine: window.__smInitialTitle.classList.contains('code-line'),
        sourceLine: window.__smInitialTitle.getAttribute('data-line')
      };
    </script>
    <script src="${pathToFileURL(path.join(root, 'media/preview.js'))}"></script></body></html>`;
  const fixture = createFixture();
  const browser = await chromium.launch({
    executablePath: process.env.SM_CHROME || '/usr/bin/google-chrome',
    headless: true, args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const updateSettings = (values) => page.evaluate((values) => {
      Object.assign(document.querySelector('.sm-settings').dataset, values);
      window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'));
    }, values);
    const colorScheme = () => page.evaluate(() => getComputedStyle(document.body).colorScheme);
    const assertNoOverflow = async () => assert.equal(await page.evaluate(() =>
      document.documentElement.scrollWidth > innerWidth + 1), false, 'Viewport has no horizontal overflow');
    const assertHidden = async (selector) => {
      for (const element of await page.locator(selector).all()) {
        assert.equal(await element.isVisible(), false, `${selector} is hidden`);
      }
    };
    const assertOriginalTitle = async (inCover) => {
      assert.equal(await page.evaluate((inCover) => {
        const title = window.__smInitialTitle;
        const original = window.__smInitialTitleSnapshot;
        const body = document.querySelector('.markdown-body');
        const firstContent = Array.from(body.children).find((node) =>
          !node.hidden && node.getAttribute('aria-hidden') !== 'true' && !node.matches('script,style,.sm-settings,#sm-cover'));
        return !!title && title.isConnected
          && title === body.querySelector('h1')
          && title.id === original.id && title.innerHTML === original.html
          && title.classList.contains('code-line') === original.codeLine
          && title.getAttribute('data-line') === original.sourceLine
          && firstContent === title && title.parentElement === body && !title.classList.contains('sm-cover-title');
      }, inCover), true, 'Original H1, anchor, source mapping and content survive cover changes');
    };
    const waitForImages = async () => {
      // CSS backgrounds are not covered by <img>. Wait for every resolved URL,
      // including pseudo-elements, before saving a screenshot.
      await page.evaluate(async () => {
        await document.fonts.ready;
        const urls = new Set();
        for (const element of document.querySelectorAll('*')) {
          for (const pseudo of [null, '::before', '::after']) {
            const background = getComputedStyle(element, pseudo).backgroundImage;
            for (const match of background.matchAll(/url\(["']?(.+?)["']?\)/g)) urls.add(match[1]);
          }
        }
        await Promise.all([
          ...Array.from(document.images, async (image) => {
            if (!image.complete) await new Promise((resolve, reject) => {
              image.addEventListener('load', resolve, { once: true });
              image.addEventListener('error', () => reject(new Error(`Image failed: ${image.src}`)), { once: true });
            });
            if (!image.naturalWidth) throw new Error(`Image failed: ${image.src}`);
            await image.decode();
          }),
          ...Array.from(urls, (url) => new Promise((resolve, reject) => {
            const image = new Image();
            const timeout = setTimeout(() => reject(new Error(`Background timed out: ${url}`)), 10000);
            image.onload = async () => {
              clearTimeout(timeout);
              try { await image.decode(); resolve(); } catch (error) { reject(error); }
            };
            image.onerror = () => { clearTimeout(timeout); reject(new Error(`Background failed: ${url}`)); };
            image.src = url;
          }))
        ]);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
    };
    const screenshot = async (name) => {
      await waitForImages();
      await page.screenshot({ path: path.join(root, 'docs', name), animations: 'disabled' });
    };

    await page.goto('file:///tmp/');
    await page.setContent(fixture);
    await page.waitForSelector('body.sm-preview #sm-toc a');
    const headingCount = await page.locator('.markdown-body :is(h1,h2,h3,h4,h5,h6)').count();
    assert.equal(await page.locator('#sm-toc a').count(), headingCount);
    assert.equal(await colorScheme(), 'light');
    await page.waitForFunction(() => document.getElementById('sm-toc').getBoundingClientRect().left >= document.querySelector('.markdown-body').getBoundingClientRect().right);
    const metrics = await page.evaluate(() => {
      const panel = document.querySelector('.markdown-body');
      const style = getComputedStyle(panel);
      return {
        width: panel.getBoundingClientRect().width,
        maxWidth: parseFloat(style.maxWidth),
        padding: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
        radius: parseFloat(style.borderBottomLeftRadius),
        mainRight: panel.getBoundingClientRect().right,
        tocLeft: document.getElementById('sm-toc').getBoundingClientRect().left,
        scenePosition: getComputedStyle(document.getElementById('sm-scene')).position,
        coverBackground: getComputedStyle(document.getElementById('sm-cover')).backgroundImage
      };
    });
    assert.ok(metrics.width <= metrics.maxWidth + metrics.padding + 2, 'Panel respects configured article width');
    assert.ok(metrics.padding > 0 && metrics.radius === 0, 'Article uses the flat reference layout');
    assert.ok(metrics.mainRight <= metrics.tocLeft, 'Reading panel and desktop TOC do not overlap');
    assert.ok(Math.abs(metrics.tocLeft - metrics.mainRight) < 1, 'Directory directly joins the article');
    assert.ok(await page.evaluate(() => Math.abs(document.querySelector('.markdown-body').getBoundingClientRect().top - document.querySelector('#sm-cover').getBoundingClientRect().bottom) < 1), 'No gap beneath the cover');
    assert.equal(metrics.scenePosition, 'fixed');
    assert.notEqual(metrics.coverBackground, 'none', 'Cover uses a cloud image');
    assert.equal(await page.locator('body > header#sm-cover').count(), 1);
    assert.equal(await page.locator('#sm-cover .sm-cover-content > div.sm-cover-title').textContent(), '示例');
    await assertOriginalTitle(true);
    assert.equal((await page.locator('#sm-cover-file').textContent()).trim(), '示例.md');
    const initialMeta = await page.locator('#sm-cover-meta').textContent();
    assert.match(initialMeta, /\d[\d,]*\s*字/);
    assert.match(initialMeta, /\d+\s*分钟/);
    const sectionCount = await page.locator('.markdown-body :is(h2,h3,h4,h5,h6)').count();
    assert.ok(initialMeta.includes(`${sectionCount} 个章节`), 'Cover chapter count reflects source headings');
    assert.ok(await page.locator('#sm-cover .sm-cover-decoration').count() > 0);
    assert.equal(await page.locator('#sm-toc a').first().textContent(), await page.locator('.markdown-body > h1').textContent(), 'TOC uses the original document heading, not the filename cover');
    assert.equal(await page.locator('#sm-masthead,.sm-brand').count(), 0);
    const layout = await page.evaluate(() => {
      const cover = document.querySelector('#sm-cover').getBoundingClientRect();
      const dock = document.querySelector('#sm-toolbar').getBoundingClientRect();
      return { top: cover.top, left: cover.left, right: cover.right, width: document.documentElement.clientWidth,
        dockRight: innerWidth - dock.right, dockBottom: innerHeight - dock.bottom, dockWidth: dock.width, dockHeight: dock.height };
    });
    assert.ok(Math.abs(layout.top) < 1 && Math.abs(layout.left) < 1 && Math.abs(layout.right - layout.width) < 1, 'Cover meets the top and both viewport edges: ' + JSON.stringify(layout));
    assert.ok(layout.dockRight >= 12 && layout.dockRight <= 30 && layout.dockBottom >= 12 && layout.dockBottom <= 25, 'Reading controls stay at the bottom right');
    assert.ok(layout.dockHeight > layout.dockWidth * 2, 'Reading controls stack vertically');
    assert.ok(await page.locator('#sm-scene .sm-bubble').count() > 0);
    assert.equal(await page.locator('#sm-toolbar #sm-theme-toggle').count(), 0);
    assert.equal(await page.locator('#sm-toolbar #sm-focus-toggle').count(), 0);
    assert.equal(await page.locator('#sm-toolbar #sm-back-top').count(), 1);
    assert.equal(await page.locator('.sm-heading-count,.sm-toc-footer,#sm-progress-label').count(), 0);
    await assertNoOverflow();
    await updateSettings({ bodybackground: 'false' });
    await screenshot('preview.png');
    await updateSettings({ bodybackground: 'true' });

    await page.locator('#sm-cover-start').click();
    await page.waitForFunction(() => {
      const top = document.querySelector('.markdown-body > p').getBoundingClientRect().top;
      return window.scrollY > 100 && top >= -1 && top < 150;
    });
    await page.locator('#sm-back-top').click();
    await page.waitForFunction(() => window.scrollY < 2);

    // Preview controls act immediately and preserve the current document.
    await updateSettings({ theme: 'dark' });
    await page.waitForFunction(() => getComputedStyle(document.body).colorScheme === 'dark');
    assert.equal(await page.locator('#sm-cover-meta').textContent(), initialMeta, 'Visual controls do not inflate content statistics');
    await screenshot('preview-dark.png');
    await updateSettings({ theme: 'light' });
    await page.waitForFunction(() => getComputedStyle(document.body).colorScheme === 'light');
    await assertNoOverflow();
    assert.equal(await page.locator('body.sm-focus').count(), 0);

    // The real VS Code webview may apply its theme classes after script init.
    await page.evaluate(() => { document.body.className = 'vscode-body vscode-dark'; });
    await page.waitForSelector('body.sm-preview #sm-toc a');
    assert.equal(await page.locator('#sm-toc').count(), 1);
    assert.equal(await page.locator('#sm-scene').count(), 1);
    assert.equal(await page.locator('#sm-toolbar').count(), 1);
    await assertOriginalTitle(true);

    const target = page.locator('#sm-toc a').filter({ hasText: '多头注意力 Multi-Head Attention' });
    await target.click();
    await page.waitForFunction(() => document.querySelector('#sm-toc a[aria-current]')?.textContent.includes('多头注意力'));
    assert.ok(await page.evaluate(() => window.scrollY > 300));
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => document.querySelector('#sm-toc a[aria-current]') === document.querySelector('#sm-toc li:last-child a'));
    await page.waitForFunction(() => Number(document.getElementById('sm-reading-progress').getAttribute('aria-valuenow')) >= 99);
    assert.equal(await page.locator('#sm-reading-progress').count(), 1);
    await page.locator('#sm-back-top').click();
    await page.waitForFunction(() => window.scrollY < 2 && Number(document.getElementById('sm-reading-progress').getAttribute('aria-valuenow')) === 0);

    // VS Code injects its own floating button asynchronously. It must stay
    // hidden on hover while our themed toolbar copy control stays available.
    await page.evaluate(() => {
      const native = document.createElement('button');
      native.className = 'code-block-copy-button';
      native.textContent = 'Copy code block';
      document.querySelector('.markdown-body pre').append(native);
    });
    await page.locator('.markdown-body pre').first().hover();
    assert.equal(await page.locator('pre > .code-block-copy-button').isVisible(), false);
    assert.equal(await page.locator('pre button.sm-copy-code').first().isVisible(), true);
    // Copy only the code, never the language label or toolbar button text.
    await page.evaluate(() => {
      window.__smCopiedCode = null;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text) => { window.__smCopiedCode = text; } }
      });
    });
    const expectedCode = await page.locator('.markdown-body pre code').first().textContent();
    assert.equal(await page.locator('pre .sm-code-tools').count(), await page.locator('pre code').count());
    await page.locator('pre button.sm-copy-code').first().click();
    await page.waitForFunction(() => window.__smCopiedCode !== null);
    assert.equal(await page.evaluate(() => window.__smCopiedCode), expectedCode);

    // Content updates rebuild the TOC without duplicating UI. Text is inert.
    await page.evaluate(() => {
      const h = document.createElement('h2');
      h.textContent = '<img src=x onerror=alert(1)> 重复标题';
      document.querySelector('.markdown-body').append(h, h.cloneNode(true));
      window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'));
    });
    assert.equal(await page.locator('#sm-toc').count(), 1);
    assert.equal(await page.locator('#sm-toolbar').count(), 1);
    assert.equal(await page.locator('#sm-toc a').count(), headingCount + 2);
    assert.equal(await page.locator('#sm-toc img').count(), 0);
    assert.equal(await page.locator('#sm-cover').count(), 1);
    assert.ok((await page.locator('#sm-cover-meta').textContent()).includes(`${sectionCount + 2} 个章节`), 'Content edits update cover statistics');
    await assertOriginalTitle(true);
    assert.equal(await page.locator('pre button.sm-copy-code').count(), await page.locator('pre code').count());
    const ids = await page.locator('.markdown-body h2').evaluateAll((es) => es.map((e) => e.id));
    assert.equal(ids.length, new Set(ids).size);

    // Depth, appearance and disabling update without reloading the webview.
    await updateSettings({ theme: 'dark', depth: '2' });
    assert.equal(await colorScheme(), 'dark');
    assert.equal(await page.locator('#sm-toc a').count(), await page.locator('.markdown-body :is(h1,h2)').count());
    await updateSettings({ theme: 'auto' });
    assert.equal(await colorScheme(), 'dark');
    await updateSettings({ decorations: 'false' });
    await assertHidden('#sm-scene .sm-bubble');
    await assertHidden('#sm-cover .sm-cover-decoration');
    await updateSettings({ background: 'plain', decorations: 'true' });
    await assertHidden('#sm-scene .sm-bubble');
    await assertHidden('#sm-scene');
    await updateSettings({ cover: 'false' });
    assert.equal(await page.locator('#sm-cover').count(), 0);
    assert.equal(await page.locator('.sm-cover-title').count(), 0);
    await assertOriginalTitle(false);
    await updateSettings({ background: 'clouds', cover: 'true', decorations: 'true' });
    assert.equal(await page.locator('#sm-scene').isVisible(), true);
    assert.equal(await page.locator('.sm-cover-title').count(), 1);
    await assertOriginalTitle(true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const animations = await page.locator('#sm-scene .sm-bubble').evaluateAll((elements) =>
      elements.map((element) => getComputedStyle(element).animationName));
    assert.ok(animations.length > 0 && animations.every((value) => value === 'none'), 'Reduced motion disables bubble animation');
    const coverAnimations = await page.locator('#sm-cover .sm-cover-decoration, #sm-cover .sm-cover-decoration *').evaluateAll((elements) =>
      elements.map((element) => getComputedStyle(element).animationName));
    assert.ok(coverAnimations.every((value) => value === 'none'), 'Reduced motion disables cover decoration animations');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await updateSettings({ enabled: 'false' });
    assert.equal(await page.locator('body.sm-preview').count(), 0);
    assert.equal(await page.locator('pre > .code-block-copy-button').isVisible(), true, 'Native copy is restored when the theme is disabled');
    for (const selector of ['#sm-cover', '#sm-toc', '#sm-toolbar', '#sm-scene', '#sm-masthead', '#sm-reading-progress', 'pre .sm-code-tools']) {
      assert.equal(await page.locator(selector).count(), 0, `${selector} is removed on disable`);
    }
    await assertOriginalTitle(false);
    await updateSettings({ enabled: 'true' });
    await assertOriginalTitle(true);

    // Fresh narrow previews: full-width content, opt-in TOC, no overflow.
    for (const width of [540, 360]) {
      await page.setViewportSize({ width, height: 820 });
      // setContent replaces markup but retains the JS global object. A real
      // fresh webview has neither the prior runtime nor saved reading choices.
      await page.evaluate(() => {
        window.__simpleMemoryPreview?.dispose();
        delete window.__simpleMemoryPreview;
        delete window.__smReadingState;
      });
      await page.setContent(fixture);
      await page.waitForSelector('body.sm-preview');
      await assertOriginalTitle(true);
      assert.equal(await page.locator('#sm-toc').isVisible(), false);
      await assertNoOverflow();
      await page.locator('#sm-toc-toggle').click();
      assert.equal(await page.locator('#sm-toc').isVisible(), true);
      await assertNoOverflow();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#sm-toc').isVisible(), false);
      assert.equal(await page.locator('#sm-toc-toggle').getAttribute('aria-expanded'), 'false');
      await page.locator('#sm-toc-toggle').click();
      await page.locator('#sm-toc a').nth(1).click();
      assert.equal(await page.locator('#sm-toc').isVisible(), false);
      await assertNoOverflow();
      if (width === 540) {
        await page.locator('#sm-back-top').click();
        await page.waitForFunction(() => window.scrollY < 2);
        await screenshot('preview-mobile.png');
      }
    }

    // Reinjection preserves temporary reading preferences and disposes old
    // listeners. A single TOC click must still toggle exactly once.
    await updateSettings({ theme: 'dark' });
    assert.equal(await colorScheme(), 'dark');
    await page.addScriptTag({ path: path.join(root, 'media/preview.js') });
    assert.equal(await colorScheme(), 'dark', 'Configured theme survives script reinjection');
    await updateSettings({ theme: 'light' });
    assert.equal(await colorScheme(), 'light');
    assert.equal(await page.locator('body.sm-focus').count(), 0);
    await page.locator('#sm-toc-toggle').click();
    assert.equal(await page.locator('#sm-toc').isVisible(), true);
    for (const selector of ['#sm-cover', '#sm-toc', '#sm-toolbar', '#sm-scene', '#sm-reading-progress']) {
      assert.equal(await page.locator(selector).count(), 1, `${selector} remains unique after reinjection`);
    }
    await assertOriginalTitle(true);
    assert.equal(await page.locator('.markdown-body h1').count(), 1, 'Reinjection never duplicates the source title');
    assert.equal(await page.locator('pre button.sm-copy-code').count(), await page.locator('pre code').count());

    // A file cover also works without an opening H1. Its title is presentation
    // only, so it must not invent a source heading or an extra TOC entry.
    const settingsHtml = nativeHtml.match(/<div(?=[^>]*\bclass="sm-settings")[^>]*><\/div>/)?.[0];
    assert.ok(settingsHtml, 'Native fixture includes its settings token');
    await page.setContent(createFixture(`<p id="intro">这是一份没有一级标题的笔记。</p>
      <h2 id="notes-section" class="code-line" data-line="2">正文小节</h2>
      <p>封面使用文件名，正文继续使用原来的 Markdown 层次。</p>${settingsHtml}`));
    await page.waitForSelector('#sm-cover .sm-cover-title');
    assert.equal(await page.locator('#sm-cover .sm-cover-title').evaluate((element) => element.tagName), 'DIV');
    assert.equal((await page.locator('#sm-cover .sm-cover-title').textContent()).trim(), '示例');
    assert.equal(await page.locator('.markdown-body h1').count(), 0);
    assert.equal(await page.locator('#sm-toc a').count(), 1);
    assert.equal(await page.locator('#sm-toc a').textContent(), '正文小节');
    await assertNoOverflow();

    const longTitle = '用于验证窄窗口中的长文件名显示与安全文本处理'.repeat(5) + '<img src=x onerror=alert(1)>';
    await updateSettings({ filename: `${longTitle}.markdown`, filetitle: longTitle });
    assert.equal((await page.locator('#sm-cover .sm-cover-title').textContent()).trim(), longTitle);
    assert.equal((await page.locator('#sm-cover-file').textContent()).trim(), `${longTitle}.markdown`);
    assert.equal(await page.locator('#sm-cover img').count(), 0, 'A filename remains text even when it resembles HTML');
    await assertNoOverflow();
    await updateSettings({ filename: '', filetitle: '' });
    assert.equal((await page.locator('#sm-cover .sm-cover-title').textContent()).trim(), '未命名笔记');
    await updateSettings({ cover: 'false' });
    assert.equal(await page.locator('#sm-cover').count(), 0);
    assert.equal(await page.locator('.markdown-body > p').first().getAttribute('id'), 'intro');
    assert.equal(await page.locator('.markdown-body h1').count(), 0, 'Disabling a fallback cover does not leave an invented H1');
    await updateSettings({ cover: 'true', filename: '重命名后的笔记.md', filetitle: '重命名后的笔记' });
    assert.equal((await page.locator('#sm-cover .sm-cover-title').textContent()).trim(), '重命名后的笔记');
    assert.equal(await page.locator('#sm-toc a').count(), 1);

    // An H1 later in the body keeps its location and its native source map.
    await page.setContent(createFixture(`<p id="preface">开场正文在一级标题之前。</p>
      <h1 id="later-title" class="code-line" data-line="3">正文中的一级标题</h1>
      <p>这个标题属于正文，不作为封面标题。</p>${settingsHtml}`));
    await page.waitForSelector('#sm-cover .sm-cover-title');
    assert.equal(await page.locator('#sm-cover h1').count(), 0);
    assert.equal(await page.locator('.markdown-body > h1#later-title.code-line[data-line="3"]').count(), 1);
    assert.equal(await page.locator('#later-title').evaluate((element) => element.previousElementSibling.id), 'preface');
    assert.equal(await page.locator('#sm-toc a').count(), 1);
    assert.equal(await page.locator('#sm-toc a').textContent(), '正文中的一级标题');
    await updateSettings({ cover: 'false' });
    assert.equal(await page.locator('.markdown-body').evaluate((element) => element.firstElementChild.id), 'preface');
    assert.equal(await page.locator('#later-title').evaluate((element) => element.previousElementSibling.id), 'preface');
    await assertNoOverflow();
    assert.deepEqual(errors, []);
    console.log('SimpleMemory: browser checks passed (file cover, native H1 preservation, fallback titles, safe long filenames, 540/360px, TOC, progress, controls, clipboard, live settings, reduced motion, lifecycle).');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
