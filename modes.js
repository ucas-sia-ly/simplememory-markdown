'use strict';
const vscode = require('vscode');

const MODES = ['read', 'edit'];
function getMode() {
  const mode = vscode.workspace.getConfiguration('simpleMemory').get('mode', 'edit');
  return MODES.includes(mode) ? mode : 'edit';
}

// Keep every unrelated editor association, including image/Office editors.
// Serialize writes so rapid setting changes cannot restore an older choice.
let synchronization = Promise.resolve();
function syncAssociations() {
  synchronization = synchronization.catch(() => {}).then(async () => {
    const preferences = vscode.workspace.getConfiguration('simpleMemory');
    // Migrate the retired source/live defaults without touching unrelated settings.
    const previous = preferences.inspect('mode');
    for (const [field, target] of [['globalValue', vscode.ConfigurationTarget.Global],
      ['workspaceValue', vscode.ConfigurationTarget.Workspace]]) {
      if (['source', 'live'].includes(previous?.[field])) await preferences.update('mode', 'edit', target);
    }
    const config = vscode.workspace.getConfiguration('workbench');
    const inspected = config.inspect('editorAssociations');
    const modeSetting = vscode.workspace.getConfiguration('simpleMemory').inspect('mode');
    const workspace = modeSetting?.workspaceValue !== undefined
      || ['*.md', '*.markdown'].some(pattern => inspected?.workspaceValue?.[pattern] !== undefined);
    const target = workspace ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    const current = (workspace ? inspected?.workspaceValue : inspected?.globalValue) || {};
    const editor = 'simpleMemory.markdownEditor';
    if (current['*.md'] === editor && current['*.markdown'] === editor) return;
    await config.update('editorAssociations', { ...current, '*.md': editor, '*.markdown': editor }, target);
  });
  return synchronization;
}

async function setMode(mode) {
  if (!MODES.includes(mode)) throw new Error('未知 Markdown 模式');
  const config = vscode.workspace.getConfiguration('simpleMemory');
  if (getMode() !== mode) {
    const target = config.inspect('mode')?.workspaceValue !== undefined
      ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    await config.update('mode', mode, target);
  }
  await syncAssociations();
}

module.exports = { MODES, getMode, setMode, syncAssociations };
