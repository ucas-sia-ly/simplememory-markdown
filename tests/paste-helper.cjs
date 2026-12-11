'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { IMAGE_DIRECTORY } = require('../image-store');
const path = require('node:path');
module.exports = async function pasteImage(frame, surface, source, documentDirectory) {
  const bytes = [...fs.readFileSync(path.join(__dirname,'../media/icon.png'))];
  await surface.evaluate((node, bytes) => {
    const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array(bytes)], 'clipboard.png', {type:'image/png'}));
    node.dispatchEvent(new ClipboardEvent('paste', {bubbles:true,cancelable:true,clipboardData:transfer}));
  },bytes);
  await frame.waitForFunction(() => document.querySelector('.sm-paste-notice')?.textContent === '图片已保存到 images 文件夹');
  let text;
  for (let i=0;i<100;i++) {
    text = await source(); if (/!\[图片\]\(<[^>]+>\)/.test(text)) break;
    await new Promise(resolve => setTimeout(resolve,50));
  }
  const uri = text.match(/!\[图片\]\(<([^>]+)>\)/)?.[1]; assert.ok(uri,'Image Markdown is synchronized to TextDocument');
  const file = fileURLToPath(new URL(uri,pathToFileURL(documentDirectory+path.sep)));
  assert.equal(path.dirname(file),IMAGE_DIRECTORY);
  assert.deepEqual(fs.readFileSync(file),Buffer.from(bytes));
  return {file,uri};
};
