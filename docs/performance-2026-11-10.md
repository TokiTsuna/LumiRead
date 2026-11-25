# LumiRead 性能专题（2026-11-10 基线 84dcf5b）

> 读者：决定优化优先级的工程师。
> 出处约定：`p1`–`p9` = §2.2 的探针；`file:line` = HEAD `84dcf5b`（工作区干净，行号已复核）。标「静态推导」的没有实测；标「jsdom」的绝对值受 §2.3 限制。`.audit/` 是本地审计工件（被 git 忽略、未入库），其中 `2026-11-10-review/` 为同批审计输入。

## 1. 摘要

| #   | 指标               | 实测值                                                                                                   | 出处                        |
| --- | ------------------ | -------------------------------------------------------------------------------------------------------- | --------------------------- |
| 1   | 首屏 gzip          | **686.8 kB**（raw 2127.7 kB／预算 800 kB）；另有 **40.4 kB gzip CSS 不在预算内**                         | `check:first-screen` + `p7` |
| 2   | 1 MB Markdown 解析 | **343 ms**（无代码块）／**976 ms**（200 个带 lang 代码块）／**1169 ms**（无 lang→highlightAuto）         | `p1`                        |
| 3   | 1.2 MB 级注入+净化 | **428.5 ms**（1.39 MB 字符 + 1 条高亮），尾部 DOMPurify **335 ms = 78.2%**                               | `p2`                        |
| 4   | 2 MB 全文搜索      | **179 ms**（2.02 M 字符，3362 命中）；0 命中 **163 ms**（与命中数无关）                                  | `p3`                        |
| 5   | 大书打开内存       | Markdown 10 MB ≈ **85 MB 常驻字符串**（+20 MB 原文）；EPUB 图片 **1:1 常驻**（12 MB 图 → 12.29 MB blob） | `p1b` `p6`                  |

**结论**：问题不是"某个坏算法"，而是**三条"整篇/整书重算"的同步管线被放在主线程**（Markdown 解析、注入+双重净化、EPUB 解析与全量搜索），同时**用包体换"打开即用"的假象**（首屏 45.2% 是只在含代码块时才需要的 hljs）。优先级应按"能否把整篇工作移出主线程 / 能否跳过重复工作"排：**P0 三条**（打开秒级冻结、每次高亮整篇重注入、EPUB 打开即解码全书图片）、**P1 四条**（EPUB 搜索、进度落库全树重渲染、目录树无行预算、共享样式表按章复制）、**P2 八条**（包体、整书重写与写队列、标题模板、每帧分配、主题重注入、TTS 取消、预算度量），详见 §10。

## 2. 测量方法与局限

### 2.1 环境

Windows（Win32 x64，非 Linux 容器）· Node **v26.13.0** · `npx vite-node` 3.2.4（与 `npm test` 同一 TS 运行时）· jsdom **30.0.1**（DOMPurify 走 `createPurifier()` 的 Node 分支显式绑 jsdom window）· 计时 `performance.now()`，每点 1 次预热 + 5 次取中位数 · `dist/` 为既有构建产物（未重跑 `npm run build`）。

### 2.2 探针清单（`.audit/tmp/perf-2026-11-10/`）

| 探针                                                                     | 测什么 / 关键手法                                                                                                                             |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [`p1-markdown.ts`](../.audit/tmp/perf-2026-11-10/p1-markdown.ts)         | 三种 1M 文档的 `parseMarkdown` + 预处理器 + hljs 单块 + 尾部 sanitize/语料；逐阶段调用同一批导出函数                                          |
| [`p1b-scaling.ts`](../.audit/tmp/perf-2026-11-10/p1b-scaling.ts)         | 单次大文档伸缩 + heap/rss + 产物体积；每规模独立进程（同进程多次会在净化阶段耗尽 old-space）                                                  |
| [`p2-inject.ts`](../.audit/tmp/perf-2026-11-10/p2-inject.ts)             | `injectHighlightsSafely` 端到端 + **DOMPurify 占比**：在 `createPurifier()` 的模块级缓存实例上包计时器，精确得到"本次净化调用几次、共多少 ms" |
| [`p3-search.ts`](../.audit/tmp/perf-2026-11-10/p3-search.ts)             | `searchDocumentOutcome` 2 MB Markdown + 3 种 EPUB 规模；连搜 3 次看缓存，0 命中验证无提前退出                                                 |
| [`p4-aho.ts`](../.audit/tmp/perf-2026-11-10/p4-aho.ts)                   | Aho 构建/匹配拆分：构建 = `forEachTextMatch('', patterns)`，匹配 = 全量 − 构建                                                                |
| [`p6-epub.ts`](../.audit/tmp/perf-2026-11-10/p6-epub.ts)                 | `parseEpub` 图片解码数/字节、样式按章复制、预算重复记账；现场生成 EPUB + `createObjectURL` 桩计数                                             |
| [`p7-chunks.mjs`](../.audit/tmp/perf-2026-11-10/p7-chunks.mjs)           | dist 全 chunk raw/gzip、首屏归属、CSS 是否计入；gzip 口径同预算脚本                                                                           |
| [`p8-module-size.mjs`](../.audit/tmp/perf-2026-11-10/p8-module-size.mjs) | 首屏体积**模块级边际成本**：esbuild 单打包 + **同一 gzip 流内取差**（单模块相加会高估）                                                       |
| [`p9-micro.ts`](../.audit/tmp/perf-2026-11-10/p9-micro.ts)               | 每帧 `slice+reduce`、`structuredClone`、超时公式复算                                                                                          |

### 2.3 jsdom ≠ Chromium：数字怎么用

- **可信**：复杂度趋势、**占比**（尾部净化 78–81%）、同进程相对差（早退 0.0 ms vs 单条高亮 163 ms）、与字节数成比例的量（blob 字节、gzip）。
- **不可直接当预算**：`428 ms` 不是 Electron 里的用户感知值。全文不用经验系数换算，只承诺占比与倍数；真实 Chromium 校准见 §11。
- 静态推导：`p1` 中位数 343 ms 与 `p1b` 冷跑 1468 ms 的差异来自 JIT/GC，两者都真实——**首次打开走的是冷路径**（§4.2）。

