# LumiRead 缺失功能全景评估与演进规划

> **核验基线**：HEAD `c9116ac`（2026-11-15，并对照工作树中正在落地的 W1 P1 `electron/*` 与 `shared/ipcContract.ts` 加固变更），全文严格对照源码实证，确保零误报（Zero False Positives）。
> **领域术语**：遵循 [`CONTEXT.md`](../CONTEXT.md) 词汇表，并与 [`docs/adr/0002-domain-segmented-reader-architecture.md`](adr/0002-domain-segmented-reader-architecture.md)（ADR-0002 双 Viewer + 共享纯函数管线）及 [`docs/adr/0003-local-sources-and-lazy-epub-sessions.md`](adr/0003-local-sources-and-lazy-epub-sessions.md)（ADR-0003 本地大文件凭证 + 惰性 `EpubResourceSession`）保持完全一致。

---

## 1. 文档定位与现状基线

### 1.1 产品定位与不可违背的工程边界

LumiRead 的核心定位是 **轻量级、100% 离线优先、瑞士国际主义极简风格的 Markdown & EPUB 双引擎桌面阅读器**（Electron 43 + React 19 + TypeScript + Tailwind CSS + 本地 IndexedDB）。任何新增功能都必须遵守四条底线：

1. **安全与离线边界**：保持 Electron `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`；渲染进程 CSP 保持 `connect-src 'self'`；所有 HTML/CSS 经 `sanitizeFactory` / `sanitizeConfig` 净化（fail-closed）；所有磁盘路径访问必须经 OS 原生对话框 / HMAC 能力凭证授权。
2. **双 Viewer 架构（ADR-0002）**：保持 `MarkdownViewer` 与 `EpubViewer` 分离，跨格式能力下沉至 `services/` 与 `utils/` 共享纯函数管线；新增重型格式（如 PDF）时按需新增独立 Viewer 与懒加载引擎。
3. **存储一致性与向后兼容（ADR-0003）**：所有 IndexedDB 写入经 `SerializedWriteQueue` 串行化；v3 阶段新增元数据字段利用 `src/schemas/reader.ts` 既有 `.passthrough()` 无痛演进；涉及独立新 store/索引的能力明确标注对 IDB v4（ADR-0004b）的依赖。
4. **轻量首屏约束**：重型可选能力（PDF 引擎、词典解析、图谱插件等）必须动态 `import()`，不破坏 `scripts/assert-first-screen-budget.mjs` 首屏预算。

### 1.2 已有核心能力基线（排除项，避免误判为缺失）

以下能力经源码核验**已落地**，不计入缺失项（仅在存在局部缺陷或半成品缺口时明确标为「半成品 / 存在缺陷」）：

| 能力领域                    | 已有实现与源码位置                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Markdown 富语法**         | YAML Frontmatter（`yaml`）、Obsidian / GitHub Alerts Callout（`src/services/markdown/callouts.ts`）、KaTeX 数学公式（`math.ts`）、Mermaid 图表与弹窗缩放/平移（`mermaidService.ts` / `MermaidModal.tsx`）、WikiLinks `[[doc#heading\|alias]]`（`wikilinks.ts`）、参考式脚注（`footnotes.ts`）、任务清单与标题折叠（`useMarkdownFolding.ts` / `useMarkdownTaskList.ts`） |
| **TXT 增强解析**            | 智能段落合并（`txtHeuristicUnwrap`）与直角引号转换（`cjkCornerQuotes`，`src/services/textParser.ts`），复用 `MarkdownViewer` 渲染                                                                                                                                                                                                                                       |
| **EPUB 2/3 核心与按需会话** | OPF/NCX/NAV 目录、作用域章节 CSS、真实字节流式解压预算（64 MiB/条目、1 GiB 累计）、惰性 `EpubResourceSession` 与 >10 MiB 本地来源凭证（`src/services/epubParser.ts` / `epubSession.ts` / `bookSource.ts`）                                                                                                                                                              |
| **稳定正文与基础标注**      | 双 Viewer 稳定 `baseHtml` + 原地 DOM `TextDecorationLayer`（`src/utils/domHighlights.ts`）；5 色 `Highlight` + 批注创建与删除、颜色筛选、单书 Markdown 笔记导出（`src/utils/exporter.ts`）；基础 `Bookmark`；基础 `SearchMatch` 全文检索                                                                                                                                |
| **视觉、排版与基础 TTS**    | 5 套阅读主题（Paper / Sepia / Dark / Forest / Amber）、字号/行距/字距/段距/版宽/对齐/双栏分页滑块、底部被动章节刻度条（`src/utils/chapterTicks.ts`）、Web Speech `TTS` 分句朗读与整书分片准备（`src/services/tts.ts` / `ttsText.ts`）                                                                                                                                   |
| **Electron 安全基础**       | 沙箱与上下文隔离、主窗口 sender 校验、文件扩展名与大小上限（500 MB EPUB / 50 MB 文本）、`shared/textEncoding.ts` 跨进程编码识别（工作树中已同步推进 W1 P1 `shared/ipcContract.ts`、`safeStorage` 与 `app:rendererReady` 加固）                                                                                                                                          |

### 1.3 分级与量级标准

- **优先级**：**P0**（高频核心阅读断层 / 数据安全硬伤 / 已有入口实为坏链或 Bug）｜**P1**（高 ROI 体验跃升与专业阅读刚需）｜**P2**（进阶工作流、多格式与桌面生态扩展）｜**P3**（小众/锦上添花的极客探索项）
- **实现状态**：`完全缺失`（代码中无相关实现）｜`半成品 / 存在缺陷`（有局部数据字段、样式或入口，但链路未闭环或存在已知回归）
- **研发量级**：`S`（1–3 人日）｜`M`（4–10 人日）｜`L`（10+ 人日）
- **架构波次承接（W1–W5）**：对应架构优化总纲中的 **W1（P1–P3 热修与基础稳定）**、**W2（P4 首屏包体与异步解析契约）**、**W3（P5–P6 响应式 Store 与统一 DOM/导航契约）**、**W4（P7 Worker 引擎与虚拟化）**、**W5（P8 `lumiread-asset://` 协议与磁盘会话 / P9 E2E 与可选 IDB v4）**。

---

## 2. 全景优先级总览表（P0 / P1 / P2 / P3）

