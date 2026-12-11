'use strict';
const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
(async()=>{
 for(const retired of ['source','live']){
  const prefs={globalValue:retired,workspaceValue:retired};let associations={'*.pdf':'keep.pdf'};
  const vscode={ConfigurationTarget:{Global:1,Workspace:2},workspace:{getConfiguration:name=>name==='simpleMemory'?{get:()=>prefs.workspaceValue||prefs.globalValue,inspect:()=>({...prefs}),update:async(_key,value,target)=>{prefs[target===1?'globalValue':'workspaceValue']=value;}}:{inspect:()=>({workspaceValue:associations}),update:async(_key,value)=>{associations=value;}}}};
  const mod={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../modes'),'utf8'),{module:mod,require:()=>vscode});
  assert.deepEqual([...mod.exports.MODES],['read','edit']);assert.equal(mod.exports.getMode(),'edit');await mod.exports.syncAssociations();
  assert.equal(prefs.globalValue,'edit');assert.equal(prefs.workspaceValue,'edit');assert.equal(associations['*.pdf'],'keep.pdf');
  await assert.rejects(mod.exports.setMode('live'),/未知/);
 }
 console.log('PASS two modes: retired source/live settings migrate at global/workspace scopes, unrelated associations preserved.');
})().catch(e=>{console.error(e);process.exitCode=1;});
