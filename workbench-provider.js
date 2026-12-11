'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const { randomBytes } = require('node:crypto');

const WORKBENCH_VIEW = 'simpleMemory.workbench';

class WorkbenchProvider {
  constructor(context, editor) {
    this.context = context;
    this.editor = editor;
    this.lastUri = undefined;
    this.deleted = [];
    this.remembering = Promise.resolve();
    const saved = context.workspaceState.get('simpleMemory.lastDocument');
    if (typeof saved === 'string') {
      try {
        const uri = vscode.Uri.parse(saved);
        if (this.isFile(uri)) {
          this.lastUri = uri; this.remembered = saved;
          void vscode.workspace.fs.stat(uri).catch(() => {
            if (this.lastUri?.toString() === saved) { this.lastUri = undefined; this.remember(undefined); void this.refresh(); }
          });
        }
      } catch { /* Ignore an invalid persisted URI. */ }
    }
    const refresh = () => this.refresh();
    context.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor(refresh),
      vscode.window.tabGroups.onDidChangeTabs(refresh),
      vscode.window.tabGroups.onDidChangeTabGroups(refresh),
      vscode.workspace.onDidChangeTextDocument(refresh),
      vscode.workspace.onDidSaveTextDocument(document => {
        this.deleted = this.deleted.filter(file => !this.within(document.uri, file));
        refresh();
      }),
      vscode.workspace.onDidCloseTextDocument(refresh),
      vscode.workspace.onDidRenameFiles(event => {
        const renamed = uri => {
          if (!uri) return uri;
          for (const file of event.files) if (this.within(uri, file.oldUri)) {
            return uri.with({ path: file.newUri.path + uri.path.slice(file.oldUri.path.length) });
          }
          return uri;
        };
        const next = renamed(this.lastUri);
        if (next?.toString() !== this.lastUri?.toString()) {
          this.selectedFrom = this.activeUri()?.toString();
          this.selectedUri = next; this.lastUri = next; this.remember(next);
        }
        void this.refresh();
      }),
      vscode.workspace.onDidDeleteFiles(event => {
        this.deleted.push(...event.files);
        if (this.lastUri && event.files.some(file => this.within(this.lastUri, file))) {
          this.lastUri = this.selectedUri = undefined; this.remember(undefined);
        }
        void this.refresh();
      }),
      vscode.workspace.onDidCreateFiles(event => {
        this.deleted = this.deleted.filter(deleted => !event.files.some(file => this.within(file, deleted)));
        void this.refresh();
      })
    );
  }

  within(uri, parent) {
    return uri.scheme === parent.scheme && uri.authority === parent.authority
      && (uri.path === parent.path || uri.path.startsWith(parent.path.replace(/\/$/, '') + '/'));
  }

  isFile(uri) {
    return ['file', 'vscode-remote'].includes(uri.scheme) && /\.(md|markdown)$/i.test(uri.path)
      && !this.within(uri, this.context.extensionUri);
  }

  remember(uri) {
    const value = uri && this.isFile(uri) ? uri.toString() : undefined;
    if (value === this.remembered) return;
    this.remembered = value;
    this.remembering = this.remembering.then(() => this.context.workspaceState.update('simpleMemory.lastDocument', value))
      .catch(() => { this.remembered = undefined; });
  }

  activeUri() {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    return tab?.input?.uri || this.editor.activeDocument()?.uri
      || vscode.window.activeTextEditor?.document.uri;
  }

  currentDocument() {
    const uri = this.activeUri();
    const document = uri && vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.toString());
    if (this.selectedUri && this.selectedFrom === uri?.toString()) this.lastUri = this.selectedUri;
    else {
      this.selectedUri = undefined;
      if (uri && (document?.languageId === 'markdown' || this.isFile(uri))
        && !this.within(uri, this.context.extensionUri) && !this.deleted.some(file => this.within(uri, file))) this.lastUri = uri;
    }
    if (!this.lastUri) return undefined;
    // An untitled document has no disk copy to reopen after it is closed.
    const current = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === this.lastUri.toString());
    if (this.lastUri.scheme === 'untitled' && !current) { this.lastUri = undefined; return undefined; }
    // Untitled drafts remain session-local; remember only reopenable files.
    if (this.isFile(this.lastUri)) this.remember(this.lastUri);
    return {
      name: this.lastUri.scheme === 'untitled' ? '未命名笔记' : path.posix.basename(this.lastUri.path),
      dirty: current?.isDirty || false,
      untitled: this.lastUri.scheme === 'untitled'
    };
  }

  async refresh() {
    const document = this.currentDocument();
    if (!this.view?.visible) return;
    const state = { document };
    // The workbench is transparent to the native sidebar. It never reads or
    // copies a wallpaper, its opacity, or the document's reading-background mode.
    const key = JSON.stringify(state);
    if (key === this.lastState) return;
    this.lastState = key;
    await this.view.webview.postMessage({ type: 'state', ...state });
  }

  resolveWebviewView(view) {
    this.view = view;
    this.lastState = undefined;
    const webview = view.webview;
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    webview.options = { enableScripts: true, localResourceRoots: [media] };
    const nonce = randomBytes(20).toString('hex');
    const template = fs.readFileSync(path.join(this.context.extensionPath, 'media/workbench.html'), 'utf8');
    const values = {
      csp: webview.cspSource, nonce,
      css: webview.asWebviewUri(vscode.Uri.joinPath(media, 'workbench.css')).toString(),
      js: webview.asWebviewUri(vscode.Uri.joinPath(media, 'workbench.js')).toString()
    };
    webview.html = template.replace(/\{\{(csp|nonce|css|js)\}\}/g, (_, key) => values[key]);
    const subscriptions = [
      view.onDidChangeVisibility(() => this.refresh()),
      webview.onDidReceiveMessage(async message => {
        if (message?.type === 'ready') { this.lastState = undefined; await this.refresh(); return; }
        if (message?.type !== 'action' || typeof message.action !== 'string') return;
        try {
          await this.runAction(message.action, message.value);
          await webview.postMessage({ type: 'complete' });
        } catch (error) {
          await webview.postMessage({ type: 'complete', error: '操作未完成，请重试。' });
          void vscode.window.showErrorMessage(`SimpleMemory：${error.message || error}`);
        }
        await this.refresh();
      })
    ];
    view.onDidDispose(() => {
      subscriptions.forEach(subscription => subscription.dispose());
      if (this.view === view) this.view = undefined;
    });
  }

  async runAction(action) {
    switch (action) {
      case 'pick': {
        const files = await vscode.window.showOpenDialog({
          title: '选择 Markdown 文稿', openLabel: '选择文稿', canSelectMany: false,
          canSelectFiles: true, canSelectFolders: false, filters: { Markdown: ['md', 'markdown'] }
        });
        if (!files?.[0]) return;
        await vscode.workspace.openTextDocument(files[0]);
        if (!this.isFile(files[0])) throw new Error('请选择 .md 或 .markdown 文稿。');
        this.selectedFrom = this.activeUri()?.toString();
        this.selectedUri = files[0]; this.lastUri = files[0];
        this.deleted = this.deleted.filter(file => !this.within(files[0], file));
        this.remember(files[0]);
        return;
      }
      case 'launch-vscode': {
        this.currentDocument();
        return vscode.commands.executeCommand('simpleMemory.launch', this.lastUri);
      }
      case 'launch-browser': {
        this.currentDocument();
        return vscode.commands.executeCommand('simpleMemory.openBrowser', this.lastUri);
      }
      case 'guide': return vscode.commands.executeCommand('simpleMemory.openGuide');
    }
  }
}

module.exports = { WorkbenchProvider, WORKBENCH_VIEW };
