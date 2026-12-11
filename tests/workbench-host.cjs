'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

module.exports.run = async () => {
  const directory = process.env.SM_WORKBENCH_TEST_DIR;
  if (!directory?.startsWith('/tmp/simplememory-workbench-')) throw new Error('Isolated profile required');
  const file = path.join(directory, '研究笔记.23543767.md');
  const initial = '# 文档里的一级标题\n\n继续写作的第一段。\n\n## 公式与图表\n\n\\[ E = mc^2 \\]\n\n```mermaid\nflowchart LR\n  A[源文稿] --> B[浏览器]\n  A --> C[VS Code]\n```\n\n![本地图片](image.png)\n';
  fs.writeFileSync(file, initial);
  fs.copyFileSync(path.join(__dirname, '../media/icon.png'), path.join(directory, 'image.png'));
  const other = path.join(directory, '其他文稿.md'); fs.writeFileSync(other, '# 其他文稿\n\n不要修改这里。\n');
  await vscode.commands.executeCommand('notifications.toggleDoNotDisturbMode');
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
  await vscode.commands.executeCommand('simpleMemory.openWorkbench');
  let previous = 0;
  let browserUrl;
  await new Promise(resolve => {
    const timer = setInterval(async () => {
      let request;
      try { request = JSON.parse(fs.readFileSync(path.join(directory, 'request.json'), 'utf8')); } catch { return; }
      if (request.id <= previous) return;
      previous = request.id;
      try {
        if (request.action === 'open') {
          await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
        }
        if (request.action === 'clear') {
          await vscode.commands.executeCommand('notifications.clearAll');
          await vscode.commands.executeCommand('notifications.hideToasts');
        }
        if (request.action === 'show') await vscode.commands.executeCommand('simpleMemory.openWorkbench');
        if (request.action === 'explorer') await vscode.commands.executeCommand('workbench.view.explorer');
        if (request.action === 'light') await vscode.workspace.getConfiguration('workbench').update('colorTheme', 'Default Light Modern', vscode.ConfigurationTarget.Global);
        if (request.action === 'browser') browserUrl = await vscode.commands.executeCommand('simpleMemory.openBrowser', vscode.Uri.file(file), false);
        if (request.action === 'other') await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(other));
        if (request.action === 'external') {
          const changes = new vscode.WorkspaceEdit(); changes.insert(vscode.Uri.file(file), new vscode.Position(0,0), '外部修改。\n\n');
          await vscode.workspace.applyEdit(changes);
        }
        if (request.action === 'close') {
          const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab => tab.input?.uri?.fsPath === file);
          for (const tab of tabs) await vscode.window.tabGroups.close(tab, true);
        }
        const doc = vscode.workspace.textDocuments.find(doc => doc.uri.fsPath === file);
        const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
        fs.writeFileSync(path.join(directory, 'response.json'), JSON.stringify({
          id: request.id, browserUrl, documentOpen: !!doc && !doc.isClosed, version: doc?.version, tabType: tab?.input?.viewType, tabUri: tab?.input?.uri?.toString(), otherSource: vscode.workspace.textDocuments.find(doc => doc.uri.fsPath === other)?.getText(),
          mode: vscode.workspace.getConfiguration('simpleMemory').get('mode'),
          background: vscode.workspace.getConfiguration('simpleMemory').get('background'),
          colorTheme: vscode.workspace.getConfiguration('simpleMemory').get('colorTheme'),
          bodyBackground: vscode.workspace.getConfiguration('simpleMemory').get('bodyBackground'),
          backgroundEditor: vscode.workspace.getConfiguration('background').get('editor'),
          source: doc?.getText(), dirty: doc?.isDirty,
          untitled: vscode.workspace.textDocuments.filter(doc => doc.uri.scheme === 'untitled').map(doc => ({ language: doc.languageId, dirty: doc.isDirty }))
        }));
        if (request.action === 'done') { clearInterval(timer); resolve(); }
      } catch (error) { fs.writeFileSync(path.join(directory, 'response.json'), JSON.stringify({ id: request.id, error: String(error) })); }
    }, 40);
  });
};