| 编号     | 功能名称                                                                          | 所属板块 | 实现状态                    | 优先级           | 量级      | 承接架构波次                           |
| -------- | --------------------------------------------------------------------------------- | -------- | --------------------------- | ---------------- | --------- | -------------------------------------- |
| **F-09** | 正文 `Highlight` 点击浮层预览、原地编辑与换色                                     | 批注生态 | 半成品 / 存在缺陷           | **P0**           | M         | W1 (P2) + W3 (P6)                      |
| **F-16** | 修复惰性 EPUB 剩余时长归零缺陷 + 阅读时长/热力图统计                              | 书架统计 | 半成品 / 存在缺陷           | **P0**           | M         | W1 (P2) + W3 (P5) + W5 (P9)            |
| **F-20** | 本地 Markdown 相对图片与 `.md` 跨文件相对跳转                                     | 格式规格 | 半成品 / 存在缺陷           | **P0**           | M         | W5 (P8 `lumiread-asset://`, ADR-0004a) |
| **F-15** | 全库便携备份/恢复 + 基于 `fileFingerprint` 的本地文件夹/WebDAV 同步               | 书架统计 | 完全缺失                    | **P0**           | M         | W1 (P2) + W5 (P9 IDB v4, ADR-0004b)    |
| **F-26** | 搜索升级（正则/大小写/全词/`N/M` 步进器/历史）+ 全库跨书搜索                      | 检索朗读 | 半成品 / 存在缺陷           | **P0**           | M         | W3 (P6) + W4 (P7) + W5 (P9)            |
| **F-01** | 专注 / 禅模式（Focus / Zen Mode，顶底栏与侧栏自动隐藏）                           | 阅读交互 | 完全缺失                    | **P0**           | S         | W1 (P3) + W3 (P5)                      |
| **F-02** | 前进 / 后退阅读位置历史栈（Back / Forward History）                               | 阅读交互 | 完全缺失                    | **P0**           | S–M       | W3 (P6 `NavigationCoordinator`)        |
| **F-03** | 通用图片与媒体灯箱（缩放 / 平移 / 旋转，覆盖 MD & EPUB）                          | 阅读交互 | 半成品（仅 Mermaid）        | **P0**           | S–M       | W1 (P3 `<ModalShell>`) + W5 (P8)       |
| **F-17** | 书架搜索、格式/阅读状态筛选与多维度排序                                           | 书架统计 | 完全缺失                    | **P0**           | S–M       | W4 (P7 侧栏虚拟化)                     |
| **F-21** | EPUB3 规格补齐：原生 MathML Core、按需 `@font-face`、固定版式与 RTL               | 格式规格 | 完全缺失                    | **P0** / P2      | M         | W4 (P7 `{{SCOPE}}` CSS 缓存) + W5 (P8) |
| **F-31** | 本地文件夹 / Obsidian Vault 目录树侧栏与文件热变更监听                            | 桌面原生 | 完全缺失                    | **P0–P1**        | M–L       | W1 (P1) + W4 (P7) + W5 (P8)            |
| **F-04** | Markdown & EPUB3 脚注浮层预览（Footnote Popover）                                 | 阅读交互 | 半成品（仅硬跳转）          | **P1**           | M         | W1 (P3) + W3 (P6)                      |
| **F-05** | 交互式底部进度条拖拽、章节刻度预览与 `Ctrl+G` 快速跳页                            | 阅读交互 | 半成品（仅被动刻度）        | **P1**           | S–M       | W1 (P3) + W3 (P6)                      |
| **F-06** | 单栏/双栏分页切换、页边距与 CJK 首行缩进 / 竖排排版                               | 阅读交互 | 半成品                      | **P1** / P2      | S / L     | W1 (P3) + W3 (P6)                      |
| **F-07** | 本地系统字体选择器、自定义排版预设与安全作用域自定义 CSS                          | 阅读交互 | 完全缺失                    | **P1** / P2 / P3 | M / S / M | W1 (P3) + W3 (P5)                      |
| **F-10** | 高亮全文检索、颜色语义标签与 `#tag` 归类                                          | 批注生态 | 半成品（仅按颜色）          | **P1**           | S–M       | W3 (P5) + W4 (P7)                      |
| **F-11** | `Bookmark` 重命名、批注与顶栏当前位置已收藏态指示                                 | 批注生态 | 半成品                      | **P1**           | S         | W3 (P5 `AnnotationsStore`)             |
| **F-12** | 多模板知识导出（Obsidian/Logseq/Anki/Readwise/JSON）与多书批量导出                | 批注生态 | 半成品（单模板单书）        | **P1**           | S–M       | W1 (P2) + W3 (P5)                      |
| **F-18** | 全屏封面书架主页（网格/列表视图）、封面持久化与元数据编辑                         | 书架统计 | 半成品（`coverUrl` 未渲染） | **P1**           | M–L       | W1 (P2/P3) + W4 (P7)                   |
| **F-19** | 书架分组/标签体系与批量管理（多选删改、置顶、手动排序）                           | 书架统计 | 完全缺失                    | **P1** / P2      | M         | W1 (P2 `saveBookMeta`)                 |
| **F-22** | Markdown 扩展：修复 `![[embed]]` 嵌入、交互式表格与代码行号/Diff                  | 格式规格 | 半成品 / 存在缺陷           | **P1**           | M         | W2 (P4) + W4 (P7) + W5 (P8)            |
| **F-23** | HTML / MHTML / SingleFile 网页归档格式支持（`BookFormat: 'html'`）                | 格式规格 | 完全缺失                    | **P1**           | S–M       | W2 (P4) + W4 (P7 Worker)               |
| **F-24** | 懒加载 PDF 阅读引擎（`PdfViewer` + `pdfjs-dist` Worker）                          | 格式规格 | 完全缺失                    | **P1**           | L         | W2 (P4) + W3 (P6) + W5 (P8)            |
| **F-27** | `TTS` 实用化：定时睡眠、词级高亮、自定义发音/跳过规则、Media Session              | 检索朗读 | 半成品                      | **P1**           | M         | W3 (P5/P6)                             |
| **F-28** | 离线词典划词查词（StarDict / ECDICT / MDX）与生词本导出                           | 检索朗读 | 完全缺失                    | **P1**           | M–L       | W3 (P6) + W4 (P7 Worker)               |
| **F-32** | 真正便携版数据目录（`PORTABLE_EXECUTABLE_DIR`）+ 资源管理器/外部编辑              | 桌面原生 | 半成品（打包未改路径）      | **P1**           | S         | W1 (P1 `safeStorage`) + W5 (P8)        |
| **F-33** | 原生打印与干净排版 PDF 导出（`webContents.printToPDF` + `@media print`）          | 桌面原生 | 半成品（仅导笔记）          | **P1**           | S–M       | W1 (P1/P3) + W4 (P7 print 防护)        |
| **F-34** | 命令面板（`Ctrl+K`）、窗口置顶与可自定义快捷键                                    | 桌面原生 | 完全缺失                    | **P1** / P2      | M / S / M | W1 (P1/P3) + W3 (P5/P6) + W4 (P7)      |
| **F-35** | 多标签页阅读、分屏对比（双语/参考）与多窗口工作区                                 | 桌面原生 | 完全缺失                    | **P1** / P2      | M–L / L   | W3 (P5/P6) + W5 (P8)                   |
| **F-36** | 崩溃安全模式恢复与脱敏诊断包、系统最近文件、`lumiread://`、ARM64/Linux 与离线更新 | 桌面原生 | 半成品 / 缺失               | **P1** / P2 / P3 | S–M       | W1 (P1) + W2 (P4) + W5 (P8/P9)         |
| **F-08** | 阅读专注标尺、自动滚屏与可选仿生阅读强调（Bionic）                                | 阅读交互 | 完全缺失                    | **P2** / P3      | S / M     | W3 (P6 `ReaderViewportHandle`)         |
| **F-13** | 宽屏编辑级边栏批注轨（Tufte Margin Notes Rail）                                   | 批注生态 | 完全缺失                    | **P2**           | M–L       | W3 (P6 `lumi-layout-change`) + F-09    |
| **F-25** | CBZ 漫画归档（`ComicViewer`）与可扩展图谱 / FB2 / MOBI / SMIL                     | 格式规格 | 完全缺失                    | **P2** / P3      | M / L     | W4 (P7) + W5 (P8)                      |
| **F-29** | 本地神经语音适配器（Piper / Kokoro 桥接与可选主进程 Edge-TTS）                    | 检索朗读 | 完全缺失                    | **P2**           | L         | W3 (P5) + W5 (P8 主进程 IPC)           |
| **F-30** | 可选本地（Ollama / LM Studio）与 BYOK AI 划词解释接缝                             | 检索朗读 | 完全缺失                    | **P2**           | M         | W1 (P1 `safeStorage`) + W3 (P6)        |
| **F-14** | 本地高亮闪卡回顾模式（Flashcard Review）                                          | 批注生态 | 完全缺失                    | **P3**           | M         | W1 (P3 `<ModalShell>`) + W3 (P5)       |

---

## 3. 分主题深度功能规划

### 3.1 一、核心阅读体验与导航交互

#### F-01 专注 / 禅模式（Focus / Zen Mode）

- **缺失现状与源码佐证** `[完全缺失]`：`UIContext.tsx:337-357` 与 `Header.tsx:232-246` 仅实现 OS/浏览器全屏（`F11`），进入全屏后 `Header`（`h-12`）、`BottomBar`（`h-7`）与 `Sidebar` 仍永久常驻（`src/App.tsx:227-278`），缺少无干扰纯正文阅读态。
- **目标体验与安全/离线设计**：通过快捷键 `Z` 或顶栏按钮切换（支持可选「全屏时自动进入禅模式」）。进入后平滑收起 `Sidebar`、淡出隐藏 `Header`/`BottomBar`（`pointer-events-none`），正文视口扩展至 100%，顶部或底部仅保留 2px 瑞士极细进度线；鼠标悬停屏幕上下 24px 边缘或按 `Esc`/`Z` 柔和浮现控件。
- **优先级 / 量级 / 波次契合**：**P0｜S**；依赖 **W1 (P3)** 稳定 `EpubViewer` 单树与零回流侧栏、**W3 (P5)** `UIStore` 独立 `isZenMode` 切片（切换不触发正文重渲染）。

#### F-02 前进 / 后退阅读位置历史栈（Back / Forward History）

- **缺失现状与源码佐证** `[完全缺失]`：通过大纲（`useTocNavigation.ts:82-120`）、WikiLink（`useMarkdownContentEvents.ts:196-252`）、EPUB 内链（`useEpubNavigation.ts:137-213`）、脚注（`useMarkdownContentEvents.ts:258-288`）、`Highlight`（`useHighlights.ts:224-257`）、`Bookmark`（`useBookmarks.ts:220-288`）或 `SearchMatch`（`useDocumentSearch.ts:138-161`）跳转后，原阅读位置立即被覆盖，无法一键返回。
- **目标体验与安全/离线设计**：维护有界会话历史栈（上限 50 条：`{ bookId, chapterIndex, ratio, anchorId, label }`）。凡发生跨视口（距离 > 1 屏）或跨章节/跨书跳转前自动压入检查点。在 `Header` 提供极细 `← / →` 按钮，绑定 `Alt+←` / `Alt+→` 及鼠标侧键（按钮 3/4），返回时轻提示「已返回上一阅读位置」。
- **优先级 / 量级 / 波次契合**：**P0｜S–M**；天然挂载于 **W3 (P6)** `NavigationCoordinator` + `ReaderViewportHandle`（派发任意 `NavigationIntent` 前调用 `getProgressSnapshot()` 记录快照，零额外 DOM 耦合）。

#### F-03 通用图片与媒体灯箱（Zoom / Pan / Rotate）

- **缺失现状与源码佐证** `[半成品 — 仅支持 Mermaid]`：`MermaidModal.tsx:16-265` 仅对 `.lumi-mermaid-container` 提供滚轮缩放、拖拽平移与源码复制；Markdown（`MarkdownViewerContent.tsx`）和 EPUB（`EpubViewer.tsx`）正文中的普通 `<img>` 与内联 `<svg>` 插图无法点击放大。在分页模式下 `src/index.css:196-204` 将图片限高至 `calc(100vh - 14rem)`，高清图表与漫画插图难以辨认细节。
- **目标体验与安全/离线设计**：将 `MermaidModal` 的画布抽象为通用 `<MediaLightboxModal>`，支持 `<img>`（含 EPUB `blob:` 图、本地 `lumiread-asset://` 图）、内联 `<svg>` 及 Mermaid。单击/双击正文图片打开瑞士细框灯箱，展示 `alt` 图注、滚轮缩放、拖拽平移、1:1 / 适应屏幕、90° 旋转与复制图片；显式忽略 `data-lumi-blocked-remote` 远程占位图，维持离线安全。
- **优先级 / 量级 / 波次契合**：**P0｜S–M**；基于 **W1 (P3)** `<ModalShell>`（Portal + `usePresence` + LIFO Escape）构建，并与 **W5 (P8)** 本地 Markdown 图片协议互补。

#### F-04 Markdown & EPUB3 脚注浮层预览（Footnote Popover）

