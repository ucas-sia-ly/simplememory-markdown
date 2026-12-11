(() => {
  'use strict';
  window.__simpleMemoryMermaid?.dispose();
  const script = document.currentScript;
  const engineUrl = new URL('./vendor/mermaid.min.js', script.src).href;
  const nonce = script.nonce;
  const controller = new AbortController();
  const rendered = new WeakMap();
  let revision = 0;
  let timer;
  const dark = () => getComputedStyle(document.body).colorScheme.split(/\s+/)[0] === 'dark';
  let lastDark = dark();
  function loadEngine() {
    if (!window.__smMermaidEngine) window.__smMermaidEngine = new Promise((resolve, reject) => {
      const library = document.createElement('script');
      library.src = engineUrl; library.nonce = nonce;
      library.onload = () => { mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' }); resolve(mermaid); };
      library.onerror = () => { library.remove(); window.__smMermaidEngine = undefined; reject(new Error('本地图表渲染库加载失败，请重新打开预览。')); };
      document.head.append(library);
    });
    return window.__smMermaidEngine;
  }
  function showError(block, failure) {
    const canvas = block.querySelector('.sm-mermaid-canvas');
    const source = block.querySelector('.sm-mermaid-source');
    const error = block.querySelector('.sm-mermaid-error');
    if (!canvas || !source || !error) return;
    canvas.replaceChildren(); source.hidden = false;
    error.hidden = false;
    error.textContent = `Mermaid 图表无法渲染，已保留源码：${String(failure.message || failure).slice(0, 1500)}`;
    block.dataset.rendered = 'error';
  }

  async function render(current) {
    if (controller.signal.aborted || current !== revision) return;
    const blocks = Array.from(document.querySelectorAll('.markdown-body .sm-mermaid-block'));
    if (!blocks.length) return;
    let mermaid;
    try { mermaid = await loadEngine(); }
    catch (failure) {
      if (!controller.signal.aborted && current === revision) blocks.filter(block => block.isConnected).forEach(block => showError(block, failure));
      return;
    }
    await document.fonts.ready;
    if (controller.signal.aborted || current !== revision) return;
    const theme = dark() ? 'dark' : 'default';
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme,
      suppressErrorRendering: true, htmlLabels: false, maxTextSize: 100000, maxEdges: 1000,
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif',
      flowchart: { htmlLabels: false, useMaxWidth: true },
      secure: ['secure', 'securityLevel', 'startOnLoad', 'suppressErrorRendering', 'maxTextSize', 'maxEdges', 'htmlLabels', 'flowchart'] });
    for (const block of blocks) {
      if (controller.signal.aborted || current !== revision) return;
      const source = block.querySelector('.sm-mermaid-source');
      const canvas = block.querySelector('.sm-mermaid-canvas');
      const error = block.querySelector('.sm-mermaid-error');
      if (!source || !canvas || !error) continue;
      const text = source.textContent;
      const key = `${theme}\n${text}`;
      if (rendered.get(block) === key) continue;
      const scratch = document.createElement('div');
      scratch.className = 'sm-mermaid-scratch';
      scratch.setAttribute('aria-hidden', 'true');
      document.body.append(scratch);
      try {
        const serial = window.__smMermaidSequence = (window.__smMermaidSequence || 0) + 1;
        const { svg } = await mermaid.render(`sm-diagram-${serial}`, text, scratch);
        if (controller.signal.aborted) return;
        if (!block.isConnected || source.textContent !== text || (dark() ? 'dark' : 'default') !== theme) continue;
        canvas.innerHTML = svg;
        source.hidden = true; error.hidden = true;
        block.dataset.rendered = 'true';
        rendered.set(block, key);
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (!block.isConnected || source.textContent !== text || (dark() ? 'dark' : 'default') !== theme) continue;
        showError(block, failure);
        rendered.set(block, key);
      } finally { scratch.remove(); }
    }
  }
  function schedule() {
    const current = ++revision;
    clearTimeout(timer);
    timer = setTimeout(() => {
      // Mermaid has shared global configuration. A script reload must wait for
      // an earlier renderer rather than initialize/render the engine in parallel.
      window.__smMermaidRenderQueue = (window.__smMermaidRenderQueue || Promise.resolve())
        .catch(() => {}).then(() => render(current)).catch(() => {});
    }, 0);
  }
  document.addEventListener('click', async event => {
    const copy = event.target.closest('.sm-mermaid-copy');
    if (!copy) return;
    const source = copy.closest('.sm-mermaid-block')?.querySelector('.sm-mermaid-source');
    if (!source) return;
    try {
      try { await navigator.clipboard.writeText(source.textContent); }
      catch {
        const input = document.createElement('textarea');
        input.className = 'sm-copy-buffer'; input.value = source.textContent;
        document.body.append(input); input.select();
        try { if (!document.execCommand('copy')) throw new Error('Copy failed'); }
        finally { input.remove(); copy.focus({ preventScroll: true }); }
      }
      if (copy.isConnected) copy.textContent = '已复制';
    } catch { if (copy.isConnected) copy.textContent = '复制失败'; }
  }, { signal: controller.signal });
  const observer = new MutationObserver(records => {
    // Native previews can insert content after their update event has fired.
    // Observe new diagram blocks, ignoring our own SVG and measurement nodes.
    const added = records.some(record => record.type === 'childList' && Array.from(record.addedNodes).some(node =>
      node.nodeType === Node.ELEMENT_NODE && (node.matches('.sm-mermaid-block') || node.querySelector('.sm-mermaid-block'))));
    const sourceChanged = records.some(record => {
      const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      return target?.closest('.sm-mermaid-source');
    });
    const bodyChanged = records.some(record => record.type === 'attributes' && record.target === document.body);
    const next = bodyChanged ? dark() : lastDark;
    if (added || sourceChanged || next !== lastDark) { lastDark = next; schedule(); }
  });
  observer.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-sm-theme', 'style'] });
  window.addEventListener('vscode.markdown.updateContent', schedule, { signal: controller.signal });
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  scheme.addEventListener('change', schedule, { signal: controller.signal });
  window.__simpleMemoryMermaid = {
    dispose() { ++revision; clearTimeout(timer); observer.disconnect(); controller.abort(); }
  };
  schedule();
})();
