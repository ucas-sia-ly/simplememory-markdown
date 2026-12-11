(() => {
  'use strict';
  const vscode = acquireVsCodeApi();
  const query = selector => document.querySelector(selector);
  let busy = false;
  document.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button || button.disabled || busy) return;
    busy = true;
    document.body.setAttribute('aria-busy', 'true');
    query('#action-status').textContent = '';
    vscode.postMessage({ type: 'action', action: button.dataset.action, value: button.dataset.value });
  });
  window.addEventListener('message', event => {
    const state = event.data;
    if (state?.type === 'complete') {
      busy = false;
      document.body.removeAttribute('aria-busy');
      query('#action-status').textContent = state.error || '';
      return;
    }
    if (state?.type !== 'state') return;
    const doc = state.document;
    query('#document-name').textContent = doc?.name || '尚未选择文稿';
    query('#document-name').title = doc?.name || '';
    query('#document-state').textContent = !doc ? '未选择' : doc.dirty ? '未保存' : doc.untitled ? '新文稿' : '已保存';
    query('.status-dot').classList.toggle('dirty', !!doc?.dirty);
    query('#document-description').textContent = doc ? '选择打开方式，继续阅读与写作' : '也可在 VS Code 中直接新建';
  });
  vscode.postMessage({ type: 'ready' });
})();