### 2.4 自证与已知偏差

1. **自证**：包体/首屏不受 jsdom 影响（纯文件 gzip），可信度最高；`p2` 首版把预热也计入除数（6 次/5），曾把净化占比虚报成 97–105%，现版本每次调用前重置计数，78.2%/80.8% 为修正后口径，与 [`VA4`](../.audit/2026-11-10-review/verify/VA4.json) 独立得出的「尾部净化占 78%」吻合。
2. `p6` 的 `heapDeltaMB` 含未回收的 jsdom DOM，只作量级参考；确定值是 `createObjectURL` 计数与字节。

## 3. 首屏与包体

### 3.1 首屏静态图（`npm run check:first-screen` 实跑）

| 资源                   | 角色          | raw           | gzip         | 占比                     |
| ---------------------- | ------------- | ------------- | ------------ | ------------------------ |
| `index-D8IA25VK.js`    | entry         | 975.9 kB      | 317.0 kB     | 46.2%                    |
| `markdown-JtNsyoX9.js` | modulepreload | 1025.3 kB     | 330.9 kB     | 48.2%                    |
| `epub-B87yDIfh.js`     | modulepreload | 98.3 kB       | 30.7 kB      | 4.5%                     |
| `icons-7igkWf-I.js`    | modulepreload | 24.4 kB       | 6.7 kB       | 1.0%                     |
| `vendor-CrpYcn1h.js`   | modulepreload | 3.8 kB        | 1.5 kB       | 0.2%                     |
| **JS 合计**            | —             | **2127.7 kB** | **686.8 kB** | 预算 800 kB，余量 113 kB |
| `index-tXvK_Kox.css`   | stylesheet    | 133.7 kB      | **40.4 kB**  | **未被预算统计**         |

`p7` 补充：raw/gzip ≈ **3.10**；`dist/` 261 文件 8.29 MB；65 个 JS chunk 合计 5457.2 kB raw / 1635.0 kB gzip —— 首屏吃掉 **39% 的 JS 字节**。JS+CSS 的真实首屏 = 2261.4 kB raw / **727.3 kB gzip（占预算 90.9%）**。

### 3.2 chunk 归属：谁在首屏里

`p8` 用「同一 gzip 流内取差」测边际成本（单模块单独 gzip 相加会高估：hljs 310.3 + marked 12.1 + dompurify 11.8 + yaml 29.8 = 364.0 kB > 实测 markdown chunk 330.9 kB）：

| 模块                                        | 单独 gzip      | 边际 gzip                      | 说明                                                                                               |
| ------------------------------------------- | -------------- | ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `highlight.js` 默认入口（全语言）           | 310.3 kB       | **310.5 kB = 首屏 45.2%**      | `markdownParser.ts:2` 的静态导入命中包 main = 全量注册                                             |
| `yaml`                                      | 29.8 kB        | 29.6 kB                        | `markdownParser.ts:4` 顶层静态导入，实际落在 **entry chunk**（`vite.config.ts:114-120` 未含 yaml） |
| `marked` + `marked-highlight` / `dompurify` | 12.1 / 11.8 kB | —                              | 必需                                                                                               |
| `hljs/lib/core` + 8 语言                    | 19.0 kB        | 全语言栈 363.9 → core8 栈 72.3 | **可省 291.6 kB gzip**；`lib/common` 折中 53.2 kB                                                  |
| `jszip` / `idb`                             | 29.7 / 1.3 kB  | —                              | 同在 `epub-B87yDIfh.js`，只因 `useBookFileActions.ts:8,12` 静态导入 `epubParser`、`sampleEpub`     |
| `katex`（对照）                             | 75.4 kB        | 不在首屏                       | 已是动态 chunk `math-C5jXJg4s.js`（255.2/75.8）                                                    |

**结论**：686.8 kB 中 **310.5 kB（45.2%）是 hljs 全语言、29.6 kB（4.3%）是只在 frontmatter 命中时才用的 yaml、30.7 kB（4.5%）是只有打开 EPUB 才用的 jszip**，合计约 370 kB gzip = 首屏 54%；`p8` 测算修 hljs+yaml 后 ≈ **365.6 kB**，余量从 113 kB 变 434 kB。`lucide-react` 无需处理（单打包 179.7 kB，但 icons chunk 实测仅 24.4/6.7，tree-shaking 生效）。

### 3.3 modulepreload 的语义（为什么 manualChunks 救不了）

`manualChunks` 只决定「模块进哪个 chunk」，**不产生懒加载**。只要 `useBookContentLoader.ts` 静态 `import { parseMarkdown }`、`useBookFileActions.ts` 静态 `import { cleanupEpubBlobUrls }`，Rollup 就把 markdown/epub 当作入口静态依赖，Vite 往 `index.html` 写 `<link rel="modulepreload">`——而 modulepreload 是**立刻 fetch + parse + compile**，不是"需要时再取"。反过来说：**只有把静态 import 改成运行期 `await import()`，这两个 chunk 才会从 `index.html` 消失**。

### 3.4 预算脚本能约束什么、不能约束什么

| 能                                                                                                  | 不能                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 拦住新增静态图成员；CI 里稳定失败（exitCode=1）                                                     | 统计 CSS：40.4 kB gzip 完全不在预算内，而它阻塞首帧渲染                                                                                                    |
| 拦住"把大依赖塞回入口/modulepreload"（`assertNoLazyLeak` 检查 diagram/math/mermaid/katex 名字前缀） | 约束**运行期**：首屏后是否同步解析 1 MB 文档、是否在 render 期做 400 ms 注入，脚本一无所知；也拦不住"合法但首屏不需要"的 chunk（markdown/epub 正是这一类） |

## 4. 打开路径

### 4.1 Markdown 同步解析链

