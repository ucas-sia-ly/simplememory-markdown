'use strict';
// Standalone Node checks: no VS Code UI, browser profile or user files touched.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { pathToFileURL, fileURLToPath } = require('node:url');
const root = path.resolve(__dirname, '..');
const tick = () => new Promise(resolve => setImmediate(resolve));
const uri = value => {
  const parsed = new URL(value);
  return { scheme: parsed.protocol.slice(0, -1), path: decodeURIComponent(parsed.pathname), fsPath: parsed.protocol === 'file:' ? fileURLToPath(parsed) : undefined, toString: () => value };
};

async function serverChecks() {
  const directory = await fsp.mkdtemp('/tmp/simplememory-browser-transport-');
  const documentDirectory = path.join(directory, 'document');
  const sibling = path.join(directory, 'document-elsewhere');
  await fsp.mkdir(documentDirectory); await fsp.mkdir(sibling);
  await fsp.writeFile(path.join(documentDirectory, 'image.png'), 'local image');
  await fsp.writeFile(path.join(sibling, 'hidden.png'), 'outside');
  await fsp.symlink(path.join(sibling, 'hidden.png'), path.join(documentDirectory, 'escaped.png'));
  await fsp.writeFile(path.join(documentDirectory, 'script.js'), 'private document script');
  let changes;
  const subscribe = () => ({ dispose() {} });
  const fakeVscode = {
    ColorThemeKind: { Dark: 2, HighContrast: 3 },
    window: { activeColorTheme: { kind: 2 }, onDidChangeActiveColorTheme: subscribe, tabGroups: { activeTabGroup: {} } },
    workspace: { onDidCloseTextDocument: subscribe },
    commands: { executeCommand: async () => {} }, env: { openExternal: async () => true },
    extensions: { getExtension: () => undefined },
    Uri: { parse: uri, from: value => uri(pathToFileURL(value.path).href) }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'browser-launcher.js'), 'utf8'), {
    require: name => name === 'vscode' ? fakeVscode : name === './editor-provider' ? { VIEW_TYPE: 'test.markdown' } : require(name),
    module, exports: module.exports, Buffer, URL, setTimeout, clearTimeout, setInterval, clearInterval
  }, { filename: 'browser-launcher.js' });
  const { BrowserLauncher } = module.exports;
  let releaseHold;
  let held;
  let heldPromise = new Promise(resolve => { held = resolve; });
  let receivedNoise;
  const editor = {
    panels: new Map(),
    async resolveCustomTextEditor(document, panel) {
      this.panels.set(panel, document);
      panel.webview.options = { localResourceRoots: [uri(pathToFileURL(documentDirectory).href), uri(pathToFileURL(root).href)] };
      panel.webview.html = '<html><body class="vscode-body sm-editor"><script nonce="abc" src="editor.js"></script></body></html>';
      panel.onDidDispose(() => this.panels.delete(panel));
      panel.webview.onDidReceiveMessage(async message => {
        if (message.type === 'hold') { held(); await new Promise(resolve => { releaseHold = resolve; }); }
        if (message.noise) receivedNoise = message.noise;
        if (message.type === 'ready') await panel.webview.postMessage({ type: 'document', source: document.source, mode: 'edit' });
        else if (message.type === 'save') await panel.webview.postMessage({ type: 'document', source: document.source, finish: true });
        else await panel.webview.postMessage({ type: 'ack', session: message.type });
      });
    }
  };
  const launcher = new BrowserLauncher({ extensionPath: root }, editor);
  const document = { uri: uri(pathToFileURL(path.join(documentDirectory, '文稿.md')).href), source: '中文 🌸' };
  const streams = [];
  const connect = async (address, client, after) => {
    const messages = []; const waiters = [];
    let tail = '';
    const opened = await new Promise((resolve, reject) => {
      const request = http.get(`${address}events?client=${client}`, {
        headers: after === undefined ? {} : { 'Last-Event-ID': String(after) }
      }, response => {
        response.setEncoding('utf8');
        response.on('data', chunk => {
          tail += chunk;
          while (tail.includes('\n\n')) {
            const end = tail.indexOf('\n\n'); const packet = tail.slice(0, end); tail = tail.slice(end + 2);
            const data = packet.match(/^data: (.*)$/m); const id = Number(packet.match(/^id: (\d+)$/m)?.[1] || 0);
            if (data) { const item = { id, data: JSON.parse(data[1]) }; const waiter = waiters.shift(); if (waiter) waiter(item); else messages.push(item); }
          }
        });
        resolve({ request, response });
      }); request.on('error', reject);
    });
    const stream = {
      ...opened, messages,
      next() {
        if (messages.length) return Promise.resolve(messages.shift());
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('SSE message timeout')), 3000);
          waiters.push(value => { clearTimeout(timer); resolve(value); });
        });
      },
      close() { opened.request.destroy(); opened.response.destroy(); }
    };
    streams.push(stream); return stream;
  };
  try {
    const address = await launcher.open(document, false);
    const origin = new URL(address).origin;
    const post = (client, body, extra = {}) => fetch(address + 'message', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-SimpleMemory-Client': client, ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body), signal: AbortSignal.timeout(3000) });
    const first = 'client-0000000000000001';
    const second = 'client-0000000000000002';
    const third = 'client-0000000000000003';
    const one = await connect(address, first); assert.equal(one.response.statusCode, 200);
    assert.equal((await post(first, { type: 'ready' })).status, 200);
    const initial = await one.next(); assert.equal(initial.data.source, document.source); assert.ok(initial.id > 0);
    one.close(); await tick();
    assert.equal((await post(first, { type: 'save' })).status, 200);
    const again = await connect(address, first, initial.id);
    const replayed = await again.next();
    assert.equal(replayed.data.finish, true, 'Reconnect replays missed action completion, not just a fresh document');
    assert.equal(replayed.id, initial.id + 1);
    const two = await connect(address, second);
    assert.equal((await again.next()).data.type, 'browser-session-replaced');
    assert.equal((await post(first, { type: 'edit' })).status, 409, 'A stale page cannot mutate the document');
    const revoked = await connect(address, first);
    assert.equal((await revoked.next()).data.type, 'browser-session-replaced', 'Automatic reconnect cannot steal the lease back');
    const holding = post(second, { type: 'hold' }); await heldPromise;
    const three = await connect(address, third);
    assert.equal((await two.next()).data.type, 'browser-session-replaced');
    releaseHold(); assert.equal((await holding).status, 200);
    await tick(); assert.equal(three.messages.length, 0, 'A finishing old request never acknowledges the new page');
    assert.equal((await post(third, { type: 'ready' })).status, 200);
    const current = await three.next(); assert.equal(current.data.type, 'document'); assert.equal(current.id, 1);
    three.close(); await tick();
    for (let i = 0; i < 70; i++) assert.equal((await post(third, { type: 'ready' })).status, 200);
    const session = [...launcher.sessions.values()][0]; assert.ok(session.replay.length <= 64); assert.ok(session.replayBytes <= 8 * 1024 * 1024);
    const missed = await connect(address, third, current.id);
    assert.equal((await missed.next()).data.type, 'browser-resync-required', 'A replay gap preserves input instead of silently guessing state');
    // Exercise arbitrary UTF-8 chunk boundaries at the real HTTP endpoint.
    const noise = '中🌸'.repeat(200); const payload = Buffer.from(JSON.stringify({ type: 'ready', noise }));
    const split = payload.indexOf(Buffer.from('中')) + 1;
    const result = await new Promise((resolve, reject) => {
      const request = http.request(address + 'message', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-SimpleMemory-Client': third } }, response => { response.resume(); response.on('end', () => resolve(response.statusCode)); });
      request.on('error', reject); request.write(payload.subarray(0, split)); setImmediate(() => request.end(payload.subarray(split)));
    });
    assert.equal(result, 200); assert.equal(receivedNoise, noise);
    assert.equal((await post(third, 'null')).status, 400); assert.equal((await post(third, '[]')).status, 400);
    assert.equal((await post(third, { type: 'ready' }, { Origin: 'https://outside.invalid' })).status, 403);
    assert.equal((await fetch(address + 'local' + documentDirectory + '/image.png')).status, 200);
    assert.equal((await fetch(address + 'local' + documentDirectory + '/escaped.png')).status, 403);
    assert.equal((await fetch(address + 'local' + sibling + '/hidden.png')).status, 403);
    assert.equal((await fetch(address + 'local' + documentDirectory + '/script.js')).status, 403);
    launcher.dispose(); assert.equal(launcher.sessions.size, 0); assert.equal(editor.panels.size, 0);
    await assert.rejects(launcher.open(document, false), /服务已关闭/);
    const racing = new BrowserLauncher({ extensionPath: root }, editor);
    const starting = racing.start(); racing.dispose(); await assert.rejects(starting, /服务已关闭/);
  } finally {
    for (const stream of streams) stream.close(); launcher.dispose(); await fsp.rm(directory, { recursive: true, force: true });
  }
}

function bridgeFixture(fetchImplementation) {
  const windowEvents = new Map(); const nativeMessages = []; const timers = new Map();
  const nodes = new Map(); const storage = new Map(); const requests = [];
  let reloads = 0;
  let nextTimer = 0;
  const element = tag => ({
    tag, hidden: false, style: {}, textContent: '', children: [], listeners: new Map(),
    setAttribute() {}, append(...items) { this.children.push(...items); for (const item of items) if (item.id) nodes.set(item.id, item); },
    addEventListener(name, callback) { this.listeners.set(name, callback); }
  });
  class EventSource {
    static instance;
    constructor(url) { this.url = String(url); this.listeners = new Map(); this.closed = false; EventSource.instance = this; }
    addEventListener(name, callback) { this.listeners.set(name, callback); }
    emit(name, data) { this.listeners.get(name)?.(name === 'message' ? { data: JSON.stringify(data) } : {}); }
    close() { this.closed = true; }
  }
  const body = element('body'); body.classList = { toggle() {} };
  const window = {
    addEventListener(name, callback) { windowEvents.set(name, callback); },
    dispatchEvent(event) { if (event.type === 'message') nativeMessages.push(event.data); }
  };
  const scope = {
    window, document: { currentScript: { src: 'http://127.0.0.1:9999/session/bridge.js' }, body, createElement: element },
    URL, EventSource, crypto: { randomUUID: () => 'fixture-client-0000000001' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    MessageEvent: class { constructor(type, value) { this.type = type; this.data = value.data; } },
    DOMParser: class { parseFromString() { return { querySelector: () => ({ dataset: { filetitle: '测试文稿' } }) }; } },
    AbortController, location: { reload() { reloads++; } },
    setTimeout(callback, ms) { const id = ++nextTimer; timers.set(id, { callback, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    fetch: async (url, options) => { requests.push({ url: String(url), options, data: options.body ? JSON.parse(options.body) : undefined }); return fetchImplementation ? fetchImplementation(url, options) : { ok: true, json: async () => ({ ok: true }) }; }
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'media/browser-bridge.js'), 'utf8'), scope, { filename: 'browser-bridge.js' });
  return {
    api: window.acquireVsCodeApi(), events: EventSource.instance, nativeMessages, requests, nodes, windowEvents, timers, reloads: () => reloads,
    fireTimers(milliseconds) { for (const [id, timer] of [...timers]) if (timer.ms <= milliseconds) { timers.delete(id); timer.callback(); } }
  };
}
async function drain() { for (let i = 0; i < 20; i++) await Promise.resolve(); }
async function bridgeChecks() {
  const fixture = bridgeFixture(); const draft = { draft: { value: '未确认的中文 🌸' } }; fixture.api.setState(draft);
  fixture.api.postMessage({ type: 'ready' }); await drain(); assert.equal(fixture.requests.length, 0);
  fixture.events.emit('open'); await drain(); assert.equal(fixture.requests.length, 1);
  assert.equal(fixture.requests[0].options.headers['X-SimpleMemory-Client'], 'fixture-client-0000000001');
  fixture.events.emit('error'); fixture.api.postMessage({ type: 'edit', value: '待同步输入' }); await drain();
  assert.equal(fixture.requests.length, 1, 'Disconnected edits wait in order');
  fixture.events.emit('open'); await drain();
  assert.equal(fixture.requests.length, 3); assert.equal(fixture.requests[1].data.type, 'edit'); assert.equal(fixture.requests[2].data.type, 'ready');
  fixture.events.emit('message', { type: 'ack', session: 'existing-draft', sequence: 4 });
  assert.equal(fixture.nativeMessages.at(-1).type, 'ack');
  fixture.events.emit('message', { type: 'browser-session-replaced' }); fixture.api.postMessage({ type: 'edit' }); await drain();
  assert.equal(fixture.events.closed, true); assert.equal(fixture.requests.length, 3); assert.equal(fixture.nativeMessages.at(-1).type, 'error');
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.api.getState())), draft, 'A superseded page keeps its draft');
  fixture.api.postMessage({ type: 'action', action: 'reload' }); await drain(); assert.equal(fixture.reloads(), 1, 'Explicit recovery checks the live session before reloading');
  const ended = bridgeFixture(); ended.api.setState(draft); ended.events.emit('open'); ended.events.emit('message', { type: 'browser-session-ended' });
  ended.api.postMessage({ type: 'action', action: 'reload' }); await drain();
  assert.equal(ended.reloads(), 0, 'An ended session never navigates away from its only input copy'); assert.equal(ended.requests.length, 0);
  const unavailable = bridgeFixture(() => Promise.reject(new TypeError('Network unavailable')));
  unavailable.api.setState(draft); unavailable.events.emit('open'); unavailable.api.postMessage({ type: 'edit' }); await drain();
  unavailable.api.postMessage({ type: 'action', action: 'reload' }); await drain();
  assert.equal(unavailable.reloads(), 0); assert.equal(unavailable.requests.length, 2, 'Failed recovery probes preserve the existing page');
  assert.deepEqual(JSON.parse(JSON.stringify(unavailable.api.getState())), draft);
  const neverConnected = bridgeFixture(); neverConnected.api.postMessage({ type: 'ready' }); await drain();
  const deadline = [...neverConnected.timers.keys()];
  neverConnected.events.emit('error'); neverConnected.events.emit('error');
  assert.deepEqual([...neverConnected.timers.keys()], deadline, 'Repeated EventSource retries never extend the connection deadline indefinitely');
  neverConnected.fireTimers(12000); await drain();
  assert.equal(neverConnected.events.closed, true); assert.equal(neverConnected.nativeMessages.at(-1).type, 'error');
  let prevented = false; neverConnected.windowEvents.get('beforeunload')({ preventDefault() { prevented = true; } }); assert.equal(prevented, false, 'A dead connection does not trap the page indefinitely');
  const hanging = bridgeFixture((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))));
  hanging.events.emit('open'); hanging.api.postMessage({ type: 'edit', value: '长请求草稿' }); await drain(); hanging.fireTimers(20000); await drain();
  assert.equal(hanging.requests.length, 1, 'An uncertain edit is never automatically retried'); assert.equal(hanging.events.closed, true);
  assert.match(hanging.nativeMessages.at(-1).message, /同步未能及时确认/);
}
(async () => { await serverChecks(); await bridgeChecks(); console.log('PASS browser transport: ownership/reload isolation, SSE replay/gaps, ordered bounded waits, no uncertain retries, UTF-8, resource boundaries, lifecycle and draft retention.'); })().catch(error => { console.error(error); process.exitCode = 1; });
