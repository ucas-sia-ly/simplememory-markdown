'use strict';

// A loopback transport for the existing custom editor, not a second Markdown
// implementation. The same provider owns validation, rendering and saving.
const vscode = require('vscode');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { VIEW_TYPE } = require('./editor-provider');

const inside = (file, root) => {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const validClient = value => typeof value === 'string' && /^[a-z0-9-]{16,64}$/i.test(value);
const MAX_REPLAY_BYTES = 8 * 1024 * 1024;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf' };

class BrowserLauncher {
  constructor(context, editor) {
    this.context = context; this.editor = editor; this.sessions = new Map(); this.starting = undefined; this.disposed = false;
  }

  async start() {
    if (this.disposed) throw new Error('浏览器服务已关闭。');
    if (this.origin) return;
    if (this.starting) return this.starting;
    this.starting = new Promise((resolve, reject) => {
      this.rejectStart = reject;
      this.server = http.createServer((request, response) => { void this.route(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500);
        response.end('操作未完成');
      }); });
      this.server.on('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        if (this.disposed) { this.server.close(); reject(new Error('浏览器服务已关闭。')); return; }
        this.rejectStart = undefined;
        this.origin = `http://127.0.0.1:${this.server.address().port}`; resolve();
      });
    });
    try { await this.starting; } finally { this.starting = undefined; this.rejectStart = undefined; }
  }

  async open(document, openExternal = true) {
    await this.start();
    const token = randomBytes(24).toString('hex');
    const prefix = `${this.origin}/${token}/`;
    const listeners = new Set(); const disposals = new Set(); const views = new Set();
    const clients = new Set();
    const session = { document, token, prefix, clients, listeners, roots: [], html: '', idle: undefined, closed: false,
      owner: undefined, revoked: new Set(), sequence: 0, replay: [], replayBytes: 0, processingOwner: undefined, queue: Promise.resolve() };
    const subscribe = set => callback => { set.add(callback); return { dispose: () => set.delete(callback) }; };
    const isDark = () => [vscode.ColorThemeKind.Dark, vscode.ColorThemeKind.HighContrast].includes(vscode.window.activeColorTheme.kind);
    const post = message => {
      if (session.closed) return Promise.resolve(false);
      // A previous page may still be finishing its last request after a reload.
      // Never deliver its private acknowledgements/actions to the new page.
      if (session.processingOwner && session.processingOwner !== session.owner
        && (['ack', 'conflict', 'error', 'image-saved', 'save-result'].includes(message.type) || message.type === 'document' && message.finish)) return Promise.resolve(false);
      if (message.type === 'document') message = { ...message, hostTheme: isDark() };
      const id = ++session.sequence;
      const packet = `id: ${id}\ndata: ${JSON.stringify(message)}\n\n`;
      const bytes = Buffer.byteLength(packet);
      session.replay.push({ id, packet, bytes }); session.replayBytes += bytes;
      while (session.replay.length > 64 || session.replayBytes > MAX_REPLAY_BYTES) {
        session.replayBytes -= session.replay.shift().bytes;
      }
      for (const client of clients) if (!client.destroyed) {
        if (client.writableLength > 64 * 1024 * 1024) client.destroy();
        else client.write(packet);
      }
      return Promise.resolve(true);
    };
    const bridge = `${prefix}bridge.js`;
    const themeSubscription = vscode.window.onDidChangeActiveColorTheme(() => post({ type: 'host-theme', dark: isDark() }));
    const documentSubscription = vscode.workspace.onDidCloseTextDocument(closed => {
      if (closed.uri.toString() === document.uri.toString()) session.dispose?.();
    });
    const webview = {
      cspSource: "'self'",
      set options(value) { session.roots = value.localResourceRoots.filter(uri => uri.scheme === 'file').map(uri => uri.fsPath); },
      asWebviewUri: uri => {
        if (uri.scheme !== 'file') return uri;
        const encoded = uri.path.split('/').map(encodeURIComponent).join('/');
        return vscode.Uri.parse(`${prefix}local${encoded}`);
      },
      postMessage: post,
      onDidReceiveMessage: subscribe(listeners),
      set html(value) {
        session.html = value.replace("connect-src 'none'", "connect-src 'self'")
          .replace(/(<script nonce="([^"]+)"[^>]*>)/, (_, script, nonce) => `<script nonce="${nonce}" src="${bridge}"></script>\n${script}`)
          .replace('class="vscode-body sm-editor"', 'class="vscode-body sm-editor sm-browser"');
      }
    };
    const panel = {
      webview,
      // Exclude browser sessions from VS Code's active-editor discovery. Native
      // history/source commands explicitly reveal the intended document first.
      get active() { return vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri?.toString() === document.uri.toString(); },
      onDidChangeViewState: subscribe(views), onDidDispose: subscribe(disposals)
    };
    // The provider uses .active to dispatch native keyboard commands, while its
    // public activeDocument/requestAction must only address native panels.
    panel.browser = true;
    session.receive = (message, client) => {
      const operation = session.queue.catch(() => {}).then(async () => {
        if (session.closed || client !== session.owner) return false;
        session.processingOwner = client;
        try {
          if (message?.type === 'action' && ['undo', 'redo', 'source'].includes(message.action)) {
            await vscode.commands.executeCommand('vscode.openWith', document.uri, VIEW_TYPE);
          }
          for (const listener of listeners) await listener(message);
          return true;
        } finally { session.processingOwner = undefined; }
      });
      session.queue = operation;
      return operation;
    };
    session.dispose = () => {
      if (session.closed) return;
      clearTimeout(session.idle);
      void post({ type: 'browser-session-ended' });
      session.closed = true;
      themeSubscription.dispose();
      documentSubscription.dispose();
      for (const callback of disposals) callback();
      this.editor.panels.delete(panel);
      for (const client of clients) client.end();
      this.sessions.delete(token);
    };
    this.sessions.set(token, session);
    try {
      await this.editor.resolveCustomTextEditor(document, panel);
      if (this.disposed || session.closed) throw new Error('浏览器会话已结束。');
      // A closed browser eventually releases all document/config subscriptions.
      this.expire(session);
      if (openExternal && !await vscode.env.openExternal(vscode.Uri.parse(prefix))) throw new Error('无法打开系统浏览器。');
      return prefix;
    } catch (error) { session.dispose(); throw error; }
  }

  expire(session) {
    clearTimeout(session.idle);
    if (session.closed || session.clients.size) return;
    session.idle = setTimeout(() => { if (!session.clients.size) session.dispose(); }, 60000);
    session.idle.unref();
  }

  async route(request, response) {
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('X-Frame-Options', 'DENY');
    const fail = (status, message) => { response.writeHead(status); response.end(message); };
    if (request.headers.host !== this.origin?.slice(7)) return fail(403, 'Forbidden');
    const url = new URL(request.url, this.origin);
    if (url.origin !== this.origin) return fail(403, 'Forbidden');
    const [, token, ...pieces] = url.pathname.split('/');
    const session = this.sessions.get(token);
    if (!session) return fail(404, 'Not found');
    const name = pieces.join('/');
    if (request.method === 'POST' && name === 'message') {
      if (request.headers.origin !== this.origin || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) return fail(403, 'Forbidden');
      const client = request.headers['x-simplememory-client'];
      if (!validClient(client) || client !== session.owner || session.revoked.has(client)) return fail(409, 'This page no longer owns the session');
      const chunks = []; let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 16 * 1024 * 1024) return fail(413, 'Document too large');
        chunks.push(chunk);
      }
      let message;
      try { message = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return fail(400, 'Invalid JSON'); }
      if (!message || typeof message !== 'object' || Array.isArray(message) || typeof message.type !== 'string') return fail(400, 'Invalid message');
      if (!await session.receive(message, client)) return fail(409, 'This page no longer owns the session');
      response.writeHead(200, { 'Content-Type': 'application/json' }); response.end('{"ok":true}'); return;
    }
    if (request.method !== 'GET') return fail(405, 'Method not allowed');
    if (name === 'events') {
      const origin = request.headers.origin;
      if (origin && origin !== this.origin) return fail(403, 'Forbidden');
      const client = url.searchParams.get('client');
      if (!validClient(client)) return fail(400, 'Invalid client');
      const terminal = message => {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        response.end(`data: ${JSON.stringify(message)}\n\n`);
      };
      if (session.revoked.has(client)) return terminal({ type: 'browser-session-replaced' });
      if (session.owner !== client && session.revoked.size >= 128) return terminal({ type: 'browser-session-ended' });
      const reconnecting = session.owner === client;
      if (!reconnecting && session.owner) {
        session.revoked.add(session.owner);
        for (const previous of session.clients) previous.end('data: {"type":"browser-session-replaced"}\n\n');
        session.clients.clear(); session.replay = []; session.replayBytes = 0;
      } else {
        for (const previous of session.clients) previous.end();
        session.clients.clear();
      }
      if (!reconnecting) { session.sequence = 0; session.replay = []; session.replayBytes = 0; }
      session.owner = client;
      clearTimeout(session.idle);
      response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      response.write(': connected\n\n'); session.clients.add(response);
      if (reconnecting) {
        const last = Number(request.headers['last-event-id'] ?? url.searchParams.get('after') ?? 0);
        const missing = session.replay.filter(event => event.id > last);
        if (!Number.isSafeInteger(last) || last < 0 || last > session.sequence
          || last < session.sequence && missing[0]?.id !== last + 1) {
          response.write('data: {"type":"browser-resync-required"}\n\n');
        } else for (const event of missing) response.write(event.packet);
      }
      const heartbeat = setInterval(() => response.write(': keepalive\n\n'), 20000); heartbeat.unref();
      response.on('close', () => { clearInterval(heartbeat); session.clients.delete(response); this.expire(session); });
      return;
    }
    if (!name) { response.writeHead(200, { 'Content-Type': types['.html'] }); response.end(session.html); return; }
    if (name === 'bridge.js') {
      response.writeHead(200, { 'Content-Type': types['.js'] });
      response.end(await fs.readFile(path.join(this.context.extensionPath, 'media/browser-bridge.js'))); return;
    }
    if (!name.startsWith('local/')) return fail(404, 'Not found');
    let file;
    try { file = await fs.realpath(vscode.Uri.from({ scheme: 'file', path: '/' + decodeURIComponent(name.slice(6)) }).fsPath); } catch { return fail(404, 'Not found'); }
    const roots = await Promise.all(session.roots.map(root => fs.realpath(root).catch(() => '')));
    if (!roots.some(root => root && inside(file, root))) return fail(403, 'Forbidden');
    const type = types[path.extname(file).toLowerCase()];
    if (!type) return fail(403, 'Unsupported resource');
    // Only plugin assets may be executed/styled; document folders provide media.
    const assets = [this.context.extensionPath, ...['vscode.markdown-language-features', 'vscode.markdown-math'].map(id => vscode.extensions.getExtension(id)?.extensionPath).filter(Boolean)];
    const assetRoots = await Promise.all(assets.map(root => fs.realpath(root).catch(() => '')));
    if (['.js', '.css', '.html'].includes(path.extname(file).toLowerCase()) && !assetRoots.some(root => root && inside(file, root))) return fail(403, 'Forbidden');
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return fail(404, 'Not found');
    response.writeHead(200, { 'Content-Type': type }); response.end(await fs.readFile(file));
  }

  dispose() {
    this.disposed = true;
    this.rejectStart?.(new Error('浏览器服务已关闭。')); this.rejectStart = undefined;
    for (const session of this.sessions.values()) session.dispose();
    this.server?.close(); this.server?.closeAllConnections(); this.origin = undefined;
  }
}

module.exports = { BrowserLauncher };
