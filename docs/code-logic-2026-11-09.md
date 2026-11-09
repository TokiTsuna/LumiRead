# LumiRead 代码逻辑总览（2026-11-09 基线 c8b37ec）

> 本文是 [LumiRead 全面代码审查报告（2026-11-09）](code-review-2026-11-09.md) 的配套逻辑地图，按运行时分层描述每个模块的职责、入口、数据流、关键不变量、错误路径与复杂度热点。
> 所有 `文件:行` 均指向 HEAD `c8b37ec`。行号是阅读坐标，不是 API 承诺。
>
> 本文只描述“代码现在如何工作”，不重复问题清单；发现问题后请回到主报告/修复提示词手册的对应条目。

## 0. 全局架构

LumiRead 是 Electron + React 19 的单窗口离线阅读器，分三层：

```
┌─────────────────────────────────────────────────────────────────────┐
│ Electron 主进程 (electron/main.ts)                                   │
│  - BrowserWindow(contextIsolation/sandbox/nodeIntegration:false)     │
│  - IPC: window 控制 / 打开文件 / 外部链接（sender 校验）              │
│  - 文件系统读取 + 大小上限 + 统一解码(shared/textEncoding)            │
├─────────────────────────────────────────────────────────────────────┤
│ Preload (electron/preload.ts + openFileDispatcher.ts)                │
│  - contextBridge 暴露 window.electronAPI（最小面）                    │
│  - app:openFile 事件 → 订阅者/挂起队列（React 挂载前不丢事件）        │
├─────────────────────────────────────────────────────────────────────┤
│ 渲染进程 (src/)                                                       │
│  UI 外壳: App → AppProviders → ReaderLayout                          │
│    ├─ UIProvider       界面/设置/主题/侧栏/模态/选区                   │
│    ├─ ReaderProvider   书架/当前书/解析结果/打开与删除/进度写队列       │
│    ├─ ProgressProvider 阅读进度数值（读多写多）                        │
│    ├─ AnnotationsProvider 高亮/书签/搜索                              │
│    └─ TTSProvider      语音朗读状态与指令                             │
│  双 Viewer: MarkdownViewer / EpubViewer（ADR-0002）                   │
│  共享纯函数管线: services/ + utils/（解析、注入、净化、搜索、进度、存储）│
└─────────────────────────────────────────────────────────────────────┘
```

关键工程约束（`CONTEXT.md` + `.cursorrules` + ADR-0002）：

1. 渲染进程不直接使用 Node API；一切系统能力经 `window.electronAPI`。
2. 所有 HTML 内容（Markdown/EPUB/高亮注入/Mermaid SVG）必须经过 DOMPurify 白名单净化。
3. 所有 IndexedDB 写必须经 `serializedWriteQueue` 单例串行化（整书保存、进度、高亮、书签、删书、级联）。
4. 渲染按格式分离（双 Viewer），可复用能力下沉到 `services`/`utils` 纯函数。
5. 测试文件必须登记到 `tests/index.test.ts`，漏登记即失败。

---

## 1. Electron 平台边界、Preload 与安全

**职责**：窗口生命周期、文件读取、外部链接打开、IPC 权限边界；渲染进程的一切系统能力入口。

**主进程**（`electron/main.ts`）

- 启动：`app.requestSingleInstanceLock()`（L90）→ `whenReady`（L338）→ 设置 fail-closed 权限策略（L342-344，所有 web 权限一律 deny）→ `createWindow`（L135）。
- 窗口：`frame:false`、`contextIsolation:true`、`sandbox:true`、`nodeIntegration:false`、preload 加载 `dist-electron/preload.cjs`（L147-152）。
- 导航防线：`will-navigate` 只允许 dev server 同源或生产 `dist/index.html`（L186-221）；`setWindowOpenHandler` 一律 deny 并只对 http/https/mailto/tel 调 `shell.openExternal`（L223-237）。
- IPC（L245-335）：`window:*`、`shell:openExternal`、`dialog:openFile` 全部经 `isMainWindowSender`（L20-24）校验来源；`shell:openExternal` 只放行四类协议；`dialog:openFile` 二次校验扩展名。
- 文件读取：`readFilePayload`（L58-87）先 stat 校验 500MB/50MB 上限，再 `readFile`，文本经 `shared/textEncoding.decodeTextBuffer` 统一解码。
- 打开事件：Windows/Linux argv 冷启动（L349-352）、macOS `open-file`（L114-133）、第二实例（L94-110）统一进 `pendingFilesToOpen`，`did-finish-load` 后逐个发送（L165-177）。

