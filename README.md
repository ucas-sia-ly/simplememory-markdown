# SimpleMemory Markdown

将博客园 SimpleMemory 的正文排版和目录移植到 VS Code，提供 **只读预览** 和 **点击编辑** 两种模式。保留彩云文件封面、目录、正文宽度、图片粘贴、公式和代码复制、离线 Mermaid，以及浏览器启动。

## 0.18.0：移除即时写作

已移除即时写作、对应命令、CodeMirror 编辑器及其开发依赖。原来的 `simpleMemory.mode: "live"` 自动迁移为 `edit`；旧 `source` 设置同样迁移。不会改动文稿和图片。旧版若留有未同步的即时写作输入，仍以可复制的文本副本保留供核对，不再加载连续编辑器。

## 打开和编辑

在活动栏点击 SimpleMemory 云朵书本图标打开工作台，选择文稿后点击 **在 VS Code 中启动** 或 **在浏览器中启动**。工作台保持透明，直接透出资源管理器共用的 VS Code 侧栏背景；不复制或改动 Background 扩展配置。记住当前工作区上次使用的已保存文稿，跟随 VS Code 文件重命名，删除后清除失效入口。

双击 `.md` / `.markdown` 跟随默认模式。右下角模式按钮就地展开：

| 模式 | 操作 |
| --- | --- |
| 只读预览 | 阅读排版，点击正文不修改；公式、代码和 Mermaid 仍可复制 |
| 点击编辑（默认） | 点击段落或标题，或块旁铅笔，编辑原始 Markdown；其他内容保持排版 |

当前项打勾，选择后记为默认。**SimpleMemory: 选择 Markdown 模式** 命令提供相同两项。方向键选择，Enter/空格确认，Esc 收起。

点击编辑模式中，按 **Esc / Ctrl+Enter** 或点击“完成”恢复排版；文末“继续写作”或底部 **＋** 新增段落。块内支持 **Ctrl+B / Ctrl+I / Ctrl+K** 加粗、斜体和链接，再次加粗/斜体可取消格式；Tab 插入两个空格，支持中文输入。

**Ctrl+S** 保存；**Ctrl+Z / Ctrl+Shift+Z** 使用同一 VS Code 文档的撤销重做。**Ctrl+Shift+V** 临时切换完整源码与 SimpleMemory，不改变默认模式；**Ctrl+K V** 打开内置侧边预览。普通源码编辑仍可用于查找替换和批量修改。

![编辑界面](docs/editable-vscode.png)

## 保存、同步与输入保护

底部状态跟随实际文档显示“同步中…”、“保存中…”、“未保存”或“已保存”。Ctrl+S 会等待图片或当前界面操作完成，先同步输入再保存。取消或失败时保留输入并提示，可继续编辑或重试。

已确认的输入不会重复作为旧草稿恢复。没有待同步输入时，后续文档更新直接显示；真正存在未同步输入且另一端也修改时，会保留当前输入并提示核对。先复制输入，再查看最新文件，核对后收起副本。

## 粘贴图片

在已保存的本机 Markdown 文稿中定位光标并按 **Ctrl+V**。图片自动保存到 用户的 `Pictures/SimpleMemory` 目录（可用 `simpleMemory.imageDirectory` 设置绝对路径），在光标处插入相对文稿的图片引用；未打开段落时追加到文末。VS Code 和浏览器中的点击编辑均支持。

支持 PNG、JPEG、GIF、WebP，每次一张、单张最大 8 MiB；普通文字粘贴不变。只在图片保存成功后插入引用。文稿需 Ctrl+S 保存；撤销只移除引用，图片保留。更新清理旧扩展时不会删除图片目录，也不会把用户图片打入 VSIX。分享或移动文稿时需携带图片并调整引用。

## 阅读界面

封面贴顶全宽，标题使用文件名，省略 Markdown 扩展名及末尾点分隔的长数字，不改实际文件名或正文一级标题。正文与目录使用连续平面布局，无顶部品牌或多余间隙。目录紧贴正文，列表下方显示背景。

右下角竖向工具栏提供目录、模式、阅读背景、独立正文背景开关、宽度和回到顶部。背景菜单只有 **彩云深色 / 彩云浅色 / 继承 VSCODE 壁纸** 三项，就地展开。继承首张 Background 编辑器图片及透明度，壁纸固定、内容滚动；不更改原配置。正文背景开关保留封面背景。

