'use strict';

const vscode = require('vscode');
const path = require('node:path');
const { MarkdownEditorProvider, VIEW_TYPE } = require('./editor-provider');
const { MODES, getMode, setMode, syncAssociations } = require('./modes');
const { WorkbenchProvider, WORKBENCH_VIEW } = require('./workbench-provider');
const { BrowserLauncher } = require('./browser-launcher');

function numberInRange(value, fallback, min, max) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value)) : fallback;
}

function readSettings() {
  const config = vscode.workspace.getConfiguration('simpleMemory');
  const theme = config.get('colorTheme', 'light');
  return {
    enabled: config.get('enabled', true) !== false,
    theme: ['light', 'dark', 'auto'].includes(theme) ? theme : 'light',
    background: ['clouds', 'vscode'].includes(config.get('background')) ? config.get('background') : 'clouds',
    ...(config.get('background') === 'vscode' ? require('./wallpaper')() : {}),
    bodybackground: config.get('bodyBackground', true) !== false,
    decorations: config.get('decorations', true) !== false,
    cover: config.get('cover.enabled', true) !== false,
    mathcopy: config.get('math.copyEnabled', true) !== false,
    width: numberInRange(config.get('contentWidth'), 900, 400, 1600),
    fontSize: numberInRange(config.get('fontSize'), 16, 12, 28),
    lineHeight: numberInRange(config.get('lineHeight'), 1.8, 1.2, 2.5),
    toc: config.get('toc.enabled', true) !== false,
    depth: Math.floor(numberInRange(config.get('toc.maxDepth'), 6, 1, 6))
  };
}

