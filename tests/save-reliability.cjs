'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium } = require(process.env.SM_PLAYWRIGHT || 'playwright');
const root = path.resolve(__dirname, '..');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function hostChecks() {
  const messages = []; const handlers = {}; let receiver;
  const uri = value => ({ path: value, fsPath: value, scheme: 'file', toString: () => 'file://' + value });
  const event = name => callback => { handlers[name] = callback; return { dispose() {} }; };
  let saveMode = 'ok'; let holdRenders = false; const renders = []; let delayChanges = false; const delayed = [];
  const doc = { uri: uri('/notes/test.md'), version: 1, isDirty: false, eol: 1, source: '原文',
    getText() { return this.source; }, positionAt(value) { return value; },
    async save() {
      if (saveMode === 'cancel') return false;
      if (saveMode === 'throw') throw new Error('disk full');
      this.isDirty = false;
      handlers.change({ document: this, contentChanges: [] }); handlers.saved(this); return true;
    }
  };
  const vscode = {
    Uri: { file: uri, joinPath: (base,...parts) => uri(path.join(base.path,...parts)) },
    EndOfLine: { CRLF: 2 }, extensions: { getExtension() {} }, Range: class { constructor(start,end) { this.start = start; this.end = end; } },
    WorkspaceEdit: class { replace(_uri,range,text) { this.range = range; this.text = text; } },
    workspace: {
      workspaceFolders: [], getWorkspaceFolder() {}, onDidChangeConfiguration: event('config'),
      onDidChangeTextDocument: event('change'), onDidSaveTextDocument: event('saved'),
      async applyEdit(edit) {
        doc.source = doc.source.slice(0,edit.range.start) + edit.text + doc.source.slice(edit.range.end);
        doc.version++; doc.isDirty = true;
        if (delayChanges) delayed.push(() => handlers.change({ document: doc, contentChanges: [{}] }));
        else handlers.change({ document: doc, contentChanges: [{}] });
        return true;
      }
    },
    commands: { async executeCommand(name) {
      if (name !== 'markdown.api.render') return;
      if (holdRenders) return new Promise(resolve => renders.push(resolve));
      return '<p>正文</p>';
    } }
  };
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root,'editor-provider.js'),'utf8'), {
    module: mod, require: name => name === 'vscode' ? vscode : name === './modes' ? { MODES: ['read','edit','live'], getMode: () => 'edit', setMode: async () => {} }
      : name === './image-store' ? require('../image-store') : require(name), setTimeout, clearTimeout
  });
  const provider = new mod.exports.MarkdownEditorProvider({ extensionUri: uri(root) });
  await provider.resolveCustomTextEditor(doc, { active: true,
    webview: { asWebviewUri: value => value, postMessage: async value => { messages.push(value); return true; }, onDidReceiveMessage: callback => { receiver = callback; return {dispose(){}}; } },
    onDidDispose: event('dispose'), onDidChangeViewState: event('view') });
  const send = value => receiver(value);
  await send({ type: 'edit', session: 'one', sequence: 1, start: 0, before: '原文', value: '新文', version: 1 });
  saveMode = 'cancel'; await send({ type:'action', action:'save', session:'one' });
  assert.equal(messages.at(-1).type,'save-result'); assert.equal(messages.at(-1).ok,false);
  assert.ok(doc.isDirty); assert.ok(!messages.some(value => value.finish));
  await send({ type:'edit', session:'one', sequence:2, start:0, before:'原文', value:'继续输入', version:1 });
  assert.equal(doc.source,'继续输入','A cancelled save keeps the editing session valid');
  saveMode = 'throw'; await send({ type:'action', action:'save', session:'one' });
  assert.match(messages.at(-1).message,/disk full/);
  saveMode = 'ok'; holdRenders = true;
  const saving = send({ type:'action', action:'save', session:'one' });
  for (let i=0;i<10 && !renders.length;i++) await tick();
  assert.equal(renders.length,1);
  // A background render overtakes the action render. It must carry completion.
  handlers.config({ affectsConfiguration: key => key === 'simpleMemory' });
  await new Promise(resolve => setTimeout(resolve,190));
  assert.equal(renders.length,2);
  renders[1]('<p>新版</p>'); await tick();
  assert.equal(messages.at(-1).finish,'one','The newest render still completes the pending action');
  assert.equal(messages.at(-1).dirty,false);
  renders[0]('<p>过期</p>'); await saving;
  assert.ok(messages.some(value => value.type === 'document-state' && !value.dirty && value.version === doc.version),'Dirty-only save events are broadcast');
  holdRenders = false; await send({type:'ready'});
  assert.equal(messages.at(-1).finish,undefined,'Action completion is not replayed into a new editing session');
  delayChanges = true;
  await send({type:'edit',session:'late',sequence:1,start:0,before:doc.source,value:'异步确认的自身修改',version:doc.version});
  delayed.shift()(); await send({type:'ready'});
  assert.equal(messages.at(-1).origin,'late','A late own-change event cannot erase revision ownership');
  doc.source += ' 外部修改'; doc.version++; handlers.change({document:doc,contentChanges:[{}]});
  await send({type:'ready'}); assert.equal(messages.at(-1).origin,null,'Different document content is never falsely attributed to this page');
  handlers.dispose();
}

