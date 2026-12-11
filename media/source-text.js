// Convert only a user's replacement back from a textarea's LF representation.
// Untouched original CRLF/LF/CR separators and Unicode code units stay intact.
((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SimpleMemoryText = api;
})(globalThis, () => {
  const normalize = text => text.replace(/\r\n|\r/g, '\n');
  function patchNormalizedText(before, after, eol = '\n') {
    const previous = normalize(before);
    after = normalize(after);
    let start = 0;
    while (start < previous.length && start < after.length && previous[start] === after[start]) start++;
    if (start && /[\uD800-\uDBFF]/.test(previous[start - 1])) start--;
    let end = previous.length; let afterEnd = after.length;
    while (end > start && afterEnd > start && previous[end - 1] === after[afterEnd - 1]) { end--; afterEnd--; }
    if (end < previous.length && /[\uDC00-\uDFFF]/.test(previous[end])) { end++; afterEnd++; }
    const offset = position => {
      let raw = 0;
      for (let normalized = 0; normalized < position; normalized++, raw++) if (before[raw] === '\r' && before[raw + 1] === '\n') raw++;
      return raw;
    };
    return before.slice(0, offset(start)) + after.slice(start, afterEnd).replace(/\n/g, eol) + before.slice(offset(end));
  }
  return { normalize, patchNormalizedText };
});
