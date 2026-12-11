(() => {
  'use strict';
  const savedState = window.__simpleMemoryPreview?.state;
  window.__simpleMemoryPreview?.dispose();
  const controller = new AbortController();
  const { signal } = controller;
  let uiController = new AbortController();
  let frame = 0;
  let headings = [];
  let links = [];
  let active = -1;
  let expanded = savedState?.expanded || false;
  let lastBody = savedState?.lastBody;
  let configuredWidth = savedState?.configuredWidth;
  let temporaryWidth = savedState?.temporaryWidth;
  const mathAttributes = new Map();
  let feedbackTimer;
  let codeSequence = 0;
  let readingRestored = false;
  let lastReadingState;
  function publishReadingState() {
    if (!Number.isFinite(configuredWidth)) return;
    const state = { temporaryWidth, configuredWidth, expanded };
    const key = JSON.stringify(state);
    if (lastReadingState === key) return;
    lastReadingState = key;
    window.dispatchEvent(new CustomEvent('simplememory.readingState', { detail: state }));
  }
  function restoreMath(node, record) {
    record.controller.abort();
    node.classList.remove('sm-copy-math');
    for (const [key, value] of Object.entries(record.attributes)) {
      if (value === null) node.removeAttribute(key);
      else node.setAttribute(key, value);
    }
  }
  const narrow = () => window.innerWidth < 960;
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const icons = {
    list: ['M8 6h13M8 12h13M8 18h13', 'M3 6h.01M3 12h.01M3 18h.01'],
    sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8', 'M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42'],
    focus: ['M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3', 'M8 12h8'],
    up: ['M6 14l6-6 6 6'],
    cloud: ['M6 18a4 4 0 1 1 .5-7.97A6 6 0 0 1 18 8a5 5 0 0 1 0 10Z'],
    copy: ['M9 9h11v12H9Z', 'M5 15H3V3h12v2'],
    file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6M8 13h8M8 17h5'],
    clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 7v5l3 2'],
    text: ['M4 5h16M12 5v14M8 19h8'],
    book: ['M12 5C9 3 5 3 2 4v15c3-1 7-1 10 1 3-2 7-2 10-1V4c-3-1-7-1-10 1Z', 'M12 5v15'],
    down: ['M12 4v16M6 14l6 6 6-6'],
    width: ['M4 5v14M20 5v14M4 12h16', 'M8 8l-4 4 4 4M16 8l4 4-4 4'],
    sparkle: ['M12 2l2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7Z']
  };
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
    for (const d of icons[name]) {
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }
  function button(id, name, label, action) {
    const node = element('button', 'sm-tool-button');
    node.id = id;
    node.type = 'button';
    node.title = label;
    node.setAttribute('aria-label', label);
    node.append(icon(name));
    node.addEventListener('click', action, { signal: uiController.signal });
    return node;
  }
  function removeUi() {
    document.documentElement.classList.remove('sm-preview-root');
    clearTimeout(feedbackTimer);
    document.getElementById('sm-math-feedback')?.remove();
    for (const [node, record] of mathAttributes) restoreMath(node, record);
    mathAttributes.clear();
    uiController.abort();
    uiController = new AbortController();
    const cover = document.getElementById('sm-cover');
    // Restore the actual Markdown heading before removing our presentation.
    // Its native source mapping, links and identity survive every rebuild.
    const sourceTitle = cover?.querySelector('h1.sm-cover-title');
    if (sourceTitle) cover.before(sourceTitle);
    cover?.remove();
    for (const id of ['sm-scene', 'sm-masthead', 'sm-toc', 'sm-toolbar', 'sm-width-panel', 'sm-reading-progress']) document.getElementById(id)?.remove();
    document.querySelectorAll('.sm-code-tools').forEach((node) => node.remove());
    document.querySelectorAll('.sm-cover-title').forEach((node) => node.classList.remove('sm-cover-title'));
    document.body.classList.remove('sm-preview', 'sm-has-toc', 'sm-toc-open', 'sm-toc-closed', 'sm-focus');
    for (const key of ['smTheme', 'smBackground', 'smDecorations', 'smBodyBackground']) delete document.body.dataset[key];
    for (const property of ['--sm-content-width', '--sm-font-size', '--sm-line-height', '--sm-wallpaper', '--sm-wallpaper-opacity', '--sm-cover-visible-bottom']) document.body.style.removeProperty(property);
  }
  function updatePosition() {
    frame = 0;
    const length = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const progress = length ? Math.max(0, Math.min(100, Math.round(window.scrollY / length * 100))) : 100;
    const bar = document.getElementById('sm-reading-progress');
    if (bar) {
      bar.style.setProperty('--sm-progress', `${progress}%`);
      bar.setAttribute('aria-valuenow', String(progress));
    }
    const coverBottom = document.getElementById('sm-cover')?.getBoundingClientRect().bottom || 0;
    document.body.style.setProperty('--sm-cover-visible-bottom', `${Math.max(0, Math.min(innerHeight, coverBottom))}px`);
    const toc = document.getElementById('sm-toc');
    if (toc && !narrow()) {
      // Start beside the article, then stick near the top while scrolling.
      const top = Math.min(Math.max(24, coverBottom), Math.max(24, innerHeight - 240));
      toc.style.setProperty('--sm-toc-top', `${top}px`);
      const article = document.querySelector('.markdown-body');
      if (article) toc.style.setProperty('--sm-toc-left', `${article.getBoundingClientRect().right}px`);
    }
    if (!headings.length) return;
    // Headings follow source/document order, including nested content.
    // Search only log(N) positions; reading long notes must not force thousands
    // of layout reads and link mutations on every scroll frame.
    let start = 0, end = headings.length;
    while (start < end) {
      const middle = (start + end) >> 1;
      const heading = headings[middle];
      const closed = heading.isConnected ? heading.closest('details:not([open])') : null;
      if ((closed || heading).getBoundingClientRect().top <= 100) start = middle + 1;
      else end = middle;
    }
    let index = Math.max(0, start - 1);
    if (length && window.scrollY >= length - 4) index = headings.length - 1;
    if (active === index) return;
    if (links[active]) { links[active].classList.remove('sm-active'); links[active].removeAttribute('aria-current'); }
    active = index;
    if (links[index]) { links[index].classList.add('sm-active'); links[index].setAttribute('aria-current', 'location'); }
    const list = document.getElementById('sm-toc-list');
    const link = links[index];
    if (list && link) {
      const bounds = list.getBoundingClientRect();
      const rect = link.getBoundingClientRect();
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) list.scrollTop += rect.top - bounds.top - list.clientHeight / 2;
    }
  }
  function schedulePosition() { if (!frame) frame = requestAnimationFrame(updatePosition); }
  function setExpanded(value) {
    if (value && narrow()) closeWidthPanel();
    expanded = value;
    document.body.classList.toggle('sm-toc-open', value);
    document.body.classList.toggle('sm-toc-closed', !value);
    document.getElementById('sm-toc-toggle')?.setAttribute('aria-expanded', String(value));
    publishReadingState();
    schedulePosition();
  }
  function closeWidthPanel(restoreFocus = false) {
    const panel = document.getElementById('sm-width-panel');
    if (!panel || panel.hidden) return false;
    panel.hidden = true;
    const toggle = document.getElementById('sm-width-toggle');
    toggle?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle?.focus();
    return true;
  }
  function widthControl(toolbar) {
    const panel = element('div');
    panel.id = 'sm-width-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', '正文宽度');
    const title = element('div', 'sm-width-heading');
    const value = element('output');
    value.id = 'sm-width-value';
    const slider = element('input');
    slider.id = 'sm-width-slider';
    slider.type = 'range';
    slider.min = '400'; slider.max = '1600'; slider.step = '20';
    slider.setAttribute('aria-label', '正文最大宽度');
    value.setAttribute('for', slider.id);
    title.append(element('span', '', '正文宽度'), value);
    const choices = element('div', 'sm-width-choices');
    const update = () => {
      const width = temporaryWidth ?? configuredWidth;
      document.body.style.setProperty('--sm-content-width', width === 'fluid' ? '100%' : `${width}px`);
      slider.value = String(width === 'fluid' ? Math.max(400, Math.min(1600, document.querySelector('.markdown-body').clientWidth)) : width);
      slider.style.setProperty('--sm-width-percent', `${(Number(slider.value) - 400) / 12}%`);
      value.textContent = width === 'fluid' ? '随窗口' : `${width} px`;
      for (const button of choices.children) button.setAttribute('aria-pressed', String(button.dataset.width === String(width)));
      publishReadingState();
      schedulePosition();
    };
    for (const [label, width] of [['窄', 720], ['标准', 900], ['宽', 1200], ['铺满', 'fluid']]) {
      const preset = element('button', '', label);
      preset.type = 'button'; preset.dataset.width = String(width);
      preset.addEventListener('click', () => { temporaryWidth = width; update(); }, { signal: uiController.signal });
      choices.append(preset);
    }
    const reset = element('button', 'sm-width-reset', '恢复默认');
    reset.type = 'button';
    reset.addEventListener('click', () => { temporaryWidth = undefined; update(); }, { signal: uiController.signal });
    slider.addEventListener('input', () => { temporaryWidth = Number(slider.value); update(); }, { signal: uiController.signal });
    panel.append(title, slider, choices, reset);
    const toggle = button('sm-width-toggle', 'width', '调节正文宽度', () => {
      panel.hidden = !panel.hidden;
      if (!panel.hidden && narrow()) setExpanded(false);
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) slider.focus({ preventScroll: true });
    });
    toggle.setAttribute('aria-controls', panel.id);
    toggle.setAttribute('aria-expanded', 'false');
    toolbar.append(toggle);
    document.body.append(panel);
    document.addEventListener('pointerdown', (event) => {
      if (!panel.contains(event.target) && !toggle.contains(event.target)) closeWidthPanel();
    }, { signal: uiController.signal });
    update();
  }
  async function writeClipboard(text, control) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
    } catch {
      const input = element('textarea', 'sm-copy-buffer');
      input.value = text;
      document.body.append(input);
      input.select();
      try { if (!document.execCommand('copy')) throw new Error('Copy failed'); }
      finally { input.remove(); control.focus({ preventScroll: true }); }
    }
  }
  async function copyCode(code, control) {
    try {
      await writeClipboard(code.textContent, control);
      if (control.isConnected) control.textContent = '已复制';
    } catch { if (control.isConnected) control.textContent = '复制失败'; }
  }
  function decorateMath(body) {
    const previousFeedback = document.getElementById('sm-math-feedback');
    const feedback = previousFeedback || element('div', '');
    feedback.id = 'sm-math-feedback';
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'polite');
    if (!previousFeedback) feedback.hidden = true;
    if (!previousFeedback) document.body.append(feedback);
    function show(node, text, transient = false) {
      clearTimeout(feedbackTimer);
      feedbackTimer = undefined;
      if (!node.isConnected || !feedback.isConnected) return;
      feedback.textContent = text;
      feedback.hidden = false;
      const bounds = node.getBoundingClientRect();
      const width = feedback.getBoundingClientRect().width;
      feedback.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, bounds.left + bounds.width / 2 - width / 2))}px`;
      feedback.style.top = `${Math.max(8, bounds.top - 36)}px`;
      if (transient) feedbackTimer = setTimeout(() => { feedback.hidden = true; feedbackTimer = undefined; }, 1600);
    }
    body.querySelectorAll('.katex').forEach((math) => {
      const latex = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
      if (!latex?.trim() || math.closest('a,button,pre,code')
        || math.closest('[contenteditable]')?.getAttribute('contenteditable') === 'true') return;
      const previous = mathAttributes.get(math);
      if (previous?.latex === latex) return;
      if (previous) { restoreMath(math, previous); mathAttributes.delete(math); }
      const attributes = {};
      for (const key of ['role', 'tabindex', 'title', 'aria-label']) attributes[key] = math.getAttribute(key);
      const mathController = new AbortController();
      mathAttributes.set(math, { attributes, controller: mathController, latex });
      math.classList.add('sm-copy-math');
      math.setAttribute('role', 'button');
      math.setAttribute('tabindex', '0');
      // The floating hint replaces the native title tooltip, avoiding two hints.
      math.removeAttribute('title');
      math.setAttribute('aria-label', `复制公式 LaTeX：${latex.trim()}`);
      const copy = async (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const selection = window.getSelection();
        if (event.type === 'click' && selection && !selection.isCollapsed
          && (math.contains(selection.anchorNode) || math.contains(selection.focusNode) || selection.containsNode(math, true))) return;
        event.preventDefault();
        event.stopPropagation();
        try {
          await writeClipboard(latex, math);
          show(math, '已复制 LaTeX', true);
        } catch { show(math, '复制失败，请重试', true); }
      };
      math.addEventListener('click', copy, { signal: mathController.signal });
      math.addEventListener('keydown', (event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) void copy(event);
      }, { signal: mathController.signal });
      for (const name of ['mouseleave', 'blur']) math.addEventListener(name, () => {
        if (!feedbackTimer) feedback.hidden = true;
      }, { signal: mathController.signal });
    });
    // Virtualized live blocks may leave and re-enter the DOM while scrolling.
    // Release their listeners and original-attribute records when detached.
    for (const [node, record] of mathAttributes) {
      if (!node.isConnected) { restoreMath(node, record); mathAttributes.delete(node); }
    }
    if (!previousFeedback) window.addEventListener('scroll', () => { feedback.hidden = true; }, { passive: true, signal: uiController.signal });
  }
  function decorateCode(body) {
    body.querySelectorAll('pre').forEach(pre => {
      const code = pre.querySelector(':scope > code');
      if (!code || pre.querySelector(':scope > .sm-code-tools')) return;
      const language = [...code.classList].find((name) => name.startsWith('language-'))?.slice(9) || 'code';
      const tools = element('div', 'sm-code-tools');
      const label = element('span', 'sm-code-language', language);
      const copy = button(`sm-copy-${codeSequence++}`, 'copy', `复制 ${language} 代码`, () => { void copyCode(code, copy); });
      copy.classList.add('sm-copy-code');
      copy.append(element('span', '', '复制'));
      tools.append(label, copy);
      pre.prepend(tools);
    });
  }
  function decorateCover(body, settings, stats) {
    const cover = element('header');
    cover.id = 'sm-cover';
    const art = element('div', 'sm-cover-art sm-cover-decoration');
    art.setAttribute('aria-hidden', 'true');
    for (const name of ['halo', 'planet', 'star', 'star', 'star']) {
      const ornament = element('span', `sm-cover-${name}`);
      if (name === 'star') ornament.append(icon('sparkle'));
      art.append(ornament);
    }
    const content = element('div', 'sm-cover-content');
    const kicker = element('div', 'sm-cover-kicker');
    kicker.append(icon('sparkle'), element('span', '', '阅读手记'), element('span', 'sm-cover-kicker-dot'), element('span', '', 'MARKDOWN'));
    // Built-in plugins may prepend inert configuration spans (e.g. Mermaid).
    // Leave them in place and identify the first actual Markdown content.
    const isContent = (node) => !node.hidden && !node.matches('[aria-hidden="true"],script,style,.sm-settings');
    const title = element('div', '', settings.filetitle || '未命名笔记');
    title.classList.add('sm-cover-title');
    const rule = element('div', 'sm-cover-rule sm-cover-decoration');
    rule.setAttribute('aria-hidden', 'true');
    rule.append(icon('sparkle'));
    const meta = element('div', 'sm-cover-meta');
    meta.id = 'sm-cover-meta';
    for (const [name, label] of [
      ['text', `${stats.characters.toLocaleString('zh-CN')} 字`],
      ['clock', `约 ${stats.minutes} 分钟`],
      ['book', `${stats.sections} 个章节`]
    ]) {
      const item = element('span', 'sm-cover-stat');
      item.append(icon(name), element('span', '', label));
      meta.append(item);
    }
    content.append(kicker, title, rule, meta);
    const footer = element('div', 'sm-cover-footer');
    const filename = element('span', 'sm-cover-file');
    filename.id = 'sm-cover-file';
    const displayName = settings.filename
      ? (settings.filetitle || settings.filename) + (settings.filename.match(/\.(?:md|markdown)$/i)?.[0] || '')
      : '未保存的 Markdown';
    filename.title = displayName;
    filename.append(icon('file'), element('span', '', displayName));
    footer.append(filename);
    const target = Array.from(body.children).find((node) => node !== title && isContent(node));
    if (target) {
      const start = button('sm-cover-start', 'down', '开始阅读正文', () => {
        target.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      });
      start.className = 'sm-cover-start';
      start.append(element('span', '', '开始阅读'));
      footer.append(start);
    }
    const wave = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    wave.setAttribute('class', 'sm-cover-wave sm-cover-decoration');
    wave.setAttribute('viewBox', '0 0 1000 60');
    wave.setAttribute('preserveAspectRatio', 'none');
    wave.setAttribute('aria-hidden', 'true');
    for (const d of ['M0 35Q220 5 480 32T1000 18V60H0Z', 'M0 28Q260 62 510 30T1000 36V60H0Z', 'M0 42Q240 15 500 42T1000 32V60H0Z']) {
      const path = document.createElementNS(wave.namespaceURI, 'path');
      path.setAttribute('d', d);
      wave.append(path);
    }
    cover.append(art, content, footer, wave);
    document.body.insertBefore(cover, body);
  }
  function render() {
    const body = document.querySelector('.markdown-body');
    const settings = body?.querySelector('.sm-settings')?.dataset;
    const sameDocument = lastBody === body;
    const wasExpanded = expanded;
    let restoredExpanded;
    if (!readingRestored && settings?.enabled === 'true') {
      readingRestored = true;
      const previous = savedState || window.__smReadingState;
      if (typeof previous?.expanded === 'boolean') {
        restoredExpanded = previous.expanded;
        expanded = previous.expanded;
      }
      if (previous && previous.configuredWidth === (Number(settings.width) || 900)) {
        configuredWidth = previous.configuredWidth;
        const width = previous.temporaryWidth;
        if (width === 'fluid' || (Number.isFinite(width) && width >= 400 && width <= 1600)) temporaryWidth = width;
      }
    }
    removeUi();
    headings = [];
    links = [];
    active = -1;
    if (!body || !settings || settings.enabled !== 'true') {
      window.dispatchEvent(new CustomEvent('simplememory.toolbarUpdated'));
      return;
    }
    lastBody = body;
    if (configuredWidth !== Number(settings.width)) { configuredWidth = Number(settings.width) || 900; temporaryWidth = undefined; }
    document.documentElement.classList.add('sm-preview-root');
    document.body.classList.add('sm-preview');
    document.body.dataset.smTheme = settings.theme;
    document.body.dataset.smBackground = settings.background || 'clouds';
    document.body.dataset.smBodyBackground = String(settings.bodybackground !== 'false');
    const inherited = settings.background === 'vscode';
    const image = settings.wallpaper;
    const validImage = inherited && image && /^(?:data:image\/(?:jpeg|png|webp|gif);base64,|https?:\/\/)/i.test(image);
    if (inherited) document.body.style.setProperty('--sm-wallpaper', 'none');
    else document.body.style.removeProperty('--sm-wallpaper');
    const inheritedImage = () => {
      const picture = element('img', 'sm-vscode-wallpaper');
      picture.alt = ''; picture.setAttribute('aria-hidden', 'true'); picture.src = image;
      return picture;
    };
    document.body.style.setProperty('--sm-wallpaper-opacity', String(Math.max(0, Math.min(1, Number(settings.wallpaperopacity ?? .16)))));

    document.body.dataset.smDecorations = String(settings.decorations !== 'false');
    document.body.style.setProperty('--sm-content-width', temporaryWidth === 'fluid' ? '100%' : `${temporaryWidth ?? configuredWidth}px`);
    document.body.style.setProperty('--sm-font-size', `${Number(settings.fontsize) || 16}px`);
    document.body.style.setProperty('--sm-line-height', String(Number(settings.lineheight) || 1.8));
    const scene = element('div');
    scene.id = 'sm-scene';
    scene.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i++) scene.append(element('span', 'sm-bubble'));
    if (validImage) scene.append(inheritedImage());
    document.body.prepend(scene);
    if (settings.cover !== 'false') {
      let characters;
      {
        const clean = body.cloneNode(true);
        clean.querySelectorAll('.katex-mathml,script,style,.sm-settings,.sm-block-edit,.sm-document-end,.sm-inline-editor,.sm-mermaid-canvas,.sm-mermaid-tools,.sm-mermaid-error').forEach((node) => node.remove());
        characters = Array.from(clean.textContent.replace(/\s/g, '')).length;
      }
      const minutes = Math.max(1, Math.ceil(characters / 400));
      decorateCover(body, settings, { characters, minutes, sections: body.querySelectorAll('h2,h3,h4,h5,h6').length });
    }
    decorateCode(body);
    if (settings.mathcopy !== 'false') decorateMath(body);
    const progress = element('div');
    progress.id = 'sm-reading-progress';
    progress.setAttribute('role', 'progressbar');
    progress.setAttribute('aria-label', '阅读进度');
    progress.setAttribute('aria-valuemin', '0');
    progress.setAttribute('aria-valuemax', '100');
    document.body.append(progress);
    const toolbar = element('div');
    toolbar.id = 'sm-toolbar';
    toolbar.setAttribute('role', 'group');
    toolbar.setAttribute('aria-label', '阅读工具');
    const backTop = button('sm-back-top', 'up', '回到顶部', () => window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' }));
    widthControl(toolbar);
    toolbar.append(backTop);
    document.body.append(toolbar);
    window.dispatchEvent(new CustomEvent('simplememory.toolbarUpdated'));
    if (settings.toc !== 'true') { schedulePosition(); return; }
    const depth = Number(settings.depth) || 6;
    headings = Array.from(body.querySelectorAll('h1,h2,h3,h4,h5,h6')).filter((heading) => Number(heading.tagName[1]) <= depth && heading.textContent.trim());
    if (!headings.length) { schedulePosition(); return; }
    const usedIds = new Set(Array.from(document.querySelectorAll('[id]'), (node) => node.id));
    const minLevel = headings.reduce((level, heading) => Math.min(level, Number(heading.tagName[1])), 6);
    const nav = element('nav');
    nav.id = 'sm-toc';
    nav.setAttribute('aria-label', '文章目录');
    const title = element('div', 'sm-toc-title');
    title.append(element('span', '', '文章目录'));
    const list = element('ol');
    list.id = 'sm-toc-list';
    headings.forEach((heading, index) => {
      if (!heading.id) {
        let id = `sm-heading-${index + 1}`;
        while (usedIds.has(id)) id += '-';
        heading.id = id;
        usedIds.add(id);
      }
      const item = element('li');
      const link = element('a');
      link.href = `#${encodeURIComponent(heading.id)}`;
      const text = heading.cloneNode(true);
      text.querySelectorAll('.anchor,.header-anchor,.katex-mathml').forEach((node) => node.remove());
      link.textContent = text.textContent.trim();
      link.title = link.textContent;
      link.style.setProperty('--sm-level', String(Number(heading.tagName[1]) - minLevel));
      link.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        event.stopPropagation();
        // An outline entry inside a collapsed Markdown <details> section must
        // reveal the section before navigation can reach its heading.
        if (heading.isConnected) {
          for (let ancestor = heading.parentElement; ancestor && ancestor !== body; ancestor = ancestor.parentElement) {
            if (ancestor.tagName === 'DETAILS') ancestor.open = true;
          }
        }
        heading.scrollIntoView({ behavior: 'auto', block: 'start' });
        if (narrow()) setExpanded(false);
        schedulePosition();
      }, { signal: uiController.signal });
      item.append(link); list.append(item); links.push(link);
    });
    nav.append(title, list);
    const toggle = button('sm-toc-toggle', 'list', '显示 / 收起文章目录（Esc 收起）', () => setExpanded(!expanded));
    toggle.append(element('span', '', '目录'));
    toggle.setAttribute('aria-controls', nav.id);
    toolbar.prepend(toggle);
    document.body.append(nav);
    document.body.classList.add('sm-has-toc');
    setExpanded(restoredExpanded ?? (sameDocument ? wasExpanded : !narrow()));
    schedulePosition();
  }
  window.addEventListener('scroll', schedulePosition, { passive: true, signal });
  window.addEventListener('resize', schedulePosition, { passive: true, signal });
  window.addEventListener('vscode.markdown.updateContent', render, { signal });
  window.addEventListener('simplememory.liveWidgets', () => {
    const body = document.querySelector('.markdown-body');
    const settings = body?.querySelector('.sm-settings')?.dataset;
    if (!settings || settings.enabled !== 'true') return;
    decorateCode(body);
    if (settings.mathcopy !== 'false') decorateMath(body);
    schedulePosition();
  }, { signal });
  // The webview host can apply theme classes after contributed scripts run.
  const observer = new MutationObserver(() => {
    const settings = document.querySelector('.markdown-body .sm-settings');
    if (settings && (settings.dataset.enabled === 'true') !== document.body.classList.contains('sm-preview')) render();
  });
  if (document.body) observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && closeWidthPanel(true)) { event.preventDefault(); return; }
    if (event.key === 'Escape' && expanded) { setExpanded(false); document.getElementById('sm-toc-toggle')?.focus(); }
  }, { signal });
  document.addEventListener('load', schedulePosition, { capture: true, signal });
  document.addEventListener('toggle', schedulePosition, { capture: true, signal });
  window.__simpleMemoryPreview = {
    get state() { return { expanded, lastBody, configuredWidth, temporaryWidth }; },
    dispose() { observer.disconnect(); controller.abort(); if (frame) cancelAnimationFrame(frame); removeUi(); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render, { once: true, signal });
  else render();
})();