async function viewChecks() {
  const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox'] });
  try {
    const page = await browser.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('file:///tmp/');
    await page.setContent('<body class="sm-editor"><main class="markdown-body"></main></body>');
    await page.evaluate(() => {
      window.sent = []; window.state = {};
      window.acquireVsCodeApi = () => ({getState: () => window.state, setState: value => {window.state=value;}, postMessage: value => window.sent.push(value)});
    });
    await page.addScriptTag({path:path.join(root,'media/source-text.js')}); await page.addScriptTag({path:path.join(root,'media/editor.js')});
    const snapshot = {type:'document', source:'正文\n', version:1, dirty:false, mode:'edit', eol:'\n',
      html:'<div hidden class="sm-settings"></div><span hidden data-sm-block-start="0" data-sm-block-end="1"></span><p>正文</p><span hidden data-sm-block-close></span>'};
    const send = data => page.evaluate(data => dispatchEvent(new MessageEvent('message',{data})),data);
    const state = () => page.locator('#sm-save-status').getAttribute('data-dirty');
    const lastEdit = () => page.evaluate(() => window.sent.filter(value => value.type==='edit').at(-1));
    const actions = () => page.evaluate(() => window.sent.filter(value => value.type==='action' && value.action==='save').length);
    await send(snapshot); await page.locator('.sm-block-content p').click();
    const input = page.locator('.sm-block-input'); await input.fill('新内容'); const edit = await lastEdit();
    await send({type:'ack',session:edit.session,sequence:edit.sequence,version:2,dirty:true}); assert.equal(await state(),'true');
    await send({type:'document-state',version:2,dirty:false}); assert.equal(await state(),'false','Native save with no content change clears the indicator');
    await send({type:'ack',session:edit.session,sequence:edit.sequence,version:2,dirty:true}); assert.equal(await state(),'false','A delayed same-version ack cannot undo the saved state');
    await input.fill('再次输入'); const next = await lastEdit();
    await send({type:'saved',version:2,dirty:false}); assert.equal(await state(),'true','Saving an earlier revision cannot mark new pending input saved');
    await send({type:'ack',session:next.session,sequence:next.sequence,version:3,dirty:true});
    await input.press('Control+s');
    await send({type:'save-result',ok:false,version:3,dirty:true,message:'用户取消保存'});
    assert.equal(await state(),'true'); assert.equal(await input.isEditable(),true); assert.equal(await input.inputValue(),'再次输入');
    await input.press('Control+s'); await send({...snapshot,source:'再次输入\n',version:3,dirty:false,finish:next.session});
    assert.equal(await state(),'false');
    // Ctrl+S while a finish/mode action is pending is remembered exactly once.
    await page.locator('.sm-block-content p').click(); await input.fill('等待完成时保存'); await input.press('Escape');
    const before = await actions(); await page.keyboard.press('Control+s'); await page.keyboard.press('Control+s');
    assert.equal(await actions(),before);
    await send({...snapshot,source:'等待完成时保存\n',version:4,dirty:true,finish:true}); assert.equal(await actions(),before+1);
    await send({...snapshot,source:'等待完成时保存\n',version:4,dirty:false,finish:true}); assert.equal(await state(),'false');
    // A save requested during IME composition runs after its final input.
    await page.locator('.sm-block-content p').click();
    await input.evaluate(node => node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})));
    const composing = await actions(); await input.press('Control+s'); assert.equal(await actions(),composing);
    await input.fill('中文输入'); await input.evaluate(node => node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
    await page.waitForFunction(expected => window.sent.filter(value => value.type==='action' && value.action==='save').length===expected,composing+1);
    const last = await lastEdit(); assert.equal(last.value,'中文输入\n');
    await send({...snapshot,source:last.value,version:5,dirty:false,finish:true}); assert.equal(await state(),'false');
    // Saving during image IO waits for both the reference and the edit message.
    await page.locator('.sm-block-content p').click();
    await input.evaluate(node => {
      const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array([137,80,78,71])],'paste.png',{type:'image/png'}));
      node.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer}));
    });
    await page.waitForFunction(() => window.sent.some(value => value.type==='paste-image'));
    const request = await page.evaluate(() => window.sent.find(value => value.type==='paste-image').request);
    const pasting = await actions(); await page.keyboard.press('Control+s'); assert.equal(await actions(),pasting);
    await send({type:'image-saved',request,markdown:'![图片](<images/test.png>)'});
    assert.equal(await actions(),pasting+1);
    assert.match((await lastEdit()).value,/!\[图片\]/);
    await send({...snapshot,version:6,dirty:false,finish:true}); assert.equal(await state(),'false');
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
(async () => { await hostChecks(); await viewChecks(); console.log('PASS save reliability: dirty-only events, stale acknowledgements, cancellation/failure recovery, render races, deferred Ctrl+S during IME/actions/image IO and accurate saved status.'); })().catch(error => {console.error(error);process.exitCode=1;});