`parseMarkdown` 在 `useBookContentLoader.ts:130-135` 里紧跟 `setIsLoading(true)`、于**同一同步块**执行。`p1` 分阶段实测（1M 字符、无公式）：

| 阶段                                             | 1M 无代码块                                                   | 证据 |
| ------------------------------------------------ | ------------------------------------------------------------- | ---- |
| `extractFrontmatter`                             | <0.05 ms（正则锚定 `^`，无 frontmatter 立即失败）             | `p1` |
| 四个预处理器（math/highlight/wikilink/footnote） | 6.2 + 6.0 + 7.2 + 6.5 = **25.9 ms**                           | `p1` |
| `marked.parse` + callouts                        | 约 10 ms 级（由总和反推）                                     | —    |
| `sanitizeHtml`（`MARKDOWN_DOMPURIFY_CONFIG`）    | **291.8 ms = 343 ms 的 85%**（runs 243–460，jsdom GC 抖动大） | `p1` |
| `buildMatchCorpus` + `plainText` 提取            | 9.7 + 6.4 ms                                                  | `p1` |

代码块再叠一层：`hljs.highlight(600 字符, js)` = **0.6 ms/块**，`highlightAuto(9 候选)` = **2.2 ms/块（3.67×）**；200 块外推 120 / 440 ms，与端到端 976 / 1169 ms 的差值自洽。**同一份 1M 文档，有无 lang 差 193 ms**——纯浪费。

### 4.2 超线性：5M 字符不是 5 倍的 1M

`p1b` 每规模独立进程冷跑：

| 输入               | 解析         | 每 M 字符   | html 产物   |
| ------------------ | ------------ | ----------- | ----------- |
| 1M 字符（200 块）  | 1468 ms      | 1400 ms     | 2.40 M 字符 |
| 2M 字符（400 块）  | 2851 ms      | 1359 ms     | 4.80 M 字符 |
| 5M 字符（1000 块） | **14327 ms** | **2733 ms** | 12.0 M 字符 |

2M→5M 是 5.0× 时间对 2.5× 输入（超线性，来自净化/解析在大字符串上退化 + GC）。**这决定了 P0-1 的性质**：不是"慢一点"，而是**冻结时间的增长快于文档增长**，而 Electron 的打开路径**没有任何大小上限**（`MAX_WEB_TEXT_SIZE_BYTES` 只作用于 Web 拖拽）。

### 4.3 EPUB 解析：按章串行 + 三处放大

spine 逐章串行（`epubParser.ts:1197` 起），每章固定成本（XHTML 解析 + `sanitizeEpubHtml` + 资源规划 + 样式收集）在 jsdom 下约 **22 ms/章**（`p6` 反推：(1145−66)/(60−12)）。三个实测放大点：

| 放大点                 | 实测                                                                                                                       | 根因                                                                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **图片全量预解码**     | 60 章 × 200 KB 图 → 打开瞬间 **60 次 `createObjectURL`**、**12.29 MB** blob 常驻，`parseMs` 805–1145                       | 注释写「decoded on demand」（`epubParser.ts:910-914`），实现是 spine 内逐章 `decodeResourceRefs`（`:1256-1259`）——只跳过"无任何章节引用"的图 |
| **共享样式表按章复制** | 4 章共享 6.2 kB CSS → htmlContent 多 **69,288 字符 = 单份的 11.18×**；每章 17,322 字符（**2.79×** 于 CSS，作用域前缀造成） | `collectChapterStyleSources`（`:1015-1048`）在章节循环内调用且无按路径缓存；`scopedCssText` 每章拼进 `htmlContent`（`:1300-1302`）           |
| **预算按引用次数计费** | 同一 6.2 kB CSS，最小可通过 `maxTotalUncompressedBytes`：1 章 12 kB、2 章 24 kB、4 章 40 kB、8 章 **96 kB**                | 同一 `budget.readEntry` 重复记账，语义从「整书工作字节」退化为「引用次数 × 字节」                                                            |

> 静态推导：300 章 × 200 kB CSS × 2.79 ≈ **167 MB** 常驻 htmlContent，且会计入 1 GB 预算。

### 4.4 「正在解析书籍…」为什么永不显示

`loadMarkdownContent` 是同步函数：`setIsLoading(true)`（`:130`）后**同一同步块**直接 `parseMarkdown`（`:135`），React 没有机会提交渲染，`ReaderLoadingIndicator`（`App.tsx:124-137`）在整个卡死期间不会出现——用户看到的是**旧界面完全无响应**，不是"加载中"。EPUB 侧 `loadEpubBlob` 是 async，指示器能显示，但打开动作前段（`flushPendingProgress` 屏障、`arrayBuffer()`、`decodeTextBuffer`、SHA-256 指纹、Blob 构造）仍无状态位（D14-5），大文件表现为"点了没反应"。

## 5. 阅读期热路径

### 5.1 注入 + 双重净化（最贵的单次交互）

`MarkdownViewer` 的 `processedHtml` 是 **render 期 `useMemo`**（`MarkdownViewer.tsx:93-101`，依赖 `[htmlContent, highlights, activeSearchQuery, expectedMatchCount]`）：增删一条高亮 → `highlights` 换引用 → 整篇重跑。`p2` 用真实 `parseMarkdown` 产物作输入：

| 场景                 | HTML    | 端到端       | DOMPurify | 占比      | 非净化                     |
| -------------------- | ------- | ------------ | --------- | --------- | -------------------------- |
| 无高亮无搜索（对照） | 519 kB  | **0.0 ms**   | 0 次      | —         | 早退返回原串（`:384-386`） |
| 1 条高亮             | 519 kB  | **163.4 ms** | 132.0     | **80.8%** | 31.3 ms                    |
| 搜索激活（1 词）     | 519 kB  | **164.9 ms** | 132.4     | **80.3%** | 32.5 ms                    |
| 1 条高亮             | 1.39 MB | **428.5 ms** | 335.1     | **78.2%** | 93.4 ms                    |
| 搜索激活（1 词）     | 1.39 MB | **420.3 ms** | 328.9     | **78.2%** | 91.4 ms                    |
| 200 条高亮           | 519 kB  | 180.3 ms     | 138.1     | 76.6%     | 42.2 ms                    |