- **缺失现状与源码佐证** `[半成品 — 仅硬跳转]`：Markdown 脚注（`src/services/markdown/footnotes.ts:65,91`、`useMarkdownContentEvents.ts:258-288`）仅强制跳转至文末 `#fn-*`（且未调用 `revealFoldScope`），打断阅读流并破坏双栏分页上下文；EPUB 侧 `EPUB_DOMPURIFY_CONFIG.ADD_ATTR`（`src/utils/sanitizeConfig.ts:586-597`）剥离了 `epub:type`/`role`，`useEpubNavigation.ts:137-212` 将 `noteref` 当普通锚点硬跳。
- **目标体验与安全/离线设计**：解析期将 EPUB `epub:type="noteref"` 归一为 `data-epub-type="noteref"`；点击 Markdown `.footnote-ref` 或 EPUB `noteref` / `#fn*` 链接时，复用 `computeMenuPosition` 视口边界夹取逻辑弹出锚定浮层卡片，渲染已净化的脚注正文（不移动主视口滚动位置），底部提供次级动作「跳转至脚注区 →」；按 `Esc` 或点击外部关闭。
- **优先级 / 量级 / 波次契合**：**P1｜M**；复用 **W1 (P3)** 浮层定位/退出规范与 **W3 (P6)** 统一 `linkNavigation.ts` 拦截层。

#### F-05 交互式底部进度条拖拽、章节刻度预览与快速跳转（`Ctrl+G`）

- **缺失现状与源码佐证** `[半成品 — 仅被动展示]`：`BottomBar.tsx:98-120` 渲染的进度条与 `chapterTicks.ts:18-46` 章节刻度仅是被动 SVG `<rect>` + 静态 `<title>`，无法点击或拖拽定位；`useHotkeys.ts:42-146` 缺少按百分比/页码/章节直达快捷键。
- **目标体验与安全/离线设计**：将 `BottomBar` 进度条升级为支持键盘与鼠标的 `role="slider"` 拖拽条：悬停时实时显示目标章节名与百分比浮标，点击/松手后立即跳转（自动入栈 F-02 历史以便一键撤回）。点击底栏「章节 X / Y」或按 `Ctrl+G` 弹出紧凑定位框，支持输入百分比、分页页码或章节序号直达。
- **优先级 / 量级 / 波次契合**：**P1｜S–M**；依赖 **W1 (P3)** 预计算 `chapterPrefixSums` 与 **W3 (P6)** `ReaderViewportHandle.scrollToRatio` + `NavigationCoordinator`。

#### F-06 单栏/双栏分页切换、页边距与 CJK 排版细节（首行缩进 / 竖排）

- **缺失现状与源码佐证** `[半成品]`：
  - `MarkdownViewerContent.tsx:76` 与 `EpubViewer.tsx:220` 在分页模式硬编码 `columns-1 md:columns-2 gap-8 md:gap-12`，宽屏下无法选择单栏分页，且 `ReaderSettings`（`src/types/reader.ts:153-170`）缺少分页页边距与栏间距配置。
  - CJK 已有 TXT 换行合并与直角引号（`SettingsTypographyTab.tsx:13-26`），但缺少通用**段首缩进两格（`text-indent: 2em`）**与古典/日文书籍常用的 **CJK 竖排模式（`writing-mode: vertical-rl`）**。
- **目标体验与安全/离线设计**：
  - **分页与缩进（P1 / S）**：分页模式下开放「单栏 / 双栏 / 宽屏自动双栏」、页边距（紧凑/标准/宽阔）与栏间距，通过 `.reader-surface` CSS 变量驱动；增加 `paragraphIndent` 开关，作用于 `.reader-content p`（排除标题后首段、引用、代码块与表格）。
  - **CJK 竖排（P2 / L）**：在 `ReaderSettings` 增加 `writingMode: 'horizontal-tb' | 'vertical-rl'`，适配从右向左（RTL）翻页方向键、选区菜单坐标及进度计算。
- **优先级 / 量级 / 波次契合**：分页/缩进 **P1｜S**（借力 **W1 P3** 单树 `EpubViewer` 与 `<PageNavigationBar>`）；竖排 **P2｜L**（需先完成 **W3 P6** 通用轴向 `useReaderScrollSync` 与 `usePageNavigation`）。

#### F-07 本地系统字体选择器、自定义排版预设与安全作用域自定义 CSS

- **缺失现状与源码佐证** `[完全缺失]`：`SettingsTypographyTab.tsx:33-73,80-151` 硬编码 4 套字体族与 5 套预设，不支持选用本机已安装字体（如霞鹜文楷、方正书宋、思源黑体）、不支持保存个人排版预设，也无自定义样式入口。
- **目标体验与安全/离线设计**：
  - **系统字体选择器（P1 / M）**：通过 Electron 渲染进程自带的 Chromium `window.queryLocalFonts()`（零 Node API 暴露）枚举本地字体并支持搜索/预览，降级支持手填字体栈，存入 `ReaderSettings.customFontFamily`。
  - **用户排版预设（P2 / S）**：支持一键「保存当前排版为预设」、重命名与删除（持久化至 `ReaderSettings.customPresets`）。
  - **作用域自定义 CSS（P3 / M）**：在设置 → 外观提供等宽 CSS 输入框，经现有 `sanitizeAndScopeEpubCss(css, '.reader-content')`（`src/utils/sanitizeConfig.ts:484`）严格白名单净化与作用域隔离，禁止远程 `url()` 与覆盖应用 UI 外壳。
- **优先级 / 量级 / 波次契合**：系统字体 **P1｜M**、自定义预设 **P2｜S**、自定义 CSS **P3｜M**；复用 **W1 (P3)** CSS 变量层与 **W3 (P5)** `z.infer` `ReaderSettings` Schema。

#### F-08 阅读专注标尺、自动滚屏与可选仿生阅读强调

- **缺失现状与源码佐证** `[完全缺失]`：`src/components/**` 与 `ReaderSettings` 中均无视线引导遮罩、自动滚屏或仿生强调功能。
- **目标体验与安全/离线设计**：
  - **阅读专注标尺（P2 / S）**：在阅读容器内叠加 `pointer-events-none` 半透明视窗光带（1–5 行可调），跟随指针或方向键移动，快捷键 `R` 开关。
  - **平滑自动滚屏（P2 / S）**：滚动模式下按可调像素速度 `requestAnimationFrame` 平滑推进，浮动极简控制胶囊（调速/`Space` 暂停），遇用户滚轮或划词自动暂停（遵守 `readerScroll.ts` 用户中断不变量）。
  - **仿生阅读强调（P3 / M）**：仅面向拉丁语系词首加粗，且必须基于 CSS Custom Highlight API（`CSS.highlights`）零 DOM 侵入实现，防止污染 `TextDecorationLayer` 文本节点偏移。
- **优先级 / 量级 / 波次契合**：标尺/滚屏 **P2｜S**，仿生 **P3｜M**；基于 **W3 (P6)** `ReaderViewportHandle` 与稳定 `TextDecorationLayer`。

---

### 3.2 二、批注、知识沉淀与导出生态

#### F-09 正文 `Highlight` 点击浮层预览、原地编辑与换色（修复断层交互）

- **缺失现状与源码佐证** `[半成品 / 存在缺陷]`：`src/utils/domHighlights.ts:120-122` 给每个正文 `<mark data-highlight-id>` 渲染了 `cursor-pointer` 样式和原生 `title`，但全局 grep `src/hooks/**` 与 `src/components/**` 证实**没有任何点击事件处理器响应 `mark[data-highlight-id]`**。同时 `useHighlights.ts:23-280` 与 `HighlightsTab.tsx:57-94` **缺少 `handleUpdateHighlight`**——修改批注或换色只能删掉重划，或重新精确选中原文本触发 `planHighlightUpdate`（`src/utils/highlightUpdates.ts:27-75`）。
- **目标体验与安全/离线设计**：
  - 在 `useHighlights`（及 W3 `annotationsController`）新增 `handleUpdateHighlight(id, { color?, note?, tags? })`，经 `SerializedWriteQueue` 原子写回 IndexedDB。
  - 在两个 Viewer 共享事件委托中监听 `mark[data-highlight-id]` 点击：弹出锚定 **Highlight 检视浮层**（复用 `TextSelectionMenu` 视口夹取），直接展示摘录与批注、5 色圆点一键换色、原地编辑批注、复制摘录与删除（支持撤销 Toast）。
  - `HighlightsTab.tsx` 每条卡片同步补充「编辑」与快捷换色点。
- **优先级 / 量级 / 波次契合**：**P0｜M**；直接承接 **W1 (P2)** `SessionGuard`/`libraryWriteQueue` 与 **W3 (P6)** 增量单高亮换色（无需全篇重跑 Aho-Corasick）。

#### F-10 高亮全文检索、颜色语义标签与 `#tag` 归类

- **缺失现状与源码佐证** `[半成品 — 仅颜色筛选]`：`HighlightsTab.tsx:28-40` 仅支持 5 个固定颜色名称下拉筛选（`荧光黄`/`清新绿` 等），无关键词搜索、无时间/正文顺序排序切换、`Highlight` 类型（`src/types/reader.ts:120-131`）无 `tags` 字段，颜色也无法自定义语义含义。
- **目标体验与安全/离线设计**：在 `HighlightsTab` 顶部新增紧凑搜索框（匹配摘录、批注、`#tag` 与章节名）及排序切换（正文位置 / 创建时间）；允许在 `ReaderSettings.highlightColorLabels` 自定义颜色含义（如黄=「金句」、蓝=「概念」、粉=「存疑」）；批注编辑框支持轻量 `#tag` 芯片并在导出中保留。
- **优先级 / 量级 / 波次契合**：**P1｜S–M**；结合 **W3 (P5)** `highlightSchema` 扩展与 **W4 (P7)** 侧栏 `useVirtualList` + `useDeferredValue`。

#### F-11 `Bookmark` 重命名、批注与顶栏已收藏态指示

- **缺失现状与源码佐证** `[半成品]`：`useBookmarks.ts:154` 固定生成 `chapterTitle || "书签 - N%"` 标题，`BookmarksTab.tsx:26-54` 仅支持跳转与删除（无重命名/备注）；`Header.tsx:142-154` 始终显示静态 `BookmarkPlus` 图标，不反映当前位置是否已加书签，重复点击仅弹出 Toast「当前位置已有书签」（`useBookmarks.ts:145`）。
- **目标体验与安全/离线设计**：`Bookmark` 扩展可选 `note?: string` 并新增 `handleUpdateBookmark(id, { title?, note? })`；`Header` 订阅轻量派生状态 `activeBookmarkId`，当前位置已有书签时切换为瑞士红实心书签图标，点击可直接打开紧凑编辑/移除浮层；`BookmarksTab` 支持行内重命名与单行备注。
- **优先级 / 量级 / 波次契合**：**P1｜S**；依赖 **W3 (P5)** `AnnotationsStore` 细粒度选择器（`Header` 不因其他批注变更重渲染）。