**Preload**（`electron/preload.ts`）

- `contextBridge.exposeInMainWorld('electronAPI', ...)`（L17-56）：`isElectron`、`platform`、窗口控制、`onWindowStateChange`、`onOpenFile`、`openNativeFileDialog`、`openExternal`。
- `openFileDispatcher`（`electron/openFileDispatcher.ts`）：多订阅者 Set + 无界 pending 队列；首个订阅者 drain；单 handler 异常隔离（L40-46）。

**文件 payload**（`electron/filePayload.ts`）：EPUB 用 `ArrayBuffer` 单份传输；文本用已解码字符串。`createFilePayload` 是测试/备用路径。

**解码**（`shared/textEncoding.ts`）：BOM → 严格 UTF-8 → jschardet(64KB 采样，confidence ≥0.5) → Big5/Shift-JIS/EUC-JP/EUC-KR/windows-1252/GBK/GB18030 严格回退 → 非严格 gb18030/utf-8。主进程与渲染进程共用。

**CSP**（`index.html:7`）：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'`。开发期由 `vite.config.ts` 的 `devCspPlugin` 注入 `unsafe-inline` 与 `ws:/http:`（仅 serve）。

**不变量**：① 只有主窗口 webContents 能触发 IPC；② 导航永远不离开应用页面；③ 文本大小在主进程与渲染进程分别校验；④ 文件扩展名白名单四处一致（主进程 argv/open-file/dialog + 渲染 payload 推断）。

---

## 2. 状态层：5 个 Provider + App 外壳

**职责**：把应用状态按域切分，避免单一巨型 Context；`App.tsx` 只做 Viewer 分派与布局。

**Provider 组合**（`src/contexts/AppProviders.tsx:8-19`）：
`UIProvider → ReaderProvider → ProgressProvider → AnnotationsProvider → TTSProvider → children`。

### 2.1 UIProvider（`src/contexts/UIContext.tsx`）

- 状态：`settings`（ReaderSettings）、`sidebarTab`、`isSidebarOpen`、`isSettingsOpen`、`isHelpOpen`、`isFullscreen`、`textSelection`。
- 设置持久化：启动 `StorageService.getSettings()`；加载前的用户修改进入 `pendingRef` 合并（L62-74、L84-96）；加载完成后每次 settings 变化都写库（L76-82）。
- 主题：`cycleTheme`（纯函数 `nextThemeInCycle`）、`useEffect` 切 `body` 的 theme-* / dark class 并调 `applyCodeTheme`（L132-162）。
- 全屏：`requestFullscreen` + `fullscreenchange` 监听（L109-129）。
- `contextValue` 依赖全部字段（L164-206）：settings 变化会导致所有 `useUI` 消费者重渲染。

### 2.2 ReaderProvider（`src/contexts/ReaderContext.tsx`）

- 状态：`books`、`currentBook`、`mdParseResult`、`epubParseResult`、`currentChapterIndex`、`toc`、`activeTocId`、`pendingAnchor`、`isLoading`、`openSequence`。
- 引用：`loadSeqRef`（打开时序）、`activeBlobUrlsRef`（EPUB Blob URL）、`currentBookRef`、`deletedBookIdsRef`（墓碑）、`pendingProgressRef` + `persistTimerRef`（进度节流）、`lastActualSaveAtRef`。
- 打开动作：委托 `useBookContentLoader`（loadMarkdownContent/loadEpubBlob）与 `useBookFileActions`（openFilePayload/handleFileLoaded/handleOpenFilePicker/handleOpenSample*/handleSelectBook/handleDeleteBook）实现，本 Provider 负责依赖注入与进度写队列（L276-320）。
- 进度写：`persistProgress(progress, currentLocation?, chapterIndex?)`（L236-274）把最新值放进 `pendingProgressRef`；距上次成功写 ≥1500ms 立即入队，否则 200ms debounce；`writePendingProgress`（L106-163）先清 pending 再 `StorageService.updateProgress`，成功后同步 `setCurrentBook/setBooks`（**无条件产生新对象**），失败则保留 pending 供后续重试并抛错。
- 写队列：`flushPendingProgress`（L165-173）清定时器、入队一次写、返回 `serializedWriteQueue.flush()`（失败经 toast 上报）；`enqueueBookSave`（L178-180）把所有整书保存接入同一条队列。
- 生命周期：卸载/pagehide/beforeunload/visibilityhidden 都 flush 并释放 Blob URL（L194-214）；启动时拉书架（L217-234）。