function activate(context) {
  const editor = new MarkdownEditorProvider(context);
  const browser = new BrowserLauncher(context, editor);
  context.subscriptions.push(browser);
  const currentUri = resource => resource || editor.activeDocument()?.uri
    || vscode.window.activeTextEditor?.document.uri
    || vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri;
  const openEditor = async uri => {
    const previous = vscode.window.tabGroups.activeTabGroup.activeTab;
    await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE);
    if (previous?.input instanceof vscode.TabInputText && previous.input.uri.toString() === uri.toString()
      && vscode.window.tabGroups.activeTabGroup.activeTab?.input?.viewType === VIEW_TYPE) {
      await vscode.window.tabGroups.close(previous, true);
    }
  };
  const reportModeError = error => vscode.window.showErrorMessage(`SimpleMemory 模式切换失败：${error.message || error}`);
  const workbench = new WorkbenchProvider(context, editor);
  void syncAssociations().catch(reportModeError);
  void (async () => {
    const background = vscode.workspace.getConfiguration('simpleMemory');
    const previous = background.inspect('background');
    for (const [field, target] of [['globalValue', vscode.ConfigurationTarget.Global], ['workspaceValue', vscode.ConfigurationTarget.Workspace]]) {
      if (previous?.[field] === 'plain') await background.update('background', 'clouds', target);
    }
  })().catch(reportModeError);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(WORKBENCH_VIEW, workbench, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('simpleMemory.openWorkbench', () => vscode.commands.executeCommand(`${WORKBENCH_VIEW}.focus`)),
    vscode.commands.registerCommand('simpleMemory.launch', async resource => {
      let uri = currentUri(resource);
      if (!resource && uri?.toString().startsWith(context.extensionUri.toString() + '/')) uri = undefined;
      const document = uri && vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.toString());
      if (uri && (document?.languageId === 'markdown' || /\.(md|markdown)$/i.test(uri.path))) await openEditor(uri);
      else await vscode.commands.executeCommand('simpleMemory.newDocument');
    }),
    vscode.commands.registerCommand('simpleMemory.openBrowser', async (resource, openExternal = true) => {
      let uri = currentUri(resource);
      if (!resource && uri?.toString().startsWith(context.extensionUri.toString() + '/')) uri = undefined;
      if (uri?.scheme !== 'file' || !/\.(md|markdown)$/i.test(uri.path)) {
        const files = await vscode.window.showOpenDialog({
          title: '选择在浏览器中打开的 Markdown 文稿', openLabel: '在浏览器中启动',
          canSelectMany: false, canSelectFiles: true, canSelectFolders: false, filters: { Markdown: ['md', 'markdown'] }
        });
        uri = files?.[0];
      }
      if (!uri) return;
      if (uri.scheme !== 'file') throw new Error('浏览器入口目前支持本机 Markdown 文件。');
      const document = await vscode.workspace.openTextDocument(uri);
      await openEditor(uri);
      return browser.open(document, openExternal !== false);
    }),
    vscode.commands.registerCommand('simpleMemory.newDocument', async () => {
      const document = await vscode.workspace.openTextDocument({ language: 'markdown', content: '' });
      if (getMode() === 'read') await setMode('edit');
      await openEditor(document.uri);
    }),
    vscode.commands.registerCommand('simpleMemory.pickDocument', async () => {
      const files = await vscode.window.showOpenDialog({
        title: '选择 Markdown 文稿', openLabel: '用 SimpleMemory 打开',
        canSelectMany: false, canSelectFiles: true, canSelectFolders: false,
        filters: { Markdown: ['md', 'markdown'] }
      });
      if (files?.[0]) await openEditor(files[0]);
    }),
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, editor, {
      webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true
    }),
    vscode.commands.registerCommand('simpleMemory.openEditor', async resource => {
      let uri = currentUri(resource);
      if (!uri) {
        await vscode.commands.executeCommand('markdown.showSource');
        uri = vscode.window.activeTextEditor?.document.uri;
      }
      if (uri) { await setMode('edit'); await openEditor(uri); }
    }),
    vscode.commands.registerCommand('simpleMemory.chooseMode', async (resource, requestedMode) => {
      const uri = currentUri(resource);
      const selected = MODES.includes(requestedMode) ? { value: requestedMode }
        : await vscode.window.showQuickPick([
          { label: '1. 只读预览', description: '保留排版，点击正文不会修改内容', value: 'read', picked: getMode() === 'read' },
          { label: '2. 点击编辑', description: '点击段落，就地编辑 Markdown', value: 'edit', picked: getMode() === 'edit' }
        ], { title: 'Markdown 模式', placeHolder: '选择后记为默认模式' });
      if (!selected) return;
      if (editor.requestAction('mode', selected.value)) return;
      await setMode(selected.value);
      if (uri) await openEditor(uri);
    }),
    vscode.commands.registerCommand('simpleMemory.toggleEditor', async resource => {
      if (editor.requestAction('source')) return;
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (!resource && tab?.input?.viewType === 'vscode.markdown.preview.editor') {
        await vscode.commands.executeCommand('markdown.togglePreview');
        return;
      }
      let uri = currentUri(resource);
      if (!uri) {
        await vscode.commands.executeCommand('markdown.showSource');
        uri = vscode.window.activeTextEditor?.document.uri;
      }
      if (uri) await openEditor(uri);
    }),
    vscode.commands.registerCommand('simpleMemory.openPreview', async (resource) => {
      if (!resource && editor.requestAction('preview')) return;
      let uri = currentUri(resource);
      if (!uri) {
        await vscode.commands.executeCommand('markdown.showSource');
        uri = vscode.window.activeTextEditor?.document.uri;
      }
      if (uri) await vscode.commands.executeCommand('markdown.showPreviewToSide', uri);
    }),
    vscode.commands.registerCommand('simpleMemory.chooseBackground', async preset => {
      if (!['cloud-dark', 'cloud-light', 'vscode'].includes(preset) && editor.requestAction('show-background-menu')) return;
      const config = vscode.workspace.getConfiguration('simpleMemory');
      const presets = [
        { id: 'cloud-dark', label: '彩云深色', background: 'clouds', theme: 'dark' },
        { id: 'cloud-light', label: '彩云浅色', background: 'clouds', theme: 'light' },
        { id: 'vscode', label: '继承 VSCODE 壁纸', background: 'vscode', theme: 'auto' }
      ];
      const selected = presets.find(item => item.id === preset) || await vscode.window.showQuickPick(presets, { title: '选择阅读背景', placeHolder: '选择后自动保存' });
      if (selected) {
        for (const [key, value] of [['background', selected.background], ['colorTheme', selected.theme]]) {
          await config.update(key, value, config.inspect(key)?.workspaceValue !== undefined
            ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
        }
      }
    }),
    vscode.commands.registerCommand('simpleMemory.toggleBodyBackground', async () => {
      const config = vscode.workspace.getConfiguration('simpleMemory');
      await config.update('bodyBackground', !config.get('bodyBackground', true),
        config.inspect('bodyBackground')?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
    }),
    vscode.commands.registerCommand('simpleMemory.openGuide', async () => {
      const uri = vscode.Uri.joinPath(context.extensionUri, 'docs', '使用指南.md');
      await vscode.commands.executeCommand('vscode.openWith', uri, 'vscode.markdown.preview.editor');
    }),
    vscode.commands.registerCommand('simpleMemory.toggle', async () => {
      const config = vscode.workspace.getConfiguration('simpleMemory');
      const target = config.inspect('enabled')?.workspaceValue !== undefined
        ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
      await config.update('enabled', !config.get('enabled', true), target);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('simpleMemory') || event.affectsConfiguration('background')) {
        void vscode.commands.executeCommand('markdown.preview.refresh');
      }
      if (event.affectsConfiguration('simpleMemory.mode')) void syncAssociations().catch(reportModeError);
    })
  );

  return {
    extendMarkdownIt(md) {
      md.use(require('./math-delimiters'));
      md.use(require('./editable-blocks'));
      md.use(require('./mermaid-blocks'));
      // Share the same rendering and settings in native and editable previews.
      md.core.ruler.push('simplememory-settings', (state) => {
        state.tokens.push(new state.Token('simplememory_settings', '', 0));
      });
      // Read during rendering, because VS Code caches parsed tokens.
      md.renderer.rules.simplememory_settings = (_tokens, _index, _options, env) => {
        const settings = readSettings();
        const uri = env?.currentDocument;
        const filename = uri?.scheme !== 'untitled' && uri?.path ? path.posix.basename(uri.path) : '';
        settings.filename = filename;
        settings.filetitle = filename.replace(/\.(?:md|markdown)$/i, '').replace(/(?:\.\d{6,})+$/, '');
        const attributes = Object.entries(settings)
          .map(([key, value]) => `data-${key.toLowerCase()}="${md.utils.escapeHtml(String(value))}"`).join(' ');
        return `<div hidden class="sm-settings" ${attributes}></div>\n`;
      };
      return md;
    }
  };
}

module.exports = { activate };
