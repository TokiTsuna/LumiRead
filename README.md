<div align="center">
  <img src="build/icon.png" width="76" height="76" alt="LumiRead 应用图标" />
  <h1>LumiRead</h1>
  <p><strong>Saga · 1.3.0</strong> · 离线桌面阅读器</p>
  <p>Markdown · EPUB 2 / 3 · TXT · HTML / MHTML</p>
  <p>
    <a href="#下载安装"><strong>下载安装</strong></a>
    &nbsp;·&nbsp;
    <a href="#mermaid-图表">Mermaid 图表</a>
    &nbsp;·&nbsp;
    <a href="#本地开发">本地开发</a>
  </p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/reader-amber.webp" />
    <img src="docs/readme/reader-paper.webp" alt="LumiRead 阅读工作区，左侧是章节大纲，正文展示 Markdown 提示块和表格" />
  </picture>
</div>

## 下载安装

在 [GitHub Releases](https://github.com/TokiTsuna/LumiRead/releases) 查看已发布的 Windows x64 版本。界面截图取自 1.3.0 Saga，下载版本以发布页为准。

| 文件                           | 用途                                 |
| ------------------------------ | ------------------------------------ |
| `LumiRead-Setup-<版本>.exe`    | 安装版，可选择安装位置并创建快捷方式 |
| `LumiRead-Portable-<版本>.exe` | 便携版，可直接运行                   |

发布附带 `SHA256SUMS.txt` 时，可用它核对下载文件的 SHA-256。打开 LumiRead 后，拖入本地文件即可开始阅读，也可以先打开内置的 Markdown 和 EPUB 示例。

## 阅读与排版

**五套阅读主题**融合瑞士排版的留白与 Material 3 Expressive 的色调分层。纸白日间、羊皮纸、暗夜深空、森林静谧和暮光琥珀覆盖不同阅读环境，也可以开启动态配色，让界面强调色跟随书封。

在连续滚动和双栏分页之间切换，分别调整字体、字号、行距、字距和版宽。长文可以启用防剧透目录、专注视线或禅模式，也可以从当前位置用系统语音朗读。

| 阅读内容         | 适用功能                                                                              |
| ---------------- | ------------------------------------------------------------------------------------- |
| **Markdown**     | Obsidian Callout 与 WikiLink、脚注预览、任务清单、代码高亮、KaTeX 公式及 Mermaid 图表 |
| **EPUB 2 / 3**   | 多级目录、跨章搜索和内链跳转。章节与图片按需读取                                      |
| **TXT**          | 智能合并断行、简繁转换与中文标点设置                                                  |
| **HTML / MHTML** | 打开保存到本地的网页与网页归档，使用大纲、搜索、标注与朗读                            |

## Mermaid 图表

![森林静谧主题的 Mermaid 灯箱。手绘流程图显示节点搜索框和当前命中的高亮环](docs/readme/mermaid-forest.webp)

- **读图与源码**　卡片自动识别图表类型，可切换到带语法高亮的源码。图表配色跟随阅读主题，可切换经典矢量与手绘风格。
- **定位与漫游**　双击图表进入灯箱，滚轮以光标为中心缩放。用 `Ctrl / ⌘ + F` 查找节点，用 `Enter` 或 `Shift + Enter` 跳到命中位置。放大后可通过小地图快速平移。
- **浏览同文档图表**　用左右方向键切换画廊中的上一张或下一张。滚动阅读中的大图默认折叠，可随时展开。语法报错卡片提供带行号的源码，并支持复制源码与报错。
- **离线导出**　支持复制源码和 PNG、下载 SVG 和默认 2× 的 PNG。

## 本地资料与笔记

从书架或 **Vault** 打开本地资料。Vault 中的 Markdown 可使用授权目录内的相对图片与文档链接。用全文搜索、大纲和阅读历史找回位置，用划线、高亮、批注和书签保存阅读线索。

读书笔记可导出为 Markdown，阅读内容可打印或导出 PDF。书架、阅读进度和批注保存在本地，支持备份与恢复。

## 常用快捷键

| 快捷键          | 操作                                |
| --------------- | ----------------------------------- |
| `Ctrl / ⌘ + K`  | 打开命令面板                        |
| `Ctrl / ⌘ + F`  | 搜索文档。在 Mermaid 灯箱内搜索节点 |
| `Ctrl / ⌘ + D`  | 添加书签                            |
| `Alt + ← / →`   | 后退或前进到阅读历史中的位置        |
| `M` / `T` / `Z` | 切换侧边栏、阅读主题或禅模式        |

## 本地开发

使用 Node.js 22 安装锁定的依赖并启动桌面端。

```bash
npm ci
npm run electron:dev
```

用 `npm run dev:web` 启动浏览器预览。构建当前源码的 Windows 安装版与便携版分别使用以下命令，产物位于 `release/`。

```bash
npm run electron:build:nsis
npm run electron:build:portable
```

提交前可运行 `npm run lint`、`npm run type-check` 和 `npm test`。生产构建与首屏体积检查使用 `npm run build` 和 `npm run check:first-screen`。详见 [GitHub Actions](https://github.com/TokiTsuna/LumiRead/actions/workflows/ci.yml)。

桌面端基于 Electron、React、TypeScript 与 Vite。Markdown、TXT 和 HTML / MHTML 由 `MarkdownViewer` 承载，EPUB 使用独立的 `EpubViewer`。两个 Viewer 共享搜索、高亮和内容净化管线，Electron 通过隔离的 preload 桥处理本地文件访问。

[项目上下文](CONTEXT.md) · [架构决策](docs/adr) · [任务追踪约定](docs/agents/issue-tracker.md)