正文宽度支持 400～1600px、窄/标准/宽/铺满与恢复默认；窄窗自动适配，目录和宽度面板在工具栏左侧展开。重载同一编辑页面恢复阅读宽度、目录显隐和位置；修改默认宽度会清除临时覆盖。记忆属于当前页面，不跨设备同步。

![预览](docs/preview.png)

## 公式、代码与 Mermaid

使用 VS Code 内置 Markdown/KaTeX，支持 `$...$`、`$$...$$`、`\(...\)`、`\[...\]`，兼容常见双重转义公式和 `\mbox` 写法。公式点击复制原始 LaTeX，无悬停操作说明；代码块保留一个复制按钮。原文不会为显示而改写。

`mermaid` 围栏离线绘图，支持两种模式及内置侧边预览。右上角复制源码，块旁铅笔编辑；语法错误保留源码并提示，不影响其他图表。Mermaid 11.17.2 库和许可证随包提供。

![Mermaid](docs/mermaid.png)

## 浏览器启动

工作台或 **SimpleMemory: 在浏览器中启动** 打开本机 Markdown 的同一编辑界面，复用 VS Code TextDocument、未保存内容、保存历史和冲突保护。需要 VS Code 保持运行；关闭文稿或重载窗口后请从工作台重新启动。服务仅监听本机回环地址，使用随机会话路径和 Origin 限制，不上传文稿。

断线显示状态并尝试恢复；超时提供重连入口，保留输入，不自动重试结果不确定的保存或撤销。同一会话地址一次只允许一个标签页写入，新标签页接管后旧页停止写入并保留输入。

## 设置与安装

在设置中搜索 `simpleMemory`。常用设置为 `mode`（read/edit，默认 edit）、`contentWidth`、`fontSize`、`lineHeight`、`toc.enabled`、`toc.maxDepth`、`cover.enabled`、`math.copyEnabled`、`background`、`bodyBackground`、`colorTheme` 和 `decorations`。减少动态效果的系统设置会停止装饰动画。

从 [GitHub Releases](https://github.com/ucas-sia-ly/simplememory-markdown/releases) 下载并安装 `simplememory-markdown-0.18.1.vsix`，然后执行 **Developer: Reload Window**。已有编辑标签页可关闭后重开。中文指南也可通过 **SimpleMemory: 打开使用指南** 查看。

```bash
python3 scripts/package.py
python3 scripts/install.py
```

打包只依赖 Python 标准库。安装脚本成功验证新版后，仅清理 SimpleMemory 旧安装目录和旧 VSIX；保留博客园发布客户端、图片粘贴、语法检查和无关扩展。

开发检查：`python3 scripts/check.py`；加 `--full` 运行隔离 VS Code 与浏览器回归，需要桌面环境。可用 `--node`、`--playwright`、`--code` 指定测试工具；插件运行不需要这些测试依赖。

## 来源和范围

- [SimpleMemory 安装说明](https://bndong.github.io/Cnblogs-Theme-SimpleMemory/v2.1/dist/guide/install.html)、[参考文章](https://www.cnblogs.com/ucas-sia-ly/p/19581905)、[SimpleMemory 源码](https://github.com/BNDong/Cnblogs-Theme-SimpleMemory/tree/v2.1.7)。
- [VS Code Markdown 扩展接口](https://code.visualstudio.com/api/extension-guides/markdown-extension)、[自定义编辑器接口](https://code.visualstudio.com/api/extension-guides/custom-editors)。
- [Mermaid 官方接口](https://mermaid.js.org/config/usage.html)，随包 MIT 许可见 THIRD_PARTY_NOTICES.md。

彩云和插件图标为本项目原创生成，本地加载。保留原生图片路径、锚点、高亮和公式；不加载博客评论或统计脚本。Markdown 自身引用的远程图片和链接仍使用原有规则。用户的 markdown.styles 可能覆盖样式。完整版本记录见 CHANGELOG.md，历史设计记录见 DESIGN.md。

开发目录、回归检查和贡献说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。GitHub Actions 会检查源码并生成 VSIX 构建产物。
