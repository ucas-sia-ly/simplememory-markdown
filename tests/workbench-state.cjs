'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const handlers = {};
class Uri {
  constructor(value) { this.value = new URL(value); this.scheme = this.value.protocol.slice(0,-1); this.authority = this.value.host; this.path = decodeURIComponent(this.value.pathname); }
  static parse(value) { return new Uri(value); }
  with({ path: pathname }) { const value = new URL(this.value); value.pathname = pathname; return new Uri(value.href); }
  toString() { return this.value.href; }
}
const file = pathname => new Uri('file://' + pathname);
const state = new Map();
let tabUri;
let selected;
let failOpen = false;
const event = name => callback => { (handlers[name] ||= []).push(callback); return { dispose() {} }; };
const workspace = {
  textDocuments: [], fs: { stat: uri => uri.path === '/missing.md' ? Promise.reject(new Error('missing')) : Promise.resolve({}) },
  openTextDocument: async uri => { if (failOpen) throw new Error('missing'); return { uri }; },
  onDidChangeTextDocument: event('change'), onDidSaveTextDocument: event('save'), onDidCloseTextDocument: event('close'),
  onDidRenameFiles: event('rename'), onDidDeleteFiles: event('delete'), onDidCreateFiles: event('create')
};
const vscode = {
  Uri, workspace, window: {
    get tabGroups() { return { activeTabGroup: { activeTab: tabUri && { input: { uri: tabUri } } }, onDidChangeTabs: event('tabs'), onDidChangeTabGroups: event('groups') }; },
    onDidChangeActiveTextEditor: event('active'), showOpenDialog: async () => selected
  }
};
const moduleObject = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../workbench-provider.js'),'utf8'), {
  require: id => id === 'vscode' ? vscode : require(id), module: moduleObject, URL
});
const Provider = moduleObject.exports.WorkbenchProvider;
const context = () => ({ extensionUri: file('/plugin'), subscriptions: [], workspaceState: {
  get: key => state.get(key), update: async (key, value) => { if (value === undefined) state.delete(key); else state.set(key,value); }
} });
const emit = async (name, event) => { for (const handler of handlers[name] || []) handler(event); await Promise.resolve(); };
(async () => {
  const provider = new Provider(context(), { activeDocument() {} });
  tabUri = file('/notes/学习.md');
  assert.equal(provider.currentDocument().name, '学习.md'); await provider.remembering;
  assert.equal(state.get('simpleMemory.lastDocument'), tabUri.toString());
  tabUri = undefined;
  const restored = new Provider(context(), { activeDocument() {} });
  assert.equal(restored.currentDocument().name, '学习.md', 'Reopening the workbench restores its last saved manuscript');
  tabUri = file('/notes/学习.md');
  await emit('rename', { files: [{ oldUri: file('/notes'), newUri: file('/renamed') }] });
  assert.equal(restored.lastUri.path, '/renamed/学习.md'); await restored.remembering;
  assert.equal(state.get('simpleMemory.lastDocument'), file('/renamed/学习.md').toString());
  tabUri = file('/renamed/学习.md');
  assert.equal(restored.currentDocument().name, '学习.md');
  await emit('delete', { files: [file('/renamed/学习.md')] }); await restored.remembering;
  assert.equal(restored.currentDocument(), undefined, 'Deleting the remembered manuscript clears a stale selection');
  assert.equal(state.has('simpleMemory.lastDocument'), false);
  await emit('save', { uri: file('/renamed/学习.md') });
  assert.equal(restored.currentDocument().name, '学习.md', 'Saving a recreated document makes it selectable again');
  const last = restored.lastUri.toString(); selected = [file('/missing.md')]; failOpen = true;
  await assert.rejects(restored.runAction('pick'), /missing/);
  assert.equal(restored.lastUri.toString(), last, 'A failed file selection does not replace the valid manuscript');
  failOpen = false;
  selected = [file('/plugin/docs/使用指南.md')];
  await assert.rejects(restored.runAction('pick'), /请选择/);
  assert.equal(restored.lastUri.toString(), last);
  await restored.remembering;
  tabUri = new Uri('untitled:Untitled-1'); workspace.textDocuments.push({ uri: tabUri, languageId: 'markdown', isDirty: true });
  assert.equal(restored.currentDocument().untitled, true); await restored.remembering;
  assert.equal(state.get('simpleMemory.lastDocument'), last, 'Untitled buffers never replace the reopenable file');
  console.log('PASS workbench state: restore saved file, folder rename, deletion/recreation, failed selections and untitled isolation.');
})().catch(error => { console.error(error); process.exitCode = 1; });