#### F-12 多模板知识导出（Obsidian / Logseq / Anki / Readwise / JSON）与多书批量导出

- **缺失现状与源码佐证** `[半成品 — 单书单模板]`：`src/utils/exporter.ts:56-131` 仅硬编码一种单书 Markdown 模板并通过 `<a download>` 下载；`HighlightsTab.tsx:42-52` 只有一个固定「导出」按钮，不支持格式切换、一键复制到剪贴板或跨书批量导出。
- **目标体验与安全/离线设计**：在 `src/utils/exporter.ts` 重构为纯函数 `ExportFormatter` 注册表，内置 `markdown-default`、`obsidian-callout`（含 YAML frontmatter + `> [!quote]` + 颜色语义标签）、`logseq-outliner`、`readwise-csv`、`anki-tsv`（正面摘录/完形、背面批注与出处）、`json-structured`、`standalone-html`，并可选支持轻量自定义模板。支持：① 当前书按颜色/标签筛选导出；② 一键复制到剪贴板；③ 书架全库笔记合并导出（Electron 下调用原生 `dialog.showSaveDialog`）。
- **优先级 / 量级 / 波次契合**：**P1｜S–M**；完全符合 **ADR-0002** 纯函数共享管线，配合 **W1 (P2)** 存储查询与 **W3 (P5)** 稳定 `AnnotationsActions`。

#### F-13 宽屏编辑级边栏批注轨（Tufte Margin Notes Rail）

- **缺失现状与源码佐证** `[完全缺失]`：正文批注目前只能切换至左侧 `Sidebar` 的笔记页签（`HighlightsTab.tsx:77-81`）或悬停极小原生 `title` 气泡（`domHighlights.ts:122`）查看，宽屏两侧大量留白未利用。
- **目标体验与安全/离线设计**：滚动模式下当视口宽度 ≥ `maxWidth + 320px` 时（提供可选开关「边栏批注」），在正文右侧渲染瑞士极简边栏批注轨，按 `mark[data-highlight-id]` 纵向对齐并做防重叠堆叠，附细线连接正文高亮，支持点击直接原地编辑（复用 F-09）；窄屏或分页模式自动收拢回点击浮层。
- **优先级 / 量级 / 波次契合**：**P2｜M–L**；依赖 **W3 (P6)** `lumi-layout-change` 事件（仅在布局变化而非滚动热路径重算纵向锚点）与 **F-09** 原地编辑器。

#### F-14 本地高亮闪卡回顾模式（Flashcard Review）

- **缺失现状与源码佐证** `[完全缺失]`：`Highlight` 与批注仅作为静态列表沉淀，缺乏主动回顾与记忆巩固入口。
- **目标体验与安全/离线设计**：从 `HighlightsTab` 启动轻量 `<ModalShell>`「复习卡片」（支持单书或全库、按颜色/标签筛选）：展示摘录原文 → 按 `Space` 翻开批注与出处 → `←/→` 切换下一张或一键回跳原书上下文。零外部依赖、纯离线、不用时不占任何首屏资源。
- **优先级 / 量级 / 波次契合**：**P3｜M**；直接复用 **W1 (P3)** `<ModalShell>` 与 **W3 (P5)** `AnnotationsStore`。

---

### 3.3 三、书架管理、阅读统计与数据安全

#### F-15 全库便携备份 / 恢复与本地文件夹 / WebDAV 无后端同步

- **缺失现状与源码佐证** `[完全缺失]`：`src/services/storage.ts:280-608` 无任何全库导出、备份、恢复或同步能力；`BookMetadata`、`Highlight`、`Bookmark` 与 `ReaderSettings`（`src/schemas/reader.ts:6-83`）缺少 `updatedAt`/`deletedAt`/`rev` 同步元数据。重装系统、清空缓存或更换设备将导致全部阅读进度、高亮批注与书签永久丢失。
- **目标体验与安全/离线设计**：
  - **阶段一 — 全库便携备份与恢复（v3 兼容，S–M）**：新增 `StorageService.exportLibraryBackup({ includeSmallPayloads? })`，导出带 `schemaVersion` 的 JSON（或懒加载 `JSZip` 打包），包含可迁移 `bookMeta`（保留 `contentFingerprint`，剥离机器专属 `sourceToken`）、`highlights`、`bookmarks`、`settings` 及阅读统计。`importLibraryBackup(file, 'merge' | 'replace')` 经 `src/schemas/reader.ts` Zod 逐条校验后通过 `SerializedWriteQueue` 原子合入，按 `contentFingerprint` 自动匹配书籍，跨设备自动继承批注与进度。
  - **阶段二 — 无后端本地文件夹同步 & 可选 WebDAV（依赖 IDB v4，M）**：支持指定用户本地同步目录（如 iCloud / OneDrive / Dropbox / Syncthing 文件夹），按书籍写入紧凑状态文件 `<syncDir>/books/<contentFingerprint>.json` 与 `settings.json`，借助 `SyncMeta`（`updatedAt`/`deletedAt`，进度 LWW + 高亮/书签集合并集）实现**零云端后端**跨端同步；可选 WebDAV 同步适配器放在 Electron 主进程（凭证经 `safeStorage` 加密，渲染进程始终保持 `connect-src 'self'`）。
- **优先级 / 量级 / 波次契合**：**P0｜M**；阶段一可在 **W1 (P2)** 后零 Schema 升级立即交付；阶段二是 **W5 (P9 IDB v4 / ADR-0004b)**（`SyncMeta` + `by-contentFingerprint` 索引）的最强业务落脚点。

#### F-16 修复惰性 EPUB 剩余时长归零缺陷 + 阅读时长与热力图统计

- **缺失现状与源码佐证** `[半成品 / 存在线上回归]`：
  - **现存 Bug**：`src/components/BottomBar.tsx:13-23,50,67-74` 通过遍历 `epubParseResult.chapters` 调用 `getEpubChapterPlainText` 计算 `epubReadingTimeMinutes`。但 ADR-0003 惰性会话下未读章节的 `htmlContent` 为空串（`epubParser.ts:1319`），导致新打开的 EPUB 底栏持续错误显示 **`剩余约 0 分钟`**，且 `wordCount` 为 `undefined`！
  - **硬编码语速与缺失统计**：阅读语速在 `markdownParser.ts:323`、`textParser.ts:165`、`BottomBar.tsx:16,70` 均硬编码 `300` 字/分；`BookMetadata` 无 `totalReadingSeconds`、`finishedAt` 或每日阅读时长日志，无本章剩余时长显示。
- **目标体验与安全/离线设计**：
  - **立即修复 + 可配语速（P0 / S）**：未解压 EPUB 章节基于 `chapter.estimatedBytes` 按标定 XHTML 纯文本占比（约 0.35× 未压缩字节）估算字数，并在章节解压或检索后渐进修正写入 `bookMeta`；`ReaderSettings` 新增 `readingSpeedCpm`（150–800 字/分，默认 300）；底栏中间统计区支持点击切换「本章剩余 X 分钟 / 全书剩余 Y 分钟」。
  - **阅读洞察与热力图（P1 / M）**：引入轻量防挂机计时器（60 秒无滚动/翻页/TTS 或页面隐藏即暂停），按 `{ date: 'YYYY-MM-DD', bookId, activeSeconds, progressDelta }` 写入本地统计表；在书架或弹窗提供瑞士极简阅读洞察面板（连续阅读天数、12 周热力图、完读统计与单书累计时长）。
- **优先级 / 量级 / 波次契合**：Bug 修复与可配语速 **P0｜S**（紧跟 **W1 P2** 立即落地）；统计热力图 **P1｜M**（配合 **W3 P5** 与 **W5 P9** IDB v4 统计 store）。

#### F-17 书架搜索、格式 / 阅读状态筛选与多维度排序

- **缺失现状与源码佐证** `[完全缺失]`：`src/components/sidebar/LibraryTab.tsx:13-71` 仅按 `lastReadAt` 降序平铺全部书籍（`storage.ts:370`），无书名/作者检索、无 `BookFormat`（`MD`/`EPUB`/`TXT`）筛选、无阅读状态（未读/在读/已读）过滤，也无排序切换。
- **目标体验与安全/离线设计**：在 `LibraryTab` 及书架主页顶部增加极简检索条、状态胶囊（`全部 / 未读 / 在读 / 已读`）、格式过滤芯片与排序选择器（最近阅读 / 书名 / 进度 / 添加时间 / 文件大小）。阅读状态按进度自动推导（`0%` 未读、`1–99%` 在读、`≥98%` 已读），同时允许在 `BookMetadata.readingStatus` 手动覆盖。
- **优先级 / 量级 / 波次契合**：**P0｜S–M**；结合 **W4 (P7)** 侧栏 `useVirtualList` + `useDeferredValue`，支持 500+ 藏书丝滑筛选。

#### F-18 全屏封面书架主页（网格 / 列表视图）与元数据编辑

- **缺失现状与源码佐证** `[半成品]`：
  - `src/components/DropZone.tsx:144-179` 仅展示 `recentBooks.slice(0, 4)` 的 4 张纯文字卡片，藏书增多后只能挤在 18rem 宽的侧栏 `LibraryTab` 中查找。
  - `BookMetadata.coverUrl` 已在 `types/reader.ts:86`、`schemas/reader.ts:38` 定义并在 `epubParser.ts:1393` 提取，但**全仓没有任何组件渲染它**，且 `storage.ts:172,287` 在持久化时丢弃了 `blob:` 封面 URL。
  - 无法编辑常出现乱码或冗余后缀的 `title`、`author` 等书籍元信息。
