'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

module.exports = async (vscode) => {
  const formula = String.raw`\operatorname{GTE}(I_d,I_n)=1-\cos\big(f_g(I_d),f_g(I_n)\big).`;
  const render = (source) => vscode.commands.executeCommand('markdown.api.render', source);
  const displays = (html) => (html.match(/class="katex-display"/g) || []).length;
  const maths = (html) => (html.match(/class="katex"/g) || []).length;
  const model = String.raw`\operatorname{DINOv2\!\mbox{-}B}+\operatorname{DINOv2\!\mbox{-}L}`;
  for (const source of [`$${model}$`, `$$\n${model}\n$$`, `\\[\n${model}\n\\]`, `\\(${model}\\)`, '```math\n'+model+'\n```']) {
    const html = await render(source);
    assert.doesNotMatch(html, /katex-error|Undefined control sequence/);
    assert.equal(maths(html), 1, 'mbox works with native and bracket math delimiters');
    assert.match(html, /DINOv2/);
  }
  assert.match(await render('`'+String.raw`\mbox{-}`+'`'), /<code>\\mbox\{-\}<\/code>/);
  const mathConfig = vscode.workspace.getConfiguration('markdown');
  const previousMacros = mathConfig.inspect('math.macros')?.globalValue;
  assert.equal(mathConfig.get('math.macros')['\\mbox'], '\\text{#1}');
  try {
    await mathConfig.update('math.macros', { '\\mbox': '\\text{OVERRIDE#1}', '\\smcompat': '\\text{CUSTOM}' }, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('markdown.api.reloadPlugins');
    const html = await render(String.raw`$\mbox{box}+\smcompat$`);
    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /OVERRIDEbox/);
    assert.match(html, /CUSTOM/);
  } finally {
    await mathConfig.update('math.macros', previousMacros, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('markdown.api.reloadPlugins');
  }

  const fusion = String.raw`\[
Z_s
=
W_f[
Z_s^2;Z_s^3;Z_s^4],
\]`;
  for (const source of [fusion, `前一段\n${fusion}\n后一段`, `> ${fusion.replace(/\n/g, '\n> ')}`, `- 公式\n\n  ${fusion.replace(/\n/g, '\n  ')}`]) {
    const html = await render(source);
    assert.equal(displays(html), 1, `Equals line stays inside bracket math: ${source}`);
    assert.doesNotMatch(html, /katex-error|<h[1-6]\b/, 'Formula must not become a Setext heading');
    assert.match(html, /W/);
  }
  const features = String.raw`Z^d=f_T^\theta(I^d),\qquad Z^n=f_S^\theta(I^n)`;
  const copied = String.raw`\\[ ${features} \\]`;
  for (const source of [
    String.raw`\[ ${features} \]`, copied,
    `前一段\n${copied}\n后一段`, `说明：${copied} 结束`,
    `> ${copied}`, `- ${copied}`,
    String.raw`\\[ Z_k^d=f_T^{(k)}(I^d) \\]`,
    String.raw`\\[ v^n=g_S(Z^n) \\]`,
    String.raw`\\[ x^2 \\]`,
    String.raw`\\[ \epsilon+\delta \\]`,
    String.raw`\\[ \mathcal L\_{\mathrm{struct}} = \sum\_{k=1}^{3} \beta_k \left\\| S_k^n-\operatorname{sg}(S_k^d) \right\\|\_F^2 \\]`,
    String.raw`\\[ (\phi^\*,\theta_S^\*) = \arg\min\_{\phi,\theta_S} \mathcal L\_{\mathrm{total}} \\]`,
    String.raw`\\[ \text{item\_name}+\left\\|x\right\\| \\]`,
    String.raw`\\[
Z_s
=
W_f[Z_s^2;Z_s^3;Z_s^4]
\\]`,
    String.raw`\\[
\begin{aligned}a&=b\\c&=d\end{aligned}
\\]`
  ]) {
    const html = await render(source);
    assert.equal(displays(html), 1, `Copied or regular feature math: ${source}`);
    assert.doesNotMatch(html, /katex-error|<h[1-6]\b/, 'Copied math must render without headings or KaTeX errors');
  }
  const featuresHtml = await render(copied);
  assert.ok(featuresHtml.includes(features), 'Copyable LaTeX retains the exact formula body');
  const aligned = String.raw`\begin{aligned}a&=b\\c&=d\end{aligned}`;
  assert.ok((await render(String.raw`\\[ ${aligned} \\]`)).includes(aligned.replaceAll('&', '&amp;')), 'Real LaTeX line breaks inside the formula are not unescaped');
  for (const source of [
    '`' + copied + '`', '```latex\n' + copied + '\n```',
    '    ' + copied, String.raw`\\[普通文字\\]`,
    String.raw`\\[x\\]`, String.raw`\\[x^2`,
    String.raw`\\[ x^2 \]`, String.raw`\[ x^2 \\]`
  ]) assert.equal(maths(await render(source)), 0, `Copied delimiter safety: ${source}`);

  for (const source of ['普通标题\n=', '普通标题\n---', '# 普通标题']) {
    assert.match(await render(source), /<h[12]\b/, 'Regular Markdown headings remain supported');
  }

  for (const source of [
    `\\[\n${formula}\n\\]`,
    `\\[${formula}\\]`,
    `[\n${formula}\n\\]`,
    `[\n${formula}\n]`,
    `$$\n${formula}\n$$`,
    `前一段\n\\[\n${formula}\n\\]\n后一段`,
    `> \\[\n> ${formula}\n> \\]`,
    `- 公式\n\n  \\[\n  ${formula}\n  \\]`
  ]) {
    const html = await render(source);
    assert.equal(displays(html), 1, `Display math: ${source}`);
    assert.doesNotMatch(html, /katex-error/, source);
    assert.match(html, /GTE/);
  }
  for (const source of [String.raw`行内 \(x^2+\alpha\) 继续`, String.raw`$x^2+\alpha$`, String.raw`混合 \(x\) 与 $y$`]) {
    const html = await render(source);
    assert.equal(displays(html), 0);
    assert.equal(maths(html), source.startsWith('混合') ? 2 : 1);
    assert.doesNotMatch(html, /katex-error/);
  }
  for (const source of [
    `\`\`\`latex\n\\[\n${formula}\n\\]\n\`\`\``,
    `~~~latex\n\\[\n${formula}\n\\]\n~~~`,
    `    \\[\n    ${formula}\n    \\]`,
    '示例：`' + String.raw`\(x\)` + '`',
    String.raw`转义：\\[x\\] 与 \\(y\\)`,
    '[\n普通文字\n]',
    '[\n链接标题\n](https://example.com)',
    String.raw`未闭合 \[x+1`,
    String.raw`未闭合 \(x+1`
  ]) assert.equal(maths(await render(source)), 0, `Literal Markdown: ${source}`);

  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: `# 公式兼容验证\n\n\\[\n${formula}\n\\]\n\n行内公式：\\(x^2+\\alpha\\)。\n\n## 等号单独成行\n\n${fusion}\n\n普通一级标题\n=\n\n普通正文。\n` });
  const html = await vscode.commands.executeCommand('markdown.api.render', doc);
  assert.equal(displays(html), 2);
  assert.equal(maths(html), 3);
  assert.match(html, /data-line="2"/);
  fs.writeFileSync(process.env.SM_MATH_NATIVE_HTML || '/tmp/simplememory-math-native.html', html);
  console.log('SimpleMemory: math delimiter checks passed (single/double-escaped feature math, preserved formula bodies/LaTeX line breaks, multiline equals vs Setext headings, brackets, inline parentheses, copied bare opener, dollar syntax, code safety, source lines).');
};
