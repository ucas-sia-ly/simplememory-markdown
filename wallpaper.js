'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
let cached;
module.exports = function wallpaper() {
  const config = vscode.workspace.getConfiguration('background');
  if (config.get('enabled', true) === false) return {};
  const editor = config.get('editor', {}) || {};
  const images = Array.isArray(editor.images) ? editor.images : [];
  const image = images.find(value => typeof value === 'string' && value.trim());
  if (!image) return {};
  const opacity = Number(editor.style?.opacity ?? 0.16);
  const result = { wallpaperopacity: Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 0.16 };
  if (/^https?:\/\//i.test(image)) return { ...result, wallpaper: image };
  try {
    const file = image.startsWith('file:') ? vscode.Uri.parse(image).fsPath : image;
    if (!require('node:path').isAbsolute(file)) return result;
    const type = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[require('node:path').extname(file).toLowerCase()];
    if (!type) return result;
    const stat = fs.statSync(file);
    // Inline local images work under both native and custom webview CSP without
    // broadening localResourceRoots or depending on the wallpaper extension API.
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return result;
    if (!cached || cached.file !== file || cached.mtime !== stat.mtimeMs || cached.size !== stat.size) {
      cached = { file, mtime: stat.mtimeMs, size: stat.size, url: `data:${type};base64,${fs.readFileSync(file).toString('base64')}` };
    }
    return { ...result, wallpaper: cached.url };
  } catch { return result; }
};