- **目标体验与安全/离线设计**：将无书打开态升级为 **瑞士风全屏书架主页**（顶部紧凑拖拽导入栏 + 网格封面 / 列表视图切换）。EPUB 导入时在离屏 Canvas/Worker 生成一张 ≤25 KB 的 WebP/JPEG 缩略图（180×260）持久化保存；Markdown/TXT 生成带格式徽章与极细进度条的瑞士排版字母封面卡片。每本书提供 `...` 菜单 → **编辑书籍信息**（`<ModalShell>` 编辑标题、作者、标签、阅读状态、自定义封面），通过 `saveBookMeta` 轻量落库。
- **优先级 / 量级 / 波次契合**：**P1｜M–L**；依赖 **W1 (P2)** `saveBookMeta`、**W1 (P3)** `<ModalShell>` 与 **W4 (P7)** Worker 缩略图生成（启用 IDB v4 时封面缩略图可移入 `derivedCache` 避免 `bookMeta` 膨胀）。

#### F-19 书架分组 / 标签体系与批量管理（多选删改、置顶、手动排序）

- **缺失现状与源码佐证** `[完全缺失]`：`BookMetadata`（`src/types/reader.ts:73-94`）缺少 `tags`/`pinned`/`sortOrder` 字段；`LibraryTab.tsx:58-66` 与 `Sidebar.tsx:157-184` 仅支持单本悬停删除，无书单分类、置顶或批量管理。
- **目标体验与安全/离线设计**：在 `BookMetadata` 扩展 `tags?: string[]`、`pinned?: boolean`、`sortOrder?: number`（IDB v3 `.passthrough()` 兼容）。书架顶部展示置顶区与可折叠标签书单栏；新增「管理」多选模式，底部浮现批量动作条（批量打标签 / 批量标记已读 / 批量删除并由单次 `DeleteConfirmDialog` 确认总数）。
- **优先级 / 量级 / 波次契合**：标签书单 **P1｜M**、批量与排序 **P2｜M**；批量删除经 **W1 (P2)** `libraryWriteQueue` 顺序执行，直接受益于 P2 修复的「删除无关书籍不中断当前加载」缺陷。

---

### 3.4 四、文档格式与渲染规格补全

#### F-20 本地 Markdown 相对图片加载与 `.md` 跨文件相对跳转

- **缺失现状与源码佐证** `[半成品 / 存在缺陷]`：`src/services/markdownParser.ts` 原样输出相对 `<img src="./assets/fig.png">`，在 Electron 生产包中（`index.html:7` CSP `img-src 'self' data: blob:`）浏览器按 `app.asar/dist/index.html` 解析必然 404；`src/hooks/useMarkdownContentEvents.ts:364-366` 无条件拦截并静默吞掉所有相对路径与 `file://` 链接，仅对已导入书架的 `.obsidian-wikilink` 生效（`:196-252`）。
- **目标体验与安全/离线设计**：在 Electron 主进程实现会话隔离的自定义协议 `lumiread-asset://md/<sessionId>/<relPath>`（严格 `realpath` 边界校验，默认限定在当前文件目录 `baseDir` 或用户显式授权的 Vault 根目录内；仅放行白名单光栅图 MIME + `X-Content-Type-Options: nosniff` + ≤20 MiB 上限，`.svg` 强制沙箱头或净化）；相对 `.md`/`.markdown` 链接经 `file:openRelativeMarkdown(sessionId, relPath)` 安全打开并压入 F-02 历史栈。Web 端保留提示降级。
- **优先级 / 量级 / 波次契合**：**P0｜M**；**W5 (P8 `lumiread-asset://`, ADR-0004a)** 的核心交付项，与 F-31 本地 Vault 目录树共用同一授权模型。

#### F-21 EPUB3 规范补齐：原生 MathML Core、按需 `@font-face`、固定版式与 RTL 书脊

- **缺失现状与源码佐证** `[完全缺失]`：
  - **MathML**：`SANITIZE_EXTRAS.ADD_TAGS`（`src/utils/protectTokens.ts:254-255`）仅在 Markdown 放行 `<math>`，而 `EPUB_DOMPURIFY_CONFIG`（`src/utils/sanitizeConfig.ts:565-608`）未启用 MathML，理工类 EPUB3 数学公式全部被剥离。
  - **出版商内嵌字体与竖排 CSS**：`epubCssRules`（`sanitizeConfig.ts:289-323`）丢弃全部 `@`-rule（含 `@font-face`），`sanitizeEpubCssDeclarations`（`:459-460`）剥离 `font-family`，`ALLOWED_CSS_PROPERTIES`（`:34-126`）缺少 `writing-mode`/`text-orientation`/`ruby-position`。
  - **固定版式与 RTL**：`epubParser.ts:816-888,1184` 未读取 `rendition:layout="pre-paginated"`、`rendition:spread` 与 `spine[page-progression-direction="rtl"]`。
- **目标体验与安全/离线设计**：
  - **MathML + 出版商字体/竖排（P0 / M）**：在 `EPUB_DOMPURIFY_CONFIG` 启用 `USE_PROFILES: { html: true, svg: true, mathMl: true }`（保留 `SHARED_FORBID_TAGS`/`ATTR`），直接利用 Electron 43 Chromium 原生 MathML Core 零 JS 体积渲染公式；新增默认关闭的 `ReaderSettings.usePublisherFonts` 开关，仅允许 ZIP 内 `woff2/woff/ttf/otf` 经安全解析为 Blob / `lumiread-asset://` 注入 `@font-face`；白名单放行 `writing-mode`/`text-orientation`/`ruby-position`。
  - **FXL 与 RTL（P2 / M）**：解析 OPF `rendition:*` 与 `page-progression-direction`；RTL 书脊自动镜像翻页方向；固定版式按视口等比缩放页面。
- **优先级 / 量级 / 波次契合**：MathML/字体/竖排 **P0｜M**，FXL/RTL **P2｜M**；复用 **W4 (P7)** `{{SCOPE}}` CSS 缓存与 **W5 (P8)** `lumiread-asset://epub/` 字体流式读取。

#### F-22 Markdown 扩展补全：修复 `![[embed]]` 嵌入、交互式表格与代码块增强

- **缺失现状与源码佐证** `[半成品 / 存在缺陷]`：
  - **嵌入语法损坏**：`src/services/markdown/wikilinks.ts:17` 正则 `/\[\[...\]\]/g` 缺少 `(?<!\!)` 负向回顾，`![[Note#Sec]]` 或 `![[diagram.png]]` 会渲染成多余 `!` 拼接普通链接。
  - **表格与代码块**：`markdownParser.ts:240-262` 表格无列排序、CSV 复制或 `csv`/`tsv` 围栏渲染；`markdownParser.ts:223-238` 代码块无行号、`{1,3-5}` 重点行高亮、`diff` 增删底色及自动换行切换（`sanitizeConfig.ts:526` 已预留 `data-line` 却未消费）。
- **目标体验与安全/离线设计**：在 `wikilinks.ts` 优先解析 `![[target#heading]]`——图片路径转交 `lumiread-asset://`（F-20）渲染，笔记引用从书架/Vault 以最大深度 2（带循环引用保护）嵌入只读引文块；在 `useMarkdownContentEvents` 增加轻量委托式表格表头排序与「复制为 CSV」按钮；代码块支持行号沟槽、软换行切换与 `diff` 着色。
- **优先级 / 量级 / 波次契合**：**P1｜M**；依托 **W2 (P4)** 按需语法加载、**W4 (P7)** `document.worker.ts` 与 **W5 (P8)** 本地资源协议。

#### F-23 HTML / MHTML / SingleFile 网页归档格式支持（`BookFormat: 'html'`）

- **缺失现状与源码佐证** `[完全缺失]`：`electron/policy.ts:23` 的 `ALLOWED_EXTENSIONS`、`src/types/reader.ts:1` 的 `BookFormat` 与 `useBookFileActions.ts:263-270` 均不支持 `.html`、`.htm`、`.mhtml`。技术文档保存的离线网页、SingleFile 剪藏文章无法导入阅读与批注。
- **目标体验与安全/离线设计**：新增懒加载 `src/services/htmlArticleParser.ts`：解析 MHTML MIME 多段部件（将内嵌图片转为受控 Blob URL，遵循同款解压/大小预算），提取 `<title>` 与标题层级生成 TOC，提供「原文排版 / 阅读净化视图（Readability 风格正文抽取）」切换，经 `sanitizeFactory`（`BLOCK_REMOTE_RESOURCES: true`）严格净化后复用 `MarkdownViewer` 稳定正文与 `TextDecorationLayer` 进行高亮、搜索与 `TTS`。
- **优先级 / 量级 / 波次契合**：**P1｜S–M**；几乎零新增依赖，复用 **W4 (P7)** `document.worker.ts` 分片净化与 `shared/textEncoding.ts`。

#### F-24 懒加载 PDF 阅读引擎（`PdfViewer` + `pdfjs-dist` Worker）

- **缺失现状与源码佐证** `[完全缺失]`：`BookFormat`（`src/types/reader.ts:1`）、`bookMetadataSchema`（`src/schemas/reader.ts:36`）与 `electron/policy.ts:23` 均不含 `'pdf'`，论文与扫描版电子书无法纳入统一书架与笔记流。
- **目标体验与安全/离线设计**：严格遵循 **ADR-0002 第 5 条**：新增独立按需加载的 `src/services/pdfSession.ts`（`pdfjs-dist` + 专用 Worker + 虚拟化页面 Canvas + 透明文本层）与独立 `PdfViewer`（适应宽/适应页、大纲 TOC、暗色主题智能反色滤镜、文本层划词复用 `Highlight`/`Bookmark`/`SearchMatch`/`TTS` 管线）。`pdfjs-dist` 严禁进入首屏静态图；成为真正的第 3 个独立 Viewer 时，按 ADR-0002 触发条件顺势沉淀 `ReaderViewportHandle` 与 `NavigationCoordinator` 轻量跨 Viewer 契约。
- **优先级 / 量级 / 波次契合**：**P1｜L**；前置依赖 **W2 (P4)** 首屏预算守卫、**W3 (P6)** `ReaderViewportHandle` 与 **W5 (P8)** 主进程磁盘范围读取（>100 MB PDF 零全量 IPC 复制）。