两层根因：① **尾部 `sanitizeSafe` 是重复劳动**——`documentStream.ts:679-680` 对注入结果整篇再净化，而输入在 `parseMarkdown` 阶段已用同一份 `MARKDOWN_DOMPURIFY_CONFIG` 净化（`markdownParser.ts:290`），1.39 MB 上这层 = **335 ms**；② **整篇重算无增量**——`split(HTML_TAG_SPLIT_REGEX)` → 逐段 `buildEntityMap`（`htmlUtils.ts:193`，每字符 2 个 `Int32Array`）→ Aho 全量扫描 → 重拼 → token 回填（`documentStream.ts:665-677`），其中 Aho 约占 66 ms（`p2` 代理：785K 语料 66.2 ms）。输出体积很小（1 条高亮 +101 字符、一次搜索 +3650 字符）——**成本全在"要不要重跑整篇"**。

### 5.2 语料重建与 Aho-Corasick

`p4` 拆分构建与匹配（1M 字符语料 = `buildMatchCorpus` 真实产物）：

| 场景              | 构建          | 匹配            | 合计    | 每 M 字符    |
| ----------------- | ------------- | --------------- | ------- | ------------ |
| 1 条高亮 / 1M     | 0.04 ms       | 82.5 ms         | 82.6 ms | 82.4 ms      |
| 200 条高亮 / 1M   | 1.02 ms（1%） | 98.0 ms         | 99.0 ms | 97.9 ms      |
| 200 条 / 512K     | 1.04 ms       | 51.4 ms         | 52.4 ms | 98.0 ms      |
| 0 命中 / 1M       | 0.05 ms       | 77.8 ms         | 77.8 ms | 77.7 ms      |
| ASCII 1M / CJK 1M | —             | 63.4 / 108.4 ms | 同左    | 63.4 / 108.4 |

- **构建不是瓶颈（200 条短高亮 1 ms），内存是**：每模式每字符一个 `Map` 节点（`textMatches.ts:37-62`），200 条 × 平均 20 字符 ≈ 4000 个 Map；`MAX_MATCH_PATTERN_LENGTH=10000` 只防极端长模式，不是内存上界。
- **扫描成本只由语料长度决定**：0 命中 77.8 ms vs 8218 命中 82.0 ms。这直接解释"0 命中章节白跑"——没有 `corpus.includes(query)` 这类廉价预筛。
- **CJK 比 ASCII 贵 1.7×**：`canonicalUnit`（`:10-15`）对每字符调 `toUpperCase()`，中文小说正是最坏输入。每字符 80–108 ns = **每 MB 语料 78–108 ms**，是 §5.1 与 §5.3 的共同底座。

### 5.3 搜索（`searchDocumentOutcome`）

| 场景                                  | 规模         | 第 1 次                  | 第 2 次               | 第 3 次               | 命中                          |
| ------------------------------------- | ------------ | ------------------------ | --------------------- | --------------------- | ----------------------------- |
| Markdown 高频词 / 0 命中 / 单字「的」 | 2.02 M 字符  | 179.4 / 162.5 / 163.5 ms | 179.4 / 157.5 / 161.1 | 182.3 / 178.9 / 170.1 | 3362 / 0 / 16809（各返回 60） |
| EPUB 500 章 × 10 KB                   | 5.13 M 字符  | 443.9 ms                 | **427.6 ms**          | 435.4 ms              | 59120（返回 60）              |
| EPUB 500 章 × 10 KB（0 命中）         | 同上         | 444.8 ms                 | 423.6 ms              | 427.0 ms              | 0                             |
| EPUB 100 章 × 10 KB                   | 1.02 M 字符  | 89.9 ms                  | 83.8 ms               | 81.4 ms               | 11920                         |
| EPUB 500 章 × 20 KB                   | 10.24 M 字符 | 866.1 ms                 | **872.1 ms**          | **910.7 ms**          | 117330                        |

1. **缓存几乎不省时间**：500×10 KB 第 2 次只快 3.7%；20 KB/章时第 2、3 次反而更慢——8 MB 预算只够约 **204 章**（40 KB/章，`search.ts:11-12`），顺序遍历必然逐出刚建好的语料（FIFO，`:34-42`），形成稳定抖动。
2. **即使全命中也要线性扫全书**：计数必须在同一次同步遍历里完成（`search.ts:117-139`），`totalMatched` 要真实总数，所以 0 命中与全命中同价；无分片、无让出、无取消。
3. **中文小说正落在悬崖上**：300–1000 章 → 0.4–1 s 主线程冻结。

### 5.4 滚动每帧分配（折叠态恢复 / ResizeObserver 未测）

| 机制                          | 实现                                                                                                              | 成本                                                         | 判定                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------- |
| ScrollSpy 标题位置            | 一次性 `rebuildHeadingCache`，滚动只做算术（`useMarkdownScrollProgress.ts:139-141`）                              | O(1)/帧                                                      | ✅ 已优化                                         |
| 进度通知节流                  | Markdown 按**整百分比**（`:129-133`）；**EPUB 无节流**，每帧 `onScrollProgress`（`useEpubScrollProgress.ts:128`） | Markdown 每秒 ≤几次 setState；EPUB 60 次/秒                  | ⚠️ 两侧未对齐                                     |
| EPUB 每帧 `slice(0,k).reduce` | `useEpubScrollProgress.ts:117-119`                                                                                | `p9`：**0.46–6.16 µs/帧**（k=49…1999），60 fps 下 ≤0.37 ms/s | ⚠️ 数学可忽略，**真成本是每帧 setState 的重渲染** |

## 6. 渲染图与订阅

### 6.1 一次进度落库会重建哪些 context

