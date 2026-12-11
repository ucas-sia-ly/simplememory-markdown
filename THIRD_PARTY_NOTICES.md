# Third-party notices

正文的部分样式数值和规则适配自 BNDong / Cnblogs-Theme-SimpleMemory v2.1.7。
来源：https://github.com/BNDong/Cnblogs-Theme-SimpleMemory/tree/v2.1.7
适配范围：正文排版、链接、行内代码、引用块、表格。目录逻辑与 VS Code 适配为本项目重新实现。

原项目许可证原文如下：

```text
MIT License

Copyright (c) 2018

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 项目原创图片

`media/cloudscape.png` 由 OpenAI ImageGen 为本项目生成（2026-10-28），为参考用户提供的彩云氛围所创作的新插画。未使用 SimpleMemory 仓库内附带的第三方森林图片。泡泡、工具栏图标由本项目 CSS / SVG 实现。

`media/icon.png` 由内置 OpenAI ImageGen 为本项目原创生成（2026-10-30），采用淡紫底色、Markdown 纸页、彩云与星光。生成提示词保存在 `docs/icon-design.md`。

## Mermaid 离线图表库

随插件提供 Mermaid 11.17.2 官方浏览器 bundle：`media/vendor/mermaid.min.js`。来源：https://registry.npmjs.org/mermaid/-/mermaid-11.17.2.tgz 。下载时核对 npm 提供的 SHA512 integrity；本地文件的 SHA256 与版本记录在 `media/vendor/mermaid-version.json`。

Mermaid 使用 MIT 许可证，完整原文见 `media/vendor/mermaid-LICENSE.txt`。官方预打包文件自带的依赖授权注释保持原样，未使用额外的在线字体或远程脚本。