### 2.3 ProgressProvider（`src/contexts/ProgressContext.tsx`）

- 把"阅读进度数值"从 ReaderProvider 拆出，使 BottomBar 之外的高频进度更新不波及整个 ReaderContext。
- `resolveInitialProgressSync`（L21-32）只在切书/关书时同步初始进度；`readingProgress` 状态 + 稳定 setter 两个 Context 分离（L50-60）。

### 2.4 AnnotationsProvider（`src/contexts/AnnotationsContext.tsx`）

- 组合 `useDocumentSearch`、`useHighlights`、`useBookmarks`，对外暴露搜索/高亮/书签 CRUD 与导出。
- 切书时清空 `textSelection`（L47-49）。
- `contextValue` 依赖全部成员（L95-130）：任一份列表变化都会让 `useAnnotations()` 消费者重渲染。

### 2.5 TTSProvider（`src/contexts/TTSContext.tsx`）

- 订阅 `ttsService` 单例状态（L40-45），把 Reader/UI 状态桥接给 TTS 服务：切书 / EPUB 切章自动 `stop()`（L48-51）；rate/pitch/voice 设置同步（L53-86）。
- `toggleTts`（L97-116）：Markdown/TXT 用 `mdParseResult.plainText`；EPUB 用"当前章到全书末尾"拼接纯文本后 `startReading`。

### 2.6 App 外壳（`src/App.tsx`）

- `resolveViewerSelection`（L35-47）：按 `currentBook.format` 显式分派 `epub-viewer/markdown-viewer/dropzone/unavailable`（S5 修复后的互斥逻辑）。
- `ReaderLayout`（L68-179）：挂 `useHotkeys`/`useElectronBridge`；Viewer 外包 ErrorBoundary，`resetKey = bookId-openSequence`；`SettingsModal/HelpModal` 各包 ErrorBoundary；`TextSelectionMenu`、`TtsPlayer`、`ToastHost` 常驻。
- 传给 Viewer 的 `initialLocation/initialScrollPosition` 来自 `currentBook.currentLocation`，`key = ${bookId}-${openSequence}`。

---

## 3. 文件打开 / 书架 / 生命周期管线

**职责**：把 Electron payload / Web File / 示例书统一变成"书架条目 + 解析结果 + 当前书"；删除书籍并级联清理。

**`src/hooks/useBookFileActions.ts`**（731 行，注入 20+ 依赖）：

- `openFilePayload(payload)`（L180-315，Electron 路径）：flush 进度 → 扩展名/格式判定 → `++loadSeq` → 计算指纹（EPUB 用 buffer SHA-256，文本用内容/文件名）→ 按 sourcePath 索引复用书架 id → `buildBookMetadata` → `loadEpubBlob`/`loadMarkdownContent` → `enqueueBookSave` 保存 → 清墓碑 → `refreshBooks(seq)`。每个 await 后都有 `seq !== loadSeqRef.current` 的过期检查。
- `handleFileLoaded(file)`（L317-420，Web 路径）：与上高度重复，额外做 500MB/50MB 大小检查，其余逻辑相同（指纹/元数据/保存/刷新）。
- `handleOpenFilePicker`（L422-447）：原生对话框失败域与加载失败域分离（M26 已修复）。
- `handleOpenSampleMd/Epub`（L449-575）：按 bookMeta 优先恢复进度，生成示例内容并保存。
- `handleSelectBook(bookId)`（L577-661）：flush → `++loadSeq` → 并行读 `books`+`bookMeta` → 用 meta 进度覆盖 → 解析 → `buildBookToSave` 合并内存最新进度 → 保存 lastReadAt → 刷新书架。
- `handleDeleteBook(bookId)`（L663-720）：先墓碑 + `loadSeq++`，再 flush，再经写队列级联删库；若删的是当前书则清空 Viewer 状态与 Blob URL；失败清墓碑并提示。
- 导出纯函数：`applyBookMetaProgress`（L26-40）、`buildBookToSave`（L57-87）——进度合并优先级 pending > live > fullBook。

**`src/hooks/useBookContentLoader.ts`**

- `loadMarkdownContent`（L51-107）：同步解析（TXT 走 `parsePlainText`），成功后**先解析后清理**旧 EPUB Blob URL，再统一提交 md 结果/toc/currentBook/openSequence。
- `loadEpubBlob`（L109-190）：异步解析 → 过期则清理新 Blob URL 返回 null → 清理旧 URL、记录新 URL、合并解析元数据与传入元数据 → 提交结果 → 返回规范化 meta。

