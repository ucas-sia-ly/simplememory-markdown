'use strict';

const vscode = require('vscode');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { MODES, getMode, setMode } = require('./modes');
const { IMAGE_DIRECTORY, saveImage } = require('./image-store');

const VIEW_TYPE = 'simpleMemory.markdownEditor';
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

// Use the smallest replacement to preserve unrelated text, selections and EOLs.
function minimalReplacement(before, after, offset = 0) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  if (start && /[\uD800-\uDBFF\r]/.test(before[start - 1])) start--;
  let end = before.length;
  let afterEnd = after.length;
  while (end > start && afterEnd > start && before[end - 1] === after[afterEnd - 1]) { end--; afterEnd--; }
  if (end < before.length && /[\uDC00-\uDFFF\n]/.test(before[end])) { end++; afterEnd++; }
  return { start: offset + start, end: offset + end, text: after.slice(start, afterEnd) };
}

class MarkdownEditorProvider {
  constructor(context) { this.context = context; this.panels = new Map(); }

  async resolveCustomTextEditor(document, panel) {
    const webview = panel.webview;
    const native = vscode.extensions.getExtension('vscode.markdown-language-features');
    const math = vscode.extensions.getExtension('vscode.markdown-math');
    await native?.activate();
    await math?.activate();
    const folder = vscode.Uri.joinPath(document.uri, '..');
    const configuredImages = vscode.workspace.getConfiguration?.('simpleMemory')?.get('imageDirectory', '')?.trim();
    const imageDirectory = configuredImages && path.isAbsolute(configuredImages) ? configuredImages : IMAGE_DIRECTORY;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [this.context.extensionUri, folder, vscode.Uri.file(imageDirectory),
        ...(vscode.workspace.workspaceFolders || []).map(entry => entry.uri),
        ...[native?.extensionUri, math?.extensionUri].filter(Boolean)]
    };
    this.panels.set(panel, document);
    const local = (...parts) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, ...parts)).toString();
    const asset = (extension, ...parts) => extension && webview.asWebviewUri(vscode.Uri.joinPath(extension.extensionUri, ...parts)).toString();
    const nonce = randomBytes(18).toString('base64');
    const styles = [asset(native, 'media', 'markdown.css'), asset(native, 'media', 'highlight.css'),
      asset(math, 'notebook-out', 'katex.min.css'), local('media', 'preview.css'), local('media', 'mermaid.css'), local('media', 'editor.css')].filter(Boolean);
    webview.html = `<!doctype html><html><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: http: data:; media-src ${webview.cspSource} https:; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src 'nonce-${nonce}'; connect-src 'none'; base-uri 'none'; form-action 'none';">
      ${styles.map(href => `<link rel="stylesheet" href="${escape(href)}">`).join('\n')}
      </head><body class="vscode-body sm-editor"><main class="markdown-body" dir="auto" aria-label="Markdown 正文"><p>正在打开文档…</p></main>
      <script nonce="${nonce}" src="${escape(local('media', 'preview.js'))}"></script>
      <script nonce="${nonce}" src="${escape(local('media', 'mermaid.js'))}"></script>
      <script nonce="${nonce}" src="${escape(local('media', 'source-text.js'))}"></script>
      <script nonce="${nonce}" src="${escape(local('media', 'editor.js'))}"></script></body></html>`;

    let disposed = false;
    let timer;
    let renderGeneration = 0;
    let pendingFinish;
    let applying = null;
    const ownVersions = new Map();
    const rememberOrigin = (version, id) => {
      ownVersions.set(version, id);
      if (ownVersions.size > 64) ownVersions.delete(ownVersions.keys().next().value);
    };
    let session = null;
    // Each preview follows the saved reading/editing preference.
    let viewMode = getMode();
    let sourceOnActivate = false;
    let queue = Promise.resolve();
    const post = message => !disposed && webview.postMessage(message);
    const snapshot = async (finish) => {
      if (finish) pendingFinish = finish;
      clearTimeout(timer);
      if (disposed) return;
      const generation = ++renderGeneration;
      const source = document.getText();
      const version = document.version;
      const origin = ownVersions.get(version) || null;
      const html = await vscode.commands.executeCommand('markdown.api.render', {
        uri: document.uri, version, getText: () => source
      });
      if (disposed || generation !== renderGeneration) return;
      if (version !== document.version) { schedule(); return; }
      const completion = pendingFinish;
      pendingFinish = undefined;
      await post({ type: 'document', html, source, version, origin, finish: completion, mode: viewMode, documentUri: document.uri.toString(),
        dirty: document.isDirty, eol: document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
        resourceBase: webview.asWebviewUri(folder).toString().replace(/\/?$/, '/'),
        workspaceBase: webview.asWebviewUri(vscode.workspace.getWorkspaceFolder(document.uri)?.uri || folder).toString().replace(/\/?$/, '/'),
        fileBase: webview.asWebviewUri(vscode.Uri.file('/')).toString() });
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { void snapshot().catch(report); }, 160);
    };
    const report = error => post({ type: 'error', message: `操作未完成：${error.message || error}` });
    const conflict = message => post({ type: 'conflict', message: message || '文件已在别处修改。当前输入已保留，请复制后查看最新文件。' });

    const handle = async message => {
      if (!message || typeof message.type !== 'string') return;
      if (message.type === 'ready') { await snapshot(); return; }
      if (message.type === 'paste-image' && typeof message.request === 'string') {
        try {
          if (viewMode === 'read') throw new Error('请先切换到点击编辑。');
          if (document.uri.scheme !== 'file') throw new Error('请先将文稿保存为本机 Markdown 文件，再粘贴图片。');
          const file = await saveImage(message.data, imageDirectory);
          // MarkdownIt rejects file: destinations. Use a document-relative path
          // while keeping the actual image in the user's fixed asset directory.
          const relative = path.relative(path.dirname(document.uri.fsPath), file).split(path.sep).map(encodeURIComponent).join('/');
          await post({ type: 'image-saved', request: message.request, markdown: `![图片](<${relative}>)` });
        } catch (error) {
          await post({ type: 'image-saved', request: message.request, error: String(error.message || error) });
        }
        return;
      }
      if (message.type === 'edit') {
        if (viewMode === 'read') { await conflict('当前为只读预览，无法修改内容。请切换到点击编辑模式。'); return; }
        if (typeof message.value !== 'string' || typeof message.before !== 'string'
          || typeof message.session !== 'string' || !Number.isSafeInteger(message.sequence)) return;
        if (session?.id !== message.session) {
          const start = message.start;
          if (!Number.isSafeInteger(start) || start < 0 || start + message.before.length > document.getText().length
            || document.version !== message.version || document.getText().slice(start, start + message.before.length) !== message.before) {
            await conflict(); return;
          }
          session = { id: message.session, version: document.version, start, text: message.before, sequence: 0 };
        }
        if (message.sequence <= session.sequence) return;
        if (document.version !== session.version || document.getText().slice(session.start, session.start + session.text.length) !== session.text) {
          await conflict(); return;
        }
        const change = minimalReplacement(session.text, message.value, session.start);
        if (change.start !== change.end || change.text) {
          const previous = document.getText();
          const expected = previous.slice(0, session.start) + message.value + previous.slice(session.start + session.text.length);
          const edit = new vscode.WorkspaceEdit();
          edit.replace(document.uri, new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text);
          applying = { id: session.id, expected };
          let accepted;
          try { accepted = await vscode.workspace.applyEdit(edit); }
          finally { applying = null; }
          if (!accepted) { await conflict('VS Code 未接受修改。当前输入已保留。'); return; }
          if (document.getText() !== expected) { await conflict(); return; }
          rememberOrigin(document.version, session.id);
        }
        session.text = message.value;
        session.version = document.version;
        session.sequence = message.sequence;
        await post({ type: 'ack', session: session.id, sequence: session.sequence, version: document.version, dirty: document.isDirty });
        schedule();
        return;
      }
      if (message.type === 'action') {
        const allowed = ['finish', 'save', 'source', 'preview', 'undo', 'redo', 'reload', 'mode', 'background', 'body-background'];
        if (!allowed.includes(message.action)) return;
        if (message.action === 'mode' && !MODES.includes(message.mode)) return;
        if (viewMode === 'read' && ['undo', 'redo'].includes(message.action)) return;
        const finish = message.session;
        if (session && document.version !== session.version && message.action !== 'reload') { await conflict(); return; }
        if (message.action === 'save') {
          try {
            if (!await document.save()) {
              await post({ type: 'save-result', ok: false, version: document.version, dirty: document.isDirty,
                message: '保存未完成，可能已取消保存。当前输入仍保留，可以重试。' });
              return;
            }
          } catch (error) {
            await post({ type: 'save-result', ok: false, version: document.version, dirty: document.isDirty,
              message: `保存失败：${error.message || error}。当前输入仍保留。` });
            return;
          }
        }
        session = null;
        if (message.action === 'mode') {
          // Configuration broadcasts must not write an older choice back over
          // a newer selection made in another tab.
          if (!message.external) await setMode(message.mode);
          viewMode = getMode();
        }
        if (message.action === 'body-background') await vscode.commands.executeCommand('simpleMemory.toggleBodyBackground');
        if (message.action === 'background') {
          if (!['cloud-dark', 'cloud-light', 'vscode'].includes(message.preset)) return;
          await vscode.commands.executeCommand('simpleMemory.chooseBackground', message.preset);
        }
        if (message.action === 'undo' || message.action === 'redo') {
          // Global history commands must never affect a different active file.
          if (panel.active) await vscode.commands.executeCommand(message.action);
        }
        await snapshot(finish || true);
        if (message.action === 'source') {
          // A deferred shortcut must not activate a hidden Markdown tab.
          sourceOnActivate = true;
          if (panel.active) {
            sourceOnActivate = false;
            await vscode.commands.executeCommand('workbench.action.reopenTextEditor');
          }
        }
        if (message.action === 'preview') await vscode.commands.executeCommand('markdown.showPreviewToSide', document.uri);
        return;
      }
      if (message.type === 'link' && typeof message.href === 'string') {
        const href = message.href;
        if (/^(?:https?:|mailto:)/i.test(href)) { await vscode.env.openExternal(vscode.Uri.parse(href)); return; }
        if (/^[a-z][a-z\d+.-]*:/i.test(href) && !href.startsWith('file:')) return;
        const link = href.startsWith('file:') ? vscode.Uri.parse(href)
          : vscode.Uri.joinPath(folder, decodeURIComponent(href.split('#')[0]));
        if (/\.(?:md|markdown)$/i.test(link.path)) await vscode.commands.executeCommand('vscode.openWith', link, VIEW_TYPE);
        else await vscode.commands.executeCommand('vscode.open', link);
      }
    };
    const subscriptions = [
      webview.onDidReceiveMessage(message => {
        // Inputs already received still belong to the TextDocument if the tab
        // is closed while an earlier WorkspaceEdit is completing.
        queue = queue.then(() => disposed && message.type !== 'edit' ? undefined : handle(message)).catch(report);
        return queue;
      }),
      vscode.workspace.onDidChangeTextDocument(event => {
        if (event.document.uri.toString() !== document.uri.toString()) return;
        // Save/undo/auto-save may change isDirty without changing the text.
        // Keep every view in sync with the actual TextDocument, not a local flag.
        void post({ type: 'document-state', version: document.version, dirty: document.isDirty });
        if (!event.contentChanges.length) return;
        // VS Code may deliver content events after applyEdit has resolved.
        // Origin belongs to a verified document revision, not an async flag.
        if (applying && document.getText() === applying.expected) rememberOrigin(document.version, applying.id);
        schedule();
      }),
      vscode.workspace.onDidSaveTextDocument(saved => {
        if (saved.uri.toString() === document.uri.toString()) void post({ type: 'saved', version: document.version, dirty: document.isDirty });
      }),
      panel.onDidChangeViewState(() => {
        if (panel.active && sourceOnActivate) void post({ type: 'request-action', action: 'source' });
      }),
      vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration('simpleMemory.mode')) {
          // Ask the page to flush its inputs before changing the view. This
          // also covers edits to the VS Code settings dropdown and other tabs.
          void post({ type: 'request-action', action: 'mode', mode: getMode(), external: true });
          return;
        }
        if (['simpleMemory', 'background', 'markdown', 'editor.fontFamily'].some(key => event.affectsConfiguration(key))) schedule();
      }),
      panel.onDidDispose(() => {
        disposed = true;
        clearTimeout(timer);
        this.panels.delete(panel);
        subscriptions.forEach(subscription => subscription.dispose());
      })
    ];
  }

  activeDocument() {
    for (const [panel, document] of this.panels) if (!panel.browser && panel.active) return document;
    return undefined;
  }
  requestAction(action, mode) {
    for (const [panel] of this.panels) if (!panel.browser && panel.active) {
      void panel.webview.postMessage({ type: 'request-action', action, mode });
      return true;
    }
    return false;
  }
}

module.exports = { MarkdownEditorProvider, VIEW_TYPE, minimalReplacement };
