'use strict';

// Emit VS Code's existing math tokens so rendering, macros and fonts continue
// to use the built-in KaTeX extension. Never rewrite the Markdown source.
module.exports = function bracketMath(md) {
  md.renderer.rules.simplememory_math_block = (tokens, index, options, env, renderer) => {
    const token = tokens[index];
    const native = md.renderer.rules.math_block;
    if (!native) return md.utils.escapeHtml(token.content);
    const html = native(tokens, index, options, env, renderer);
    // KaTeX's renderer doesn't use token attributes. Supply the source-line
    // anchor explicitly so editing/preview synchronization includes formulas.
    return env?.currentDocument && token.map
      ? `<div class="code-line" data-line="${token.map[0]}">${html}</div>\n` : html;
  };
  function findClose(source, marker, from, end) {
    let at = source.indexOf(marker, from);
    while (at !== -1 && at + marker.length <= end) {
      let slashes = 0;
      for (let i = at - 1; i >= 0 && source[i] === '\\'; i--) slashes++;
      if (slashes % 2 === 0) return at;
      at = source.indexOf(marker, at + marker.length);
    }
    return -1;
  }
  const copiedMath = content => /\\[a-zA-Z]+/.test(content)
    || (/[A-Za-z0-9]/.test(content) && /[=<>^_]/.test(content));
  function copiedLatex(content) {
    // Repair copied Markdown escapes only in the compatibility syntax. Do
    // not globally collapse double backslashes: aligned/matrix rows use them.
    return content.replace(/\\(left|right)(\s*)\\\\\|/g,
      (_match, side, space) => '\\' + side + space + '\\|')
      .replace(/\\\*/g, '*');
  }

  md.inline.ruler.before('escape', 'simplememory_bracket_math', (state, silent) => {
    const doubled = state.src.startsWith('\\\\[', state.pos);
    const opener = state.src.slice(state.pos, state.pos + (doubled ? 3 : 2));
    if (!doubled && opener !== '\\(' && opener !== '\\[') return false;
    const display = doubled || opener === '\\[';
    const type = display ? 'math_block' : 'math_inline';
    if (!state.md.renderer.rules[type]) return false;
    const closer = doubled ? '\\\\]' : display ? '\\]' : '\\)';
    const close = findClose(state.src, closer, state.pos + opener.length, state.posMax);
    if (close < 0) return false;
    const content = state.src.slice(state.pos + opener.length, close);
    if (!content.trim() || (doubled && !copiedMath(content))) return false;
    if (!silent) {
      const token = state.push(type, 'math', 0);
      token.content = doubled ? copiedLatex(content) : content;
      token.markup = opener;
      token.block = display;
    }
    state.pos = close + closer.length;
    return true;
  });

  // Setext headings scan multiple lines before paragraph parsing. A standalone
  // '=' within \[...\] would otherwise turn the formula opener into an h1.
  // Fences/indented code still take precedence, and unclosed math falls through.
  md.block.ruler.before('lheading', 'simplememory_bracket_math_block', (state, start, end, silent) => {
    if (!state.md.renderer.rules.math_block || state.sCount[start] - state.blkIndent >= 4) return false;
    const first = state.bMarks[start] + state.tShift[start];
    const line = state.src.slice(first, state.eMarks[start]);
    // Copied notes can have one extra backslash on both delimiters. Accept
    // this only as a complete block with clear math notation, so ordinary
    // escaped brackets (and all fenced/inline code) remain literal.
    const doubled = line.startsWith('\\\\[');
    const escaped = !doubled && line.startsWith('\\[');
    // Some notes lose the opening backslash when copied. Only accept a bare
    // standalone '[' when the enclosed text contains a clear LaTeX command.
    const bare = line.trim() === '[';
    if (!escaped && !doubled && !bare) return false;
    const openerLength = doubled ? 3 : escaped ? 2 : 1;
    const closer = doubled ? '\\\\]' : '\\]';
    let last = start;
    let close = -1;
    let content;
    for (; last < end; last++) {
      if (last > start && state.sCount[last] < state.blkIndent && !state.isEmpty(last)) break;
      const begin = state.bMarks[last] + state.tShift[last];
      const finish = state.eMarks[last];
      const position = findClose(state.src, closer, last === start ? first + openerLength : begin, finish);
      if (position >= 0 && !state.src.slice(position + closer.length, finish).trim()) {
        close = position;
        break;
      }
      if (bare && state.src.slice(begin, finish).trim() === ']') {
        close = begin;
        break;
      }
    }
    if (close < 0) return false;
    if (last === start) content = state.src.slice(first + openerLength, close);
    else {
      const tail = state.src.slice(state.bMarks[last] + state.tShift[last], close);
      content = (!bare ? line.slice(openerLength) + '\n' : '')
        + state.getLines(start + 1, last, state.blkIndent, true) + tail;
    }
    if (!content.trim()) return false;
    if (doubled && !copiedMath(content)) return false;
    if (bare && !/\\(?:operatorname|[dt]?frac|begin|sum|prod|int|cos|sin|tan|log|exp|sqrt|alpha|beta|gamma|theta|mathbf|mathrm|mathbb|left|right|text|big|cdot|times)\b/.test(content)) return false;
    if (silent) return true;
    const token = state.push('simplememory_math_block', 'math', 0);
    token.block = true;
    token.content = doubled ? copiedLatex(content.trim()) : content.trim();
    token.markup = doubled ? '\\\\[' : escaped ? '\\[' : '[';
    token.map = [start, last + 1];
    state.line = last + 1;
    return true;
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
};
