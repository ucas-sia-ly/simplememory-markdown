'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const os = require('node:os');
// User assets live in the project, never inside a versioned extension install.
const IMAGE_DIRECTORY = path.join(os.homedir(), 'Pictures', 'SimpleMemory');
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
function decodeImage(value) {
  if (typeof value !== 'string' || value.length > MAX_IMAGE_BYTES * 4 / 3 + 128) throw new Error('图片不能超过 8 MiB。');
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new Error('支持粘贴 PNG、JPEG、GIF 和 WebP 图片。');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error('图片为空或超过 8 MiB。');
  const valid = { png: bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),
    jpeg: bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    gif: /^GIF8[79]a$/.test(bytes.subarray(0,6).toString('ascii')),
    webp: bytes.subarray(0,4).toString() === 'RIFF' && bytes.subarray(8,12).toString() === 'WEBP' };
  if (!valid[match[1]]) throw new Error('剪贴板中的图片格式无效。');
  return { bytes, extension: match[1] === 'jpeg' ? 'jpg' : match[1] };
}
async function saveImage(value, directory = IMAGE_DIRECTORY) {
  const { bytes, extension } = decodeImage(value);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, `paste-${Date.now()}-${randomUUID()}.${extension}`);
  await fs.writeFile(file, bytes, { flag: 'wx' });
  return file;
}
module.exports = { IMAGE_DIRECTORY, MAX_IMAGE_BYTES, decodeImage, saveImage };
