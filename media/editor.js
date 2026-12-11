(() => {
  'use strict';
  const vscode = acquireVsCodeApi();
  const nonce = document.currentScript.nonce;
  const body = document.querySelector('.markdown-body');
  let model;
  let latest;
  let active;
  let editable = true;
  let conflict = false;
  let actionPending = false;
  let pendingAction;
  let saveRequested = false;
  let hostVersion = -1;
  let cleanVersion = -1;
  let hostDirty = false;
  let restoreModeFocus = false;
  let deferredMode;
  let pendingOpen;
  let sequence = 0;
  let savedState = vscode.getState() || {};
  const recovered = savedState.draft || savedState.retiredDraft;
  window.__smReadingState = savedState.reading;
  let restoringPosition = savedState.viewport?.top > 0 ? savedState.viewport.top : undefined;
  let positionTimer;
  let firstDisplay = true;
  let imagePaste;
  const persist = patch => { savedState = { ...savedState, ...patch }; vscode.setState(savedState); };
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text, label, callback, className = '') => {
    const node = el('button', className, text);
    node.type = 'button'; node.title = label; node.setAttribute('aria-label', label);
    node.addEventListener('click', callback);
    return node;
  };
  const offsets = source => {
    const result = [0];
    for (const match of source.matchAll(/\r\n|\r|\n/g)) result.push(match.index + match[0].length);
    return result;
  };
  const sourceValue = () => {
    const value = active.input.value;
    const original = active.rawInput ?? (active.suffix ? active.before.slice(0, -active.suffix.length) : active.before);
    active.rawInput = SimpleMemoryText.patchNormalizedText(original, value, model.eol);
    return value ? (active.prefix || '') + active.rawInput + active.suffix : '';
  };
  function store() {
    const value = active ? sourceValue() : undefined;
    const checkpoint = active?.confirmedValue ?? active?.before;
    // Persist only input that is not yet known to be in the TextDocument.
    // Otherwise a later reload can mistake an old, synchronized value for a draft.
    const pending = !!active && active.sequence > active.acknowledged;
    persist({ draft: active && (conflict || pending || value !== checkpoint) ? {
      before: checkpoint, value, start: active.start, version: active.confirmedVersion ?? active.version,
      documentUri: model?.documentUri, pending,
      documentSource: model.source.slice(0, active.start) + value + model.source.slice(active.start + active.before.length),
      selectionStart: active.input.selectionStart, selectionEnd: active.input.selectionEnd
    } : undefined });
  }
  window.addEventListener('simplememory.readingState', event => persist({ reading: event.detail }));
  function rememberPosition() {
    if (!model || restoringPosition !== undefined) return;
    persist({ viewport: { top: Math.max(0, window.scrollY) } });
  }
  function restorePosition() {
    if (restoringPosition === undefined || !model) return;
    window.scrollTo({ top: restoringPosition, behavior: 'instant' });
    if (Math.abs(window.scrollY - restoringPosition) < 2) restoringPosition = undefined;
  }
  window.addEventListener('scroll', () => {
    clearTimeout(positionTimer); positionTimer = setTimeout(rememberPosition, 220);
  }, { passive: true });
  for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(name, () => {
    restoringPosition = undefined;
  }, { passive: true, capture: true });
  document.addEventListener('load', () => { if (restoringPosition !== undefined) requestAnimationFrame(restorePosition); }, true);
  window.addEventListener('pagehide', () => { clearTimeout(positionTimer); rememberPosition(); });
  const bar = el('div', 'sm-editor-bar');
  bar.id = 'sm-editor-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Markdown 编辑工具');
  const mode = button('', '选择 Markdown 模式', () => toggleModeMenu(), 'sm-tool-button sm-mode-toggle');
  mode.id = 'sm-mode-toggle';
  const modeIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) modeIcon.setAttribute(key, value);
  const modePath = document.createElementNS(modeIcon.namespaceURI, 'path');
  modeIcon.append(modePath); mode.append(modeIcon);
  const modeLabels = { read: '只读预览', edit: '点击编辑' };
  const modeMenu = el('div', 'sm-mode-menu');
  modeMenu.id = 'sm-mode-menu'; modeMenu.hidden = true;
  modeMenu.setAttribute('role', 'menu'); modeMenu.setAttribute('aria-label', 'Markdown 模式');
  mode.setAttribute('aria-haspopup', 'menu'); mode.setAttribute('aria-controls', modeMenu.id); mode.setAttribute('aria-expanded', 'false');
  modeMenu.append(el('div', 'sm-mode-heading', 'Markdown 模式'));
  for (const [value, label] of Object.entries(modeLabels)) {
    const choice = button('', label, () => {
      closeModeMenu(true);
      if (value !== model?.mode) perform('mode', value);
    });
    choice.dataset.mode = value; choice.tabIndex = -1;
    choice.setAttribute('role', 'menuitemradio'); choice.setAttribute('aria-checked', 'false');
    const check = el('span', 'sm-mode-check', '✓'); check.setAttribute('aria-hidden', 'true');
    choice.append(el('span', '', label), check); modeMenu.append(choice);
  }
  document.body.append(modeMenu);
  function closeModeMenu(restoreFocus = false) {
    modeMenu.hidden = true; mode.setAttribute('aria-expanded', 'false');
    if (restoreFocus) mode.focus({ preventScroll: true });
  }
  function toggleModeMenu() {
    if (!model || actionPending || conflict) return;
    const opening = modeMenu.hidden;
    closeModeMenu();
    if (!opening) return;
    closeBackgroundMenu();
    if (document.getElementById('sm-width-toggle')?.getAttribute('aria-expanded') === 'true') document.getElementById('sm-width-toggle').click();
    if (innerWidth < 960 && document.getElementById('sm-toc-toggle')?.getAttribute('aria-expanded') === 'true') document.getElementById('sm-toc-toggle').click();
    modeMenu.hidden = false; mode.setAttribute('aria-expanded', 'true');
    (modeMenu.querySelector('[aria-checked="true"]') || modeMenu.querySelector('button')).focus({ preventScroll: true });
  }
  mode.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); if (modeMenu.hidden) toggleModeMenu();
    }
  });
  modeMenu.addEventListener('keydown', event => {
    const choices = Array.from(modeMenu.querySelectorAll('button'));
    const index = choices.indexOf(document.activeElement);
    let next;
    if (event.key === 'ArrowDown') next = (index + 1) % choices.length;
    if (event.key === 'ArrowUp') next = (index + choices.length - 1) % choices.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = choices.length - 1;
    if (next !== undefined) { event.preventDefault(); choices[next].focus(); }
    if (event.key === 'Tab') {
      event.preventDefault(); closeModeMenu();
      (event.shiftKey || !background.isConnected ? mode : background).focus({ preventScroll: true });
    }
  });
  const background = button('', '选择阅读背景：彩云深色 / 彩云浅色 / 继承 VSCODE 壁纸', () => toggleBackgroundMenu(), 'sm-tool-button');
  background.id = 'sm-background-toggle';
  const backgroundIcon = modeIcon.cloneNode(false);
  const backgroundPath = document.createElementNS(backgroundIcon.namespaceURI, 'path');
  backgroundPath.setAttribute('d', 'M3 3h18v18H3ZM3 17l6-6 4 4 3-3 5 5M8 7h.01');
  backgroundIcon.append(backgroundPath); background.append(backgroundIcon);
  const backgroundMenu = el('div', 'sm-background-menu');
  backgroundMenu.id = 'sm-background-menu'; backgroundMenu.hidden = true;
  backgroundMenu.setAttribute('role', 'group'); backgroundMenu.setAttribute('aria-label', '选择阅读背景');
  background.setAttribute('aria-controls', backgroundMenu.id); background.setAttribute('aria-expanded', 'false');
  backgroundMenu.append(el('div', 'sm-background-heading', '选择阅读背景'));
  for (const [preset, label] of [['cloud-dark', '彩云深色'], ['cloud-light', '彩云浅色'], ['vscode', '继承 VSCODE 壁纸']]) {
    const choice = button(label, label, () => { closeBackgroundMenu(); perform('background', preset); });
    choice.dataset.preset = preset; backgroundMenu.append(choice);
  }
  document.body.append(backgroundMenu);
  function closeBackgroundMenu(restoreFocus = false) {
    backgroundMenu.hidden = true; background.setAttribute('aria-expanded', 'false');
    if (restoreFocus) background.focus({ preventScroll: true });
  }
  function toggleBackgroundMenu() {
    if (actionPending || conflict) return;
    const opening = backgroundMenu.hidden;
    closeBackgroundMenu();
    if (!opening) return;
    closeModeMenu();
    if (document.getElementById('sm-width-toggle')?.getAttribute('aria-expanded') === 'true') document.getElementById('sm-width-toggle').click();
    if (innerWidth < 960 && document.getElementById('sm-toc-toggle')?.getAttribute('aria-expanded') === 'true') document.getElementById('sm-toc-toggle').click();
    backgroundMenu.hidden = false; background.setAttribute('aria-expanded', 'true');
    const settings = body.querySelector('.sm-settings')?.dataset;
    for (const option of backgroundMenu.querySelectorAll('button')) {
      const current = settings?.background === 'vscode' ? 'vscode' : settings?.theme === 'dark' ? 'cloud-dark' : 'cloud-light';
      option.setAttribute('aria-pressed', String(option.dataset.preset === current));
    }
    backgroundMenu.querySelector('button').focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', event => {
    if (!modeMenu.hidden && !modeMenu.contains(event.target) && !mode.contains(event.target)) closeModeMenu();
    if (!backgroundMenu.hidden && !backgroundMenu.contains(event.target) && !background.contains(event.target)) closeBackgroundMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !modeMenu.hidden) {
      event.preventDefault(); event.stopImmediatePropagation(); closeModeMenu(true); return;
    }
    if (event.key === 'Escape' && !backgroundMenu.hidden) {
      event.preventDefault(); event.stopImmediatePropagation(); closeBackgroundMenu(true);
    }
  }, true);
  const bodyBackground = button('', '正文背景', () => perform('body-background'), 'sm-tool-button');
  bodyBackground.id = 'sm-body-background-toggle';
  const bodyBackgroundIcon = modeIcon.cloneNode(false);
  const bodyBackgroundPath = document.createElementNS(bodyBackgroundIcon.namespaceURI, 'path');
  bodyBackgroundIcon.append(bodyBackgroundPath); bodyBackground.append(bodyBackgroundIcon);
  const undo = button('↶', '撤销（Ctrl+Z）', () => perform('undo'));
  const redo = button('↷', '重做（Ctrl+Shift+Z）', () => perform('redo'));
  const append = button('＋', '在文末新增段落', () => {
    if (!model || actionPending || conflict) return;
    if (active) { pendingOpen = { append: true }; perform('finish'); return; }
    openAppend();
  });
  append.id = 'sm-add-paragraph';
  const status = button('已保存', '保存文件（Ctrl+S）', () => perform('save'), 'sm-save-status');
  status.id = 'sm-save-status'; status.setAttribute('aria-live', 'polite');
  bar.append(undo, redo, append, status);
  document.body.append(bar);
  function attachMode() {
    const toolbar = document.getElementById('sm-toolbar');
    mode.classList.toggle('sm-mode-fallback', !toolbar);
    if (toolbar) {
      toolbar.insertBefore(mode, toolbar.querySelector('#sm-width-toggle'));
      toolbar.insertBefore(background, toolbar.querySelector('#sm-width-toggle'));
      toolbar.insertBefore(bodyBackground, toolbar.querySelector('#sm-width-toggle'));
    }
    else document.body.append(mode);
  }
  // The reading toolbar is replaced on every render; retain this control and
  // its handlers across those replacements, including when styling is disabled.
  window.addEventListener('simplememory.toolbarUpdated', attachMode);
  attachMode();
  const alert = el('div', 'sm-editor-alert');
  alert.id = 'sm-editor-alert'; alert.hidden = true; alert.setAttribute('role', 'alert');
  const alertText = el('span');
  const copyDraft = button('复制当前输入', '复制当前输入的 Markdown', async () => {
    const value = active ? sourceValue() : alert.querySelector('.sm-conflict-copy')?.value ?? recovered?.value;
    if (value === undefined) return;
    try { await navigator.clipboard.writeText(value); copyDraft.textContent = '已复制'; }
    catch { if (active) { active.input.focus(); active.input.select(); } }
  });
  const reload = button('查看最新文件', '保留输入副本，载入最新文件', () => {
    if (active) {
      // Keep a selectable local copy until the user explicitly dismisses it.
      const draft = el('textarea', 'sm-conflict-copy');
      draft.value = sourceValue(); draft.readOnly = true; draft.setAttribute('aria-label', '冲突前的输入副本');
      alert.append(draft);
    }
    conflict = false; active = null; actionPending = false;
    alertText.textContent = '已保留输入副本；核对后可收起此提示。';
    vscode.postMessage({ type: 'action', action: 'reload' });
  });
  const dismiss = button('收起', '核对后收起输入副本', () => {
    if (!conflict) { persist({ retiredDraft: undefined }); alert.hidden = true; alert.querySelectorAll('.sm-conflict-copy').forEach(node => node.remove()); }
  });
  alert.append(alertText, copyDraft, reload, dismiss);
  document.body.append(alert);
  function setStatus() {
    const pending = !!imagePaste || !!active && active.sequence > active.acknowledged;
    const dirty = hostDirty || pending || conflict;
    status.textContent = saveRequested || pendingAction === 'save' ? '保存中…'
      : pending ? '同步中…' : dirty ? '● 未保存' : '✓ 已保存';
    status.dataset.dirty = String(!!dirty);
  }
  function confirmState(data) {
    if (!Number.isSafeInteger(data.version) || data.version < hostVersion || typeof data.dirty !== 'boolean') return;
    hostVersion = data.version;
    if (!data.dirty) cleanVersion = Math.max(cleanVersion, data.version);
    // Delayed acknowledgements of the same revision cannot dirty a saved file.
    hostDirty = data.dirty && data.version > cleanVersion;
    setStatus();
  }
  function flushSave() {
    if (saveRequested && !actionPending && !imagePaste && !conflict && !active?.composing) perform('save');
  }
  function updateMode() {
    document.body.classList.toggle('sm-editable', editable);
    mode.dataset.mode = model?.mode || (editable ? 'edit' : 'read');
    const currentMode = model?.mode || 'edit';
    mode.title = `当前：${modeLabels[currentMode]}；点击选择 Markdown 模式`;
    mode.setAttribute('aria-label', mode.title);
    for (const option of modeMenu.querySelectorAll('button')) option.setAttribute('aria-checked', String(option.dataset.mode === currentMode));
    modePath.setAttribute('d', editable
      ? 'M16 3a2.1 2.1 0 0 1 3 3L8 17l-4 1 1-4L16 3ZM14 5l3 3M4 21h16'
      : 'M12 5C9 3 5 3 2 4v15c3-1 7-1 10 1 3-2 7-2 10-1V4c-3-1-7-1-10 1ZM12 5v15');
    mode.disabled = actionPending || conflict;
    background.disabled = actionPending || conflict;
    bodyBackground.disabled = actionPending || conflict;
    const bodyEnabled = body.querySelector('.sm-settings')?.dataset.bodybackground !== 'false';
    bodyBackground.setAttribute('aria-pressed', String(bodyEnabled));
    bodyBackground.title = bodyEnabled ? '正文背景：已开启，点击关闭' : '正文背景：已关闭，点击开启';
    const circle = bodyEnabled ? 16 : 8;
    bodyBackgroundPath.setAttribute('d', `M8 6h8a6 6 0 0 1 0 12H8a6 6 0 0 1 0-12ZM${circle} 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6Z`);
    undo.hidden = redo.hidden = append.hidden = !editable;
    append.disabled = !editable;
  }
  function showConflict(message) {
    closeModeMenu();
    conflict = true; actionPending = false; pendingAction = undefined; saveRequested = false; restoreModeFocus = false;
    alertText.textContent = message;
    alert.hidden = false;
    if (active) active.wrapper.classList.add('sm-edit-conflict');
    if (active) active.input.readOnly = false;
    updateMode();
    setStatus();
    store();
  }
  function sanitize(fragment, data) {
    fragment.querySelectorAll('script,iframe,object,embed,base,link,meta,form').forEach(node => node.remove());
    fragment.querySelectorAll('*').forEach(node => {
      for (const attribute of Array.from(node.attributes)) {
        if (/^on/i.test(attribute.name) || ['srcdoc', 'autofocus', 'contenteditable'].includes(attribute.name)) node.removeAttribute(attribute.name);
      }
    });
    fragment.querySelectorAll('img,video,audio,source').forEach(node => {
      node.removeAttribute('srcset');
      const src = node.getAttribute('src');
      if (src) node.dataset.smSource = src;
      if (!src || /^(?:https?:|data:)/i.test(src)) return;
      try {
        if (src.startsWith('file:')) node.src = new URL(new URL(src).pathname.slice(1), data.fileBase).href;
        else if (src.startsWith('/')) node.src = new URL(src.slice(1), data.workspaceBase).href;
        else if (!/^[a-z][a-z\d+.-]*:/i.test(src)) node.src = new URL(src, data.resourceBase).href;
        else node.removeAttribute('src');
      } catch { node.removeAttribute('src'); }
    });
  }
  function groupBlocks() {
    const lines = offsets(model.source);
    for (const marker of Array.from(body.querySelectorAll(':scope > [data-sm-block-start]'))) {
      const start = Number(marker.dataset.smBlockStart);
      const end = Number(marker.dataset.smBlockEnd);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) continue;
      const wrapper = el('section', 'sm-edit-block');
      wrapper.dataset.start = String(lines[start] ?? model.source.length);
      wrapper.dataset.end = String(lines[end] ?? model.source.length);
      wrapper.dataset.line = String(start);
      const content = el('div', 'sm-block-content');
      let node = marker.nextSibling;
      while (node && !(node.nodeType === Node.ELEMENT_NODE && node.hasAttribute('data-sm-block-close'))) {
        const next = node.nextSibling; content.append(node); node = next;
      }
      node?.remove();
      const pencil = button('✎', '编辑此段 Markdown', () => begin(wrapper), 'sm-block-edit');
      wrapper.append(pencil, content); marker.replaceWith(wrapper);
    }
    const end = el('div', 'sm-document-end');
    end.append(button('＋ 继续写作', '在文末新增段落', openAppend));
    body.append(end);
  }
  function display(data) {
    const top = window.scrollY;
    const restoreBodyFocus = document.activeElement === bodyBackground;
    model = data; latest = data;
    editable = data.mode !== 'read';
    const template = document.createElement('template');
    template.innerHTML = data.html;
    sanitize(template.content, data);
    body.replaceChildren(template.content);
    groupBlocks();
    // preview.js owns the visual UI and has its own lifecycle. Rebuild it using
    // its normal update event, retaining width/theme/focus/TOC state.
    window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'));
    updateMode();
    if (restoreModeFocus && !mode.disabled) { mode.focus({ preventScroll: true }); restoreModeFocus = false; }
    if (restoreBodyFocus && !bodyBackground.disabled) bodyBackground.focus({ preventScroll: true });
    confirmState(data); setStatus();
    window.scrollTo({ top, behavior: 'instant' });
    if (firstDisplay) {
      firstDisplay = false;
      if (restoringPosition !== undefined) {
        requestAnimationFrame(restorePosition);
        // Fonts and images may change the initial document height.
        document.fonts.ready.then(() => { if (restoringPosition !== undefined) requestAnimationFrame(restorePosition); });
        setTimeout(() => { restorePosition(); restoringPosition = undefined; rememberPosition(); }, 1800);
      }
    }
  }
  function autosize() {
    if (!active) return;
    const top = window.scrollY;
    active.input.style.height = '0';
    active.input.style.height = `${Math.max(72, active.input.scrollHeight + 4)}px`;
    window.scrollTo({ top, behavior: 'instant' });
  }
  function sendInput() {
    if (!active || conflict || actionPending) { store(); return; }
    active.sequence = ++sequence;
    const value = sourceValue();
    active.sentValue = value;
    (active.submitted ||= new Map()).set(active.sequence, value);
    if (active.submitted.size > 64) active.submitted.delete(active.submitted.keys().next().value);
    vscode.postMessage({ type: 'edit', session: active.id, sequence: active.sequence,
      start: active.start, before: active.before, version: active.version, value });
    setStatus();
    autosize(); store();
  }
  function wrapSelection(left, right = left) {
    if (actionPending || conflict || imagePaste) return;
    const input = active?.input;
    if (!input) return;
    const { selectionStart: start, selectionEnd: end } = input;
    const selected = input.value.slice(start, end);
    const leading = selected.match(/^\s*/)[0];
    const trailing = selected.slice(leading.length).match(/\s*$/)[0];
    const core = selected.slice(leading.length, selected.length - trailing.length);
    const wrapped = core.startsWith(left) && core.endsWith(right) && core.length >= left.length + right.length;
    const around = !wrapped && start >= left.length && input.value.slice(start - left.length, start) === left && input.value.slice(end, end + right.length) === right;
    if (around) {
      input.setRangeText(selected, start - left.length, end + right.length, 'select');
      input.setSelectionRange(start - left.length, end - left.length);
    } else {
      const formatted = wrapped ? core.slice(left.length, core.length - right.length) : left + core + right;
      input.setRangeText(leading + formatted + trailing, start, end, 'select');
      input.setSelectionRange(start + leading.length + (wrapped ? 0 : left.length), start + leading.length + formatted.length - (wrapped ? 0 : right.length));
    }
    input.focus(); sendInput();
  }
  function begin(wrapper, draft) {
    if (!model || !editable || conflict || actionPending || imagePaste) return;
    if (active) {
      if (active.wrapper === wrapper) return;
      const offset = Number(wrapper.dataset.start);
      pendingOpen = { offset: offset >= active.start + active.before.length
        ? offset + sourceValue().length - active.before.length : offset };
      perform('finish'); return;
    }
    const start = Number(wrapper.dataset.start);
    const end = Number(wrapper.dataset.end);
    const before = model.source.slice(start, end);
    const suffix = before.match(/(\r\n|\r|\n)$/)?.[0] || '';
    const input = el('textarea', 'sm-block-input');
    input.setAttribute('aria-label', '编辑 Markdown 段落'); input.spellcheck = false;
    input.value = SimpleMemoryText.normalize(draft?.value ?? before).replace(suffix ? /\n$/ : /$^/, '');
    const header = el('div', 'sm-block-header');
    header.append(el('span', 'sm-block-caption', 'MARKDOWN'),
      button('B', '加粗（Ctrl+B）', () => wrapSelection('**')),
      button('I', '斜体（Ctrl+I）', () => wrapSelection('*')),
      button('↗', '插入链接（Ctrl+K）', () => wrapSelection('[', '](https://)')),
      button('完成 ✓', '完成编辑（Esc / Ctrl+Enter）', () => perform('finish'), 'sm-block-done'));
    const editor = el('div', 'sm-inline-editor'); editor.append(header, input);
    active = { wrapper, input, editor, before, suffix, start, version: model.version,
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, sequence: 0, acknowledged: 0 };
    wrapper.classList.add('sm-edit-active'); wrapper.prepend(editor);
    input.addEventListener('input', sendInput);
    input.addEventListener('compositionstart', () => { active.composing = true; });
    input.addEventListener('compositionend', () => { if (active) { active.composing = false; sendInput(); } });
    input.addEventListener('keydown', event => {
      if (event.isComposing || active?.composing) return;
      if (event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && event.key === 'Enter')) { event.preventDefault(); event.stopPropagation(); perform('finish'); }
      else if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey) { event.preventDefault(); input.setRangeText('  ', input.selectionStart, input.selectionEnd, 'end'); sendInput(); }
      else if ((event.ctrlKey || event.metaKey) && ['b', 'i', 'k'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        if (event.key.toLowerCase() === 'k') wrapSelection('[', '](https://)');
        else wrapSelection(event.key.toLowerCase() === 'b' ? '**' : '*');
      }
    });
    autosize(); input.focus({ preventScroll: true });
    const caret = draft?.selectionStart ?? input.value.length;
    input.setSelectionRange(caret, draft?.selectionEnd ?? caret);
    store();
  }
  function openAppend() {
    if (!model || !editable || active || conflict || actionPending) return;
    const wrapper = el('section', 'sm-edit-block');
    wrapper.dataset.start = wrapper.dataset.end = String(model.source.length);
    wrapper.append(el('div', 'sm-block-content'));
    body.querySelector('.sm-document-end').before(wrapper);
    begin(wrapper);
    if (!active) return;
    // The separator belongs to this new insertion, not the preceding block.
    active.suffix = model.eol;
    active.prefix = model.source && !model.source.endsWith(model.eol + model.eol)
      ? (model.source.endsWith(model.eol) ? model.eol : model.eol + model.eol) : '';
    active.input.scrollIntoView({ block: 'center', behavior: 'instant' });
  }
  function perform(action, targetMode, external = false) {
    if (!model || conflict) return;
    if (action === 'save') {
      if (pendingAction === 'save') return;
      saveRequested = true;
      if (actionPending || imagePaste || active?.composing) { setStatus(); return; }
      saveRequested = false;
    }
    if (actionPending || imagePaste) return;
    if (!editable && ['undo', 'redo'].includes(action)) return;
    // Flush the current value before queuing the action, including the final
    // IME/textarea value if no input event has reached the host yet.
    if (active && sourceValue() !== (active.sentValue ?? active.before)) sendInput();
    if (action === 'mode' && document.activeElement === mode) restoreModeFocus = true;
    closeModeMenu();
    actionPending = true;
    pendingAction = action;
    setStatus();
    mode.disabled = true;
    background.disabled = true;
    bodyBackground.disabled = true;
    if (active) active.input.readOnly = true;
    vscode.postMessage({ type: 'action', action, mode: action === 'mode' ? targetMode : undefined, preset: action === 'background' ? targetMode : undefined, external, session: active?.id });
  }
  body.addEventListener('click', event => {
    const image = event.target.closest('img[data-sm-source]');
    if (image && !image.closest('a')) { vscode.postMessage({ type: 'link', href: image.dataset.smSource }); return; }
    const link = event.target.closest('a');
    if (link) {
      const href = link.getAttribute('data-href') || link.getAttribute('href') || '';
      if (href.startsWith('#')) {
        event.preventDefault();
        try {
          const id = decodeURIComponent(href.slice(1));
          const heading = document.getElementById(id);
          heading?.scrollIntoView();
        } catch { /* malformed anchor */ }
      } else { event.preventDefault(); vscode.postMessage({ type: 'link', href }); }
      return;
    }
    if (event.target.closest('button,input,textarea,.katex,.sm-mermaid-block,img,video,audio,summary,details,#sm-cover')) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const block = event.target.closest('.sm-edit-block');
    if (block && event.detail < 2) begin(block);
  });
  document.addEventListener('pointerdown', event => {
    if (active && !event.target.closest('.sm-edit-block,.sm-editor-bar,.sm-editor-alert,#sm-mode-toggle,#sm-mode-menu,#sm-toc,#sm-toolbar,#sm-width-panel,#sm-background-menu')) perform('finish');
  });
  document.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 's') { event.preventDefault(); event.stopPropagation(); perform('save'); return; }
    if (event.isComposing || active?.composing) return;
    // Search fields and draft-copy controls have their own text history.
    // Global document history must only intercept our actual editing surface.
    const localInput = event.target.closest('input,textarea');
    if (['z', 'y'].includes(key) && localInput?.matches('textarea:not(.sm-block-input),input:not([type]),input[type="text"],input[type="search"],input[type="url"],input[type="email"],input[type="password"],input[type="number"]')) {
      event.stopPropagation(); return;
    }
    let action;
    if (key === 's') action = 'save';
    if (key === 'z') action = event.shiftKey ? 'redo' : 'undo';
    if (key === 'y') action = 'redo';
    if (key === 'v' && event.shiftKey) action = 'source';
    if (action) { event.preventDefault(); event.stopPropagation(); perform(action); }
  }, true);
  document.addEventListener('compositionend', () => {
    const afterComposition = () => {
      if (!saveRequested) return;
      if (active?.composing) { setTimeout(afterComposition, 20); return; }
      flushSave();
    };
    setTimeout(afterComposition, 0);
  });
  window.addEventListener('resize', autosize);
  const pasteNotice = el('div', 'sm-paste-notice');
  pasteNotice.setAttribute('role', 'status'); pasteNotice.hidden = true;
  document.body.append(pasteNotice);
  let pasteNoticeTimer;
  function showPasteNotice(text) {
    clearTimeout(pasteNoticeTimer); pasteNotice.textContent = text; pasteNotice.hidden = false;
    pasteNoticeTimer = setTimeout(() => { pasteNotice.hidden = true; }, 7000);
  }
  function finishImagePaste(data) {
    const pending = imagePaste;
    if (!pending || pending.request !== data.request) return;
    clearTimeout(pending.timer); imagePaste = undefined;
    if (active === pending.active) active.input.readOnly = false;
    if (data.error) { showPasteNotice(`图片未插入：${data.error}`); setStatus(); flushSave(); return; }
    if (active !== pending.active || conflict || active.input.value !== pending.before) {
      saveRequested = false; setStatus();
      showPasteNotice('图片已保存，文稿已变化。请重新粘贴到需要的位置。'); return;
    }
    const text = data.markdown;
    if (typeof text !== 'string') { saveRequested = false; setStatus(); return; }
    active.input.setRangeText(text, pending.start, pending.end, 'end');
    active.input.focus(); sendInput();
    showPasteNotice('图片已保存到 images 文件夹');
    setStatus(); flushSave();
  }
  document.addEventListener('paste', event => {
    if (!model || !editable || conflict || actionPending || imagePaste || event.target.closest('input,#sm-editor-alert')) return;
    const files = Array.from(event.clipboardData?.items || []).filter(item => item.kind === 'file' && item.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (files.length > 1) { showPasteNotice('请每次粘贴一张图片。'); return; }
    const file = files[0].getAsFile();
    if (!file || file.size > 8 * 1024 * 1024) { showPasteNotice('图片不能超过 8 MiB。'); return; }
    if (!active) openAppend();
    if (!active) return;
    const pending = imagePaste = { request: crypto.randomUUID(), active, before: active.input.value,
      start: active.input.selectionStart, end: active.input.selectionEnd };
    active.input.readOnly = true;
    showPasteNotice('正在保存图片…');
    pending.timer = setTimeout(() => finishImagePaste({ request: pending.request, error: '保存超时，请检查连接后重试。' }), 25000);
    const reader = new FileReader();
    reader.onload = () => vscode.postMessage({ type: 'paste-image', request: pending.request, data: reader.result });
    reader.onerror = () => finishImagePaste({ request: pending.request, error: '无法读取剪贴板图片。' });
    reader.readAsDataURL(file);
  }, true);
  window.addEventListener('message', event => {
    const data = event.data;
    if (!data || typeof data.type !== 'string') return;
    if (data.type === 'image-saved') { finishImagePaste(data); return; }
    if (data.type === 'save-result' && !data.ok) {
      actionPending = false; pendingAction = undefined; saveRequested = false;
      if (active) active.input.readOnly = false;
      confirmState(data); updateMode(); setStatus(); store();
      showPasteNotice(data.message || '保存未完成，当前输入仍保留，可以重试。'); return;
    }
    if (['document', 'document-state', 'saved', 'ack'].includes(data.type)) confirmState(data);
    if (data.type === 'document') {
      if (latest && data.version < latest.version) return;
      latest = data;
      if (active && !data.finish) {
        if (data.origin === active.id && !conflict) return;
        // A settings refresh or a replayed snapshot can arrive before the
        // pending edit is acknowledged. Its unchanged version cannot replace
        // the local input, including an input that already has a sequence.
        if (data.version === active.version) return;
        if (!conflict && !actionPending && !imagePaste && !active.composing && active.sequence <= active.acknowledged
          && sourceValue() === (active.confirmedValue ?? active.before)) {
          active = null; display(data); store(); return;
        }
        if (data.version !== active.version) { showConflict('文件已在别处修改。当前输入已保留，请复制后查看最新文件。'); return; }
      }
      const finish = !!data.finish;
      if (finish) { active = null; actionPending = false; pendingAction = undefined; store(); }
      display(data);
      if (finish && pendingOpen) {
        const target = pendingOpen; pendingOpen = undefined;
        if (target.append) openAppend();
        else {
          const block = Array.from(body.querySelectorAll('.sm-edit-block')).find(node => Number(node.dataset.start) === target.offset);
          if (block) begin(block);
        }
      }
      if (finish && deferredMode) {
        const request = deferredMode; deferredMode = undefined;
        perform('mode', request.mode, !!request.external);
      }
      if (finish) flushSave();
      if (!finish && recovered && !window.__smDraftRecovered) {
        window.__smDraftRecovered = true;
        // Recover an input that was not yet reflected in the TextDocument.
        const sameDocument = !recovered.documentUri || recovered.documentUri === model.documentUri;
        const normalized = value => SimpleMemoryText.normalize(value);
        const prefix = recovered.live ? normalized(recovered.value).replace(/\n+$/, '') : undefined;
        const alreadyPresent = typeof recovered.documentSource === 'string'
          ? normalized(model.source) === normalized(recovered.documentSource)
          : recovered.live ? normalized(model.source) === normalized(recovered.value)
            || recovered.pending === undefined && !recovered.documentUri && prefix.length > 0 && normalized(model.source).startsWith(prefix)
            : recovered.value.length > 0 && model.source.slice(recovered.start, recovered.start + recovered.value.length) === recovered.value;
        if (sameDocument && (recovered.pending || recovered.value !== recovered.before) && !alreadyPresent) {
          if (recovered.live) {
            persist({ retiredDraft: recovered });
            const copy = el('textarea', 'sm-conflict-copy'); copy.value = recovered.value; copy.readOnly = true;
            copy.setAttribute('aria-label', '旧版未同步输入副本'); alert.append(copy);
          } else {
            const block = Array.from(body.querySelectorAll('.sm-edit-block')).find(node => Number(node.dataset.start) === recovered.start);
            if (block) begin(block, recovered);
          }
          showConflict('已保留上次未同步的输入，请核对当前文件后继续。');
        } else { persist({ retiredDraft: undefined }); store(); }
      }
    } else if (data.type === 'ack') {
      if (active?.id === data.session && data.sequence >= active.acknowledged) {
        const confirmed = active.submitted?.get(data.sequence);
        active.acknowledged = data.sequence;
        if (confirmed !== undefined) { active.confirmedValue = confirmed; active.confirmedVersion = data.version; }
        for (const sequence of active.submitted?.keys() || []) if (sequence <= data.sequence) active.submitted.delete(sequence);
        setStatus(); store();
      }
    } else if (data.type === 'saved' || data.type === 'document-state') setStatus();
    else if (data.type === 'request-action') {
      if (data.action === 'show-background-menu') { toggleBackgroundMenu(); return; }
      if (data.action === 'mode' && actionPending) deferredMode = data;
      else perform(data.action, data.mode, data.external);
    }
    else if (data.type === 'conflict' || data.type === 'error') showConflict(data.message);
  });
  updateMode();
  vscode.postMessage({ type: 'ready' });
})();