#### F-25 CBZ 漫画归档（`ComicViewer`）与可扩展图谱 / 电子书格式

- **缺失现状与源码佐证** `[完全缺失]`：`electron/policy.ts:23` 不含 `.cbz`/`.fb2`/`.mobi`/`.azw3`；`markdownParser.ts:185` 硬编码仅识别 `mermaid` 围栏，无定义列表与行内脚注（`^[note]`）；`epubParser.ts:835-869` 未解析 EPUB3 `.smil` Media Overlays。
- **目标体验与安全/离线设计**：
  - **CBZ 漫画阅读器（P2 / M）**：复用 `EpubResourceSession` v2 与 `DecompressionBudget` 构造 `CbzResourceSession`（自然排序图片页、前后预取 ±2 页并回收远页 Blob URL）+ 独立 `ComicViewer`（单页/双页跨页、日漫 RTL 翻页、适配宽/高）。
  - **可插拔围栏图谱与小众格式（P3 / M–L）**：在 `markdownParser.ts` 抽象 `FencedBlockRendererRegistry`（Mermaid 作为首个插件，后续按需动态加载 PlantUML/Graphviz/Vega-Lite/ABC 乐谱）；FB2 / 无 DRM MOBI-AZW3 接入 Worker 会话解析；EPUB3 SMIL 复接 `useTtsSentenceHighlighter` 同步高亮。
- **优先级 / 量级 / 波次契合**：CBZ **P2｜M**、图谱插件与 FB2/MOBI/SMIL **P3｜M–L**；均建立在 **W2 (P4)** 动态加载与 **W4/W5 (P7/P8)** 会话抽象之上。

---

### 3.5 五、跨书检索、语音朗读与辅助理解

#### F-26 搜索能力升级与全库跨书 / 跨批注搜索

- **缺失现状与源码佐证** `[半成品 / 存在缺陷]`：
  - **单书搜索过简**：`src/utils/textMatches.ts:10-15,134-142` 仅支持不区分大小写的字面量匹配；`src/components/sidebar/SearchTab.tsx:31-60` 缺少正则（`.*`）、区分大小写（`Aa`）、全词匹配（`\b`）、仅搜当前章开关、浮动 `N / M` 步进器（`Enter`/`Shift+Enter`）以及搜索历史（`useDocumentSearch.ts:34-54` 换书即丢弃）。
  - **跨书搜索缺失**：`src/services/search.ts:97-216` 仅搜 `currentBook`；`storage.ts:488` 仅按单个 `bookId` 查询高亮，无法跨全库搜书名、摘录、批注或全文。
- **目标体验与安全/离线设计**：
  - **单书搜索增强（P0 / S–M）**：`textMatches.ts` 与 `domHighlights.ts` 共用 `SearchOptions = { caseSensitive?, wholeWord?, regex?, scope?: 'book' | 'chapter' }`（带正则长度/非法语法校验保护，确保 C-16 计数与高亮 `data-search-index` 严格一致）；在阅读区右上角新增紧凑 `Ctrl+F` 步进浮条（`N / M`、`Enter`/`Shift+Enter`）并与 `SearchTab` 联动；保留最近 20 条搜索历史。
  - **全库跨书与跨批注检索（P0–P1 / M）**：立即支持跨全库 `bookMeta` + `highlights` + `bookmarks` 毫秒级检索；正文跨书全文搜索采用**子串安全的增量 Trigram / 倒排候选索引**（规避历史上 MiniSearch 破坏 `alpha`→`alphabetic` 子串语义被回滚的坑），以 ≤32 MiB 可淘汰缓存存于 IDB `derivedCache` 并在 `document.worker.ts` 后台增量更新，百本书跨书搜索 <50 ms。
- **优先级 / 量级 / 波次契合**：**P0｜M**；单书增强紧跟 **W3 (P6)** `textMatches.ts` 优化；跨书全文索引依托 **W4 (P7)** Worker 语料缓存与 **W5 (P9)** 可选 IDB v4 `derivedCache`。

#### F-27 `TTS` 实用化升级：定时睡眠、词级高亮、发音/跳过规则与 Media Session

- **缺失现状与源码佐证** `[半成品]`：
  - `src/services/tts.ts:493-546` 未监听 `utterance.onboundary`，`useTtsSentenceHighlighter.ts:81,174` 仅粗粒度高亮整段 `<p>`/`<div>`，而非当前朗读句/词。
  - `TtsPlayer.tsx:64-136` 缺少定时睡眠（15/30/60 分钟、本章结束停止）且漏掉 `2.0x` 倍速按钮（`SettingsSpeechTab.tsx:111` 已有）。
  - 虽排除了代码/SVG（`htmlUtils.ts:228`），但表格、裸 URL、脚注标号 `[1]` 与数学公式无跳过选项，也无自定义多音字/专有名词替换词典。
  - `TTSContext.tsx:103-108` 的 `rememberedPositionRef` 仅存内存，重启丢失；未接入 `navigator.mediaSession` 响应系统媒体键。
- **目标体验与安全/离线设计**：
  - 在 `TtsService` 透出 `onboundary` 事件（系统语音不支持时平稳退回句级），通过浏览器 **CSS Custom Highlight API（`CSS.highlights`）** 渲染词/句精确高亮（零 DOM 节点拆分，不与 `TextDecorationLayer` 冲突），无支持时回退块高亮。
  - 播放条补齐睡眠定时下拉与 `2.0x` 倍速；朗读句偏移随进度节流持久化至 `bookMeta`；接入 `navigator.mediaSession` 支持键盘/耳机播控。
  - 新增纯函数 `src/services/ttsPreprocessor.ts`，支持跳过规则（URL/表格/脚注/公式）与自定义发音词典（保留原语料字符偏移映射，不破坏正文跟随）。
- **优先级 / 量级 / 波次契合**：**P1｜M**；紧贴 **W3 (P5/P6)** `ttsStore` 隔离与基于偏移量的 `useTtsSentenceHighlighter`（含 KaTeX 排除修复）。

#### F-28 离线词典划词查询（StarDict / ECDICT / MDX）与生词本导出

- **缺失现状与源码佐证** `[完全缺失]`：`TextSelectionMenu.tsx:264-326` 仅含高亮、批注、复制、朗读 4 项动作；`src/services/` 无词典查询模块，也无生词收藏。外文原版 EPUB 与英文技术文档阅读时只能频繁切出查词。
- **目标体验与安全/离线设计**：新增纯 JS 离线词典引擎 `src/services/dictionary/`，支持用户本地导入 **StarDict**（`.ifo` + `.idx` 二分检索 + `.dict.dz` 分块随机解压，零原生依赖）与精简 ECDICT 词库，存放于本地 IDB 或 Electron `userData/dictionaries/`。Worker 内置英文词形还原与中文前缀匹配；`TextSelectionMenu` 新增「查词」按钮（及可选双击速查），弹出经 `sanitizeFactory` 净化的词条卡片（音标、释义、例句），支持一键「存为批注」或「加入生词本（支持导出 Anki TSV）」。
- **优先级 / 量级 / 波次契合**：**P1｜M–L**；复用 **W3 (P6)** 统一 `useReaderTextSelection`、**W4 (P7)** Worker 与 `sanitizeFactory`。

#### F-29 可插拔本地神经语音适配器（Piper / Kokoro 本地桥与可选 Edge-TTS）

- **缺失现状与源码佐证** `[完全缺失]`：`src/services/tts.ts:164-168` 强绑定 `window.speechSynthesis`，Windows/Linux 系统语音机械感强，且不得不维持 12 秒 Chromium `pause/resume` 保活补丁（`tts.ts:15,190-215`）。
- **目标体验与安全/离线设计**：将 `TtsSynthesisEngine`（`tts.ts:21-31`）抽象为异步 `AudioTtsProvider`（返回 `ArrayBuffer` 音频与可选词级时间戳），搭配 2 句预取队列由 `AudioContext`/`HTMLAudioElement` 无缝播放（根除句间停顿与 Chromium 15 秒截断）。提供三套可插拔适配器：① 默认内置 `WebSpeechProvider`（零包体）；② 离线本地神经语音桥（用户按需在 `userData/tts-models/` 挂载 Piper / Kokoro 本地可执行/ONNX 模型）；③ 默认关闭、用户显式开启的 `EdgeTtsProvider`（经 Electron 主进程代发，维持渲染进程严格离线 CSP）。
- **优先级 / 量级 / 波次契合**：**P2｜L**；建立在 **W3 (P5)** `TTSContext` Store 与 **W5 (P8)** 主进程能力层之上，对双 Viewer 完全透明。

#### F-30 可选离线本地（Ollama / LM Studio）与 BYOK AI 划词解释接缝

- **缺失现状与源码佐证** `[完全缺失]`：`src/services/` 与 `TextSelectionMenu.tsx` 无任何翻译、段落总结或概念解释扩展接口。
- **目标体验与安全/离线设计**：坚持**默认彻底关闭、零遥测、不绑云服务**。定义轻量 `ComprehensionProvider` 接口（翻译 / 概念解释 / 章节提炼），全部网络请求收敛在 Electron 主进程 IPC 代理层（仅访问用户显式配置的 `127.0.0.1` 本地 Ollama/LM Studio 端口或 BYOK 兼容端点，API Key 经 W1 P1 的 `safeStorage` 加密持久化，渲染进程始终保持 `connect-src 'self'`）。结果在侧浮层流式展示并支持一键「保存为当前高亮批注」。
- **优先级 / 量级 / 波次契合**：**P2｜M**；复用 **W1 (P1)** `safeStorage` + `shared/ipcContract.ts` 及 **W3 (P6)** `TextSelectionMenu`。

---

### 3.6 六、桌面原生能力、工作区与分发体验

#### F-31 本地文件夹 / Obsidian Vault 目录树侧栏与文件热变更监听

