'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

module.exports.run = async () => {
  const directory = process.env.SM_EDITOR_TEST_DIR;
  if (!directory || !directory.startsWith('/tmp/simplememory-editor-')) throw new Error('Isolated test directory required');
  const file = path.join(directory, '编辑演示.23543767.md');
  const initial = String.raw`# 写作也可以很轻松

这是可以直接修改的段落，保留 **加粗** 和 $E=mc^2$。

## 公式与代码

\[
Z_s
=
W_f[Z_s^2;Z_s^3;Z_s^4]
\]

$\operatorname{DINOv2\!\mbox{-}B}$

` + '```python\nprint("hello")\n```\n\n' + String.raw`| 方法 | 精度 |
| --- | --- |
| SimpleMemory | 98.6 |

- 第一项
  - 嵌套项
- 第二项

> 保留引用中的 Markdown。

![本地图片](image.png)

[跳到公式](#公式与代码)

最后一段。
`;
  const diagram = fs.readFileSync(path.join(__dirname, 'fixtures/robot-navigation.mmd'), 'utf8');
  const content = initial.replace('最后一段。', '```mermaid\n' + diagram + '```\n\n最后一段。');
  fs.writeFileSync(file, content.replace(/\n/g, '\r\n'));
  fs.copyFileSync(path.join(__dirname, '../media/icon.png'), path.join(directory, 'image.png'));
  fs.writeFileSync(path.join(directory, 'original.md'), fs.readFileSync(file));
  // Native startup notifications cover the bottom-right webview controls.
  // Suppress them only in this fresh, task-owned test profile.
  await vscode.commands.executeCommand('notifications.toggleDoNotDisturbMode');
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
  const doc = await vscode.workspace.openTextDocument(file);
  await vscode.commands.executeCommand('vscode.openWith', doc.uri, 'simpleMemory.markdownEditor');
  fs.writeFileSync(path.join(directory, 'ready'), 'ready');
  let previous = 0;
  await new Promise(resolve => {
    const timer = setInterval(async () => {
      const requestFile = path.join(directory, 'request.json');
      if (!fs.existsSync(requestFile)) return;
      let request;
      try { request = JSON.parse(fs.readFileSync(requestFile, 'utf8')); } catch { return; }
      if (request.id <= previous) return;
      previous = request.id;
      try {
        if (request.action === 'clearNotifications' || request.action === 'empty') {
          await vscode.commands.executeCommand('notifications.clearAll');
          await vscode.commands.executeCommand('notifications.hideToasts');
        }
        if (request.action === 'external') {
          const edit = new vscode.WorkspaceEdit();
          edit.insert(doc.uri, new vscode.Position(0, 0), '外部窗口的修改。\r\n\r\n');
          await vscode.workspace.applyEdit(edit);
        }
        if (request.action === 'editor') await vscode.commands.executeCommand('simpleMemory.openEditor', doc.uri);
        if (request.action === 'reopen') {
          await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
          await vscode.commands.executeCommand('vscode.open', doc.uri);
        }
        if (request.action === 'choose') void vscode.commands.executeCommand('simpleMemory.chooseMode', doc.uri);
        if (request.action.startsWith('setting:')) await vscode.workspace.getConfiguration('simpleMemory').update('mode', request.action.split(':')[1], vscode.ConfigurationTarget.Global);
        if (request.action.startsWith('style:')) await vscode.workspace.getConfiguration('simpleMemory').update('enabled', request.action === 'style:true', vscode.ConfigurationTarget.Global);
        if (request.action === 'empty' || request.action === 'format') {
          const empty = path.join(directory, request.action === 'format' ? '格式.md' : '空白.md'); fs.writeFileSync(empty, '');
          await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(empty), 'simpleMemory.markdownEditor');
        }
        if (request.action === 'done') {
          const example = await vscode.workspace.openTextDocument(path.join(__dirname, '../examples/示例.md'));
          fs.writeFileSync('/tmp/simplememory-native.html', await vscode.commands.executeCommand('markdown.api.render', example));
        }
        const response = { id: request.id, source: doc.getText(), version: doc.version, dirty: doc.isDirty,
          eol: doc.eol, tabType: vscode.window.tabGroups.activeTabGroup.activeTab?.input?.viewType || 'text',
          mode: vscode.workspace.getConfiguration('simpleMemory').get('mode'),
          associations: vscode.workspace.getConfiguration('workbench').get('editorAssociations'),
          activeTabUri: vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri?.toString(),
          activeSource: vscode.window.activeTextEditor?.document.uri.toString() };
        fs.writeFileSync(path.join(directory, 'response.json'), JSON.stringify(response));
        if (request.action === 'done') { clearInterval(timer); resolve(); }
      } catch (error) { fs.writeFileSync(path.join(directory, 'response.json'), JSON.stringify({ id: request.id, error: String(error) })); }
    }, 40);
  });
};
