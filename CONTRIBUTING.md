# 开发与贡献

运行插件不需要 npm 依赖。推荐 VS Code 1.85+、Node.js 22+、Python 3。

## 目录

- 根目录 JS：VS Code 扩展、文档编辑、浏览器服务、公式和 Mermaid 适配。
- `media/`：界面、原创素材，以及随包分发的离线 Mermaid 库。
- `docs/`：中文指南、截图和图标记录。
- `examples/`：公开示例；`tests/`：隔离的回归检查。
- `scripts/package.py`：Python 标准库打包；`scripts/install.py`：安装、验证和仅清理本插件旧版。
- `images/`：开发者本机图片，仅跟踪占位文件，不提交用户图片。

## 检查

不需要浏览器的检查可以直接运行 `node tests/modes.cjs`、`node tests/image-store.cjs`、`node tests/source-text.cjs`、`node tests/workbench-state.cjs`、`node tests/browser-transport.cjs`。

完整检查需要 Playwright 和本机 Chrome；真实 VS Code 检查还需要桌面显示环境。请在独立测试工具目录安装 Playwright，再将模块路径传给 `python3 scripts/check.py --playwright /path/to/playwright --full`。可用 `--node` 指定 Node，`--code` 指定 VS Code Electron 可执行文件。浏览器用例主要在 Linux 上验证；环境路径仍可在相关测试文件中调整。测试使用临时文稿和隔离配置，避免在真实文稿上验证。

运行 `python3 scripts/package.py` 生成当前版本 VSIX。安装到开发配置时指定 `python3 scripts/install.py --user-data-dir /path/to/profile --extensions-dir /path/to/extensions`。请保留 read/edit 两种模式、原始 Markdown 与保存历史、输入冲突保护和离线渲染，不重新引入已移除的即时写作功能。

## 提交

先描述复现步骤和期望行为，再给出修改及相应检查。不要提交个人文稿、粘贴图片、访问凭证、缓存或 VSIX；发布安装包请使用 GitHub Release 或工作流产物。修改第三方代码时保留许可证及来源记录。
