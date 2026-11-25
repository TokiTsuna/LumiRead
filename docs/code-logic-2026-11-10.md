# LumiRead 代码逻辑总览（2026-11-10 基线 84dcf5b）

> 按运行时分层描述各模块的职责、输入输出、数据流、状态机、不变量与失败语义。`文件:行` 是 HEAD `84dcf5b` 的阅读坐标，不是 API 承诺；本文不列缺陷，每节末「薄弱点」只标风险面。上一版（baseline `c8b37ec`）见 [code-logic-2026-11-09.md](code-logic-2026-11-09.md)，差异见 §16。术语遵循 [CONTEXT.md](../CONTEXT.md)。

## 0. 全局架构

```
┌ 主进程 main.ts(277) ─────────────────────────────┐
│ frame:false / contextIsolation / sandbox / 无 node │
│ 单实例锁、second-instance、open-file、argv 冷启动   │
│ stat → 500MB(EPUB)|50MB(文本) → readFile → 解码     │
│ 策略全在 policy.ts（纯函数，不 import electron）    │
├ Preload preload.ts + openFileDispatcher.ts ──────┤
│ contextBridge 最小面；app:openFile → Set + 队列     │
├ 渲染 src/ ───────────────────────────────────────┤
│ main.tsx → ErrorBoundary → AppProviders → App 外壳  │
│ 5 Provider: UI/Reader/Progress/Annotations/TTS      │
│ 双 Viewer(ADR-0002) + services/utils 纯函数          │
└───────────────────────────────────────────────────┘
构建: main ESM + preload CJS + renderer；katex/mermaid 动态 chunk
```

**五原则**：① 渲染进程只经 `window.electronAPI` 触达系统能力。② HTML 只有两个产生点，都必须过 `sanitizeSafe`（失败返回空串）。③ 所有 IndexedDB 写共用 `serializedWriteQueue` 单例（`writeQueue.ts:116`）。④ 渲染按格式分离、能力按纯函数共享。⑤ 测试必须登记到 `tests/index.test.ts:8`，否则入口抛错（`:166`）。

## 1. Electron 平台边界、Preload 与安全

**进程模型**：`frame:false`、`contextIsolation:true`、`sandbox:true`、`nodeIntegration:false`，preload 为 `dist-electron/preload.cjs`（`main.ts:138`）。`whenReady`（`:248`）先设 fail-closed 权限策略（`:252`），再入队 argv 冷启动文件并建窗；加载失败弹框退出（`:173`）。单实例锁（`:82`）与 `second-instance`（`:86`）把 argv 文件读成 payload 推送。

**六个 IPC 通道**由 `createIpcHandlers(deps)` 注册（`policy.ts:243`；另有 `window:stateChange`、`app:openFile` 推送）：`window:*` 四通道仅在 sender === 主窗口 webContents 且未销毁时生效，否则静默丢弃（`:171`）；`shell:openExternal`（`:197`）只放行 `http/https/mailto/tel`；`dialog:openFile`（`:209`）在任何异常/越权/扩展名不符时返回 null。安全边界只有 `isTrustedSender` + `getWindow`（`main.ts:221`）。

**策略**：扩展名白名单唯一一份（`policy.ts:17`）；上限 500MB/50MB，相等放行、+1 拒绝（`:52`）；导航（`:73`）dev 只允许同源、生产必须 `file:` 且规范化路径等于 `dist/index.html`；`will-navigate` 拒绝后只把白名单外链交系统浏览器（`main.ts:190`），新窗口永远 deny（`:206`）。

**payload**：`readFilePayload`（`main.ts:58`）stat→限额→readFile；EPUB 走 `buildBinaryPayload`（`filePayload.ts:30`），**只有 Buffer 覆盖整个底层 ArrayBuffer** 才零拷贝，否则按 view 切片复制；文本走 `decodeTextBuffer`（`textEncoding.ts:314`，BOM→严格 UTF-8→jschardet 64KB 采样→CJK 回退链）。payload 不进长期状态；`path` 只用于 `by-sourcePath` 复用条目，不参与书籍 id。

**Preload**（`preload.ts:17`）暴露 9 个薄封装；事件不丢靠模块顶层 `ipcRenderer.on('app:openFile')`（`:13`，早于 React 挂载）+ dispatcher（`openFileDispatcher.ts:34`）：Set + 无界队列，首个订阅者 FIFO drain、单 handler try/catch。

