'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(process.env.SM_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..');const uri='file:///notes/123.md';
const snapshot=(source,version=1)=>({type:'document',source,version,mode:'edit',documentUri:uri,dirty:true,eol:'\n',html:'<div hidden class="sm-settings"></div><span hidden data-sm-block-start="0" data-sm-block-end="'+source.split('\n').length+'"></span><p>正文</p><span hidden data-sm-block-close></span>'});
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});const errors=[];
 const send=(p,data)=>p.evaluate(data=>dispatchEvent(new MessageEvent('message',{data})),data);
 const open=async(source,state={},version=1)=>{
  const p=await browser.newPage();p.on('pageerror',e=>errors.push(e.message));
  await p.setContent('<body class="sm-editor"><main class="markdown-body"></main></body>');
  await p.evaluate(s=>{window.saved=s;window.sent=[];window.acquireVsCodeApi=()=>({getState:()=>window.saved,setState:v=>{window.saved=v;},postMessage:v=>window.sent.push(v)});},state);
  for(const name of ['source-text.js','editor.js'])await p.addScriptTag({path:path.join(root,'media',name)});
  await send(p,snapshot(source,version));return p;
 };
 const edit=async(p,value)=>{if(!await p.locator('.sm-block-input').count())await p.locator('.sm-block-content p').click();await p.locator('.sm-block-input').fill(value);return p.evaluate(()=>window.sent.filter(v=>v.type==='edit').at(-1));};
 try{
  const legacy=await open('旧内容 更多内容\n',{draft:{before:'旧',value:'旧内容\r\n',start:0,version:1,live:true}});
  assert.equal(await legacy.locator('#sm-editor-alert').isVisible(),false);
  const page=await open('原文\n');const one=await edit(page,'第一步');
  await send(page,{type:'ack',session:one.session,sequence:one.sequence,version:2,dirty:true});
  assert.equal(await page.evaluate(()=>window.saved.draft),undefined);
  await send(page,snapshot('第一步\n后续更新\n',3));assert.equal(await page.locator('#sm-editor-alert').isVisible(),false);
  const first=await edit(page,'确认的输入');const second=await edit(page,'等待确认的输入');
  await send(page,{type:'ack',session:first.session,sequence:first.sequence,version:4,dirty:true});
  const pending=await page.evaluate(()=>window.saved);
  assert.equal(pending.draft.before,first.value);assert.equal(pending.draft.value,second.value);
  const restored=await open(first.value,pending,4);assert.equal(await restored.locator('#sm-editor-alert').isVisible(),true);
  assert.equal(await restored.locator('.sm-block-input').inputValue(),'等待确认的输入');
  const other=await open('另一篇文稿\n',{draft:{...pending.draft,documentUri:'file:///other.md'}},4);assert.equal(await other.locator('#sm-editor-alert').isVisible(),false);
  // Retired mode's unconfirmed text is retained as a plain copy, with no editor bundle.
  const retired=await open('当前正文\n',{draft:{before:'旧',value:'未同步的完整文稿',start:0,version:1,live:true,pending:true,documentUri:uri}});
  assert.equal(await retired.locator('.sm-conflict-copy').inputValue(),'未同步的完整文稿');
  assert.equal(await retired.evaluate(()=>window.SimpleMemoryLive),undefined);
  assert.equal(await retired.locator('#sm-mode-menu button').count(),2);
  assert.ok(await retired.evaluate(()=>window.saved.retiredDraft));
  await retired.getByRole('button',{name:'保留输入副本，载入最新文件',exact:true}).click();await send(retired,{...snapshot('当前正文\n'),finish:true});
  await retired.getByRole('button',{name:'核对后收起输入副本',exact:true}).click();assert.equal(await retired.evaluate(()=>window.saved.retiredDraft),undefined);
  await send(page,snapshot('另一端的改动\n',5));assert.equal(await page.locator('#sm-editor-alert').isVisible(),true);assert.equal(await page.locator('.sm-block-input').inputValue(),'等待确认的输入');
  assert.deepEqual(errors,[]);console.log('PASS draft recovery: acknowledged cleanup, block reloads, partial acknowledgements, file identity, real conflicts and retired-mode text-copy migration.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