**不变量**：① 任一时刻至多一个 parseResult 对应 currentBook；② 过期异步结果不得提交；③ 删书墓碑拦截在途 select；④ 整书保存不得用旧快照覆盖新进度。

---

## 4. 存储层、写队列与身份

### 4.1 `src/services/storage.ts`（IndexedDB，DB v3）

- Store：`books`（完整 BookData，index by-lastRead）、`bookMeta`（轻量元数据，index by-lastRead + by-sourcePath）、`highlights`/`bookmarks`（index by-bookId）、`settings`（单键）。
- 连接管理：`getDB()` 单例 `dbPromise`，处理 `blocked/blocking/terminated`（L58-112）。
- `saveBook`（L115-131）：同一 readwrite 事务原子写 `books`+`bookMeta`；剥离 `blob:` 封面。
- `getAllBooks`（L149-197）：读全部 meta（by-lastRead），用 `books` 的 key 差集做懒迁移；迁移"校验+写入同事务"；无效记录告警跳过。
- `updateProgress`（L246-273）：只写 bookMeta（避免反复反序列化大 books），NaN 归零，越界 clamp。
- 高亮/书签：`saveHighlight`/`saveBookmark` 在跨 store 单事务内验证 bookMeta 存在再写（孤儿防御），返回 false 表示未落库。
- `deleteBook`（L199-224）：单事务删 books/bookMeta + 游标删 highlights/bookmarks。
- 设置：`getSettings` 合并 DEFAULT 与 zod 校验后的部分；`saveSettings` 独立单键写（注释解释为何不入写队列）。

### 4.2 `src/utils/writeQueue.ts`

- `SerializedWriteQueue`：promise 链串行；每个任务 30s 超时（M7）；失败记录到 `failure`，`flush()` 在下一次屏障处 rethrow（M6）；reject 不毒化后续任务。
- 应用单例 `serializedWriteQueue`：整书保存、进度、高亮、书签、删书级联共用（H1）。

### 4.3 身份与元数据

- `src/utils/fileFingerprint.ts`：SHA-256（`crypto.subtle`）；非安全上下文 FNV-1a 兜底；空文本文件用 `name:size` 防碰撞。
- `src/utils/bookMetadata.ts`：`buildBookMetadata` 复用已有书架条目字段、保留进度。
- `src/schemas/reader.ts`：zod schema 校验 settings/bookMetadata/highlight/bookmark；`passthrough()` 容忍扩展字段；解析失败返回 null/{}（fail-safe）。

---

## 5. Markdown 解析管线

**入口**：`parseMarkdown(markdownText)`（`src/services/markdownParser.ts:108-332`），同步返回 `{html, toc, wordCount, readingTimeMinutes, plainText, searchText, frontmatter}`。

**顺序**：

1. `extractFrontmatter`（L72-103）：仅当首部 `--- ... ---` 且 YAML 解析为 mapping 才剥离；失败保留原文。
2. `processMath`（`markdown/math.ts`）：先保护 fenced/inline code → 渲染 `$$...$$` 与 `$...$` 为 KaTeX → 存 `mathMap` → 回填 code 块。占位符带 `crypto` 随机前缀。
3. `processObsidianHighlights`（`markdown/highlights.ts`）：保护 code → `==text==` → 转义后 `<mark>`。
4. `processWikiLinks`（`markdown/wikilinks.ts`）：保护 code → `[[doc#heading|alias]]` → 带 `data-*` 的 `<a>`。
5. `processFootnotes`（`markdown/footnotes.ts`）：保护 code → 收集 `[^id]:` 定义 → 行内引用转 `<sup><a>` → 文末追加脚注区（`parseInline` 渲染定义）。
6. `Marked` 自定义 renderer（L131-260）：heading（id/折叠按钮/锚点/收集 flatHeadings）、listitem（任务清单 checkbox）、code（Mermaid 容器 / hljs 高亮 / 复制按钮 / 保护 span + 旧注释标记）、table。
7. `marked.parse` → 回填 KaTeX 占位符（L265-268）。
8. `processObsidianCallouts`（`markdown/callouts.ts`）：平衡 blockquote 扫描 + 递归转 callout（深度上限 50），异常时降级原文（L273-277）。
9. `sanitizeHtml(rawHtml, MARKDOWN_DOMPURIFY_CONFIG)`（L281）。
10. 语料：从 `cleanHtml` 再去掉渲染装饰（标题锚点/脚注回链/脚注标题）→ `plainText = decodeHtmlEntities(replaceProtectedBlocks(...).replace(HTML_TAG_REGEX,' '))`；`searchText = buildMatchCorpus(cleanHtml)`（与注入侧同源，M1/M2 修复）。