- **缺失现状与源码佐证** `[完全缺失]`：`electron/policy.ts:255-259` `OPEN_FILE_DIALOG_OPTIONS` 仅配置 `properties: ['openFile']`；`Sidebar.tsx:219-284` 与 `src/types/reader.ts:9` 只有 5 个页签（`toc|library|search|highlights|bookmarks`）；`electron/main.ts` 无目录树扫描与 `fs.watch` 监听，外部编辑 Markdown 后重新读取会直接撞上 `src/services/bookSource.ts:39-41` 的指纹变更报错墙。
- **目标体验与安全/离线设计**：
  - 新增 OS 介导的 `dialog:openFolder`（`properties: ['openDirectory']`），主进程签发 **目录能力凭证**（`v1:dir:<realpath>` HMAC），禁止渲染进程遍历任意路径。
  - 有界 `folder:listTree`：跳过 `.git`/`node_modules`/隐藏目录，限制深度 ≤8、文件数 ≤5,000，仅返回 `ALLOWED_EXTENSIONS` 文件并校验每项 `realpath` 严格位于授权根目录内（防符号链接逃逸）。
  - 授权 Vault 后，侧栏提供可折叠文件树，自动打通 Vault 内的 `lumiread-asset://md/` 图片与 `[[WikiLinks]]` / `![[embed]]` 跨文档跳转。
  - 按需开启防抖 `fs.watch`：外部编辑器保存当前打开的 `.md`/`.txt` 时弹出非侵入式顶部提示条「磁盘文件已更新 — [重新加载]」（保留当前滚动位置与未失效高亮）。
- **优先级 / 量级 / 波次契合**：**P0–P1｜M–L**；衔接 **W1 (P1)** 能力凭证、**W4 (P7)** 侧栏 `useVirtualList` 与 **W5 (P8)** `lumiread-asset://` + `fs.watch`。

#### F-32 真正便携版数据目录（`PORTABLE_EXECUTABLE_DIR`）+ 资源管理器定位与外部编辑

- **缺失现状与源码佐证** `[半成品 / 完全缺失]`：
  - **伪便携缺陷**：`package.json:114-120,168-170` 构建了 `LumiRead-Portable-${version}.exe`，但 `electron/main.ts` 从未读取 `process.env.PORTABLE_EXECUTABLE_DIR` 或调用 `app.setPath('userData', ...)`——便携版仍把 IndexedDB 与 `source-file-key` 写入宿主机 `%APPDATA%\lumiread`！
  - **文件快捷动作缺失**：`LibraryTab.tsx:27-68` 与 `Header.tsx:106-169` 仅有打开与删除；`electron/main.ts:251` 只封装了 `shell.openExternal`，无 `shell.showItemInFolder` 与外部编辑器打开。
- **目标体验与安全/离线设计**：
  - **真便携模式（P1 / S）**：在 `electron/main.ts` 顶部（早于 `requestSingleInstanceLock()` 与 `whenReady()`）检测 `process.env.PORTABLE_EXECUTABLE_DIR` 或同级 `lumiread-portable.flag`，验证目录可写后将 `userData` 重定向至 `<portableRoot>/LumiRead-Data`（不可写则安全回退系统目录）。跨机拔插 U 盘导致 DPAPI 密钥失效时，自动由 W1 P1 的自愈密钥重置逻辑平稳接管，不致无法启动。
  - **文件定位与外部编辑（P1 / S）**：新增 `shell:revealInFolder(path, token)`（校验主窗口、`isAllowedSourcePath`、`verifySourceFileToken` 与 `realpath` 后调 `shell.showItemInFolder`）与 `shell:openInExternalEditor(path, token)`（额外限制**仅 `.md`/`.markdown`/`.txt` 纯文本扩展名**，严禁执行 `.exe`/脚本）。搭配 F-31 热重载提示条，形成「LumiRead 精读 ↔ VS Code/Typora 速改」闭环。
- **优先级 / 量级 / 波次契合**：**P1｜S**；直接复用 **W1 (P1)** `safeStorage`/`sourceToken`/`shared/ipcContract.ts`。

#### F-33 原生打印与干净排版 PDF 导出（`webContents.printToPDF`）

- **缺失现状与源码佐证** `[半成品 — 仅支持导出高亮 Markdown]`：`src/utils/exporter.ts:56-131` 仅导出摘录笔记；全仓 `electron/**` 与 `src/**` 无 `printToPDF`、`window.print` 或 `@media print` 样式规则，无法将带 KaTeX 公式、Mermaid 图表与高亮的精排 Markdown 文档直接输出为精美 PDF。
- **目标体验与安全/离线设计**：在 `src/index.css` 新增 `@media print` 规则：隐藏顶栏、侧栏、底栏、TTS 播控条、Toast 与折叠/复制装饰按钮，并**显式覆盖 `content-visibility: visible !important`**（防止 W4 P7 启用 `content-visibility: auto` 后离屏段落打印空白！）。新增 `document:exportPdf(options)` IPC：经 `isMainWindowSender` 校验后由主进程弹出原生 `dialog.showSaveDialog`（`*.pdf`），调用 `webContents.printToPDF` 原子写入；纯 Web 环境降级 `window.print()`。
- **优先级 / 量级 / 波次契合**：**P1｜S–M**；依托 **W1 (P1/P3)**，并提前消除 **W4 (P7)** 打印空白隐患。

#### F-34 命令面板（`Ctrl+K`）、窗口置顶与可自定义快捷键

- **缺失现状与源码佐证** `[完全缺失]`：`useHotkeys.ts:42-146` 仅硬编码约 10 组按键，无命令面板；`electron/main.ts:206-221`、`shared/ipcContract.ts` 与 `Header.tsx:198-231` 无窗口置顶控制；`HelpModal.tsx:60-93` 与 `SettingsShortcutsTab.tsx:10-69` 各自维护只读快捷键表，且 `ReaderSettings` 无键位覆盖字段。
- **目标体验与安全/离线设计**：
  - **窗口置顶（P1 / S）**：新增 `window:setAlwaysOnTop(pinned)` / `window:isAlwaysOnTop()` IPC，顶栏提供图钉按钮（仅 Electron 显示），适配边读技术文档边写代码的场景。
  - **命令面板（P1 / M）**：按 `Ctrl+K` / `Cmd+K` 唤出 `<ModalShell>` 模糊检索面板，统一触发书架切书、Vault 文件、当前 TOC 标题、主题/阅读模式切换与所有桌面命令（打开文件/文件夹、置顶、导出 PDF、重载、切换 TTS）。
  - **自定义快捷键（P2 / M）**：基于 W4 `SHORTCUTS_CATALOG` 在 `ReaderSettings` 新增 `customShortcuts`（Zod 校验禁用 OS 保留键并检测冲突），`SettingsShortcutsTab` 支持点击录键与恢复默认。
- **优先级 / 量级 / 波次契合**：置顶 **P1｜S**、命令面板 **P1｜M**、自定义快捷键 **P2｜M**；复用 **W1 (P1/P3)**、**W3 (P5/P6)** 与 **W4 (P7)**。

#### F-35 多标签页阅读、分屏对比与多窗口工作区

- **缺失现状与源码佐证** `[完全缺失]`：`src/App.tsx:187-269` 单 `<main>` 仅渲染唯一 `viewer`，`Header.tsx:116-125` 仅显示单本书名，`useBookContentLoader.ts:130` 仅持有一个 `activeSessionRef`；`MarkdownViewer.tsx:175` 与 `EpubViewer.tsx:213,249` 硬编码全局单例 ID `#reader-scroll-container`；`electron/main.ts:42` 仅维护单个 `mainWindow`。技术对照与双语阅读无法同时展开两份文档。
- **目标体验与安全/离线设计**：
  - **多标签页阅读（P1 / M–L）**：在 `Header` 下方（多于 1 篇时显现）提供瑞士细线标签栏，由 `DocumentTabStore` 管理打开记录；内存中仅保留「当前标签 + 1 个热 LRU 标签」的已解析 DOM/EPUB 资源，非活跃标签仅存轻量元数据、滚动位置与可选磁盘 `sessionId` 以严控内存；支持 `Ctrl+Tab`、`Ctrl+W`、中键关闭与重启恢复会话。
  - **分屏对比（P2 / L）**：`<main>` 支持可拖拽双栏（主阅读窗 + 参考/双语副窗或常驻笔记窗），每栏实例化独立 ADR-0002 Viewer 并绑定各自的 `ReaderStore` 与 `ReaderViewportHandle`，可选开启按比例同步滚动。
  - **多窗口支持（P2 / L）**：主进程将单 `mainWindow` 演进为 `WindowRegistry`（按 `webContents.id` 索引，上限如 8 窗），IPC 通过 `BrowserWindow.fromWebContents(event.sender)` 定向操作，IndexedDB 写队列外层加 `navigator.locks` 跨窗互斥并经 `BroadcastChannel` 广播书架变更。
- **优先级 / 量级 / 波次契合**：多标签 **P1｜M–L**，分屏/多窗口 **P2｜L**；**严格依赖 W3 (P5 Provider-scoped Store + P6 `ReaderViewportHandle` 消除全部 7 处 `#reader-scroll-container` 全局 DOM 查找)** 与 **W5 (P8)** 磁盘会话快速切回。

#### F-36 崩溃安全模式恢复与脱敏诊断包、系统集成、跨平台发行与离线更新

- **缺失现状与源码佐证** `[半成品 / 完全缺失]`：
  - **崩溃恢复与日志（P1 / S–M）**：`electron/main.ts:188-191` 的 `render-process-gone` 仅 `console.error`（Windows 打包 GUI 下不可见），无 `unresponsive`/`child-process-gone`/`uncaughtException` 捕获、无文件日志、无安全模式逃生通道。
  - **系统最近文件与 URI 协议（P2 / S–M）**：`electron/main.ts` 无 `app.addRecentDocument` / `app.setUserTasks`（Windows Jump List / macOS Dock Recents）；无 `lumiread://` 外部深度链接协议。
  - **ARM64 与 Linux 发行包（P2 / S–M）**：`package.json:107-120` Windows 仅打 `x64`（无 `arm64`），`mac`（`:171-205`）缺少显式 `arch: ["arm64", "x64"]` 与 `hardenedRuntime`，`package.json:90-225` 尚无 `linux`（`AppImage`/`.deb`）配置（因 `npmRebuild: false` 无原生模块，跨架构成本极低）。
  - **离线友好更新与系统托盘（P2 / P3）**：无版本检查或签名更新流程（`SettingsShortcutsTab.tsx:73-85` 仅静态版本号）；无可选托盘与全局唤起热键。
