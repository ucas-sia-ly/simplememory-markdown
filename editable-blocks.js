'use strict';

// Keep the native renderer (including references, math and highlighting). These
// inert boundaries describe original source ranges; no HTML-to-Markdown roundtrip.
module.exports = function editableBlocks(md) {
  md.core.ruler.push('simplememory-blocks', (state) => {
    const result = [];
    for (let i = 0; i < state.tokens.length; i++) {
      const token = state.tokens[i];
      if (token.level !== 0 || !token.block || !token.map || token.nesting < 0) {
        result.push(token);
        continue;
      }
      const start = new state.Token('simplememory_block_start', '', 0);
      start.meta = token.map.slice();
      result.push(start, token);
      if (token.nesting === 1) {
        let nesting = 1;
        while (nesting && i + 1 < state.tokens.length) {
          const next = state.tokens[++i];
          nesting += next.nesting;
          result.push(next);
        }
      }
      result.push(new state.Token('simplememory_block_end', '', 0));
    }
    state.tokens = result;
  });
  md.renderer.rules.simplememory_block_start = (tokens, index) => {
    const [start, end] = tokens[index].meta;
    return `<span hidden data-sm-block-start="${start}" data-sm-block-end="${end}"></span>`;
  };
  md.renderer.rules.simplememory_block_end = () => '<span hidden data-sm-block-close></span>\n';
};