**CSP**（`index.html:7`）：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-src 'none'`；dev 由 `devCspPlugin`（`vite.config.ts:7`）注入 `unsafe-inline` 与 `ws:/http:`。

**不变量**：仅主窗口能触发 IPC；导航永不离开应用页面；大小两侧各校验；扩展名白名单唯一。**薄弱点**：队列无界且无重放确认；重启路径"读完整文件再判断"；导航判定做字符串路径相等，符号链接退化为拒绝。

## 2. 状态层：5 Provider + App 外壳

组合顺序固定（`AppProviders.tsx:10`）：`UI → Reader → Progress → Annotations → TTS`，依赖单向。

**UIProvider**（369 行）设置读取（`:140`）用 `getSettingsResult()` 三态：ok/empty → `merged = pending?{...loaded,...pending}:loaded`，**基线取 loaded**（加载不覆盖库值，加载前改动由防抖 effect 补写）；error → 置 error + toast，绝不把默认值当已读取。写库（`:178`）在状态非 ok/empty 时 return，与基线等值（`isEqualSettings`，`:67`）取消未决写，否则 250ms 防抖；卸载事件同步 flush（`:208`）。主题（`:284`）给 `html.dark` 与 body 单 `theme-*`；模态注册表（`:120`）的 `isAnyModalOpen` 是 `useHotkeys` 隔离快捷键的唯一依据。

**ReaderProvider**（485 行）refs 含 `loadSeqRef`（时序令牌）、`activeBlobUrlsRef`、`deletedBookIdsRef`（墓碑）、`currentBookRef`、进度节流三件套。`persistProgress`（`:324`）从 ref 读书（不放 currentBook 进依赖），距上次成功写 ≥1500ms 立即入队否则 200ms 防抖。`writePendingProgress`（`:138`）**先清空 pending** 再写库，成功后仅当三值真变才新建对象（否则返回原引用，`:156`），失败时仅当「无更新 pending + 同书 + 未墓碑」回填后 rethrow。`flushPendingProgress`（`:216`）返回 `settleQueueFailureForBarrier()`（`:84`，只 await flush 并 warn、**不弹 toast**：队列 failure 与来源无关，C-67）。`resolveLatestProgress`（`:246`）= pending > currentBookRef（B-18）。

**ProgressProvider**（61 行）把状态与 setter 分两个 context（`:7`），只写不读的 Viewer 不因进度重渲染；`resolveInitialProgressSync`（`:21`）仅在书 id 变化或关书时灌入进度。**TTSProvider**（320 行，见 §10）切书切章先取消准备再 stop。

**App 外壳**（305 行）：`resolveViewerSelection`（`:36`）按 format 显式分派，EPUB 缺解析结果返回 unavailable 占位（`:56`）而不回落残留 Markdown。Header/Sidebar/主区/BottomBar 各包 `WidgetBoundary`（`:106`，单 widget 崩溃只替换自身并提供「回到书架」）；Viewer 外层完整 ErrorBoundary，`resetKey` 与 `key` 均为 `${bookId}-${openSequence}`。**StrictMode**（`main.tsx:34`）下初始化 effect 有 `cancelled/initialSeq` 守卫、订阅型 effect 返回退订。

**不变量**：至多一个 parseResult 与 format 匹配；Provider 单向依赖；settings 读取失败不写库；进度回调只在三值真变时换引用。**薄弱点**：两 context 全字段依赖，性能靠调用侧自律；"只在换书同步"依赖 id 比较，同 id 换内容会静默失效。

## 3. 文件打开 / 书架 / 生命周期管线

动作全在 `useBookFileActions.ts`（866 行）：`openFilePayload`（`:268`）、`handleFileLoaded`（`:402`）、`handleOpenFilePicker`（`:503`，对话框失败域与加载失败域分离，M26）、`handleSelectBook`（`:663`）、`handleDeleteBook`（`:783`，返回 boolean，C-20）。

**打开时序**：flush → `payload.isBinary` 为主判据（`:271`）→ `beginOpenSeq`（`:92`，`++loadSeqRef` 并清 anchor）→ 指纹 → **每个 await 后 seq 不符即 return** → 解析 id（先 `book-${fingerprint}`，再按 `payload.path` 查 by-sourcePath，命中改用命中条目 id；注释承认是 best-effort，同路径换文件会串进度/标注）→ `buildBookMetadata` → Markdown 先 `await preloadKatex()`（B-20）→ loader → `persistLoadedBook` → `refreshBooks(seq)`。`persistLoadedBook`（`:141`）用 `buildBookToSave` 合并最新进度后入队 saveBook，成功清墓碑、失败只 toast。

**进度合并** `buildBookToSave`（`:59`）：pending > liveBook > fullBook，三者 id 必须匹配，返回副本（M2）。**从书架打开**：登记 `inFlightBookIdRef`（C-27）→ flush → `beginOpenSeq` → **两段式读取**（M1：节流写只落 meta）→ seq/墓碑校验 → 幽灵 meta 走 toast + 写队列 deleteBook + refresh（C-12）→ `applyBookMetaProgress`（`:28`）→ 解析（失败不记为最近阅读）→ **只写 bookMeta**（B-23）。

**删除**：先加墓碑 → 仅当在途 select 目标是本书才 `loadSeqRef++`（C-27）→ flush → 写队列 deleteBook。结果未知（WriteAborted/WriteTimeout，C-28）时保留墓碑 + toast + false，其他失败清墓碑 + false；删当前书时清 search/mermaid 缓存、revoke Blob URL、重置 8 个状态字段。

**加载器**（302 行）：`loadMarkdownContent`（`:119`，同步）先解析后清理（失败不销毁当前书资产），再 revoke 旧 URL、清 search/mermaid 缓存（C-30），用 `applyLatestProgress(metadata, latest, countTocNodes(toc))` 覆盖点击时快照（Markdown 章节索引指向展开后的 TOC 节点序，`:60`）。`loadEpubBlob`（`:202`，异步）在 seq 过期时先 `cleanupEpubBlobUrls(result.blobUrls)` 再返回 null，随后替换 activeBlobUrlsRef、clamp 章节、合并元数据并提交。

**不变量**：至多一个 parseResult 对应 currentBook；过期异步结果不得提交且必须回收 Blob URL；墓碑拦截在途 select；整书保存不得用旧快照覆盖新进度。**薄弱点**：两条打开路径是两份高度相似的代码；by-path 复用 id 是启发式；flush 屏障依赖各写入方自行上报失败。

## 4. 存储层、写队列与身份

**storage.ts**（551 行，DB v3）：store（`:5`）为 books、bookMeta（by-lastRead + by-sourcePath）、highlights/bookmarks（by-bookId）、settings（单键）；v2→v3 补建索引（`:183`）。`openDatabaseWithTimeout`（`:172`）给首次开库 10s 一次性超时，超时抛 `StorageUnavailableError` 并关闭迟到连接。`runTransactionWithTimeout`（`:110`）超时先 `tx.abort()` 再抛 `WriteAbortedError`（结果确定），基础 25s（略小于队列 30s）、大书每 10MB +5s 上限 120s。

`saveBook`（`:269`）同事务原子写双 store 并剥离 `blob:` 封面；`saveBookMeta`（`:295`）只写 meta。`getAllBooks`（`:319`）用 books 键差集做**懒迁移**（L3）：同一 readwrite 事务里逐条 get + `parseBookMetadata` 校验后 put（校验与写入同事务，否则复活幽灵 meta）。`updateProgress`（`:416`）只写 meta 的读改写；孤儿防御（`:450`）让标注写入在跨 store 单事务内先验证 bookMeta，缺失返回 false；`deleteBook`（`:369`）单事务删双 store + 游标删标注；设置（`:521`）走三态读取（B-09）且不入写队列。

**writeQueue.ts**（116 行）：`run` = `race(task, timeout(30s))`；`chain` 只推进不 reject，首个失败存入 `failure`；`flush()` 在链尾插屏障，取走并重置 failure、有则 rethrow——"报告一次、不毒化后续"。`WriteTimeoutError`（`:30`）只表示"调用方不再等待、**结果未知**"；可 abort 的 IDB 写抛 `WriteAbortedError`（结果确定）；`isWriteTimeoutError`（`useBookFileActions.ts:167`）把两者归一类用于删书保留墓碑。

**身份/schema**：fileFingerprint 优先 crypto.subtle SHA-256，非安全上下文退 FNV-1a，空文本改用 `name:size`；书籍 id = `book-${fingerprint}`。`bookMetadata.ts:17` 复用 existing 的进度与书架字段，只刷 title/format/size 与 `sourcePath ?? existing.sourcePath`。四个 zod schema 全 `.passthrough()`，`parseSettings`（`:90`）**按字段**校验（非法字段 warn 丢弃、其余保留，C-68）；highlight.text ≤ 10000（B-28），未知枚举值使整条记录被丢弃。

**不变量**：全局一连接一写链；进度以 meta 为准；标注写入必须同事务验证 meta；schema 失败必须丢弃。**薄弱点**：双 store 只在 saveBook 内原子，另两个写入口只写一侧；懒迁移逐条 get 无批量上限；`.passthrough()` 让 schema 漂移不可见。

## 5. Markdown 解析管线

`parseMarkdown(text)`（`markdownParser.ts:108-341`，**同步**）。

1. `extractFrontmatter`（`:72`）：只在首部 `---…---` 且 YAML 为 mapping 时剥离；失败或非 mapping 整体保留原文（M6）。
2. `processMath`（`markdown/math.ts:61`）：先 `protectCodeBlocks`，再把 `$$…$$` 与 `$…$`（正则带守卫：`$` 后不接数字，故 `成本$5，售价$10` 保持字面）替换成 `%%KATEX_*_<rand>_<n>%%`；`mathMap` 存 HTML、`mathTextMap` 存原始公式。KaTeX 是动态 chunk：`preloadKatex()`（`:30`）缓存 import promise，未预加载而含公式时抛 `KatexNotReadyError`（`:56`），**不静默降级**。
3. 高亮 `==x==` → mark；WikiLink `[[doc#h|alias]]` → 带 data-wikilink-* 的 a；脚注（`footnotes.ts:8`）收集 `[^id]:`、引用转 sup/a、文末追加脚注区与 ↩ 回链。
4. 自定义 renderer（`:131`）：heading 的 `id=heading-N`（文档序）+ 折叠按钮（aria-expanded）+ `#` 锚点 + `.heading-text`，TOC 标题把 KaTeX 占位符换回原文；task listitem → `input.task-list-checkbox`；mermaid → `.lumi-mermaid-container`（data-mermaid-code 编码、rendered=false），其余 code → hljs.highlight（显式语言命中才用，否则 highlightAuto 只探 9 种）；两者都夹在 LUMI 注释与 `data-lumi-protect-*` 之间。
5. `marked.parse` → 函数替换器回填 KaTeX 占位符。
6. `processObsidianCallouts`（`callouts.ts`）：平衡 blockquote 扫描，只有"块内第一个 p 的段首"是 `[!TYPE]` 才转换（M5），`+`/`-` → details，递归深度上限 50（M34），异常降级原文（`:282`）。
7. `sanitizeHtml(rawHtml, MARKDOWN_DOMPURIFY_CONFIG)`（`:290`）——唯一安全边界。
8. 语料（`:301`）：plainText = 去装饰 + 保护块换空格 + 剥标签 + 解实体；`searchText = buildMatchCorpus(cleanHtml)`，与注入侧同一构造函数（M2/C-16）。

**占位符协议**：代码 `%%LUMI_<NS>_<hex>_<i>%%`（`protectCodeBlocks.ts:172`，单次全局正则回填）、KaTeX `%%KATEX_*%%`、注入期 `<!--__LUMI_<hex>_PROT|DECOR_<i>__-->`；前缀来自 crypto.getRandomValues(8)。protectCodeBlocks（F-D06-04/08）单次线性扫描：围栏 ≥3 同字符反引号/波浪号、闭合须同字符且不短于开启，**未闭合围栏视为到 EOF 都是代码**。

**不变量**：预处理器只处理未净化 Markdown，最终 HTML 必过 DOMPurify；plainText/searchText 与注入语料同源；占位符随机前缀 + 单次回填；callout 异常不得让文档打不开。**薄弱点**：整条管线同步，大文档的 highlightAuto 与 callout 扫描全在主线程；未闭合围栏会吞掉后文。

## 6. 高亮 / 搜索注入与净化管线

`injectHighlightsSafely(html, highlights, query?, format, expectedMatchCount?)`（`documentStream.ts:372-681`）：

1. 无高亮且无查询 → 原样返回（`:384`）。
2. **保护块**（`:398`）：换出 `pre/svg/style/script/.code-block-wrapper/.lumi-mermaid-container`（MD）或 `pre/code/svg/style/script`（EPUB），换成 `<!--__LUMI_<rand>_PROT_<i>__-->` 并前置 `\uE000`；选择器集合是单一事实源（`protectTokens.ts:47`），与划词 hook 共用（B-07）。
3. **装饰剥离**（仅 MD）：标题 `#`、脚注回链、脚注标题 → DECOR 占位（进语料会污染偏移，但必须留在输出，L7）。
4. **切分/实体映射**：`HTML_TAG_SPLIT_REGEX` 切分，每段 `buildEntityMap`（`htmlUtils.ts:193`）得 Int32Array 逐 UTF-16 单元的 raw 起止，跨块级标签插 `\n`。
5. **高亮匹配**（`:523`）：过滤空文本与超 10000 字符（B-28）；`forEachTextMatch`（Aho-Corasick：空白归一但偏移留原坐标，每 pattern 非重叠推进）；按 occurrenceIndex 过滤。
6. **搜索匹配**（`:551`）：`maxLimit = expectedMatchCount ?? 60`；`forEachCorpusMatch` 与 searchDocument 同一扫描器（C-16），data-search-index 不会漂移；全量计数只收集前 maxLimit 条。
7. **重建**（`:595`）：二分定位 mark 落到哪些段，用 starts/ends 还原 raw 偏移；按 priority desc 排序，搜索(2) 先占位、高亮(1) 被裁成前后缀。
8. **回填/清理/二次净化**（`:665`）：函数替换器回填本调用 PROT/DECOR（`$&` 不被解释）→ 删 `\uE000` → 按格式二次净化（EPUB 版补 mark/data-*/title 与 BLOCK_REMOTE_RESOURCES，M33）→ `sanitizeSafe`。

**净化层**：`createPurifier`（`sanitizeFactory.ts:141`）三级环境解析（浏览器预绑定→有 window 绑工厂→Node 显式 JSDOM），生产无 DOM 时 PROD 分支直接抛错（fail-closed 且可摇树）；`sanitizeSafe`（`:191`）每次按需挂 afterSanitizeAttributes hook（远程阻断 + CSS 声明过滤）并在 finally 摘除，异常返回空串。远程判定用 WHATWG URL（识别 `//host`、`\\host`、`https:host`），命中删属性；srcset 任一候选远程即整条删除。

**sanitizeConfig**：共享 forbid 表（script/iframe/object/embed/form + 内联事件，M10）；BLOCK_REMOTE_RESOURCES 与 SANITIZE_STYLE_ATTRS 两边都开。**CSS 声明级白名单** `sanitizeCssDeclarations`（`:245`）：按 `;` 切分（括号深度 0 且引号外），属性名须在约 90 个属性或 11 个前缀内；值拒绝控制字符/expression(/javascript:/@import，url() 必须 data: 或 blob:；position/inset/z-index/transform 等不在白名单（防 UI redressing 的核心）。

**不变量**：注入后必须二次净化且不丢 BLOCK_REMOTE_RESOURCES；保护块逐字节还原、mark 不跨块；注入不改正文、偏移可逆；净化失败 fail-closed；语料与注入同源同扫描器。**薄弱点**：每段建 Int32Array 并拼全文语料，高亮一变就重跑；"计数全部、只注入部分"依赖搜索结果严格同源。

## 7. 搜索服务与结果导航

search.ts（168 行）：`getCachedChapterPlainText`（`:21`）以 `[bookId, chapter.id]` 为键、缓存值含 html 用于失效，单条 >512KB 不入缓存、上限 500 条/8MB；语料即 `buildMatchCorpus(html,'epub')`。`searchDocumentOutcome`（`:150`）：MD/TXT 用 `mdSearchText ?? plainText` 全量计数只留前 60 条；EPUB 逐章扫描且**分层上限**（每章 20/全书 60，计数继续，避免一章吃光名额）；snippet 取命中前后各 40 字符。

useDocumentSearch（166 行）：`searchBook` 由 id+format 构造并 memo（C-32）；切书清 pending/轮询/章节缓存（`:55`）；`handleSearch`（`:65`）先取消防循 + navId++。结果选择（`:93`）：EPUB 跨章写 `pendingNavigationRef{targetChapter,matchIndex,navigationId}` 后切章；同章/MD 先 `revealFoldScope`（折叠区 mark 无 client rect，scrollIntoView 静默失效）再 `pollAndScrollToElement(5×150ms)`。pending effect（`:134`）只在章节到达且 navigationId 匹配时执行。

readerNavigation（327 行）：`pollUntil`（`:38`）有界轮询 + cancel；`queryHighlightElement`（`:81`）优先 CSS.escape；`revealFoldScope`（`:142`）最多点 10 次最近折叠标题按钮；`computeProgress`（`:244`）EPUB 按章长加权、缺权重等权，`resolveWeightedProgress`（`:294`）是其反解。

**不变量**：每条结果带 matchIndex，注入侧按同序号生成 data-search-index；计数与渲染数分离且侧栏显示真实总数；跨章 pending 只被最新导航消费。**薄弱点**：EPUB 首查在主线程遍扫全书；跨章状态机分散在 hook ref 与章节 effect 两处。

## 8. EPUB 解析服务

`parseEpub(fileOrBlob, limits?)`（`epubParser.ts:791-1367`）。

**解压预算（S4）**：单条目 64MB/总量 1GB。`createDecompressionBudget`（`:666`）用 internalStream 的 data 事件逐 chunk 累加，超限 `stream.pause()`（JSZip 无 abort API）+ 抛 `EpubBudgetExceededError`；**声明值不可信**，只用于解压前快速失败提示；失败条目的已读字节全回滚。

**容器/元数据**：JSZip → container.xml → rootfile full-path → resolvePath → OPF；元数据按 `metadata>title|dc:title` 等回退（默认「未知书名/作者」）；manifest 识别 nav property 与 NCX media-type；封面三级回退（EPUB3 cover-image → EPUB2 meta name=cover → id 含 cover），封面立即解码、其余按引用按需解码。

**资源重写**：`planChapterResources`（`:390`）只收集不改 DOM，产出 6 类目标（img/image、use 的 hash、[style] 的 url()、source/video 等 src、poster、background（C-02）、srcset），按 resolvedPath 去重。`decodeResourceRefs`（`:987`）按 6 条一批 allSettled、**先等整批 settle 再抛**；`ensureImageBlobUrl`（`:938`）用 4 个查找键并让并发引用共享同一 promise。`applyChapterResourcePlan`（`:505`）命中写 blob URL、**未命中把 src/href/xlink 置空**（阻断相对路径回退本地文件）。

**章节样式（B-17）**：收集 head style 与 zip 内 stylesheet（`:1015`），去注释/@import/含 expression 或远程 url 的声明，把相对 url 换 blob（解析失败整条声明删除），`scopeEpubCss`（`:345`）给选择器前缀 `[data-epub-chapter="epub-chapter-N"]`（html/body/:root 映射容器自身）。拼接在 sanitize **之后**，`<` 转 `\3c `，正文包在 `div[data-epub-chapter]`（`:1300`）。

**TOC/spine**：NAV（`:1071`）先 `pickTocNav`，递归 ol/li 且深度 50/节点 20000 上限（C-71），`makeTocId`（`:1063`）= kind + 编码后的 (href,hash,title) + occurrence；NCX 回退递归 navPoint。spine（`:1197`）逐 itemref，单章解码失败只 warn 跳过（预算错误 rethrow），标题按 h1→h2→h3→title 取（M4：title 常是书名），取 body.innerHTML 后 sanitizeEpubHtml，id 重复时派生 `${idref}-spine-${order}`；全部章节失败抛错（L6）。

**解码/失败**：`decodeZipText`（`:758`）严格 UTF-8 → 锚定编码提示（只认开头 1KB 的 XML 声明或 body 前的 meta charset）→ 共享解码管线；`resolvePath`（`:105`）用栈处理 `..` 永不逃出 zip 根；parseEpub 抛出时先 `cleanupEpubBlobUrls` 再 rethrow。

**不变量**：资源不得逃出 zip 根、未解析相对资源置空；章节 HTML 必须净化且样式在净化后拼接并转义 `<`；预算按实际字节；失败/过期回收 Blob URL；章节 id 书内唯一。**薄弱点**：全书章节串行处理，大书首开慢且不可中断（无 AbortSignal）；imageMap/blobUrls 只增不减；scopeEpubCss 是字符串启发式。

## 9. 纯文本（TXT）解析

`parsePlainText(rawText)`（`textParser.ts:15-41`）：换行归一 → 按 `\n{2,}` 分段 → 每段 escapeHtml 后段内 `\n`→`<br>` 并包 p → plainText 为归一空白全文。返回结构与 MarkdownParseResult 同构（toc 空、frontmatter null、`searchText=plainText`、字数/时长口径相同），因此 TXT 走 markdown-viewer 分支（`App.tsx:44`），搜索/注入/TTS/进度零格式分支；唯一分叉在 `format==='txt' ? parsePlainText : parseMarkdown`（`useBookContentLoader.ts:135`）。

**不变量**：TXT 的 Markdown 语法字符必须字面量；searchText 必须与 plainText 等价。**薄弱点**：段落只认空行；该等价性依赖 TXT 的 HTML 无标签。

## 10. TTS 子系统（三层）

**服务层**（tts.ts 592 行，单例）：状态 `{isPlaying,isPaused,currentText,progress,currentSentence}` + 订阅集合，subscribe 立即回放。分句（`:44`）优先 Intl.Segmenter，失败用保护小数/版本号的正则按行切、>200 字再按标点切。`startReading`（`:426`）→ stop → 分句 → 置 playing → startKeepAlive → speakSentence(0)。`speakSentence`（`:447`）**先 synth.cancel() 再新建 utterance**（不与上一句重叠），用 `requestId` 作废旧回调；onend 若 paused 不推进否则推进或收尾；onerror 的 interrupted|canceled 且未暂停 → recover，其他 → stop。

keepAlive/看门狗（`:182`）每 10s tick、仅 playing 且未暂停生效；`enableLegacyKeepAlive` 执行 pause()+resume() 防 Chromium 约 15s 截断；**看门狗与开关无关**——`!speaking && !pending && now-lastActivity>15000` → `recoverPlayback`（`:207`：sample 直接 stop；连续恢复 ≥3 → stop；否则重播当前句）。`stop()`（`:568`）requestId++、**摘除** utterance 三个回调再 cancel、回初始态。

**Context 层（准备态机，B-22）**：`toggleTts`（`TTSContext.tsx:135`）——playing → 取消+stop；已在准备 → 再点即取消；EPUB → `requestId=++preparationRequestRef`、置 isPreparingText、await yieldToMainThread、`buildRemainingBookTextChunked(...)`、每个 await 后校验代号、超预算 toast、startReading；MD/TXT 直接切前 200 万字符。`buildRemainingBookText`（`ttsText.ts:62`）按章抽取（4M 字符 LRU）、累计达预算即停、首章超预算也保留；chunked 版每片 ≤8 章、片间 yieldToMainThread（`:132`）。

**播放条**（131 行）：isVisible = playing||paused||isPreparingText；`usePresence(isVisible,200)` 给 shouldRender/isExiting（C-22：与 CSS 200ms 对齐，120ms 会在淡出 60% 处卸载）；data-preparing + aria-busy。

**不变量**：同时至多一个 utterance；外部取消不得让状态机停在 playing（recover 上限 3）；准备结果只被最新点击消费；换书/换章必须停止并作废准备。**薄弱点**：平台差异只靠看门狗兜底，恢复重播会重复一句；两条分句路径句数不同使进度不可比；2M 预算无续读入口。

## 11. Mermaid 子系统

**服务**（mermaidService 526 行）：首次渲染才 `import('mermaid')`（B-20，约 700kB 不进首屏）；`initMermaidOnce`（`:134`）用 securityLevel='strict'、suppressErrorRendering。缓存 key=`${dark|light}:${fnvHash(cleanCode)}`，Map 插入序做 LRU 且**按字节预算**（总 24MB/单条 2MB），删除同步扣账（C-30）。互斥队列 `renderQueue`；`scheduleRender`（`:109`）把任务接到链尾，推进条件是 `allSettled(underlying) | hardLimit(15s)` + cleanupDom。

`renderMermaidSvgSafe`（`:348`）：init → 查缓存 → 进队后再查一次 → 前置主题 pragma 渲染（失败时**去掉 pragma 再试一次**）→ `race(underlying, callerTimeout)`，超时/失败都返回结构化结果不抛；**迟到结果**同样净化+写缓存+`onLateSettled` 投递（M12）。`sanitizeSvg`（`:297`）：抽出 style → `sanitizeSafe`（svg profile + foreignObject + 属性白名单）→ 无 svg 根则原样返回 → stripDangerousCss → scopeCss 给选择器前缀 `[data-lumi-diagram]` → `<` 转 `\3c ` → 插回 svg 开标签之后。

**水合**（277 行）：状态机在 DOM 属性上——`data-mermaid-rendered ∈ {false,loading,rendered,error,disabled}` + data-mermaid-theme。`hydrateMermaidContainers`（`:46`）：缓存命中直接写 SVG → rendered+同主题跳过 → loading 同主题让在途完成、**主题变了改 theme 重新入队** → error 同主题不自动重试 → 否则标 loading + 渲染。**统一守卫** `isStillCurrentRender`（`:22`）被 then/catch/onLateSettled 三条路径共用（B-19）；失败降级为可展开源码的错误面板 + 重试按钮。MutationObserver 只对"新增节点含容器"的变更触发，扫描用 requestIdleCallback(timeout:300) 合并。

**不变量**：全局同时至多一个渲染（否则 mermaid 内部 DOM id 冲突）；队列不被单次 hang 拖死；迟到结果必须投递；只画当前主题/状态的结果。**薄弱点**：scopeCss 为字符串启发式，复杂选择器可能失配；硬上限只放弃槽位；缓存 key 仅 32 位 FNV。

## 12. 双 Viewer 与交互 hooks

**MarkdownViewer**（199 行）：htmlContent props 优先否则 mdParseResult.html；highlights 缺省常量（避免新数组打穿 memo）。DOM：`#reader-scroll-container`（滚动容器，也是热键/书签/Toast 的定位基准）→ maxWidth 包装 → frontmatter 卡 → MarkdownViewerContent → MermaidModal。**MarkdownViewerContent**（75 行）的 `htmlObject=useMemo({__html},[processedHtml])`——**引用稳定是硬要求**，新对象会让 React 重设 innerHTML、抹掉已水合 Mermaid 与折叠态；pendingAnchor effect 150ms 后按 id 或标题文本定位 + ring，最后无条件清 anchor。

**useMarkdownScrollProgress**（215 行）：监听只绑一次、回调经 ref 读取（B-30）；rAF 合并后算进度，**整百分比变化**才 onScrollProgress、但每帧都 `persist(progress,toFixed(2))`（写库另有节流）。ScrollSpy 用 `rebuildHeadingCache`（`:80`）一次性算标题相对容器内容顶的 top，滚动只做算术、不调 getBoundingClientRect；ResizeObserver 120ms 合并（B-24）。初始恢复：位置挂载时冻结；空/非数值立即标 applied（B-06）；有值则 100ms → await waitForFontsReady（B-31）。

**useMarkdownContentEvents**（381 行）：单次绑定的委托中枢（依赖经 ref 转发，B-30）：复制、mermaid 复制/放大/重试、折叠、`.obsidian-wikilink`（同文档按标题滚动；跨文档在 books 里匹配后 setPendingAnchor + onSelectBook(keepPendingAnchor)）、脚注跳转。独立链接 effect：外部协议 → electronAPI.openExternal、#hash 页内滚动、data:/blob: 拒绝、**相对路径与 file: 一律 preventDefault**。

**EpubViewer**（244 行）：resolveOverride（props !== undefined 优先）双轨取值；高亮先按章节过滤再注入。两分支（B-14）：paginated 时章节头在视口外固定、容器为横向滚动视口、article 为 columns-1 md:columns-2、底部分页含页级翻页；默认 scroll 分支 DOM 与旧版一致。

**EPUB 四 hook**：`useEpubScrollProgress`（284 行）按章长加权算进度、换章归零并持久化新章起点、initialLocation 冻结在 ref（M28）、分页模式读写 scrollLeft。`useEpubNavigation`（275 行）rAF + setTimeout(50) 最多 15 次查锚点；**跨章锚点失败**时把滚动归零（C-08），内链外部走系统浏览器、data:/blob: 阻断、跨章切章并重设 anchor（**无 hash 必须清旧 anchor**）。`useEpubTextSelection`（167 行）与 MD 版同构，**B-11** 要求选区语料与 selection.toString() 一致、**C-06** 只接受起点恰为 prefixLength 的 occurrence。`useEpubPageNavigation`（196 行）pageStep=clientWidth+column-gap、pageCount 由 scrollWidth 推算。

**不变量**：innerHTML 对象必须 memo；UI 更新与持久化频率解耦；初始恢复只用挂载时冻结的位置；划词必须在容器内、不与保护块相交、语料与选区文本一致。**薄弱点**：两 Viewer 的滚动/划词/进度是两套实现（ADR-0002 的代价）；事件委托全靠 CSS 类名；同一 pendingAnchor 承载两种契约。

## 13. 标注 / 书签 / 导出

**useHighlights**（338 行）：切书 effect 双校验后提交。`handleAddHighlight`（`:91`）守门顺序：无书/无选区/空文本 → 超 10000 字符 toast（B-28）→ 重复检测（键含 text/targetId/occurrenceIndex/color，既查列表也查在途 Set）→ **重叠检测**（B-12：双方 range 偏移都是数字且同目标时重叠 >2 即拒绝；注入侧是非重叠扫描，重叠条目会存成功但永不渲染）→ 经 guard + 写队列保存（mutate_error/saved===false/refetch_error 各有提示与本地补插）。删除成功 toast（C-20）。选择定位三级：mark[data-highlight-id]（先 revealFoldScope）→ targetId → EPUB 章节。

**useBookmarks**（331 行）：`computeProgress` 得当前进度与章内百分比；去重键 EPUB 含 chapterIndex+localPercent、MD 含 round(progress)；写入同经 guard + 写队列。选择三级回退：精确 chapterIndex+localPercent → chapterTitle 相等 → `resolveWeightedProgress` 反解（兼容旧书签）。

**exporter**（106 行）：`escapeMarkdownText` 归一换行、双写反斜杠、`#*_[\]<>|` 加反斜杠（防书名/作者伪造标题）；笔记 = 书名 + 元信息 + 每条摘录块 + 引用 + 可选批注；Blob + a[download]，120s 后 revoke、beforeunload 兜底。`sanitizeFilename`（`htmlUtils.ts:377`）过滤非法字符与 Windows 保留名、按 code point 截 80。

**withBookGuard**（55 行）：`run(mutateFn)` 返回 `{ok,status}`，status ∈ success|mutate_error|refetch_error|book_switched|no_book；mutate 后 bookId 已变或 refetch 期间换书 → book_switched（**不回写 state**）。

**薄弱点**：重叠检测依赖划词时的 DOM 偏移，同一 bookId 重新解析后与新 DOM 不符；去重键含 occurrenceIndex，同文本不同 occurrence 各自保存。

## 14. UI 外壳、设置与可访问性载体

**Sidebar**（299 行 + `sidebar/` 7 文件，B-34 从 666 行拆出）：TabNav(5 Tab)、TocTab/TocTree/tocUtils、Library/Search/Highlights/Bookmarks Tab、DeleteConfirmDialog（替代原生 confirm：frameless 下原生对话框阻塞渲染进程）。容器状态含 searchInputVal（与已提交的 searchQuery 分离，编辑即清空结果）与 `pendingDelete` 判别联合。Ctrl+F 只由 useHotkeys 处理、经 searchFocusRequest 通知侧栏聚焦（B-33）。TOC 活跃态：`isTocItemDirectActive`（`:21`）的 href 命中**只对无 hash 的章节级条目**生效（C-17）；`buildTocActiveMap` 一次后序遍历出 Map、渲染 O(1)（B-29）。

**SettingsModal**（327 行）：4 Tab 数据驱动（B-38）+ aria-pressed；焦点管理（B-36）打开记录 activeElement、焦点移入面板、Tab 循环、卸载归还；role=dialog aria-modal；实时预览用真实 maxWidth 与 paragraphSpacing。`useSettingsTts`（C-38）只做模态内 voices 加载与订阅、**不再**同步设置到 service。

**Toast/错误边界**：toastBus（45 行）进程内单例 pub/sub，每 listener 单独 try/catch；ToastHost（52 行）渲染**两条常驻 live region**（status/polite 与 alert/assertive），只切子节点、绝不卸载容器（B-37：空态也不得 display:none/aria-hidden，否则屏幕阅读器不再播报后续消息）；useToast 2500ms 展示 + 120ms 淡出。ErrorBoundary（89 行）resetKey 清错 + fallback 支持静态/函数形态。

**Header/BottomBar/DropZone**：Header（252 行）frameless 顶栏（drag 区 + no-drag 按钮），含打开文件/书签/TTS/主题/设置/三色窗口按钮；BottomBar（58 行）只消费 ProgressStateContext；DropZone（183 行）拖拽/点击/键盘打开、多文件只取第一个。

**主题令牌**（index.css 601 行）：每个 .theme-* 暴露语义令牌 `--theme-*`、--accent、--hl-alpha（C-25）；.theme-invert/.theme-surface 消费它们实现"前景背景互换"（避免 bg-current + 固定色解析成同一颜色）。tailwind.config.js 显式注册 current 颜色函数使 `bg-current/10` 生效（B-13）；serif 指系统 CJK 衬线栈（B-31）。

**薄弱点**：语义令牌与 Tailwind 直接色值混用，跨主题对比度无断言；Sidebar 仍混合容器与展示；reduced-motion 只覆盖 CSS 动画。

## 15. 构建 / 测试 / CI / 打包

**Vite**（124 行）：三产物（renderer、main、preload）。preload 必须 CJS：package.json 是 `"type":"module"`，插件默认产 ES lib，故显式 lib:false + `format:'cjs'` + entryFileNames preload.cjs + external electron（`:61`，B-56）。`isViteNodeRun`（`:31`）让测试运行只挂 devCsp+react（watcher 在 Windows 临时目录可能 EBUSY 并让全绿测试 exit 1）。chunk（B-20）：chunkSizeWarningLimit 700；manualChunks 只有 vendor/markdown/math/epub/icons，**Mermaid 刻意不进 manualChunks**（object 形式会把 Vite 的 preload helper 归进 diagram chunk，导致入口静态 import 它，实测 721kB）。

**TS/Lint/Hooks**：type-check 串行跑 **4 个** tsconfig（根/node/electron/test）。ESLint 关闭 only-export-components、set-state-in-effect、hooks/refs，脚本仍 --max-warnings 0。Husky：pre-commit `npx lint-staged`、pre-push `npm run type-check`。

**测试**（tests/index.test.ts 180 行）：Node Test Runner + vite-node；入口按寄存器顺序动态 import。导入前跑**注册守卫**（`:101`），任一不满足即 throw：磁盘测试文件与注册表一一对应、无重复、路径 POSIX、每个文件必须真含 test(/it( 且不得出现 skip/only。

**CI**（261 行，4 job）：

| job               | 触发              | 要点                                                                                                    |
| ----------------- | ----------------- | ------------------------------------------------------------------------------------------------------- |
| quality           | push/PR           | 图标资产断言（B-54）→ lint → audit high → type-check(4) → test → build → 首屏预算 → preload CJS（B-56） |
| package-smoke     | 仅 push           | build → `--linux --dir` → 断言 asar 无 production node_modules（B-57）                                  |
| windows-dir       | push+PR           | `--win --dir` → 断言 win-unpacked exe + asar 无 node_modules                                            |
| windows-installer | push main/dev/tag | `--win nsis portable` → 断言两个 exe → 上传 artifact                                                    |

首屏预算（scripts/assert-first-screen-budget.mjs 119 行）：读 dist/index.html，把入口与所有 modulepreload 视作首屏、逐个 gzip 求和，默认 800kB，并断言首屏不得出现 diagram|math|mermaid|katex 形态的 chunk。electron-builder（package.json:90）输出 release/，files 仅 dist 与 dist-electron，Windows nsis/portable + 4 个文件关联。

**不变量**：preload 必须 CJS 且 require('electron')；首屏不得静态引用 KaTeX/Mermaid；新增测试必须登记；asar 不得含 production node_modules；4 个 tsconfig 全绿。**薄弱点**：quality 串行跑完再断言，单点失败掩盖后续；首屏预算只统计入口 + modulepreload。

## 16. 与 2026-11-09 版（baseline c8b37ec）的差异

`c8b37ec → 84dcf5b`：170 文件、+29323/−5245。旧文档与代码不符处一律以代码为准。

**§1-§2**：新增 policy.ts（六通道工厂），main.ts 只做接线；新增 window:isMaximized；payload 仅独占 Buffer 零拷贝；新增模态注册表与 searchFocusRequest；设置改四态 + 三态读取 + 防抖 + 卸载 flush（B-09）；进度写三值真变才换对象（B-21/B-30）；新增 C-67 屏障、B-18 回填；删书返回 boolean（C-20）。
**§3-§4**：抽出 beginOpenSeq/buildOpenMetadata/persistLoadedBook（C-36）；sourcePath 改索引直查；新增幽灵 meta 清理（C-12）、定向失效（C-27）、超时分类（C-28）、select 只写 meta（B-23）；DB v3 by-sourcePath；开库 10s 超时（B-09）；parseSettings 按字段（C-68）。
**§5**：新增 protectCodeBlocks.ts 单一扫描器（替代四份正则）；KaTeX 动态 import + mathTextMap；修复 callout 递归遮蔽（M34）。
**§6-§7**：新增 buildCorpusFromRange（B-25/C-06）；高亮超长过滤（B-28）、裁剪告警（B-12）、EPUB 补 mark（M33）；搜索改 forEachCorpusMatch（C-16）与分层上限；CSS 声明白名单（B-02）与 URL 远程判定（C-03）。
**§8-§9**：预算改按实际字节（S4）；资源 pass 覆盖 srcset/poster/background（C-02）；并发 6 与去重（B-26）；样式作用域化（B-17）；TOC 上限（C-71）；TXT 无逻辑变化。
**§10-§11**：新增 ttsText.ts 与准备态机（B-22）；看门狗始终执行（C-11）；mermaid 动态 import（B-20）；缓存改字节预算 LRU（C-30）；统一过期守卫（B-19）。
**§12**：抽出 MarkdownViewerContent 并 memo htmlObject；拆 7 个 hook；标题缓存 + ResizeObserver + 回调 ref（B-24/B-30/C-31）；字体屏障（B-31）；EPUB 分页（B-14）与跨章锚点复位（C-08）；划词 B-07/B-11/C-06；解码统一 C-70。
**§13-§14**：新增重叠拒绝（B-12）、删除 toast（C-20）、书签三级回退；Sidebar 拆 7 文件（B-34）；TOC 活跃态 Map（B-29）；confirm 改对话框；Settings 焦点陷阱（B-36）+ 真实预览（C-19）；Toast 双 live region（B-37）；主题语义令牌（C-25）；删 83MB OTF（B-31）。
**§15**：type-check 3→**4 个** tsconfig；preload 由 Rollup 直出 CJS（B-56）；首屏预算脚本 + 阈值 700 + Mermaid 移出 manualChunks（B-20）；注册守卫增内容校验；CI 2→**4 job**。

## 17. 跨模块契约与不变量总表

| #   | 契约 / 不变量                                      | 位置                                                   | 违反后果                |
| --- | -------------------------------------------------- | ------------------------------------------------------ | ----------------------- |
| 1   | 只有主窗口能触发 IPC，六通道只经工厂               | `policy.ts:243`                                        | 任意上下文可开对话框    |
| 2   | 导航只到 dev 同源或 dist/index.html                | `policy.ts:73`                                         | 跳转后仍带 preload      |
| 3   | 扩展名白名单唯一；app:openFile 不丢                | `policy.ts:17`、`preload.ts:13`                        | 冷启动失效              |
| 4   | 所有 HTML 过 sanitizeSafe（失败返空串）            | `sanitizeFactory.ts:191`                               | XSS / UI redressing     |
| 5   | 样式声明级白名单；远程资源（含 srcset）剥离        | `sanitizeConfig.ts:245`                                | 恶意 EPUB 覆盖 UI       |
| 6   | 语料同源（buildMatchCorpus）                       | `markdownParser.ts:321`                                | 命中数与注入数漂移      |
| 7   | 注入不改正文、mark 不跨保护块                      | `documentStream.ts:432`                                | 高亮错位                |
| 8   | 占位符随机前缀 + 单次回填                          | `documentStream.ts:669`                                | 字面占位符被替换        |
| 9   | protectCodeBlocks 唯一代码保护实现                 | `protectCodeBlocks.ts:172`                             | 围栏内语法被改写        |
| 10  | 有公式时 KaTeX 已预加载                            | `math.ts:22`                                           | 公式降级纯文本          |
| 11  | 全局只有一个写队列                                 | `writeQueue.ts:116`                                    | 并发写互相覆盖          |
| 12  | 标注写入同事务验证 bookMeta；进度以 meta 为准      | `storage.ts:450,416`                                   | 孤儿标注复活 / 重开回退 |
| 13  | 只有一个 loadSeq 有效；墓碑拦截在途 select         | `ReaderContext.tsx:111`、`useBookFileActions.ts:787`   | 过期解析覆盖新书        |
| 14  | Blob URL 单一拥有；openSequence 作为 key           | `ReaderContext.tsx:268`、`useBookContentLoader.ts:172` | 图片裂 / 不重挂载       |
| 15  | innerHTML 对象必须 memo                            | `MarkdownViewerContent.tsx:28`                         | 重置 DOM                |
| 16  | 解压预算按实际字节；未解析资源置空                 | `epubParser.ts:666,505`                                | OOM / 读本地文件        |
| 17  | 章节 id 与 TOC id 唯一                             | `epubParser.ts:1306`                                   | 缓存串章                |
| 18  | Mermaid 同时至多一个渲染、只画当前主题             | `mermaidService.ts:474`、`useMermaidHydration.ts:22`   | 渲染破坏 / 旧主题覆盖   |
| 19  | 模态必须 registerModal；Toast 双 live region 常驻  | `UIContext.tsx:120`、`ToastHost.tsx:44`                | 快捷键穿透 / 不播报     |
| 20  | 设置读取失败不写库                                 | `UIContext.tsx:181`                                    | 被默认值覆盖            |
| 21  | 测试必须登记；preload 必须 CJS；首屏不引重型 chunk | `tests/index.test.ts:101`、`vite.config.ts:69,114`     | CI 失败 / 能力缺失      |
