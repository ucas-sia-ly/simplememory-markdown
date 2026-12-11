(() => {
  'use strict';
  const base = new URL('./', document.currentScript.src);
  const key = `simplememory:${base.pathname}`;
  const client = crypto.randomUUID();
  const CONNECTION_TIMEOUT = 12000;
  const REQUEST_TIMEOUT = 20000;
  let acquired = false;
  let outstanding = 0;
  let queue = Promise.resolve();
  let hostTheme;
  let online = false;
  let opened = false;
  let terminal = false;
  let restartRequired = false;
  let failureTimer;
  const waiting = new Set();
  const emit = data => window.dispatchEvent(new MessageEvent('message', { data }));
  const theme = () => {
    const dark = hostTheme ?? matchMedia('(prefers-color-scheme: dark)').matches;
    document.body.classList.toggle('vscode-dark', dark);
    document.body.classList.toggle('vscode-light', !dark);
  };
  theme(); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);

  // Visible only while disconnected. All editing/draft/conflict handling remains
  // in the shared editor; the transport never reconstructs Markdown from HTML.
  const notice = document.createElement('div');
  notice.hidden = true; notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite');
  notice.id = 'sm-browser-connection';
  notice.style.cssText = 'position:fixed;top:12px;right:16px;z-index:80;max-width:min(420px,calc(100vw - 32px));padding:10px 14px;border:1px solid var(--sm-border,#b49bd766);border-radius:10px;background:var(--sm-panel,#fff);color:var(--sm-fg,#38354b);font:12px/1.6 sans-serif;box-shadow:0 4px 20px #0002';
  const text = document.createElement('span');
  const reconnect = document.createElement('button');
  reconnect.type = 'button'; reconnect.textContent = '重新连接'; reconnect.hidden = true;
  reconnect.style.cssText = 'margin-left:10px;border:0;background:transparent;color:var(--sm-link,#8871bd);cursor:pointer;font:inherit';
  const reconnectToHost = async () => {
    if (reconnect.disabled) return;
    if (restartRequired) {
      show('浏览器会话已结束。请先复制当前输入，再从 VS Code 工作台重新启动。', false); return;
    }
    reconnect.disabled = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONNECTION_TIMEOUT);
    try {
      // Never navigate away from an unsynchronized draft into a dead/404 page.
      const response = await fetch(base, { signal: controller.signal });
      if (!response.ok) throw new Error('Session unavailable');
      location.reload();
    } catch {
      show('暂时无法连接。当前输入仍保留在此页，可先复制，再从 VS Code 工作台重新启动。', true);
    } finally { clearTimeout(timer); reconnect.disabled = false; }
  };
  reconnect.addEventListener('click', reconnectToHost);
  notice.append(text, reconnect); document.body.append(notice);
  const show = (message, retry = false) => {
    text.textContent = message; reconnect.hidden = !retry; notice.hidden = false;
  };
  const events = new EventSource(new URL(`events?client=${encodeURIComponent(client)}`, base));
  const fail = (message, newSession = false) => {
    if (terminal) return;
    terminal = true; online = false; clearTimeout(failureTimer); failureTimer = undefined; events.close();
    restartRequired = newSession;
    for (const waiter of waiting) waiter.reject(new Error(message));
    waiting.clear();
    show(message, !newSession);
    emit({ type: 'error', message });
  };
  const beginDeadline = () => {
    if (failureTimer !== undefined) return;
    failureTimer = setTimeout(() => fail('连接未能恢复，当前输入已保留。请重新连接后核对文稿。'), CONNECTION_TIMEOUT);
  };
  beginDeadline();
  const connected = () => {
    if (terminal) return Promise.reject(new Error('连接已结束，输入已保留。请重新连接。'));
    if (online) return Promise.resolve();
    return new Promise((resolve, reject) => waiting.add({ resolve, reject }));
  };
  const send = message => {
    if (terminal) {
      if (message.type === 'action' && message.action === 'reload') void reconnectToHost();
      return;
    }
    outstanding++;
    queue = queue.catch(() => {}).then(async () => {
      await connected();
      if (terminal) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
      try {
        const response = await fetch(new URL('message', base), {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SimpleMemory-Client': client },
          body: JSON.stringify(message), signal: controller.signal
        });
        if (!response.ok) {
          const error = new Error(response.status === 409 ? '此页面已由另一个标签页接管，当前输入已保留。'
            : '浏览器连接已结束，当前输入已保留。请从 VS Code 工作台重新启动。');
          error.restartRequired = [404, 410].includes(response.status); throw error;
        }
        await response.json();
      } finally { clearTimeout(timer); }
    }).catch(error => {
      // Do not retry an edit/save/undo whose result is uncertain: the host may
      // already have applied it. A reload recovers the draft against fresh data.
      fail(error.name === 'AbortError' ? '同步未能及时确认，当前输入已保留。请重新连接后核对。' : error.message, !!error.restartRequired);
    }).finally(() => { outstanding--; });
  };
  events.addEventListener('open', () => {
    if (terminal) return;
    const reconnecting = opened;
    online = true; opened = true; clearTimeout(failureTimer); failureTimer = undefined; notice.hidden = true;
    for (const waiter of waiting) waiter.resolve();
    waiting.clear();
    // The server replays missed acknowledgements/action completions before a
    // fresh snapshot. The existing editor protects any conflicting local input.
    if (reconnecting) send({ type: 'ready' });
  });
  events.addEventListener('error', () => {
    if (terminal) return;
    online = false; show('连接暂时中断，正在重新连接…'); beginDeadline();
  });
  events.addEventListener('message', event => {
    if (terminal) return;
    let data;
    try { data = JSON.parse(event.data); } catch { fail('收到的文稿状态不完整，输入已保留。请重新连接。'); return; }
    if (data.type === 'browser-session-replaced') { fail('此页面已由另一个标签页接管，当前输入已保留。'); return; }
    if (data.type === 'browser-session-ended') { fail('浏览器会话已结束。当前输入已保留，请从 SimpleMemory 工作台重新启动。', true); return; }
    if (data.type === 'browser-resync-required') { fail('断线期间文稿状态已更新，输入已保留。请重新连接后核对。'); return; }
    if (data.type === 'host-theme') { hostTheme = data.dark; theme(); return; }
    if (data.type === 'document') {
      hostTheme = data.hostTheme; theme();
      const settings = new DOMParser().parseFromString(data.html, 'text/html').querySelector('.sm-settings');
      document.title = `${settings?.dataset.filetitle || '未命名笔记'} · SimpleMemory`;
    }
    emit(data);
  });
  window.acquireVsCodeApi = () => {
    if (acquired) throw new Error('SimpleMemory bridge already acquired');
    acquired = true;
    return {
      getState() { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return undefined; } },
      setState(value) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch {} },
      postMessage: send
    };
  };
  window.addEventListener('beforeunload', event => {
    if (outstanding && !terminal) { event.preventDefault(); event.returnValue = ''; }
  });
})();
