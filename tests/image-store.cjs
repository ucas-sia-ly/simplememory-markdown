'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { decodeImage, saveImage } = require('../image-store');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'simplememory-images-'));
  try {
    const value = 'data:image/png;base64,' + png;
    const [one,two] = await Promise.all([saveImage(value,directory),saveImage(value,directory)]);
    assert.notEqual(one,two);
    assert.deepEqual(await fs.readFile(one),Buffer.from(png,'base64'));
    assert.throws(() => decodeImage('data:image/png;base64,SGVsbG8='), /无效/);
    assert.throws(() => decodeImage('data:image/svg+xml;base64,SGVsbG8='), /支持/);
    assert.throws(() => decodeImage('x'.repeat(12*1024*1024)), /8 MiB/);
    console.log('PASS image store: exact bytes, unique names, invalid/unsupported/oversized clipboard data rejected.');
  } finally { await fs.rm(directory,{recursive:true,force:true}); }
})().catch(error => { console.error(error); process.exitCode = 1; });