- **目标体验与安全/离线设计**：
  - **崩溃恢复与脱敏诊断（P1 / S–M）**：在 `app.getPath('logs')` 写入滚动日志（≤5 MB，自动脱敏用户路径与正文内容）；崩溃/卡死时弹出原生恢复框 `[重新加载] [安全模式（回到书架）] [导出脱敏诊断包]`，打破坏书循环崩溃。
  - **系统最近文件（P2 / S）**：原生打开成功后调用 `app.addRecentDocument(payload.path)`，零新增 IPC。
  - **安全 `lumiread://` 深度链接（P2 / M）**：**严禁接受任意磁盘路径参数（防网页诱导 LFI）**！仅放行严格正则校验后的 `lumiread://book/<bookId>?chapter=<n>&anchor=<slug>&highlight=<id>`，只能唤起已在书架中的受信任书籍，经 `app:rendererReady` 与 `NavigationCoordinator` 定位。
  - **跨架构发行与离线更新（P2 / S–M）**：补齐 Windows `arm64`、macOS `arm64+x64`、Linux `AppImage/.deb`（并文档化 Linux `gnome-keyring`/`kwallet` 依赖）；更新检查坚持**默认零后台外联**，仅用户手动点击「检查更新」时由主进程 `net.fetch` 比对 Release SemVer（后期配齐代码签名后接入可选 `electron-updater`）。可选系统托盘（P3 / S–M）默认关闭。
- **优先级 / 量级 / 波次契合**：崩溃诊断 **P1｜S–M**（扩展 **W5 P8**）；其余 **P2–P3**（配合 **W1 P1**、**W2 P4** CI 拆分与 **W5 P8/P9** 图标/Fuses/macOS 冒烟）。

---

## 4. 推荐分阶段落地路线图

本路线图严格贴合既有架构优化五波次（`W1`–`W5`），按照 **「低风险速赢 → 核心阅读纵深 → 桌面原生与知识生态」** 递进演进，避免在重构前重复造轮子：

### 阶段一：Quick Wins（紧接 W1–W2 落地，零新 ADR，见效最快）

1. **修复现存体验与数据断层**：`F-16a` 修复惰性 EPUB `BottomBar` 剩余时长归零与可配语速 + `F-32a` 修复 `LumiRead-Portable.exe` 真便携数据目录 + `F-01` 专注/禅模式 + `F-03` 通用图片灯箱 + `F-17` 书架搜索/筛选/排序。
2. **保护用户数据与知识资产**：`F-15a` 全库便携 JSON 备份与恢复（v3 兼容）+ `F-12` 多模板知识导出（Obsidian / Logseq / Anki / Readwise / 多书导出）+ `F-32b` 资源管理器定位与外部编辑 + `F-34a` 窗口置顶。

### 阶段二：核心阅读纵深（依托 W3 Store/DOM 契约 与 W4 Worker 引擎）

1. **闭环标注与导航体验（W3 后）**：`F-09` 正文 `Highlight` 点击浮层与原地编辑换色 + `F-02` 前进/后退阅读历史栈 + `F-04` Markdown/EPUB3 脚注浮层 + `F-05` 交互进度条与 `Ctrl+G` + `F-10` 高亮检索与语义标签 + `F-11` 书签重命名与顶栏态 + `F-06a` 单/双栏分页与 CJK 首行缩进 + `F-26a` 搜索选项与 `N/M` 步进器 + `F-27` `TTS` 睡眠定时/词级高亮/发音与跳过规则/Media Session + `F-34b` 命令面板 `Ctrl+K`。
2. **重型渲染与文档能力升级（W4 后）**：`F-21a` EPUB3 原生 MathML Core & 按需 `@font-face` + `F-22` 修复 `![[embed]]` / 交互表格 / 代码行号 + `F-23` HTML/MHTML 网页归档 + `F-18` 全屏封面书架主页与元数据编辑 + `F-19a` 书架标签书单 + `F-07a` 本地系统字体选择器 + `F-28` 离线 StarDict/ECDICT 词典 + `F-33` 原生打印与 PDF 导出。

### 阶段三：桌面原生与知识生态（依托 W5 `lumiread-asset://` 协议与可选 IDB v4）

1. **本地文件工作区闭环（ADR-0004a）**：`F-20` 本地 Markdown 相对图片与 `.md` 跨文件跳转 + `F-31` 本地文件夹 / Obsidian Vault 目录树与热重载 + `F-35a` 多标签页阅读 + `F-36a` 崩溃安全模式恢复与脱敏诊断包。
2. **跨端无后端同步与多格式扩张（ADR-0004b + ADR-0002 演进）**：`F-15b` 基于 `contentFingerprint` 的本地文件夹 / WebDAV 同步 + `F-16b` 阅读时长与热力图统计 + `F-26b` 全库跨书全文索引 + `F-24` 懒加载 `PdfViewer` + `F-25a` CBZ 漫画阅读器 + 进阶项（`F-13` 边栏批注轨、`F-29` 本地神经 TTS、`F-30` 本地 Ollama/BYOK 接缝、`F-35b` 分屏与多窗口、`F-36b` ARM64/Linux 发行包与安全 `lumiread://` 协议）。

```mermaid
flowchart LR
    subgraph W12["前序底座: W1-W2 (热修 / 包体 / 异步契约)"]
        B1["W1: 安全与存储加固 + ModalShell + 单树 Viewer"]
        B2["W2: 首屏瘦身 + 异步解析 + CI 矩阵"]
    end

    subgraph P1["阶段一: Quick Wins (零新 ADR)"]
        Q1["修 EPUB 估时 + 禅模式 + 图片灯箱"]
        Q2["书架筛选排序 + 多模板导出 + v3 全库备份"]
        Q3["真便携目录 + 外部编辑 + 窗口置顶"]
    end

    subgraph W34["中段底座: W3-W4 (Store / 统一 DOM / Worker)"]
        B3["W3: 响应式 Store + NavigationCoordinator + ViewportHandle"]
        B4["W4: 文档与 EPUB Worker + 虚拟化侧栏"]
    end

    subgraph P2["阶段二: 核心阅读纵深"]
        C1["正文高亮浮层编辑 + 历史栈 + 脚注浮层 + 交互进度条"]
        C2["搜索步进器 + TTS 睡眠与词级高亮 + 命令面板"]
        C3["EPUB3 MathML与字体 + HTML/MHTML + 封面书架 + 离线词典 + 导出 PDF"]
    end

    subgraph W5["远景底座: W5 (ADR-0004a / 0004b)"]
        B5["W5: lumiread-asset 协议 + 磁盘 EPUB + E2E / 可选 IDB v4"]
    end

    subgraph P3["阶段三: 桌面原生与知识生态"]
        E1["本地 MD 图片与 Vault 目录树 + 多标签 + 崩溃安全恢复"]
        E2["无后端文件夹/WebDAV 同步 + 跨书索引 + 阅读热力图"]
        E3["懒加载 PdfViewer + CBZ + 分屏/多窗口 + 本地神经 TTS / Ollama"]
    end

    B1 --> Q1
    B1 --> Q2
    B1 --> Q3
    B2 --> B4
    B1 --> B3
    B3 --> C1
    B3 --> C2
    B4 --> C3
    B3 --> B5
    B4 --> B5
    B5 --> E1
    B5 --> E2
    B5 --> E3
```

---

## 5. 明确的产品非目标（Anti-Goals / 刻意不做的边界）

为守住 LumiRead **「轻量、离线、瑞士极简、专注深度阅读」** 的产品基因，以下方向明确列为**非目标**，在未来评审中原则上拒绝合入桌面主干：

1. **重型云端账号系统与自建托管后端**：如 [`docs/elysia-exploration.md`](elysia-exploration.md) 评估结论所述，不在桌面应用内嵌 Bun/HTTP 伴生服务端，不强制登录账号或绑架云存储；跨设备能力优先通过无后端便携备份、本地同步目录（iCloud/OneDrive/Syncthing）或用户自托管 WebDAV 实现。
2. **全功能 Markdown 编辑器 / 双向笔记 IDE**：LumiRead 的职责是「精读、检索、批注与知识导出」，而非替代 Obsidian / VS Code / Typora。编辑需求通过 `F-32`「外部编辑器打开」+ `F-31`「文件变更热重载提示」优雅协作，避免引入 CodeMirror/ProseMirror 等重型编辑状态机拖垮首屏与维护成本。
3. **社交书评社区、在线书城、推荐流与内容聚合**：不引入想法广场、书友划线、弹窗营销或在线书源爬虫，保持零干扰纯阅读环境。
4. **强制联网、静默遥测与后台静默更新**：应用必须能在断网环境下 100% 正常使用；任何联网能力（如手动检查更新、可选 WebDAV / BYOK AI / Edge-TTS）均须**默认关闭、用户显式触发、走主进程受控白名单代理**，渲染进程 CSP 永不放宽远程连接。
5. **DRM 破解与版权保护绕过**：仅支持无 DRM 的标准文档与电子书文件，不集成任何脱壳或解密工具。
6. **为「格式统一」强行合并独立 Viewer**：严格遵守 **ADR-0002**，不复辟已废弃的 ADR-0001 单一 `<ReaderViewer>`；保持 `MarkdownViewer`、`EpubViewer` 及未来 `PdfViewer`/`ComicViewer` 各自聚焦格式特有渲染，统一始终发生在共享纯函数管线、Store 与 `ReaderViewportHandle` 契约层。