**不变量**：① 预处理器只处理未净化 Markdown，最终 HTML 一定过 DOMPurify；② `plainText/searchText` 与注入语料同源；③ 所有占位符随机前缀避免与正文碰撞；④ callout/parser 异常不得让整篇文档不可打开。

**复杂度热点**：`hljs.highlightAuto` 对无语言代码块探测 9 种语言（L202-215）；每个预处理器都做一次全文 code-block 保护替换；`extractFrontmatter`/YAML 解析对超大 frontmatter 无上限；`buildHeadingTree` O(n)；正则大多线性但有回溯风险点（callout 扫描、code fence 正则）。

---

## 6. 高亮 / 搜索注入与净化管线

**入口**：`injectHighlightsSafely(html, highlights, activeSearchQuery?, format, expectedMatchCount?)`（`src/utils/documentStream.ts:181-455`）。

**流程**：

1. 无高亮无搜索 → 原样返回（L193-195）。
2. `replaceProtectedBlocks`（`utils/protectTokens.ts:47-136`）线性扫描标签，把 `pre/svg/style/script/`EPUB code`/Markdown code wrapper/Mermaid 容器/保护 span 整体替换为带随机前缀的注释占位 + 搜索分隔符 `\uE000`。
3. 把渲染装饰（标题 # 锚点、脚注回链、脚注标题）也临时替换为占位（L215-226）。
4. `HTML_TAG_SPLIT_REGEX` 切分 HTML，逐文本段 `buildEntityMap(seg)`（`utils/htmlUtils.ts:193-224`）得到 `{decoded, starts Int32Array, ends Int32Array}`；块级标签边界插入 `\n` 得到 `fullDecodedDoc`。
5. 高亮匹配：`forEachTextMatch`（Aho-Corasick，`utils/textMatches.ts:21-93`，空白归一并保留 UTF-16 偏移、按模式独立 occurrence）→ `addMarkToSegments` 二分定位文本段并用实体映射把 doc 偏移还原为 raw HTML 偏移 → 每段收集 MarkRange。
6. 搜索匹配：转义查询、空白变 `\s+`、正则全局扫描计数；只收集前 `maxLimit`（expectedMatchCount 或 60）条；与 expected 不一致时 warn。
7. 重建：每段按优先级（搜索 2 > 高亮 1）排序，高优先级先占位，低优先级被裁剪掉重叠区间（保留前后缀）→ 拼接 `<mark>`。
8. 单次正则回填本调用的 PROT/DECOR 占位符（函数替换器，防 `$&` 注入），删除 `\uE000`，最后按格式用 `sanitizeSafe` 二次净化（EPUB 配置显式补 `BLOCK_REMOTE_RESOURCES`）。

**净化**：

- `sanitizeConfig.ts`：共享 `SHARED_FORBID_TAGS/ATTR`；Markdown/EPUB 各自 ALLOWED_URI_REGEXP + BLOCK_REMOTE_RESOURCES。
- `sanitizeFactory.ts`：`createPurifier` 三级环境解析（浏览器预绑定 → 有 window 的工厂绑定 → 测试 jsdom；生产无 DOM fail-closed）；`sanitizeSafe` 每次按需 add/remove `afterSanitizeAttributes` hook，拦截远程自动加载资源（img/source/video/audio/track/embed/image/use/srcset/poster），并复制数组型 config 防跨调用污染；任何异常返回空串。

**不变量**：① 注入后的 HTML 不得含未净化内容；② 保护块内容逐字节还原；③ mark 不跨越保护块；④ 注入不改变正文文本（偏移映射正确）；⑤ 净化失败必须 fail-closed。

**复杂度**：整体 O(n + m + 匹配数)；内存主要来自实体偏移数组（每 UTF-16 单元 8 字节）与 `fullDecodedDoc` 字符串；`buildMatchCorpus` 与注入各做一次全量扫描。

---

## 7. 搜索服务与搜索结果导航

- `src/services/search.ts`：`searchDocument(book, plainText, chapters, query, mdSearchText)`（L45-116）纯函数。Markdown/TXT 用 `mdSearchText`（无则 plainText）+ 小写 `indexOf` 循环，最多 60 条，snippet 取前后 40 字符；EPUB 逐章 `getCachedChapterPlainText` 后同样循环。`getCachedChapterPlainText`（L13-38）LRU/预算缓存：500 项、总 8MB、单项 512KB。
- `src/hooks/useDocumentSearch.ts`：查询状态 + 结果列表；切书清空；`handleSearch` 同步调用服务；结果选择支持跨章 pendingNavigation + `pollAndScrollToElement(querySearchHighlightElement)`。
- `src/utils/readerNavigation.ts`：`pollUntil`（有界轮询 + cancel）、`queryHighlightElement`（CSS.escape 或精确属性比较）、`pollAndScrollToElement/Container`、`findActiveHeadingId`、`computeProgress`（EPUB 章节长度加权与等权回退）。

---

## 8. EPUB 解析服务

**入口**：`parseEpub(fileOrBlob, decompressionLimits?)`（`src/services/epubParser.ts:209-701`），异步返回 `{metadata, chapters, toc, coverBlobUrl, blobUrls}`。

**流程**：

1. `JSZip.loadAsync` → 解压预算追踪器（单条目 64MB / 总量 1GB，按 ZIP 声明大小累计，L13-21、L150-176）。
2. 读 `META-INF/container.xml` → `rootfile full-path` → `resolvePath` 归一化 → 读 OPF。
3. 解析 metadata（title/author/description）、manifest（id→href/mediaType/properties）、cover（EPUB3 cover-image → EPUB2 meta[name=cover] → id 含 cover 启发式）。
4. 图片按引用**按需**解码为 Blob URL（`ensureImageBlobUrl`，L334-362），缓存 resolved/raw/decoded 多种键；封面优先解码。
5. TOC：EPUB3 NAV（`pickTocNav` 优先 epub:type/type/id=toc，递归 OL）→ 失败回退 EPUB2 NCX（navPoint 递归）；`makeTocId` 基于 (kind, href, hash, title, occurrence) 生成稳定唯一 id（M4 修复）。
6. spine：逐 itemref 读章节（单章失败 warn 跳过），提取 h1/h2/h3/title 作章标题，重写 `img/image` 的 src/href/xlink:href 为 Blob URL（外部/data/blob 保持），`use` 引用同理，`[style]` 里的 `url()` 预解析后重写；`body.innerHTML` 经 `sanitizeEpubHtml`；章节 id 重复时派生 `${idref}-spine-${order}`。
7. 全部章节失败 → 抛错；无 TOC → 用 spine 生成默认 TOC；返回结果。

**不变量**：① 资源引用不得逃出 zip 根（`resolvePath` 对 `..` 做栈保护）；② 未解析的相对资源置空，防本地文件读取；③ 章节 HTML 必须净化；④ 失败时清理已创建 Blob URL；⑤ 预算超限中止解析。

**性能点**：全书章节一次性解析；每章内 img/use/style 串行 await；图片解码发生在打开书籍路径上（非真正懒加载）。

---

## 9. 纯文本（TXT）解析

`src/services/textParser.ts:15-41`：换行归一 → 双换行分段 → 每段 `escapeHtml` + 段内 `\n`→`<br>` → 包 `<p>`；`plainText/searchText` 为归一空白后的原文；toc 空、frontmatter null，返回结构与 MarkdownParseResult 同构，因此 Viewer/搜索/高亮/TTS/进度无格式分支。

---

## 10. TTS 子系统

- `src/services/tts.ts`（单例 `ttsService`）：
  - 分句 `splitTextIntoSentences`（L15-83）：优先 `Intl.Segmenter(['zh','en'])`；失败用保护小数/版本号的正则；超长句（>200 字）再按标点/宽度切。
  - 状态机：`state{isPlaying,isPaused,currentText,progress,currentSentence}` + 订阅者集合；`currentRequestId` 递增作废旧回调；`activeUtterance`；`consecutiveRecoveries` 上限 3；`lastUtteranceActivityAt` + 10s keepAlive 间隔的 15s 静默看门狗（L138-154）。
  - 播放：`startReading` → 逐句 `speakSentence`（每次 `synth.cancel()` 后新建 utterance，`onstart` 清恢复计数、`onend` 推进、`onerror` 区分外部 cancel → recoverPlayback）；`speakSample` 独立路径；`pause/resume/next/prev/stop`。
  - 设置同步：rate/pitch 变更 150ms 后重启当前句；voice 按 name/voiceURI 匹配。
- `src/contexts/TTSContext.tsx`：桥接 settings/Reader，切书切章 stop，EPUB 连读拼接。
- `src/hooks/useSettingsTts.ts`：设置面板内加载系统 voices、订阅状态、同步参数。
- `src/components/TtsPlayer.tsx`：底部长条控件（显隐由 usePresence）。

---

## 11. Mermaid 子系统

- `src/services/mermaidService.ts`：
  - 惰性 `initMermaidOnce`：`securityLevel:'strict'`、`suppressErrorRendering:true`、fontFamily/flowchart 等。
  - 缓存：`svgCache` 容量 120，key = `${dark|light}:${code}`。
  - 队列：`renderQueue` promise 链 + `scheduleRender`；每个任务返回 `{callerResult, renderSettled}`：调用方结果与 callerTimeout（默认 15s）竞速，队列推进等 `allSettled(underlying) | hardLimit(15s)`，之后清理 mermaid 临时 DOM。
  - 迟到结果：caller 超时后成功仍会写入缓存并通过 `onLateSettled` 投递给仍在等待的容器。
  - `sanitizeSvg`：先抽出 `<style>`（DOMPurify 不允许 style），用 SVG profile + 白名单净化，再用字符串级 `scopeCss` 将 CSS 作用域限定到 `[data-lumi-diagram]`、剥离注释/@import/远程 url()，`<` 转义后回填 `<style>`；无 `<svg>` 根则不回填。
- `src/hooks/useMermaidHydration.ts`：扫描 `.lumi-mermaid-container`；禁用时显示源码；命中缓存/已渲染同主题直接返回；否则标记 loading + 队列渲染；MutationObserver 只对新增相关节点做 rIC(300ms 兜底)/setTimeout 合并扫描。
- `src/components/MermaidDiagram.tsx`（组件级渲染，测试/复用）、`MermaidModal.tsx`（全屏缩放/拖拽，innerHTML 前再次 `sanitizeSvg`）。

---

## 12. 双 Viewer 与交互 hooks

### 12.1 MarkdownViewer（`src/components/MarkdownViewer.tsx`）

- 数据：优先 props（`htmlContent`），否则 ReaderContext 的 `mdParseResult`；settings/highlights/search 均 props 优先。
- `processedHtml = injectHighlightsSafely(htmlContent, highlights, query, 'markdown', expectedMatchCount)`（用 useMemo，依赖 4 项）。
- 子 hook 分工：
  - `useMarkdownScrollProgress`：容器 scroll 监听 + rAF；标题位置缓存（rebuild 时一次性 getBoundingClientRect，ResizeObserver/contentVersion 变化重建）；整数进度回调；每帧 `persistProgress`；初次滚动恢复（100ms）。
  - `useMarkdownContentEvents`：委托 click/change — 复制按钮、Mermaid 复制/缩放/重试、标题折叠、WikiLink 同文档/跨文档跳转、脚注引用/回链；独立 click 监听拦截外链/锚点/相对链接。
  - `useMermaidHydration` + `useMermaidModal`：图表水合与全屏弹窗。
  - `useMarkdownTextSelection`：mouseup 选区边界/保护块检查、occurrenceIndex 计算、回调、重设原生选区。
  - `useMarkdownFolding` / `useMarkdownTaskList`：折叠与任务勾选的 DOM 状态（按 heading id / checkbox 序号保存，内容重渲染后恢复）。
- 内容组件 `MarkdownViewerContent`：`dangerouslySetInnerHTML` 用 memo 化对象，避免进度重渲染重置 innerHTML；pendingAnchor 150ms 后定位并高亮。
- `FrontmatterPropertiesCard`：属性卡（数组稳定 key、tag 徽标、布尔徽标）。

### 12.2 EpubViewer（`src/components/EpubViewer.tsx`）

- props/context 双轨取值（`resolveOverride`）；`chapters/currentChapterIndex` 可测试注入。
- `processedHtml`：过滤本章 highlight（按 chapterHref 匹配）后 `injectHighlightsSafely(..., 'epub')`。
- `useEpubScrollProgress`：章节字符长度加权进度；scroll rAF；初始位置冻结 ref 恢复（120ms，用户先滚动则取消）；章节切换取消 pending rAF 并重置进度。
- `useEpubNavigation`：内链拦截（外部/data/blob/相对/跨章/页内 hash），`scrollToHashAfterRender` 50ms×15 有界轮询 + rAF；pendingAnchor 变化重新触发。
- `useEpubTextSelection`：同 Markdown，但按章节语料计算 occurrenceIndex。
- 章节页眉/分页组件；`EpubChapterPagination` 上/下一章按钮。

---

## 13. 标注 / 书签 / 导出

- `useHighlights`（`src/hooks/useHighlights.ts`）：切书加载（bookId 校验）、清空；`handleAddHighlight`：trim/重复检测（状态 + 在途 Set）→ 构造 Highlight（id=时间戳+随机、chapterHref、occurrenceIndex、range）→ `createBookGuard.run` 包裹 `serializedWriteQueue.run(StorageService.saveHighlight)`；孤儿防御 false → 提示未保存；refetch 失败本地补插；导出 Markdown。
- `useBookmarks`：同构；`handleAddBookmark` 用 `computeProgress`（EPUB 传章节长度权重）保存进度/章内百分比；选择书签按 chapterIndex+localPercent 精确定位，回退章节标题匹配、等权位置。
- `usePollCleanup`：单 cancel handle 生命周期。
- `exporter.ts`：生成 Markdown 笔记 Blob、`sanitizeFilename`、a[download]、120s 后 revoke，beforeunload 兜底。
- `withBookGuard.ts`：mutate 前后校验 bookId，返回 success/mutate_error/refetch_error/book_switched/no_book。

---

## 14. UI 外壳、设置与可访问性载体

- `Sidebar`（622 行，`React.memo`）：5 个 Tab（大纲/书架/搜索/笔记/书签）全部内联；TOC 递归渲染 + 活跃态遍历；Ctrl+F 监听；删除书用原生 `confirm`；列表项多为 `div+onClick`。
- `Header`：品牌、打开文件、书签、TTS、主题循环、设置、窗口控制（frameless 三色按钮）。
- `BottomBar`：进度条（ProgressContext）、字数/阅读时长、回到顶部。
- `DropZone`：拖拽/点击打开、格式与大小提示、示例书、最近阅读。
- `ToastHost` + `useToast` + `toastBus`：全局 toast 单一出口，2.5s + 120ms 淡出，队列语义为"替换当前"。
- `ErrorBoundary`：捕获渲染异常，支持 resetKey/fallback/onError；默认 fallback 提供重试/刷新。
- `SettingsModal` + 4 个 Tab：排版（5 预设 + 字体 + 7 组 slider）、外观（5 主题 + Mermaid 开关）、语音（voice 选择/语速/音调/试听）、快捷键指南；`useSettingsTts`/`useSettingsReset` 提供状态与副作用。
- 模态（Settings/Help/Mermaid）均无 `role="dialog"/aria-modal`/焦点陷阱；Escape 由各组件或全局 useHotkeys 处理。
- `index.css`：5 套主题 token、阅读排版、KaTeX、高亮色、搜索 mark、远程资源占位、选择工具栏、模态/Toast/侧栏/TTS/属性卡动画（支持 prefers-reduced-motion）；`@font-face` 引入 3 个自定义 CJK OTF。

---

## 15. 构建 / 测试 / CI / 打包

- **Vite**（`vite.config.ts`）：React、`vite-plugin-electron`（main + preload 两个子构建）、renderer 插件；`devCspPlugin` 仅 serve 注入放宽 CSP；`cjsPreloadPlugin` 用正则把 preload 产物的 ESM import/export 改写为 CJS（并在顶层重复注册）；manualChunks 拆 vendor/markdown/math/diagram/epub/icons；`chunkSizeWarningLimit:1200`。
- **TypeScript**：三份 tsconfig（src / node / electron），strict。
- **ESLint**：`eslint.config.js` 覆盖 src/tests/electron，`--max-warnings 0`。
- **测试**：Node Test Runner + vite-node；`tests/index.test.ts` 做注册守卫（磁盘测试文件 vs 注册列表）、汇总、退出码；文件按 src 目录镜像。
- **CI**（`.github/workflows/ci.yml`）：quality job（install → lint → type-check → test → build，Node 22，20min 超时）+ package-smoke job（push 时 electron-builder --linux --dir）。
- **Husky**：pre-commit lint-staged；pre-push type-check。
- **electron-builder**：Windows nsis/portable + macOS dmg/zip，文件关联 md/markdown/epub/txt，安装器自定义位图由 `build/generate-installer-assets.js` 生成、图标由 `scripts/generate-icons.mjs` 生成。
- **产物**：renderer 多个 chunk（markdown ~1MB、index ~0.9MB、diagram ~0.7MB）；main 828KB；preload 2.5KB；字体 83.2MB；dist 总计 91.73MB。
