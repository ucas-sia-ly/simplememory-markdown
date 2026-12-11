'use strict';

// Own only Mermaid fences, so native Mermaid scripts cannot render them twice.
// Ordinary code blocks still use VS Code's highlighting and source mapping.
module.exports = function mermaidBlocks(md) {
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, index, options, env, renderer) => {
    const token = tokens[index];
    if (token.info.trim().split(/\s+/)[0].toLowerCase() !== 'mermaid') {
      return fence(tokens, index, options, env, renderer);
    }
    const line = token.map ? ` data-line="${token.map[0]}"` : '';
    return `<div class="sm-mermaid-block code-line"${line}>
      <div class="sm-mermaid-tools"><span>MERMAID</span><button type="button" class="sm-mermaid-copy" aria-label="复制 Mermaid 源码">复制</button></div>
      <div class="sm-mermaid-canvas" role="img" aria-label="Mermaid 图表">正在绘制图表…</div>
      <p class="sm-mermaid-error" role="status" hidden></p>
      <pre class="sm-mermaid-source" hidden>${md.utils.escapeHtml(token.content)}</pre>
    </div>\n`;
  };
};
