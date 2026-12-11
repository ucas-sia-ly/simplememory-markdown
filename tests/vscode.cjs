'use strict';

// Run using an isolated --user-data-dir, --extensions-dir and
// --extensionTestsPath=<this file>. Never changes the user's VS Code profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vscode = require('vscode');

async function run() {
  async function eventually(predicate, label) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    assert.ok(predicate(), label);
  }
  const extension = vscode.extensions.getExtension('local-tools.simplememory-markdown');
  assert.ok(extension, 'Extension discovered');
  assert.equal(extension.packageJSON.version, require('../package.json').version);
  await extension.activate();
  const config = vscode.workspace.getConfiguration('simpleMemory');
  const sourcePath = path.join(__dirname, '../examples/示例.md');
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(sourcePath));
  await vscode.window.showTextDocument(doc);
  await vscode.commands.executeCommand('markdown.api.reloadPlugins');
  await require('./math.cjs')(vscode);

  const changedSettings = ['enabled', 'colorTheme', 'contentWidth', 'toc.maxDepth', 'background', 'decorations', 'cover.enabled', 'math.copyEnabled'];
  const render = () => vscode.commands.executeCommand('markdown.api.render', doc);
  let filenameFixtureDirectory;
  try {
    assert.equal(config.get('background'), 'clouds');
    assert.equal(config.get('decorations'), true);
    assert.equal(config.get('cover.enabled'), true);
    let html = await render();
    assert.match(html, /class="sm-settings"/);
    assert.match(html, /data-theme="light"/);
    assert.match(html, /data-background="clouds"/);
    assert.match(html, /data-decorations="true"/);
    assert.match(html, /data-cover="true"/);
    assert.match(html, /data-mathcopy="true"/);
    assert.match(html, /data-filename="示例\.md"/);
    assert.match(html, /data-filetitle="示例"/);
    assert.match(html, /class="katex/);
    assert.match(html, /id=".*positional-encoding/);
    assert.match(html, /hljs-keyword/);

    // Metadata uses the document's actual basename, with safe HTML attributes.
    // This file lives only in a fresh, task-owned temporary directory.
    filenameFixtureDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'simplememory-filename-'));
    const specialName = '封面 "双引号" & <字符>.markdown';
    const specialPath = path.join(filenameFixtureDirectory, specialName);
    fs.writeFileSync(specialPath, '# 文件名传输验证\n\n正文保持普通 Markdown。\n');
    const specialDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(specialPath));
    const specialHtml = await vscode.commands.executeCommand('markdown.api.render', specialDoc);
    assert.match(specialHtml, /data-filename="封面 &quot;双引号&quot; &amp; &lt;字符&gt;\.markdown"/);
    assert.match(specialHtml, /data-filetitle="封面 &quot;双引号&quot; &amp; &lt;字符&gt;"/);
    for (const [name, title] of [['AI论文写作.23543767.md', 'AI论文写作'], ['模型.v1.2.md', '模型.v1.2']]) {
      const file = path.join(filenameFixtureDirectory, name);
      fs.writeFileSync(file, '# 与文件名不同的正文标题\n');
      const rendered = await vscode.commands.executeCommand('markdown.api.render', await vscode.workspace.openTextDocument(vscode.Uri.file(file)));
      assert.ok(rendered.includes(`data-filetitle="${title}"`));
      assert.ok(rendered.includes(`data-filename="${name}"`), 'Actual basename is retained without renaming the file');
    }

    const untitled = await vscode.workspace.openTextDocument({ language: 'markdown', content: '没有一级标题的临时笔记。\n' });
    const untitledHtml = await vscode.commands.executeCommand('markdown.api.render', untitled);
    assert.match(untitledHtml, /data-filename="[^"]*"/);
    assert.match(untitledHtml, /data-filetitle="[^"]*"/);

    // Parsed documents may be cached. Settings must be read at render time.
    await config.update('colorTheme', 'dark', vscode.ConfigurationTarget.Global);
    html = await render();
    assert.match(html, /data-theme="dark"/);
    await config.update('contentWidth', 1080, vscode.ConfigurationTarget.Global);
    await config.update('toc.maxDepth', 2, vscode.ConfigurationTarget.Global);
    await config.update('background', 'vscode', vscode.ConfigurationTarget.Global);
    await config.update('decorations', false, vscode.ConfigurationTarget.Global);
    await config.update('cover.enabled', false, vscode.ConfigurationTarget.Global);
    await config.update('math.copyEnabled', false, vscode.ConfigurationTarget.Global);
    html = await render();
    assert.match(html, /data-width="1080"/);
    assert.match(html, /data-depth="2"/);
    assert.match(html, /data-background="vscode"/);
    assert.match(html, /data-decorations="false"/);
    assert.match(html, /data-cover="false"/);
    assert.match(html, /data-mathcopy="false"/);

    await vscode.commands.executeCommand('simpleMemory.toggle');
    html = await render();
    assert.match(html, /data-enabled="false"/);
    await vscode.commands.executeCommand('simpleMemory.toggle');
    assert.match(await render(), /data-enabled="true"/);
  } finally {
    if (filenameFixtureDirectory) fs.rmSync(filenameFixtureDirectory, { recursive: true, force: true });
    // This host runs in an isolated profile. Leave it, and the browser fixture,
    // on the extension's actual defaults even if a previous assertion fails.
    for (const key of changedSettings) {
      await config.update(key, undefined, vscode.ConfigurationTarget.Global);
    }
    const html = await render();
    assert.match(html, /data-theme="light"/);
    assert.match(html, /data-width="900"/);
    assert.match(html, /data-depth="6"/);
    assert.match(html, /data-background="clouds"/);
    assert.match(html, /data-decorations="true"/);
    assert.match(html, /data-cover="true"/);
    assert.match(html, /data-filename="示例\.md"/);
    assert.match(html, /data-filetitle="示例"/);
    fs.writeFileSync(process.env.SM_NATIVE_HTML || '/tmp/simplememory-native.html', html);
  }
  await vscode.commands.executeCommand('simpleMemory.openPreview', doc.uri);
  await vscode.commands.executeCommand('simpleMemory.openGuide');
  assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab?.input?.viewType, 'vscode.markdown.preview.editor');
  assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri.path.endsWith('/docs/使用指南.md'));
  // Opening the tab does not guarantee native editor focus in a test host.
  // Set that precondition explicitly before testing the focus-based shortcut.
  await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  await eventually(() => !vscode.window.activeTextEditor, 'Guide preview receives editor focus');
  await vscode.commands.executeCommand('markdown.togglePreview');
  await eventually(() => vscode.window.activeTextEditor?.document.uri.path.endsWith('/docs/使用指南.md'), 'Toggle opens the guide source');
  await vscode.commands.executeCommand('markdown.togglePreview');
  await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  await eventually(() => !vscode.window.activeTextEditor, 'Toggle returns to preview');
  await vscode.commands.executeCommand('simpleMemory.openPreview');
  console.log('SimpleMemory: VS Code extension host checks passed (native math, highlighting, anchors, escaped file metadata, live settings, visual defaults, commands).');
}

module.exports = { run };