链路：滚动 → `persistProgress`（每帧）→ 200 ms 静默 / 1500 ms 连续强制落库（`ReaderContext.tsx:356-363`）→ `writePendingProgress` 里 `setCurrentBook` + `setBooks`（`:156-201`，等值短路只挡"三项都没变"）→ 两个 `useMemo` 的 value 换引用。

| context              | value 依赖                                                               | 含高频字段？                                                                                        | 证据                                                                            |
| -------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `ReaderContext`      | 26 字段，含 `books`/`currentBook`/`mdParseResult`/`isLoading` + 全部回调 | ✅ 每 1.5 s 换新                                                                                    | [`ReaderContext.tsx:425-453`](../src/contexts/ReaderContext.tsx#L425)           |
| `AnnotationsContext` | 17 字段，含 `handleExportHighlights`                                     | ✅ 该回调依赖**整个 `currentBook`**（[`useHighlights.ts:363`](../src/hooks/useHighlights.ts#L363)） | [`AnnotationsContext.tsx:101-140`](../src/contexts/AnnotationsContext.tsx#L101) |
| `ProgressContext`    | 仅进度数值                                                               | 设计如此                                                                                            | —                                                                               |
| `UIContext`          | 含 `textSelection`/`searchFocusRequest`/`settings`                       | ✅ 每次划词、滑杆拖动都换                                                                           | D16-7                                                                           |

### 6.2 哪些 memo 结构性失效

| 组件                                        | 声明的 memo              | 为什么无效                                                                 |
| ------------------------------------------- | ------------------------ | -------------------------------------------------------------------------- |
| `MarkdownViewer` / `EpubViewer` / `Sidebar` | `React.memo`             | 自身订阅了在变的 context；memo 只比较 props                                |
| `Header`                                    | `React.memo`（无 props） | 消费整个 `useUI()`/`useReader()`，memo 对 context 更新完全无效（D16-7）    |
| `TocTree`                                   | `React.memo`             | `activeFlags` 每次都是新 `Map`，props 恒变 → 必穿透（D18-6）               |
| `MarkdownViewerContent`                     | `htmlObject` memo        | ✅ 有效且**必须**保持（新对象会重设 innerHTML，抹掉 Mermaid 水合与折叠态） |

这不是性能 bug，而是**"优化被误认为已做"的风险**：注释宣称"避免 26 字段 contextValue 重建、两个 Viewer 及其监听器全树重渲染"，实际是——监听器确实不重绑（回调经 ref 读取，B-30），但**重渲染照旧**，后续任何基于"memo 已保护"的判断都会错。

### 6.3 监听器重绑

滚动监听只绑一次、回调经 `scrollCallbacksRef` 读取（B-30），**不随进度变化重绑**——§6.2 说的重渲染不是重绑。真正的重建成本在 ``key={`${id}-${openSequence}`}`` 的重挂载：每次打开书整树重建（语义必需，打开成本因此包含全量 DOM 构建）。

## 7. 存储与 IO

### 7.1 每次打开都整书重写（含重开同一本书）

`persistLoadedBook`（`useBookFileActions.ts:141`）无条件走 `saveBook`，六个调用点（`:365 :377 :467 :476 :571 :640`）。但 `bookId = book-${内容指纹}`，重开同一文件时 id 必然相同、内容必然一致——**只有 `handleSelectBook` 享受了 B-23 的"只写 meta"轻量路径，文件打开路径没同步**。`p9` 的落库前等价成本（Node `structuredClone`，与 IDB 克隆语义相同、实现不同，作量级参考）：

| rawContent | 克隆        | 说明                          |
| ---------- | ----------- | ----------------------------- |
| 10 MB 字符 | **5.5 ms**  | 再分配约 20 MB                |
| 50 MB 字符 | **42.2 ms** | 再分配约 100 MB，之后还要落盘 |

即"结构化克隆"本身不是秒级问题（**不要把它写成打开卡死的主因**）；真代价是**整条记录重写 + 占满全局写队列**：期间进度/高亮/书签/删除全部排队（用户表现为"划线不落库、进度回退"），并造成磁盘写放大。

### 7.2 写队列 30 s 与 storage 25 s+体积放大的错配

`storage.ts:93-104`：`min(25000 + ceil(bytes/10MB)×5000, 120000)`，`bytes = rawContent.length*2 + epubBlob.size`；队列硬编码 30000（`writeQueue.ts:10`）且入队不传覆盖值。按常数复算（`p9`）：

| 文本                | bytes       | storage 超时           | 队列超时 | 谁先到                 | 注释承诺"结果确定" |
| ------------------- | ----------- | ---------------------- | -------- | ---------------------- | ------------------ |
| 空书                | 0           | 25000                  | 30000    | storage 早             | ✅                 |
| 1 MB / 5 MB         | 2 / 10 MB   | 30000 / **30000**      | 30000    | 同刻（队列定时器先建） | ❌                 |
| 10 MB               | 20 MB       | **35000**              | 30000    | storage 晚             | ❌ 结果未知        |
| 20 MB / 50 MB       | 40 / 100 MB | 45000 / **75000**      | 30000    | storage 晚             | ❌                 |
| EPUB 50 MB / 500 MB | 50 / 500 MB | 50000 / 120000（上限） | 30000    | storage 晚             | ❌                 |

任何非空书都不满足 `storage.ts:89-92` 注释的不变量「tx.abort() 先于队列层 WriteTimeoutError」。用户侧表现是**提示与事实矛盾**："书籍保存失败，本次打开不会被记录到书架"，而书可能已落库。属正确性问题，必须与 §10 P2-3 的"跳过重写"同轮修。

### 7.3 IDB 事务与读放大

| 项                   | 现状                                                            | 影响                                      |
| -------------------- | --------------------------------------------------------------- | ----------------------------------------- |
| `getAllBooks` 懒迁移 | 同一 readwrite 事务逐条 `get`+校验+`put`（`storage.ts:319` 起） | 书架 N 本书 = N 次反序列化；未实测（§11） |
| `hasBook` 缺失       | 无 O(1) 的"大记录是否存在"探针                                  | 使"跳过重写"难以安全实现（幽灵 meta）     |

## 8. 内存

| 项                      | 上界/实测                                                                                                  | 生命周期                                                      | 证据            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------------- |
| **EPUB Blob URL**       | 打开即 ≈ 全书图片字节（实测 12 MB 图 → 12.29 MB；S4 允许累计 1 GB）                                        | 只在换书/卸载时 revoke（`ReaderContext.tsx:268-271`、`:292`） | `p6`            |
| **Mermaid SVG 缓存**    | 总 **24 MB** / 单条 2 MB（`mermaidService.ts:34-35`），命中重插队尾、删同步扣账                            | 换书清空                                                      | 常数            |
| **EPUB 章节纯文本缓存** | 总 **4 M 字符** ≈8 MB UTF-16（`htmlUtils.ts:277`），单条超预算不缓存                                       | 换书/清理会话清空                                             | 常数            |
| **搜索语料缓存**        | **8 MB** 字节记账、≤500 条、单条 ≤512 KB（`search.ts:9-13`）→ 10 KB/章只够 **204 章**                      | 打开/换书清空（`useBookContentLoader.ts:143`）                | `p3`            |
| **Markdown 解析产物**   | 1M 输入 → 4.24 M 字符 ≈ **8.5 MB UTF-16**；5M 输入 → 21.2 M 字符 ≈ **42 MB**                               | 与 `mdParseResult` 同生命周期                                 | `p1` `p1b`      |
| **大文档 DOM 峰值**     | jsdom 下 2.4 MB HTML 产生 190 MB heap 增量（`p1b`），Chromium 低得多但仍随节点数增长；**未在真实浏览器测** | 随 innerHTML 重建                                             | `p1b`（仅量级） |

**两个上界**：① **EPUB 图片常驻 = 文件大小**——500 MB 图册书打开瞬间就把渲染进程推向临界（`p6` 的 12 MB/12 图是线性验证），与 P0-3 同一问题；② **共享样式表 `章数 × CSS × 2.79`**（§4.3），300 章 × 200 KB ≈ 167 MB（静态推导）。

## 9. 复杂度总表

| 函数 / 路径                                 | 时间复杂度（n 是什么）                            | 典型 n                | 调用频率                                      | 单次实测 / 推导                              | 证据       |
| ------------------------------------------- | ------------------------------------------------- | --------------------- | --------------------------------------------- | -------------------------------------------- | ---------- |
| `parseMarkdown` 整链                        | O(n) 文本字符；5M 起超线性（2.5× 输入 → 5× 时间） | 1M–5M 字符            | 每次打开 1 次                                 | 343 / 976 / 1169 ms（1M）；14327 ms（5M 冷） | `p1` `p1b` |
| `sanitizeHtml`（解析尾部）                  | O(n) HTML 字符                                    | 1.34 MB               | 每次打开                                      | 291.8 ms（jsdom）                            | `p1`       |
| `hljs.highlight` / `highlightAuto`          | O(c) / O(k·c)，k=9                                | 600 字符 × 200 块     | 每代码块                                      | 0.6 / 2.2 ms 每块 → 120 / 440 ms             | `p1`       |
| `buildMatchCorpus`                          | O(n) HTML                                         | 1.34–1.39 MB          | 打开 1 次 + 每章搜索冷启动                    | 9.6–9.7 ms                                   | `p1` `p2`  |
| `injectHighlightsSafely`                    | O(L + C + M)                                      | 519 KB–1.39 MB        | 每次高亮增删 / 搜索提交 / 主题变（render 期） | 163.4 / 428.5 ms                             | `p2`       |
| 尾部 `sanitizeSafe`（注入）                 | O(L)                                              | 同上                  | 同上（**可省**）                              | 132.0 / 335.1 ms（78–81%）                   | `p2`       |
| `forEachTextMatch`（Aho）                   | O(C + Σ\|p\|)，构建 O(Σ\|p\|)                     | C=785 K–1 M，200 模式 | 每次注入/搜索                                 | 构建 1.0 ms；匹配 78–108 ms/M                | `p4`       |
| `searchDocumentOutcome`（MD）               | O(N) 全文                                         | 2.02 M 字符           | 每次搜索提交                                  | 179.4 ms（0 命中 162.5）                     | `p3`       |
| `searchDocumentOutcome`（EPUB）             | O(Σ章语料)                                        | 5.13–10.24 M 字符     | 每次搜索提交                                  | 443.9 / 866 ms；缓存仅省 3.7%                | `p3`       |
| `getCachedChapterPlainText`                 | 命中 O(1)；未命中 O(章 HTML)                      | 10–20 KB/章           | 每章每次搜索                                  | 容量 204 章（10 KB/章）                      | `p3`       |
| `parseEpub`                                 | O(章数×(XHTML+净化)) + O(Σ图片字节)               | 60 章/12 MB 图        | 每次打开 EPUB                                 | 805–1145 ms（≈22 ms/章 + 图片）              | `p6`       |
| `collectChapterStyleSources`+`scopeEpubCss` | O(章数 × CSS × 选择器数)                          | 4 章 × 6.2 KB         | 每次打开 EPUB                                 | +69,288 字符 = 11.18×；2.79×/章              | `p6`       |
| `ensureImageBlobUrl`（打开期全量）          | O(图片数 × 图片字节)                              | 60 图 / 12.29 MB      | 每次打开 EPUB                                 | 60 次 `createObjectURL`                      | `p6`       |
| `useEpubScrollProgress.handleScroll`        | O(k) 章节序（可 O(1)）                            | k ≤ 2000              | **每帧**                                      | 0.46–6.16 µs + 每帧 setState                 | `p9`       |
| `structuredClone`（整书落库）               | O(内容字节)                                       | 10–50 MB              | 每次打开                                      | 5.5 / 42.2 ms                                | `p9`       |
| `TocTree` 递归渲染                          | O(N) 可见行                                       | 数千节点              | 每次筛选输入、`activeTocId` 变                | **未实测**（静态推导）                       | D18-6      |

## 10. 优化路线

原则：**先去掉"整篇重算"和"主线程独占"，再谈包体与常数因子**。收益只承诺方向与倍数。

### P0（打开即卡死 / 秒级冻结 / 不可控内存）

| #        | 问题                                                                                                                            | 改动                                                                                                                                                                                                                                       | 预期收益                                                                              | 成本 / 风险                                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **P0-1** | 解析整链同步、无上限、指示器不显示（`useBookContentLoader.ts:130-135`）                                                         | `setIsLoading(true)` 后先 `await yieldToMainThread()`；`loadMarkdownContent` 改 async；按 `rawText.length` 设上限并有 toast；可取消分片 `parseMarkdownChunked`（<256 KB 仍同步）                                                           | 从"完全无响应"变"有指示器 + 可取消"；2M 字符的冻结切成 ≤50 ms 片段                    | 中 / 中：只改 hook 会让 `const mdLoaded = loadMarkdownContent(...)` 的布尔判定失效，出现"解析失败仍提交当前书"——**必须与 P2-1 的懒加载同轮**（同一 async 契约）                      |
| **P0-2** | 整篇重注入 + 尾部重复净化（`documentStream.ts:679-680`、`MarkdownViewer.tsx:93-101`）                                           | ① `injectHighlightsSafely` 加 `options.resanitize`（默认 true），输入已净化时跳过尾部净化、只校验本次注入的 mark 属性；② Viewer 用 `useRef` 缓存"htmlContent + highlights 摘要"；③ >512 KB 移到 `useEffect`+`startTransition`，保留旧 HTML | 去掉 **78–81%** 的时间（1.39 MB：428 → ≈93 ms）；配合缓存，重渲染二次调用 ≈0          | 中 / **高**：EPUB 侧是 sanitize **之后**才拼 scoped `<style>`（`epubParser.ts:1300-1302`），跳过净化会让 style 存活——必须与 D04-1 合并成**一个** `documentStream` 决定，不能各修一半 |
| **P0-3** | EPUB 打开即解码全书图片（`epubParser.ts:910-914` vs `:1256-1259`）+ Web 路径多复制一份整文件（`useBookFileActions.ts:435-440`） | spine 循环只写 `data-lumi-epub-src` 占位，`EpubViewer` 首渲染时 `materializeChapterImages(chapterId)`（每章限 32 张/32 MB）；Web 路径直接复用 `file`，指纹后释放 `arrayBuffer`                                                             | 打开时 blob 从"全书图"降到"首章图"（实测场景 60 → 1）；峰值内存 O(全书图) → O(可见章) | 中 / 中：图片每次 `processedHtml` 变化后由 innerHTML 重建，materialize 必须挂在 `contentVersion` 之后或写回章节缓存，否则出现「加一条高亮图片就消失」                                |

### P1（百毫秒级卡顿 / 每次交互的常数开销）

| #        | 问题                                                                                 | 改动                                                                                                                                                 | 预期收益                                                                                                  | 成本 / 风险                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **P1-1** | EPUB 搜索同步扫全书 + 语料缓存 FIFO 抖动（`search.ts:9-13,34-42,117-139`）           | 预算提到 32 MB、FIFO 改真 LRU；`searchDocumentOutcomeChunked` 每 20 章让出 + 可取消（≤50 章仍同步）；先 `corpus.includes(query)` 预筛                | 500 章 × 10 KB 的 3.7% 提升变 >70%（VA4 采信口径）；10 KB/章容量 204 → ~800 章；UI 可交互且可被新搜索取消 | 中 / 中：60/20 双层上限、`truncated`/`totalMatched`、章节升序、`data-search-index` 一致性不得变；须保留 `cached.html === htmlContent` 整串校验 |
| **P1-2** | 进度落库重建两个 context，4 个 memo 结构性失效（`:425-453`、`useHighlights.ts:363`） | ① `handleExportHighlights` 依赖改标量（照 `useDocumentSearch.ts:34-44`）→ AnnotationsContext 引用稳定；② 拆 `ReaderContext` 为 Data/Actions/Progress | 落库不再重渲染 Header/Sidebar/两个 Viewer；`React.memo` 从装饰变真实保护                                  | 中 / 低-中：不改对外签名、不破坏 `${id}-${openSequence}` 语义；可与 D16-7 合修                                                                 |
| **P1-3** | 目录树无行预算（`TocTree.tsx:45`、`Sidebar.tsx:130-134`）                            | 行预算 1200 + 末尾 `role="status"` 提示；首屏只展开一级与 active 路径；行组件 memo；active 行优先                                                    | 数千节点从"数万 DOM"降到 ≤1200 行                                                                         | 中 / 中：`direct/descendant`、折叠、编号、过滤隐藏不得变（静态推导，未实测）                                                                   |
| **P1-4** | 共享样式表按章解压/作用域/复制（`:1015-1048`、`:1300-1302`）                         | 一次 `parseEpub` 内 `Map<cssPath, CssSource>` 缓存 + 失败缓存，预算只记首次；缓存解析后的规则数组                                                    | 章数×CSS 的 O(N) 时间与内存消失；实测 11.18× 复制归零；不再误触 1 GB 预算                                 | 中 / 中：预算超限仍须整书中止、坏样式仍只降级、作用域隔离不变；与 P0-2 同轮（都动 `htmlContent` 形态）                                         |

### P2（包体 / 内存 / 可优化项）

| #        | 问题                                                                                 | 改动                                                                                                                                   | 预期收益                                                                   | 成本 / 风险                                                                 |
| -------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **P2-1** | hljs 全语言 310.5 + yaml 29.6 kB 在首屏（`markdownParser.ts:2,4`）                   | `hljs/lib/core` + `registerLanguage` 8–12 种；markdown 管线改 `await import()`；yaml 随其延后                                          | 首屏 686.8 → **≈366 kB**（省 321 kB）；余量 113 → 434 kB                   | 中 / 中：go/rust/sql 降级为 `highlightAuto` 属**功能回归**；须与 P0-1 同轮  |
| **P2-2** | jszip 因纯路径 helper 静态导入进首屏（`useBookFileActions.ts:8,12`）                 | 新建 `src/utils/epubPaths.ts` 迁出纯 helper，8 处改指；`loadEpubBlob`/示例书改 `await import`；拆 `storage:['idb']` / `epub:['jszip']` | −30.7 kB gzip（4.5%），epub 仅打开时取                                     | 中 / 中：漏迁一个纯函数仍会把整个 epubParser 拉回首屏                       |
| **P2-3** | 每次打开整书重写 + 写队列超时错配（`:141`、`storage.ts:93-104`、`writeQueue.ts:10`） | `contentAlreadyStored` 时改调 `saveBookMeta`；新增 `hasBook`（`db.count`）；入队传 `computeBookWriteTimeoutMs(book)+5000`              | 重开 10 MB 文件 `books.put` 0 次；写队列不再被占满；超时语义恢复"结果确定" | 低-中 / 中：幽灵 meta 与 by-path 不同 id 都必须继续整书写——**与正确性同轮** |
| **P2-4** | 标题模板每标题约 1 KB（`markdownParser.ts:148-158`）                                 | SVG 换纯 CSS 图标 + 文案收常量                                                                                                         | HTML 膨胀实测 2.66×；模板压到 ~300 B 可省约 0.5 M 字符/千标题              | 低 / 低：类名、`data-heading-id`、`aria-expanded`、DECOR 剥离不得变         |
| **P2-5** | EPUB 滚动每帧 O(k) + 每帧 setState（`useEpubScrollProgress.ts:117-129`）             | 前缀和查表 O(1) + 整百分比节流（对齐 Markdown 侧），换章重置                                                                           | 每帧数学 0.46–6.16 → 0.01 µs；**每帧 setState → BottomBar 重渲染**消失     | 低 / 低：加权进度、clamp、初始恢复、换章归零不得变                          |
| **P2-6** | 主题切换重复注入同一 SVG（`useMermaidHydration.ts:94-122`）                          | 导出 `mermaidThemeVariant()`，`data-mermaid-theme` 存 light/dark 变体                                                                  | 一次主题循环 4–5 次全量 `innerHTML` 重写 → 0                               | 低 / 低：stale-render 守卫不能变松                                          |
| **P2-7** | TTS 取消不中止在途构建（`ttsText.ts:132-174`、`TTSContext.tsx:62-68`）               | 加 `isCancelled`/`AbortSignal`，每片与写缓存前检查                                                                                     | 取消/换书后无不可控后台解析，旧书文本不回填缓存                            | 低 / 低：`cancelled` 不得当 `truncated` 提示                                |
| **P2-8** | 首屏预算度量缺口（`assert-first-screen-budget.mjs:78-110`）                          | 加 raw 阈值（1900→1200 kB）、输出占比、`assertNoLazyLeak` 改 allowlist、计入 CSS                                                       | 让"首屏 2.13 MB raw"可见                                                   | 低 / 低：改完当次可能变红，与 P2-1/P2-2 同轮                                |

### 建议顺序

1. **第一轮（合并做）**：P0-2 的 resanitize 决策 + D04-1 的 `htmlContent` 形态 + P1-4 的 CSS 缓存 —— 三者动同一段，分开做会互相拆台。
2. **第二轮**：P0-1（async 契约）+ P2-1（懒加载）—— 一次改完 4 个调用点。
3. **第三轮**：P0-3（图片延迟物化）+ P1-1（搜索分片）。
4. **第四轮**：P2-3（与正确性同轮）、P1-2/P1-3（渲染图）、P2-2/4/5/6/7/8（低风险清账）。

## 11. 未验证项与下一步测量建议

| #   | 未验证项                                            | 为什么重要                                                           | 建议测量方式                                                                                                                     |
| --- | --------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 真实 Chromium/Electron 绝对耗时                     | 全文 ms 来自 jsdom，P0/P1 的阈值判断依赖折算                         | Electron renderer 里 `performance.now()` 包住同一批输入；或 Playwright `page.evaluate` 复用 `p2` 生成器                          |
| 2   | React 重渲染实测（P1-2 收益）                       | §6 结论是结构性的，"重渲染多少毫秒"没测                              | Profiler / `why-did-you-render`；滚动 10 s 统计 Header/Sidebar 渲染次数                                                          |
| 3   | IDB 实际写延迟                                      | 克隆仅 5.5 ms/10 MB；若 IDB 写入是秒级，P2-3 判断要改                | 对 10/50 MB `BookData` 计时 `saveBook` 并记录 `tx.done`                                                                          |
| 4   | 目录树长任务（P1-3）                                | 数千行是静态推导                                                     | jsdom 挂载 5000 节点计时；真实浏览器 `PerformanceObserver` longtask                                                              |
| 5   | 大文档 DOM 峰值 / OOM 阈值                          | jsdom 190 MB 不能代表 Chromium                                       | `performance.measureUserAgentSpecificMemory()` 或 Electron `process.memoryUsage()`                                               |
| 6   | 5M 字符超线性拐点                                   | 只有 1M/2M/5M 三点                                                   | 1/2/3/4/5M 各独立进程冷跑后拟合                                                                                                  |
| 7   | `getAllBooks` 懒迁移读放大；TTS 准备；真实图册 EPUB | 书架首载是否长任务；D11-3 数字未复核；P0-3 上界只在 12 MB 合成书验证 | 造 50 本 × 10 MB 的 IDB 计时 `getAllBooks`；复用 `p3` 生成器 + `buildRemainingBookTextChunked`；真实漫画 EPUB 测 blob 计数与 RSS |

**方法建议**：报告**占比**而非绝对 ms（"尾部净化占 78%"、"hljs 占首屏 45.2%"、"缓存只省 3.7%"在 Chromium 上同样成立且直接指向修法）；拆分只信 **instrumented 计时**（见 §2.4 的 97–105% 事故）。
