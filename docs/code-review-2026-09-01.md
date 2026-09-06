# LumiRead 全面代码审查报告

- **审查日期**：2026-09-01
- **审查范围**：`src/`（99 个 .ts/.tsx 文件）、`electron/`、`shared/`、`tests/`、`vite.config.ts`、`package.json`、CI 配置
- **审查性质**：静态分析 + 架构走查（审查阶段未修改代码；**第一批修复已按本报告落地**，见下节进度表）
- **报告基线**：`0dc6ea9`（第五轮对抗式安全复审之后）
- **审查方法**：按四个切面分头深读——Electron 安全边界、状态层（5 Context + 29 hooks）、共享纯函数管线（services/utils/shared）、UI 组件层（24 组件），并对每个切面的关键发现逐一用行号复核确认。所有"严重/中等"条目均给出可复现的代码位置与改进写法；第 4.5 节列出了**已核查但未发现问题的维度**，以避免后续重复投入。

---

## 修复进度（2026-09-01 更新）

**第一批（正确性、数据安全与防御深度，10 项）已全部完成并验证**：`npm run type-check` 通过、ESLint 0 error、完整测试套件 236 用例全部通过（含 12 个新增回归用例）、改动文件 Prettier 全绿。

| 项                            | 状态      | 说明                                                                                                                                         |
| ----------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. S5 Viewer 分支互斥         | ✅ 已修复 | 抽出纯函数 `resolveViewerSelection`（`App.tsx`），EPUB 缺解析结果时显示 `ParseUnavailableNotice` 而非渲染 Markdown 残留；新增 8 组断言       |
| 2. S6 TTS 死锁                | ✅ 已修复 | `tts.ts` 外部取消经 `recoverPlayback` 恢复（上限 3 次），`onstart` 清零计数，keepAlive 承载 15s 静默看门狗；新增回归用例                     |
| 3. M28 EPUB 恢复拽回          | ✅ 已修复 | `useEpubScrollProgress.ts` 冻结 `initialLocationRef` + 恢复定时器稳定化 + 用户先滚动则取消恢复；新增回归用例                                 |
| 4. M26 文件选择失败域         | ✅ 已修复 | `useBookFileActions.ts` 拆分对话框失败与加载失败两个 try 域；新增 4 场景回归用例                                                             |
| 5. M34 callout 栈溢出         | ✅ 已修复 | `callouts.ts` 加 `MAX_CALLOUT_NESTING_DEPTH=50`（并修复局部变量遮蔽参数的存量 bug），`markdownParser.ts:276` 包 try/catch 降级；新增回归用例 |
| 6. M1+M2 语料不一致           | ✅ 已修复 | `markdownParser.ts` 语料改从 `cleanHtml` 派生，且 `searchText` 直接复用 `buildMatchCorpus`（与注入语料字符级一致）；新增 M2 回归用例         |
| 7. S4 解压炸弹                | ✅ 已修复 | `epubParser.ts` 单条目 64MB / 总量 1GB 预算（可注入 limits），解压前按声明大小校验；新增 3 场景回归用例                                      |
| 8. M33 BLOCK_REMOTE_RESOURCES | ✅ 已修复 | `documentStream.ts` EPUB 二次净化补齐开关；新增回归用例                                                                                      |
| 9. M10 FORBID 收敛            | ✅ 已修复 | 抽 `SHARED_FORBID_TAGS/ATTR` 双配置共用；新增共享锁定用例 + foreignObject XSS 锁定用例（L27）                                                |
| 10. M5+M7 写入失败可见        | ✅ 已修复 | `writeQueue.ts` 任务 30s 超时防 hang；`ReaderContext` 进度写失败 toast（10s 去重）；`useBookFileActions` 保存失败补 toast；新增 2 个回归用例 |

**审查更正（诚实记录）**：报告原 M1 条目「截断只告警不执行」系误诊——`documentStream.ts:351` 的 `maxLimit` 在 `expectedMatchCount` 存在时即取其值，截断实际生效（既有测试 20 已锁定该行为）。真正的根因只有 M2 的语料不同源，已按此修复。原 M1 条目以此更正为准。

**后续修复（2026-09-07）**：已继续处理经当前代码和回归测试确认的安全、内容正确性、数据保存及大文档风险。详见 [本轮修复与验证记录](audit-findings.md#2026-09-07-代码质量报告后续修复)。

| 报告条目      | 本轮状态 | 实际改动                                                                        |
| ------------- | -------- | ------------------------------------------------------------------------------- |
| S1            | 已修复   | 保护块、装饰、公式与脚注代码采用单次回填；注入占位符增加随机前缀，避免正文碰撞  |
| S2            | 已修复   | 实体偏移改为两个 Int32Array，保留 UTF-16 与完整实体跨度                         |
| S3            | 已修复   | 多模式一次扫描，保留每条 Highlight 的独立出现序号与重叠语义；文本段定位改为二分 |
| M11、L40      | 已修复   | 保护块改为线性标签扫描，正确覆盖嵌套 wrapper；未闭合块保护至文末                |
| M5、M6        | 已补齐   | flush 报告已发生的错误；失败进度保留至后续重试，调用侧显式提示并处理异步失败    |
| M4            | 已修复   | NAV 与 NCX 使用可复现且区分重复节点的目录身份                                   |
| M8            | 已修复   | 显式生产环境守卫排除测试专用 jsdom 分支，构建后检查产物                         |
| L17、L18      | 已修复   | 搜索缓存必填 bookId、无歧义键及内容校验；SearchMatch.rawText 与归一化查询一致   |
| L38           | 部分修复 | 章节搜索缓存设置 8 MiB 总预算及 512 KiB 单项预算；其余缓存仍为待办              |
| L28、L36      | 已修复   | 快捷键处理非 Element 目标；Highlight ID 选择器安全转义或精确属性比较            |
| L29           | 已修复   | 初始化书架增加时序、卸载及删除墓碑守卫，迟到快照不会复活已删书籍                |
| L35           | 已修复   | Markdown data URI 收紧为图片，保留原有内嵌图片回归                              |
| L24、L25、L37 | 已修复   | Mermaid 无 SVG 根节点不注入孤立 style，使用 CSS 字符转义                        |

**本轮核查更正**：M15 的“持续滚动期间从不写入”不符合当前代码：每次进度调用均比较距上次成功保存的时间，达到 1500ms 会入队。M16 所指第二次时序检查与前一次检查之间没有异步让出，真实过期解析分支已经释放自身 Blob URL，因此不按报告示例补清理。M30 的 fallback 已替换出错子树，重试会重新挂载，额外递增 key 并非当前恢复所必需。

**新增验证问题已修复**：原测试入口在结束时 `process.exit(0)`，会掩盖失败用例。改为等待汇总测试并让 Node 自然退出，另用故意失败的探针确认返回非零状态。

**仍待办**：未在以上表格标记完成的性能、架构拆分、无障碍、依赖升级及工程化建议保留原状态。本轮未据静态报告直接升级依赖或重构 Viewer/Context 架构。

---

## 0. 审查前提与假设

以下信息未在需求中明确，本报告按下列假设执行；若假设不成立，相关结论需重新校准。

| #   | 假设                                                                    | 依据                                                  | 不成立时的影响                                                 |
| --- | ----------------------------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------- |
| A1  | 运行环境为 Electron 43 桌面端（Windows/macOS），同时保留纯 Web 降级路径 | `package.json` build 配置、`electron/main.ts`         | 纯浏览器路径下 `sourcePath` 相关逻辑无意义                     |
| A2  | 单窗口应用，同一时刻只打开一本书                                        | `electron/main.ts:20-24` 的 `isMainWindowSender` 注释 | 多窗口下 `pendingFilesToOpen` 与 `mainWindow` 单例会成为竞态源 |
| A3  | 目标文档规模上限：文本 50MB、EPUB 500MB（声明值）                       | `electron/main.ts:26-27`                              | 若实际文档远小于此，S1/S2/S3 的严重度可下调                    |
| A4  | 用户自行选择并信任本地文件，攻击面限于"恶意构造的文档文件"              | 完全离线、无网络回传                                  | 若未来引入在线书库，所有 XSS/SSRF 结论需重估                   |
| A5  | 代码规范以仓库内 `.cursorrules` 为准，`CONTEXT.md` 为领域词汇权威       | 两者均在仓库根目录且被 AGENTS.md 引用                 | —                                                              |
| A6  | 性能问题以"大文档（>5MB 文本 / >200 章 EPUB / >100 条高亮）"为判定场景  | 应用宣称支持上限 50MB                                 | 若只处理小文档，性能类问题降为轻微                             |

**未验证项**：本报告为静态审查，未运行应用、未做 profiling、未执行模糊测试。所有性能结论均来自算法复杂度推导，建议用真实大文档实测复核。

---

## 1. 整体质量评价

**综合评级：B+（良好，有明确的工程 discipline，但存在大文档性能悬崖与前端架构债）**

### 做得好的地方（这些别动）

1. **安全基线扎实**。Electron 侧 `contextIsolation` + `sandbox` + `nodeIntegration:false` 全部到位；IPC 有发送方校验（`electron/main.ts:20-24`）；`will-navigate` / `setWindowOpenHandler` 双重拦截；权限请求 fail-closed（`main.ts:342-344`）；CSP 严格（`index.html:7`）；所有 HTML 内容统一走 DOMPurify 且带 fail-closed（`sanitizeFactory.ts:137-166`）。`npm audit` 当前 **0 漏洞**。
2. **并发与数据一致性有真实设计**。`SerializedWriteQueue`（`writeQueue.ts`）把进度写、整书保存、高亮/书签、删书级联串到同一条链上；`createBookGuard`（`withBookGuard.ts`）用 bookId 快照防止切书后的过期提交；EPUB/Markdown 打开全程 `loadSeqRef` 时序校验；删书有墓碑机制（`useBookFileActions.ts:650`）。这类"过期异步结果不得覆盖新状态"的防御在多处一致落地，不是补丁式的。
3. **孤儿数据防御有闭环**。`saveHighlight` / `saveBookmark` 在同一 `readwrite` 事务内验证 bookMeta 存在再落库，并返回 `false` 让调用侧提示"未保存"而非误报成功（`storage.ts:280-296`）。这是很多应用会漏掉的一层。
4. **测试注册守卫**（`tests/index.test.ts:71-86`）是个聪明的设计——新增测试文件漏登记会直接失败，杜绝"测试被静默跳过"。
5. **纯函数 + 领域词汇 + ADR** 的三件套（`CONTEXT.md` + `docs/adr/`）让代码可读性明显高于同类项目。M1~M14 的修复标记注释解释了"为什么这么写"，对后续维护极为友好。

### 主要问题域

- **性能**：共享纯函数管线存在至少 3 处 O(n×m) 或 O(n²) 的实现，在小文档上完全无感，但在应用自己宣称的 50MB 上限附近会退化为秒级卡顿。这不是微优化问题，是算法选型问题。
- **前端架构**：`useBookFileActions` 用 30 个参数的 options 对象做依赖注入，`Sidebar` 622 行承担 5 个 Tab，Context 分层后任一状态变化波及全树。功能正确，但继续加功能的边际成本在快速上升。
- **可访问性**：整个交互层建立在 `div + onClick` 上，键盘完全不可用，图标按钮无 `aria-label`。桌面阅读器是长时间使用的工具型应用，这个缺口会被高频用户明确感知。

---

## 2. 严重问题（P0）

> 判定标准：导致数据丢失、应用崩溃/OOM、渲染出错误内容，或功能永久不可用。

### S1. 保护块/公式还原采用逐块 `replace`，整体 O(n × m)

**位置**：

- `src/utils/documentStream.ts:445-454`（`protectedBlocks.forEach` + `resultHtml.replace`）
- `src/utils/documentStream.ts:451-454`（`decorationBlocks` 同理）
- `src/services/markdownParser.ts:271-273`（`mathMap.entries()` 逐个 `rawHtml.replace`）
- `src/services/markdown/math.ts:71-74`（`protectedCodeBlocks.forEach`）

**问题描述**：还原阶段对每个受保护块/公式执行一次全文档字符串扫描。若有 `m` 个块、文档长 `n`，总成本为 O(n × m)。`String.prototype.replace` 在 JS 引擎中虽为高度优化的子串搜索，但仍是线性扫描，且每次都产生一个长度约 `n` 的新字符串（旧的等着被 GC）。

**潜在影响**：一篇含 500 个代码块/公式的 5MB Markdown，还原阶段要做 500 次 5MB 扫描 = 2.5G 字符处理 + 500 次 5MB 字符串分配。实测预期在数秒量级，UI 完全冻结（解析在同步路径上）。这直接落在 `parseMarkdown` 与每次高亮/搜索注入的热路径上。

**改进建议**：改为单次 pass 的联合替换。

```ts
// markdownParser.ts — 替掉 271-273 的循环
const PLACEHOLDER_RE = /%%KATEX_(?:BLOCK|INLINE)_[^%]+%%/g;
rawHtml = rawHtml.replace(PLACEHOLDER_RE, m => mathMap.get(m) ?? m);
```

```ts
// documentStream.ts — 替掉 445-454 的两个 forEach
if (protectedBlocks.length) {
  resultHtml = resultHtml.replace(
    /<!--__LUMI_PROT_(\d+)__-->/g,
    (_m, i) => protectedBlocks[+i] ?? '',
  );
}
resultHtml = resultHtml.replace(
  /<!--__LUMI_DECOR_(\d+)__-->/g,
  (_m, i) => decorationBlocks[+i] ?? '',
);
```

`math.ts:71-74` 同样改为 `processed.replace(/%%LUMI_CODE_PROT_[^%]+_(\d+)%%/g, ...)`。

**⚠️ 同一处代码还埋着一个正确性 bug，修复时请一并处理**：

`documentStream.ts:209-212` 的保护 token 是**确定性的** `<!--__LUMI_PROT_${n}__-->`，而 `markdown/math.ts:18`、`markdown/footnotes.ts:13` 的同类 token 都带了 `generateRandomPrefix()` 随机前缀。确定性 token 意味着：如果用户文档的正文里恰好写了字面量 `<!--__LUMI_PROT_0__-->`（不在受保护块内），回填时 `resultHtml.replace('<!--__LUMI_PROT_0__-->', ...)` 会把这个字面量**一并替换**为 `protectedBlocks[0]` 的内容——把某个代码块的内容复制到错误位置。最终输出仍会过 `sanitizeSafe` 兜底，所以不构成 XSS，但会造成内容损坏/错位。修复 S1 时把 token 改为带随机前缀即可顺带解决（回填的联合正则要同步加上前缀）。`footnotes.ts:70-75` 对每个脚注定义遍历全部 codeBlocks 做 replace，同样是 O(脚注数 × 代码块数 × 文本长度)，但它的 token 有随机前缀、无碰撞风险，只需做性能优化。

---

### S2. `buildEntityMap` 逐字符分配映射对象，内存放大约 40 倍

**位置**：`src/utils/htmlUtils.ts:187-219`（被 `documentStream.ts:240` 对每个文本段调用）

**问题描述**：函数为解码后文本的**每个字符** push 一个 `{ start: number; end: number }` 对象。对 1MB 的 HTML，会产生约 100 万个对象。按 V8 的对象头 + 两个 SMI 字段估算，每个对象约 40-56 字节，加上数组槽位，1MB 输入会临时占用 40-80MB 堆内存，并制造百万级的 GC 压力。

**潜在影响**：50MB 文档会直接在解析阶段 OOM 崩溃（`ERR_HEAP_OUT_OF_MEMORY` 或渲染进程被杀）。即便不崩溃，每次搜索/高亮注入都重建整套映射会造成明显的 GC 抖动和界面卡顿。

**改进建议**：改用扁平的 `Int32Array` 存储边界偏移，而非对象数组。映射本质是"解码后位置 → 原始位置"的单调映射，可以用两个平行数组表达：

```ts
export function buildEntityMap(raw: string): {
  decoded: string;
  map: { starts: Int32Array; ends: Int32Array };
} {
  // 先计算长度，单次分配，再填充；对外暴露 at(i) 访问器
}
```

调用侧 `documentStream.ts:285-286` 的 `segInfo.map[localStart].start` / `segInfo.map[localEnd - 1].end` 相应改为 `map.starts[i]` / `map.ends[i]`。若不想改调用点，可保留 `map` 为一个实现了同签名的轻量对象。

---

### S3. 高亮注入对每条高亮独立编译正则并全文档扫描

**位置**：`src/utils/documentStream.ts:305-338`

**问题描述**：`for (const h of validHighlights)` 循环内，每条高亮都 `new RegExp(escapedTarget, 'gi')` 并在 `fullDecodedDoc` 上跑完整的 `exec` 循环直到耗尽。总成本 O(h × n)，其中 h 为高亮条数、n 为文档长度。

**潜在影响**：一本书积累 200 条高亮、文档 5MB 时，每次触发重算（切换章节、新增高亮、改搜索词、主题切换导致的重渲染）都要做 200 次全文档扫描 ≈ 1G 字符处理。用户会感知为"划词后卡顿 1-2 秒"，且随高亮积累越来越慢。

**改进建议**：二选一。

- **方案 A（低成本）**：把所有高亮文本合并为一个交替正则，单次扫描，用捕获组索引或末尾匹配位置反查是哪条高亮命中：
  ```ts
  const combined = new RegExp(validHighlights.map(escapeForRegex).join('|'), 'gi');
  ```
  注意处理超长高亮文本（正则长度上限）与交替分支的顺序（长优先，避免前缀遮蔽）。
- **方案 B（彻底）**：改用 Aho-Corasick 自动机，一次扫描匹配全部模式串，O(n + 总匹配数)。高亮数量会随使用持续增长，这个投入是值得的。

---

### S4. EPUB 解压缺少解压炸弹（zip bomb）防护

**位置**：`src/services/epubParser.ts:166`（`JSZip.loadAsync`）、`142`（`file.async('uint8array')`）、`292`（`imgZipFile.async('blob')`）

**问题描述**：主进程只校验了**压缩包文件本身**的大小（500MB，`electron/main.ts:65`），未校验解压后的总字节数与单条目大小。ZIP 的压缩比对高度重复内容可达 1000:1 以上，一个 500MB 的恶意 EPUB 解压后可达数十 GB。JSZip 会在内存中完成解压。

**潜在影响**：打开一个构造过的 EPUB 即可让渲染进程 OOM 崩溃（当前实现在渲染进程解压）。虽然攻击面局限于"用户主动打开恶意文件"，但崩溃本身 + 可能的书架数据库损坏是实打实的后果。

**改进建议**：在 `parseEpub` 内加累计预算：

```ts
const MAX_TOTAL_UNCOMPRESSED = 1024 * 1024 * 1024; // 1 GB
const MAX_SINGLE_ENTRY = 64 * 1024 * 1024; // 64 MB
let uncompressedTotal = 0;

async function readEntry(file: JSZip.JSZipObject, label: string) {
  const rawSize = (file as any)._data?.uncompressedSize ?? 0;
  if (rawSize > MAX_SINGLE_ENTRY) throw new Error(`${label} 单文件过大，已中止解析`);
  uncompressedTotal += rawSize;
  if (uncompressedTotal > MAX_TOTAL_UNCOMPRESSED)
    throw new Error('EPUB 解压后体积超过上限，已中止解析');
  // ...原逻辑
}
```

更稳的做法是把 EPUB 解压整体挪到主进程（有 OS 级内存隔离与崩溃重启），通过 IPC 把解析结果回传渲染进程。这是一个架构级改动，见第 6 节待确认项。

---

### S5. Viewer 选择逻辑缺少 `format` 守卫，EPUB 解析失败会渲染上一本书的内容

**位置**：`src/App.tsx:56-78`

```tsx
{currentBook?.format === 'epub' && epubParseResult ? (
  <EpubViewer ... />
) : mdParseResult ? (
  <MarkdownViewer ... />
) : (
  <DropZone />
)}
```

**问题描述**：三个分支不是互斥的。`else if` 链的第二分支只检查 `mdParseResult` 是否存在，**不检查 `currentBook.format`**。当前书是 EPUB 且 `epubParseResult` 为 `null`（解析失败、解析进行中、异步竞态导致的中间态）时，只要 `mdParseResult` 还残留着上一本 Markdown 书的解析结果，就会渲染 MarkdownViewer —— 显示的是**完全不相干的另一本书**。

`useBookContentLoader` 在成功路径上会清空对侧结果（`loadEpubBlob` 调 `setMdParseResult(null)`），所以只有在 EPUB 解析**失败**或**进行中**时这个窗口才打开。而 `loadEpubBlob` 的失败路径（`useBookContentLoader.ts:166-170`）只 `showToast` 后 `return null`，**不清空 `mdParseResult`**，也不重置 `currentBook`——所以失败态会被保留，触发条件真实可达。

**潜在影响**：打开一个损坏的 EPUB 后，界面显示上一本（或示例）Markdown 书的内容，而侧栏/进度/高亮都指向 EPUB。用户会以为数据串了。属于"看到了错误内容"级别的问题，不是崩溃，但会直接损害信任。

**改进建议**：让分支互斥且显式处理失败态：

```tsx
{currentBook?.format === 'epub' ? (
  epubParseResult ? <EpubViewer ... /> : <ParseFailedNotice format="epub" />
) : currentBook?.format === 'markdown' || currentBook?.format === 'txt' ? (
  mdParseResult ? <MarkdownViewer ... /> : <ParseFailedNotice format="markdown" />
) : (
  <DropZone />
)}
```

同时建议在 `loadEpubBlob` 的 catch 分支里补 `setMdParseResult(null)`，或在 `loadMarkdownContent` 成功时已有的对侧清理之外，再给失败路径加上对侧清理，保持"任何时刻至多一个 parseResult 非空"的不变量，并加测试锁定。

---

### S6. TTS utterance 被外部取消时状态机死锁

**位置**：`src/services/tts.ts:379-385`

```ts
utterance.onerror = e => {
  if (this.currentRequestId !== requestId) return;
  this.activeUtterance = null;
  if (e.error === 'interrupted' || e.error === 'canceled') return; // <-- 直接返回
  this.stop();
};
```

**问题描述**：当 utterance 因**非本服务主动 stop** 的原因被 cancel（例如浏览器/系统在长文本播放中自行中断、另一个页面或扩展抢占了语音队列、`keepAlive` 的 `pause()/resume()` 触发的边界情况），`onerror` 会带着 `canceled`/`interrupted` 提前返回，**既不推进下一句，也不重置 `isPlaying`**。

结果是 `state` 停在 `{ isPlaying: true, isPaused: false }`，但没有任何 utterance 在运行、也没有任何定时器会推进——播放条永久停在原地，"播放/暂停"按钮点击后走 `togglePlayPause` → `pause()` → `synth.pause()`，对空队列无效。

**潜在影响**：朗读功能进入不可用状态，用户只能刷新应用恢复。这是一个难以复现但一旦发生就很恼人的死锁。

**改进建议**：区分"我主动取消"与"外部取消"。用 `stop()` 递增 `currentRequestId` 的机制已经存在，可以再加一个"是否期待 cancel"的标志：

```ts
private expectCancel = false;

public stop() {
  this.expectCancel = true;   // 主动取消，onerror 可安全忽略
  // ...原逻辑
}

utterance.onerror = e => {
  if (this.currentRequestId !== requestId) return;
  this.activeUtterance = null;
  const expected = this.expectCancel;
  this.expectCancel = false;
  if ((e.error === 'interrupted' || e.error === 'canceled') && expected) return;
  // 外部取消或真实错误：要么推进下一句，要么彻底停止
  if (this.state.isPlaying && this.currentSentenceIndex + 1 < this.sentences.length) {
    this.speakSentence(this.currentSentenceIndex + 1);
  } else {
    this.stop();
  }
};
```

另外建议加一个看门狗：`speakSentence` 后 N 秒内既无 `onstart` 也无 `onend`/`onerror`，则强制 `stop()` 并提示。

---

## 3. 中等问题（P1）

### 架构与正确性

**M1. 搜索标记截断只写在注释里，代码从未执行**
`src/utils/documentStream.ts:370-374`
注释与 warn 文案都声明"Truncating to min(searchIndex, expectedMatchCount) to prevent index shift"，但紧随其后的 `L376` 用的是 `Math.min(searchMatches.length, maxLimit)`——`expectedMatchCount` 根本没有参与截断。文档承诺与实际行为不符，且这个 warn 在生产中确实会打印（见 M2），说明不一致是**正在发生**的，不是理论风险。
_建议_：要么实现截断（把 `maxLimit` 换成 `Math.min(maxLimit, expectedMatchCount)`），要么删掉注释中的截断承诺、只保留"检测到不一致则放弃本次搜索注入"的保守行为。二选一，别留着一行骗人的注释。

**M2. 搜索语料库与注入语料库来源不一致，导致计数不匹配**
`src/services/markdownParser.ts:287-306` vs `src/utils/documentStream.ts:101-142`
`plainText` / `searchText` 从**未净化的 `rawHtml`** 派生（`markdownParser.ts:287`），而 `injectHighlightsSafely` 内部的匹配语料从**已净化的 `html`（即 `cleanHtml`）** 派生。DOMPurify 会移除标签、属性、注释，两侧文本长度与内容都可能不同。于是 `searchDocument` 按 `searchText` 数出的匹配数，与 `injectHighlightsSafely` 按 `cleanHtml` 数出的必然会有偏差——这正是 M1 中那条 warn 被触发的根因。
_建议_：统一以净化后的 HTML 为唯一语料来源。让 `parseMarkdown` 基于 `cleanHtml`（而非 `rawHtml`）计算 `plainText`/`searchText`，与 `documentStream.buildMatchCorpus` 保持同源。改完后加一条回归测试：构造含会被 DOMPurify 剥离内容的文档，断言 `searchDocument` 结果与 `injectHighlightsSafely` 注入的 `data-search-index` 数量严格一致。

**M3. `Sidebar` 的 TOC 活跃态判定为 O(n²)**
`src/components/Sidebar.tsx:160-168, 184-185`
`isItemOrChildActive(item)` 对每个节点递归整棵子树，而它在 `renderTocList` 中对**每个**节点都被调用一次。对 n 个节点的 TOC，总成本 O(n × 子树平均规模)，最坏 O(n²)。1000 条目录项 = 约 50 万次调用，且每次渲染都重算。
_建议_：一次后序遍历自底向上标记 `hasActiveDescendant`，O(n) 完成。或把结果缓存进 `useMemo`（依赖 `[filteredToc, activeTocId]`），生成 `Map<itemId, {isDirectActive, hasActiveDescendant}>`，渲染时 O(1) 查表。

**M4. EPUB TOC id 使用 `Math.random()`，违反稳定 key 约定**
`src/services/epubParser.ts:347`、`src/services/epubParser.ts:395`
`id: \`toc-nav-${level}-${idx}-${Math.random().toString(36).slice(2, 6)}\``
同一本书每次解析产生的 TOC id 都不同。后果：`activeTocId` 与 TOC 节点的关联不稳定；`Sidebar` 的 `collapsedItems[id]` 折叠状态在重新解析后全部失效；React key 每次变化导致整棵 TOC 树重建。`.cursorrules` 明确要求 "List items must have stable key props; never use array index as key"。
*建议*：用可复现的 id，例如 `\`nav-${level}-${idx}-${normalizedHref}\``（href 在书中稳定）。NCX 分支同理用 `pointEl.getAttribute('id') || \`ncx-${level}-${idx}-${rawSrc}\``。

**M5. 进度持久化失败完全静默**
`src/contexts/ReaderContext.tsx:139-141`、`src/services/storage.ts:270`
写入失败只 `console.error`，或 `console.warn`。用户完全无感知，会以为进度已保存，直到下次打开回到旧位置。这是"静默失败"，且失败的是用户最关心的数据。
_建议_：写入失败时通过 `showToast` 提示一次（注意去重，避免滚动时刷屏），并在 BottomBar 或侧栏给一个不显眼的"未保存"标记。至少要让用户知道。

**M6. `SerializedWriteQueue.flush()` 永不 reject**
`src/utils/writeQueue.ts:20-22`
`this.chain` 在 `run()` 里被 void 化（`L13-16`），所以 `flush()` 返回的 promise 永远 resolve。调用侧 `ReaderContext.tsx:150`、`useBookFileActions.ts:182/317/435/492/562/656` 都 `await flushPendingProgress()`，会**误判为写入成功**。退出前 flush 失败 = 进度静默丢失。
_建议_：单独维护一条"未 swallow 的链"用于 flush，或让 `run()` 记录最近一次错误并在 `flush()` 中 rethrow：

```ts
private lastError: unknown = null;
run<T>(task) { ... .catch(err => { this.lastError = err; }) ... }
async flush() { await this.chain; if (this.lastError) { const e = this.lastError; this.lastError = null; throw e; } }
```

**M7. 写队列无超时保护，单个任务 hang 住会阻塞全部后续写入**
`src/utils/writeQueue.ts:11-18`
若某个 IndexedDB 事务因数据库被 `blocked`、磁盘故障或浏览器 bug 永久 pending，后续所有写入（进度、高亮、书签、删书）会无限排队。用户看到的是"划词保存无反应、进度不更新"，且无法自行恢复。
_建议_：给每个 task 加超时包装（`Promise.race([task, timeout(5000)])`），超时后 reject 并让队列继续（现有 `catch(() => {})` 已经保证不毒化链条），同时上报一次可观测的告警。

**M8. `sanitizeFactory` 在生产代码路径里 `require('jsdom')`**
`src/utils/sanitizeFactory.ts:121-130`
`jsdom` 是 devDependency，却在浏览器构建可达的分支中被 `require`。注释说明这是 test-only 路径，但打包器不一定能做这个推断——Vite/Rollup 对动态 `require` 的处理取决于配置，最坏情况下会把整个 jsdom 打进生产 bundle（体积 + 运行时报错），或者在浏览器执行到该行时抛 `require is not defined`。
_建议_：用 `import.meta.env.DEV` 或显式的环境守卫把这条分支彻底隔开，并确认构建产物中不含 jsdom：

```ts
if (typeof window === 'undefined' && import.meta.env?.DEV !== false) {
  /* jsdom 分支 */
}
```

更稳妥的做法是把 DOMPurify 实例创建改成依赖注入：生产由 `main.tsx` 注入已绑定的实例，测试由 setup 文件注入 jsdom 实例，`createPurifier` 只做兜底。

**M9. EPUB 图片资源串行 await**
`src/services/epubParser.ts:451-487`（`for (const img of imgElements) { ... await ensureImageBlobUrl(...) }`）、`490-517`（`use`）、`522-550`（`style`）
每个章节内的每个图片引用都顺序 await 一次 zip 解压 + Blob 创建。虽然有 `imageMap` 缓存，但首次解析是严格串行。100 章 × 20 图 = 2000 次串行异步往返。
_建议_：章节内先收集全部待解析引用，用 `Promise.all` 并发解析（imageMap 去重后），再同步重写 DOM 属性。注意控制并发上限（如 `p-limit` 风格的分批），避免一次性打开过多解压任务。

### 安全与健壮性

**M10. EPUB 净化配置缺少显式 `FORBID_TAGS` / `FORBID_ATTR`，与 Markdown 配置防御深度不一致**
`src/utils/sanitizeConfig.ts:65-102`
`MARKDOWN_DOMPURIFY_CONFIG`（`L24-63`）显式声明了 `FORBID_TAGS: ['script','iframe','object','embed','form']` 与 `FORBID_ATTR: ['onerror','onload',...]`，而 `EPUB_DOMPURIFY_CONFIG` 两者都没有，只依赖 DOMPurify 的默认白名单。当前默认白名单确实覆盖这些，功能上安全，但两份配置的安全姿态不一致——一旦有人调整 `ALLOWED_TAGS` 或升级 DOMPurify 改变了默认值，EPUB 路径会先失守。
_建议_：把 `FORBID_TAGS` / `FORBID_ATTR` 抽出为共享常量，两份配置都显式引用，并加一条测试断言两份配置的 FORBID 集合相同。

**M11. `PROTECT_SOURCE` 正则存在灾难性回溯风险**
`src/utils/protectTokens.ts:41`（被 `PROTECT_PATTERNS` 与 `PLAIN_TEXT_STRIP_REGEX` 使用）
该正则含 8 个 alternation，其中 5 个形如 `<tag[\s\S]*?</tag>`。当文档中存在**未闭合**的 `<pre>` / `<svg>` / `<style>`（Markdown 与 EPUB 中都很常见：缩进代码、语法错误、截断文件），引擎会从每一个 `<pre` 起始位置尝试惰性扩展到文档末尾仍匹配失败，单次 O(n)；若文档有 k 个未闭合起始标签，总成本 O(k × n)。
5MB 文档含 1000 个未闭合 `<pre` 时，是 50 亿次字符比较量级——**分钟级冻结**。
_建议_：

- 短期：给 `[\s\S]*?` 加上限，如 `<pre[^>]*>(?:(?!<\/pre>)[\s\S]){0,100000}?<\/pre>`，或改用展开式 `(?:[^<]++|<(?!\/pre>))*`（需验证引擎支持）。
- 中期：把"保护块提取"改为单次线性扫描的状态机（遇到起始标记压栈，遇到结束标记出栈），彻底摆脱回溯。这个函数在解析与注入的双重热路径上，值得一次正经重写。
- 无论如何，先加一条"畸形大文档"测试用例把最坏耗时钉住。

**M12. `index.html` CSP 缺少 `frame-ancestors`**
`index.html:7`
现有 CSP 比较严格（`object-src 'none'`、`base-uri 'self'`、`form-action 'none'`、`script-src 'self'` 无 unsafe-eval），但没有 `frame-ancestors 'none'` 防点击劫持，也没有 `frame-src`。Electron 本地文件场景下点击劫持风险低，但补齐成本为零。
_建议_：加 `frame-ancestors 'none'; frame-src 'none';`。

### 性能

**M13. `ResizeObserver` 无防抖，内容高度变化时反复 O(n) 重建标题位置缓存**
`src/hooks/useMarkdownScrollProgress.ts:145-151`
`new ResizeObserver(() => rebuildHeadingCache())` 直接绑定。`rebuildHeadingCache`（`L55-79`）会 `querySelectorAll('.reader-heading')` 并对每个标题调 `getBoundingClientRect()`。图片懒加载、Mermaid 图表逐个渲染完成、字体加载、折叠展开，都会触发 content 尺寸变化 → 反复全量重建。含 500 个标题 + 10 个 Mermaid 图表的文档，会在几秒内触发十几次 O(n) 重建并伴随强制同步布局。
_建议_：加 100-150ms 防抖（可复用项目内的 `useSafeTimeout`），或让 ResizeObserver 只监听"宽度变化"这一真正需要重建的信号。

**M14. 滚动回调每帧调用 `persistProgress`**
`src/hooks/useMarkdownScrollProgress.ts:105`
`persistProgress(progress, progress.toFixed(2))` 在每个 rAF 帧执行。`ReaderContext.persistProgress`（`L200-238`）内部会：分配 pending 对象、`clearTimeout`、`setTimeout`。60fps 滚动下每秒 60 次。虽然单次开销极小，但这些分配完全是浪费——真正落库的写入已被节流。
_建议_：在 hook 内加一层轻量门槛，例如进度变化超过 0.1 个百分点、或距上次调用超过 250ms 才调用 `persistProgress`。

**M15. `ReaderContext` 的节流注释与实现不符**
`src/contexts/ReaderContext.tsx:225-235`
注释写"持续滚动 ≥1500ms 强制 flush"，但 `scheduleSave` 只在 `persistProgress` 被调用时才执行，而它又只在滚动/进度变化时被调用。实际行为是：首次立即写，之后退化为 200ms debounce——**连续滚动期间一次都不写**，直到停止滚动 200ms 后才写一次。"1500ms 强制 flush"从未生效。
_建议_：要么修正注释（改成"200ms 静默后写入"），要么真正实现节流（在 `scheduleSave` 内再设一个 1500ms 的兜底定时器，确保长滚动期间至少落库一次）。后者对"用户滚了 5 分钟然后强杀应用"的场景更有价值。

**M16. `useBookContentLoader` 在时序校验失败时留下孤儿 Blob URL**
`src/hooks/useBookContentLoader.ts:153`

```ts
if (seq !== loadSeqRef.current) return null; // 但 L132-133 已经清理了旧的、换上了新的 blobUrls
```

`L132-133` 已把 `result.blobUrls` 赋给 `activeBlobUrlsRef.current`，但 `L153` 的时序校验失败会直接 return，不调用 `setEpubParseResult`。这批 blob URL 既没被渲染也没被记录到可清理处之外——它们确实在 `activeBlobUrlsRef` 里，下次 load 会清理，但在本次是纯泄漏。
_建议_：把 `L153` 的时序校验上移到 `L132` 清理动作之前，或在该分支内补 `cleanupEpubBlobUrls(result.blobUrls)` 并把 `activeBlobUrlsRef.current` 置空。

### 可维护性

**M17. `useBookFileActions` 是一个 30 参数的"假 hook"**
`src/hooks/useBookFileActions.ts:130-153`（文件共 714 行）
它接收一个含 30 个字段的 options 对象（12 个 ref + 12 个 setState + 4 个回调 + 2 个常量），除了 `useCallback` 没有调用任何 React hook。这是把 `ReaderContext` 拆分时产生的"依赖注入式重构"产物——可测试性确实上去了，但可读性垮了：`ReaderContext.tsx:240-284` 的调用点是一面 45 行的参数墙，任何新增状态都要同时改三处（类型定义、解构、依赖数组）。
_建议_：考虑改为"ReaderContext 内部的一个普通模块函数 + 显式传参"，或者干脆承认它是一个 controller，把它抽成 `ReaderController` 类，用构造函数注入依赖，`ReaderContext` 只负责 `useRef(new ReaderController(...))` 并把方法转发给 Context。后者的签名稳定性能显著改善。

**M18. `Sidebar` 622 行单组件承担 5 个 Tab**
`src/components/Sidebar.tsx:11-622`
一个组件内包含大纲树、书架列表、搜索、笔记、书签五套完整 UI 与各自的状态。其中 `renderTocList`（`L171-275`）是在 render 函数体内定义的递归组件。任何 Tab 的状态变化都会让整个文件重渲染并重算全部逻辑。
_建议_：拆成 `TocPanel` / `LibraryPanel` / `SearchPanel` / `AnnotationsPanel` / `BookmarksPanel` 五个组件，`Sidebar` 只保留 Tab 切换与共享的 header。`renderTocList` 提取为独立的 `TocTree` 组件（递归组件在 React 中完全可以正常工作，且能被 memo 化）。

**M19. `mermaidService` 重复实现了写队列**
`src/services/mermaidService.ts:20-49`
`scheduleRender` + `renderQueue` 手写了一套互斥 Promise 队列，与 `src/utils/writeQueue.ts` 的 `SerializedWriteQueue` 是同一个模式的两份实现。两份代码都要维护、都要测试、都要防止"reject 毒化链条"的同一个 bug。
_建议_：抽取一个通用的 `createSerialQueue()`（位于 `utils/`），让 `SerializedWriteQueue` 与 mermaid 队列都基于它构建。mermaid 需要的"hard limit + caller timeout"语义可以作为队列的可选配置项。

**M20. `vite.config.ts` 的 `cjsPreloadPlugin` 注册两次，且用正则做源码改写**
`vite.config.ts:8-28, 94, 98`
插件同时被注册在 electron preload 子构建的 `plugins`（`L94`）和顶层 `plugins`（`L98`）。且 `L16-21` 用正则把 `import {x} from 'electron'` 改成 `require`，`L23` 把 `export default X;` 改成 `X;`——这是脆弱的文本替换，不是 AST 转换。
_建议_：

- 移除 `L98` 的顶层重复注册（保留 `L94` 那个作用域正确的）。
- 把正则改写换成基于 esbuild/rollup 输出配置的正规做法：`preload` 的目标格式是 CJS 时，直接用 `rollupOptions.output.format: 'cjs'` + `external: ['electron']` 即可，Rollup 会自己生成 `require('electron')`。现在的手工替换很可能是历史遗留的 workaround，值得验证是否仍必要。

### 可访问性

**M21. 三个模态框缺少 `role="dialog"` / `aria-modal` / 焦点陷阱 / 焦点归还**
`src/components/SettingsModal.tsx:69`、`src/components/HelpModal.tsx:12`、`src/components/MermaidModal.tsx:136`
全仓库 `aria-modal` 出现次数为 **0**。三个模态都只靠 `useHotkeys.ts:23-29` 的 Escape 处理实现"关闭"，但没有 `role="dialog"`、`aria-modal="true"`、打开时把焦点移入模态、Tab 焦点循环限制在模态内、关闭后把焦点还给触发元素。屏幕阅读器用户打开设置面板后，读屏焦点仍停留在背后的正文上，无法感知模态存在；键盘用户可以 Tab 到模态后面的元素。
_建议_：抽一个 `Modal` 基础组件统一承载这四项职责（语义、焦点陷阱、Escape、焦点归还），三个模态改为复用它。这是可访问性改造中投入产出比最高的一块——三处调用点，一次抽象。

**M22. `ToastHost` 缺少 `aria-live`，全部用户反馈对屏幕阅读器静音**
`src/components/ToastHost.tsx:18`
项目有 30+ 处 `showToast` 调用（打开失败、保存失败、解析失败、重复高亮提示……），这些是唯一的用户反馈通道。但 Toast 容器没有 `aria-live="polite"` / `role="status"`，屏幕阅读器完全不会播报。
_建议_：给容器加 `role="status" aria-live="polite" aria-atomic="true"`。错误类 toast 用 `role="alert"`。一行代码。

**M23. 五个核心列表全部是 `div + onClick`，键盘用户无法完成任何导航**
`src/components/Sidebar.tsx:197-264`（TOC）、`360-408`（书架）、`456-469`（搜索结果）、`522-567`（高亮）、`582-608`（书签）
没有 `role="button"`、`tabIndex`、`onKeyDown`。键盘用户无法浏览目录、切换书籍、跳转搜索结果或笔记——这五项正是侧栏的全部功能。图标按钮（`Sidebar.tsx:290-296, 392-407, 547-556, 597-606`）有 `title` 但无 `aria-label`。
_建议_：把所有可点击 `div` 换成 `<button type="button">`（列表项整体作为按钮，内部的删除按钮用 `e.stopPropagation()`，现有代码已这么做了）。纯图标按钮补 `aria-label`。这是横向改动，排在性能之后作为独立迭代。

**M24. 删书使用原生 `confirm()`**
`src/components/Sidebar.tsx:396`
Electron 无框窗口（`frame: false`）下原生对话框的父窗口归属会异常，且样式与应用的 Swiss 设计语言完全脱节，也无法国际化。
_建议_：替换为应用内确认模态（M21 抽出 `Modal` 后顺手做掉）。

**M25. 表单控件缺少可访问名称**
`src/components/settings/SettingsTypographyTab.tsx`（10 处无效 `<label>`、7 个 `<input type="range">` 无 accessible name）、`src/components/settings/SettingsSpeechTab.tsx`（Mermaid 开关无 `role="switch"`）、`src/components/Sidebar.tsx:299-319`（Tab 无 `role="tablist"` / `role="tab"`）
`<label>` 未与控件通过 `htmlFor`/`id` 关联时只是普通文本；`range` 没有 name 时屏幕阅读器只播报"滑块"。
_建议_：`label` 补 `htmlFor` 并给控件对应 `id`；或直接用 `<label>` 包裹控件（隐式关联）。开关用 `role="switch"` + `aria-checked`。Tab 加 `role="tablist"` / `role="tab"` + `aria-selected`。

### 状态层（由专项审查补充）

**M26. `handleOpenFilePicker` 的 try 块混淆了两种语义完全不同的失败**
`src/hooks/useBookFileActions.ts:418-432`

```ts
try {
  const payload = await window.electronAPI.openNativeFileDialog();
  if (payload) {
    await openFilePayload(payload); // 文件加载失败也会进 catch
  }
  return;
} catch (err) {
  console.error('Failed to open native file dialog, falling back to web file input:', err);
}
hiddenFileInputRef.current?.click(); // 于是弹出第二个文件选择框
```

**问题描述**：`try` 同时覆盖了"原生对话框本身失败"和"选完文件后的加载/解析失败"。后者抛错时会落到 `hiddenFileInputRef.current?.click()`，凭空弹出第二个文件选择框；日志文案还会把真实的加载错误误报成"对话框故障"，排查时会被带偏。
**潜在影响**：用户选了一个文件、加载失败，然后没有任何错误提示，却莫名其妙又弹了一个文件选择框。错误可追溯性变差。
**改进建议**：把两个失败域分开:

```ts
let payload: ElectronFilePayload | null = null;
try {
  payload = await window.electronAPI.openNativeFileDialog();
} catch (err) {
  console.error('Failed to open native file dialog, falling back to web file input:', err);
  hiddenFileInputRef.current?.click();
  return;
}
if (!payload) return; // 用户取消
try {
  await openFilePayload(payload);
} catch (err) {
  console.error('Failed to open selected file:', err);
  showToast('打开文件失败，请重试');
}
```

**M27. 进度落库触发全树重渲染，`React.memo` 完全失效**
`src/contexts/ReaderContext.tsx:107-138` → `src/contexts/AnnotationsContext.tsx:95-130` → `src/App.tsx:39-45`

**问题描述**：`writePendingProgress` 成功后无条件浅拷贝 `currentBook`（`ReaderContext.tsx:107-121`）与 `books`（`L122-138`），产生新的对象引用。这条链会依次触发：

1. `ReaderContext.value` 重建（依赖 `currentBook`、`books`）；
2. `useDocumentSearch` / `useHighlights` / `useBookmarks` 的 `handleSearch`/`handleAddHighlight`/`handleAddBookmark`/`handleSelectBookmark` 全部重建（它们都依赖整个 `currentBook` 对象）；
3. `AnnotationsContext.value` 重建 → `ReaderLayout` 重渲染；
4. `App.tsx:59, 69` 的 `initialScrollPosition={currentBook?.currentLocation}` 变化 → `MarkdownViewer` / `EpubViewer` 的 `React.memo` 失效 → **两个 Viewer 一起重渲染**。

即每约 1.5 秒（节流周期）整棵树重渲染一次，且 `.cursorrules` 要求的 memo 优化形同虚设。
**潜在影响**：长文档阅读时的周期性掉帧；Viewer 内的 Mermaid 图表、折叠状态、文本选区有被重建的风险（`MarkdownViewerContent.tsx:27` 已经用 memo 化的 `__html` 对象挡住了最常见的 innerHTML 重置问题，但其余副作用仍在）。
**改进建议**：

- `writePendingProgress` 里对 `currentBook` / `books` 的更新加**值相等判断**，内容没变就不产生新引用：
  ```ts
  setCurrentBook(prev =>
    prev && prev.id === id && prev.readingProgress === p && prev.currentLocation === loc
      ? prev
      : { ...prev, readingProgress: p, currentLocation: loc },
  );
  ```
- 把 `initialScrollPosition` 从 Viewer props 里拿掉，改为在 Viewer 挂载时用 ref 读一次（它本来就是"初始值"，不需要参与后续渲染）。这一条能直接恢复 `React.memo` 的效力。
- `useDocumentSearch` 等的依赖从 `currentBook` 收窄到 `currentBook?.id` + 真正用到的字段。

**M28. EPUB 初始位置恢复定时器被反复清理，可能把视图拽回旧位置**
`src/hooks/useEpubScrollProgress.ts:131-157`（`restoreInitialScroll`）、`175-183`（调用它的 effect）

**问题描述**：`restoreInitialScroll` 依赖 `[containerRef, initialLocation]`（`L157`），而 `initialLocation` 来自 `currentBook.currentLocation`，每次进度落库都会变。`L175-183` 的 effect 在 `restoreInitialScroll` 变化时先 cleanup（清掉待执行的 120ms 恢复定时器）再重新调用。于是：用户打开书后立刻滚动 → 进度持续落库 → `initialLocation` 持续变化 → 恢复定时器被反复清掉重建 → `isInitialScrollApplied.current` 一直停留在 `false`（只有在定时器真正执行后才置 `true`，`L150`）。
**潜在影响**：正常情况下最后一轮恢复用的 `percent` 是最新的滚动位置，跳转幅度很小。但如果用户在进度落库完成前（1.5s 节流窗口内）滚过较长距离，或期间有其他原因导致 `currentBook` 重建（如保存高亮），恢复定时器会拿着**旧的** `currentLocation` 执行，把视图强行拽回用户早已滚过的位置。表现为"读着读着突然跳回去"。
**改进建议**：把 `initialLocation` 冻结在首次挂载时的值，不让它参与后续依赖：

```ts
const initialLocationRef = useRef(initialLocation); // 只取第一次的值
const restoreInitialScroll = useCallback(() => {
  /* 用 initialLocationRef.current */
}, [containerRef]);
```

这样 `restoreInitialScroll` 引用稳定，effect 不会反复重跑，定时器一次就能执行完。

**M29. `Header` / `Sidebar` / `BottomBar` 没有局部错误边界**
`src/App.tsx:49, 52, 87`
只有 Viewer（`L55`）与模态（`L107, 111`）包了 `ErrorBoundary`。三个常驻 UI 组件任一抛错，会一直冒泡到 `main.tsx:35` 的根边界 → 整个应用白屏，连切换书籍自救的机会都没有。
**潜在影响**：一个侧栏渲染异常就让用户丢失当前阅读上下文。
**改进建议**：给这三个组件各包一层 `ErrorBoundary`，fallback 用紧凑的行内提示（而非全屏），保证主阅读区始终可用。

**M30. `ErrorBoundary` 重试不强制重建子组件**
`src/components/ErrorBoundary.tsx:33-35`
`handleRetry` 只 `setState({ error: null })`，不换 key、不重置子树。若错误源于子组件的累积状态（而非一次性异常），重试会立即再次崩溃，陷入"点重试→崩溃"的循环，用户只能刷新。
**改进建议**：重试时递增一个内部 `retryCount` 并把它作为子树的 key，强制重建：

```tsx
const [retryCount, setRetryCount] = useState(0);
private handleRetry = () => { this.setState({ error: null }); this.props.onRetry?.(); };
render() { ... <Fragment key={this.state.retryCount}>{children}</Fragment> ... }
```

**M31. 设置面板的 Slider 三件套复制粘贴了 7 遍**
`src/components/settings/SettingsTypographyTab.tsx`（字号/行距/字距/段距/版宽，5 处）、`src/components/settings/SettingsSpeechTab.tsx`（语速/音调，2 处）
每处都是同样的结构：`label` + `input[type=range]` + 数值显示 + 单位 + 相同的 Tailwind 类串。7 份几乎逐字相同的代码块，估计 200+ 行。
**潜在影响**：M25 提到的"7 个 range 无 accessible name"就是这份重复的直接后果——改一处要改 7 遍，所以没人改。
**改进建议**：抽一个 `<SettingSlider label value min max step unit onChange formatValue />`，7 处调用点收缩为 7 行。顺手把 `aria-label` 和无障碍名称在组件内一次性做对。

**M32. 侧栏搜索热键每次 keydown 都执行 `document.querySelector`**
`src/components/Sidebar.tsx:64-83`（`L67` 的 `document.querySelector('[data-modal]')`）、同类逻辑在 `useHotkeys.ts:23-29`
`Ctrl/Cmd+F` 是高频组合键，每次按下都做一次全文档 DOM 查询。虽然单次开销小，但这与 `useMarkdownScrollProgress.ts:55-79` "缓存标题位置以避免每帧强制回流" 的工程取向相悖——同一个项目里一边精心避免 DOM 查询，一边在热键路径上每次都查。
**改进建议**：把"是否有模态打开"提升到 `UIContext` 的一个布尔派生值（`isSettingsOpen || isHelpOpen || isMermaidOpen`），两处都读它，去掉 DOM 查询。

### 管线层（由专项审查补充）

**M33. EPUB 高亮注入的二次净化丢失了 `BLOCK_REMOTE_RESOURCES`**
`src/utils/documentStream.ts:168-174`

```ts
const EPUB_SANITIZE_CONFIG = {
  ADD_TAGS: [...EPUB_DOMPURIFY_CONFIG.ADD_TAGS, 'mark'],
  ADD_ATTR: [...EPUB_DOMPURIFY_CONFIG.ADD_ATTR, ...],
  ALLOWED_URI_REGEXP: EPUB_DOMPURIFY_CONFIG.ALLOWED_URI_REGEXP,
  // ← 没有复制 BLOCK_REMOTE_RESOURCES: true
};
```

**问题描述**：EPUB 章节在 `epubParser` 首次净化时用 `BLOCK_REMOTE_RESOURCES: true` 剥离了远程图片/媒体（`sanitizeConfig.ts:101`），但 `injectHighlightsSafely` 末尾的二次净化（`documentStream.ts:461`）用的是上面这份派生配置，**不带** `BLOCK_REMOTE_RESOURCES`。当前首次净化已经把所有远程资源剥干净了，所以二次净化放行与否没有实际影响——但这是防御深度的丢失：一旦上游有任何一处未净化内容进入 `injectHighlightsSafely`（例如未来加了缓存原始 HTML 的路径），远程资源就会被二次净化放行。
**潜在影响**：远程资源（tracking beacon、外链图片）可能被加载，违背"完全离线"的产品承诺与 CSP `img-src 'self' data: blob:`。
**改进建议**：`EPUB_SANITIZE_CONFIG` 补 `BLOCK_REMOTE_RESOURCES: true`，并用测试锁定：构造含远程 `img src` 的高亮注入输入，断言输出不含远程 URL。

**M34. 嵌套 callout 递归无深度上限，且调用点无 try/catch**
`src/services/markdown/callouts.ts:79`（递归）、`src/services/markdownParser.ts:276`（`processObsidianCallouts` 裸调用）

**问题描述**：callout 嵌套处理采用递归，没有最大深度限制。畸形文档（如几百层嵌套的 `> [!note]`）会导致栈溢出 `RangeError: Maximum call stack size exceeded`。而 `markdownParser.ts:276` 直接调用它，没有 try/catch 兜底——异常会一路冒到 `parseMarkdown`，再由 `useBookContentLoader.ts:82-87` 捕获，表现为一篇本可正常阅读的文档整体无法打开（只提示"Markdown 解析失败"）。
**潜在影响**：一篇含恶意/畸形嵌套 callout 的文档完全无法打开。
**改进建议**：给递归加深度上限（如 50 层，超限后按普通 blockquote 处理），并在 `processObsidianCallouts` 调用点包 try/catch，失败时降级为原样输出而非整篇失败：

```ts
try {
  rawHtml = processObsidianCallouts(rawHtml);
} catch (err) {
  console.warn('Callout 处理失败，按原文渲染:', err);
}
```

**M35. 文本编码探测最坏做 8 次全量解码**
`shared/textEncoding.ts:133-141`（`decodeTextBuffer` 的 fallback 链）

**问题描述**：编码探测的 fallback 链（BOM → strict UTF-8 → jschardet → CJK 候选 → gb18030）在极端情况下会对同一个 50MB 缓冲区尝试多达 8 次完整解码。`TextDecoder` 解码是 O(n) 且会分配整个结果字符串，8 次全量解码 = 8 次大字符串分配 + GC 压力。
**潜在影响**：打开一个编码探测不顺利的 50MB 文本，解码阶段就耗时数秒并短暂占用数百 MB 堆。
**改进建议**：jschardet 与 CJK 候选只对**前 64KB 采样**做探测（当前注释提到 jschardet 用 64KB sample，但后续的 CJK fallback 解码仍是全量），确定编码后再一次性全量解码；或在确认 strict UTF-8 失败后直接进 jschardet，跳过中间的多次全量尝试。

**M36. `BLOCK_TAGS` 集合与判定函数在 `documentStream` 与 `htmlUtils` 间整份重复**
`src/utils/documentStream.ts:39-92`（`BLOCK_TAGS` + `containsBlockTag`）、`src/utils/htmlUtils.ts:118-171`（`PLAIN_TEXT_BLOCK_TAGS` + `plainTextContainsBlockTag`）

**问题描述**：39 个元素的块级标签集合与配套的判定函数在两个文件里逐字重复（仅名字不同）。这正是 `sanitizeConfig.ts:14` 注释里明确警告过的"config drift"问题的又一次发生——集合一旦需要增删，两处必然走漏。
**改进建议**：抽取 `BLOCK_TAGS` 与判定函数到 `htmlUtils.ts`（或新的 `blockTags.ts`），`documentStream.ts` 导入复用。

---

## 4. 轻微问题（P2）

### 规范一致性

| ID  | 位置                                                   | 问题与建议                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | `src/components/ErrorBoundary.tsx:15, 89`              | 同时 `export class` 与 `export default`，违反 `.cursorrules` "Use named exports"。建议只保留 named export，同步更新 `main.tsx:4` 与 `App.tsx:19` 的导入。                                                                                           |
| L2  | `src/components/markdown/MarkdownViewerContent.tsx:73` | `['--paragraph-spacing' as any]` 用了 `as any` 但没有 justification 注释，违反 `.cursorrules`。建议改为 `as React.CSSProperties` 或用 `style={{ ...} as React.CSSProperties}` 加自定义属性声明。                                                    |
| L3  | `src/contexts/UIContext.tsx:22-29, 174, 177, 180`      | 暴露了三对同义 API：`setIsSidebarOpen`/`setSidebarOpen`、`setIsSettingsOpen`/`setSettingsOpen`、`setIsHelpOpen`/`setHelpOpen`，实现完全相同。建议只留一套名字，全局替换。                                                                           |
| L4  | `src/components/Sidebar.tsx:488-505`                   | `<option>` 硬编码 `bg-zinc-800 text-white`，绕开了主题系统，在浅色主题下会很难看。建议用 Tailwind 的 `bg-theme-*` 令牌或 `color-scheme`。                                                                                                           |
| L5  | `src/components/Sidebar.tsx:179`                       | 内联 `style={{ borderColor, opacity }}`，违反 `.cursorrules` "No inline style attributes"。建议用 Tailwind 类（`border-current opacity-95`）。                                                                                                      |
| L6  | `src/components/Sidebar.tsx:622`                       | `React.memo` 包裹，但组件内部消费 5 个 Context，且 props 恒为空对象——memo 永远不会命中，是安慰剂。要么删掉，要么把 Context 消费上提到父组件并通过 props 传入。                                                                                      |
| L7  | `src/components/ErrorBoundary.tsx:16`                  | `state: ErrorBoundaryState = { error: null }` 用类字段声明，而 `tsconfig.json:5` 开了 `useDefineForClassFields: true`。React 类组件在此配置下 `state` 会变成 own property 而非原型属性，虽然当前能工作，但属于已知陷阱。建议改用 constructor 赋值。 |
| L8  | `src/App.tsx:91`                                       | `hiddenFileInputRef as React.RefObject<HTMLInputElement>` 类型断言绕过了 null 检查。建议把 ref 类型统一为 `RefObject<HTMLInputElement                                                                                                               | null>` 并去掉断言。 |

### 依赖管理与工程化

| ID  | 位置                       | 问题与建议                                                                                                                                                                                                                                                     |
| --- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L9  | `package.json:52`          | `@types/jszip@3.4.1` 的 latest 是 `3.4.0`（版本号倒退），说明上游可能撤版或改名。建议确认是否应改为 `3.4.0` 或跟进 jszip 官方类型。                                                                                                                            |
| L10 | `package.json:37`          | `katex` 0.16.47 → 0.18.5 跨了两个 minor，KaTeX 的宏与 `\require` 行为在版本间有变化。升级前需跑数学公式回归测试。                                                                                                                                              |
| L11 | `package.json:54`          | `@vitejs/plugin-react` 4.7.0 → 6.1.1 跨大版本，需验证 React 19 + Fast Refresh 行为。                                                                                                                                                                           |
| L12 | `package.json:58`          | `electron` 43.4.1 → 44.1.0 跨大版本，涉及 Chromium/Node 升级，IPC 与 sandbox 行为需回归。                                                                                                                                                                      |
| L13 | `package.json:48`          | `@types/node` 22.20.1 → 26.4.0，与 Electron 43 内置的 Node 版本需保持对齐。                                                                                                                                                                                    |
| L14 | `.github/workflows/ci.yml` | CI 覆盖了 lint / type-check / test / build / 打包冒烟，四道门禁齐全；但**没有测试覆盖率门槛，也没有 bundle 体积门槛**。建议加 `--experimental-test-coverage` 的最低阈值（哪怕先设一个宽松值），以及 `chunkSizeWarningLimit` 的硬失败，防止性能与体积无声劣化。 |
| L15 | `package-lock.json`        | 存在且被 CI 的 `npm ci` 使用，锁定状态良好。`npm audit` 当前 0 漏洞。                                                                                                                                                                                          |

### 代码细节

| ID  | 位置                                                                                                                                                 | 问题与建议                                                                                                                                                                                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L16 | `src/services/epubParser.ts:613`                                                                                                                     | `id: \`epub-${Date.now()}-${Math.random()...}\``生成的 id 在`useBookContentLoader.ts:145`被`id: metadata.id`无条件覆盖。是死代码，且阅读时误导性很强。建议直接删掉该字段或改为`id: ''` 并注释说明由调用方覆盖。                                                                                                                                     |
| L17 | `src/services/search.ts:10-11`                                                                                                                       | `bookId` 为可选参数，缺省时 cacheKey 退化为 `chapter.id`，不同书籍的同名章节会碰撞（返回错误的缓存文本）。虽然当前唯一调用点（`L70`）传了 `book.id`，但这是 public API。建议把 `bookId` 改为必填。                                                                                                                                                  |
| L18 | `src/services/search.ts:62, 89`                                                                                                                      | `rawText: query` 用的是未经 `trim()`/`\s+` 归一化的原始 query，而匹配用的是 `cleanQuery`。建议统一为 `cleanQuery`，避免 UI 显示与匹配依据不一致。                                                                                                                                                                                                   |
| L19 | `src/utils/exporter.ts:25-29`                                                                                                                        | `book.title` / `book.author` 直接拼进 Markdown，未转义 `#`、`*`、`_`、`[]` 等 Markdown 特殊字符。书名含 `#` 会破坏导出文件结构。建议加一个 `escapeMarkdownText()`。                                                                                                                                                                                 |
| L20 | `src/services/tts.ts:69`                                                                                                                             | `new RegExp(\`[\\s\\S]{1,${MAX_LEN}}...\`, 'g')` 在每次调用时重新构造同一个正则。建议提到模块级常量。                                                                                                                                                                                                                                               |
| L21 | `src/services/tts.ts:220`                                                                                                                            | `private isSampleMode: boolean = false;` 声明位置夹在 `getPreferredVoiceForText`（`L201`）与 `speakSample`（`L222`）两个方法之间，与其余字段（`L86-106`）分离。建议移到字段区统一声明。                                                                                                                                                             |
| L22 | `src/services/tts.ts:126-134`                                                                                                                        | `keepAlive` 每 10 秒 `pause()` + `resume()` 绕 Chromium 15 秒截断。这是已知的 workaround，但在部分平台/语音引擎上会造成可闻的停顿或重复发音。建议确认目标平台是否仍需要（Chromium 该问题在多年前已修复过），如不需要则移除。                                                                                                                        |
| L23 | `src/services/storage.ts:118-122`                                                                                                                    | `const { coverUrl, rawContent, epubBlob, ...meta } = book;` 随后又 `{ ...meta, rawContent, epubBlob }` 把两者原样放回——解构它们毫无意义，只为了拿 `meta`。建议改为 `const { coverUrl, ...meta } = book;` 再按 coverUrl 是否为 blob 决定最终形状。                                                                                                   |
| L24 | `src/utils/mermaidService.ts:242`（实为 `src/services/mermaidService.ts:242`）                                                                       | 当 SVG 无 `<svg>` 开标签时，把 `<style>` 拼在字符串末尾会产生无效 HTML。建议该分支直接返回 `sanitizedSvg` 并 warn。                                                                                                                                                                                                                                 |
| L25 | `src/services/mermaidService.ts:234`                                                                                                                 | `scopedCss.replace(/<\//g, '<\\/')` 在 CSS 中不是合法转义，会破坏包含 `</` 的声明（虽然极罕见）。更稳的做法是把 CSS 放进 `<style>` 时用 CDATA 或确保 sanitize 后重新注入 `<style>` 节点而非字符串拼接。                                                                                                                                             |
| L26 | `src/services/mermaidService.ts:11-17`                                                                                                               | FIFO 淘汰不更新访问热度：热门图表可能被冷门图表挤出缓存。建议 `get` 命中时执行 `delete` + `set` 把它移到 Map 末尾（LRU）。                                                                                                                                                                                                                          |
| L27 | `src/services/mermaidService.ts:57, 103`                                                                                                             | `securityLevel: 'strict'` + `htmlLabels: true` + `ADD_TAGS: ['foreignObject']` 的组合：`foreignObject` 内可嵌 HTML，虽经 DOMPurify svg profile 过滤，但这是配置交叉点。建议加一条测试锁定：构造含 `<foreignObject><img onerror=...>` 的 Mermaid 源码，断言输出不含事件属性。见第 6 节待确认项。                                                     |
| L28 | `src/hooks/useHotkeys.ts:40-44`                                                                                                                      | `const target = e.target as HTMLElement;` 后直接 `target.closest(...)`。当 keydown 的 target 是 `document`（无焦点元素时可能发生）时，`document.closest` 不存在会抛 TypeError。建议加 `target instanceof Element` 守卫。                                                                                                                            |
| L29 | `src/contexts/ReaderContext.tsx:188-198`                                                                                                             | `initBooks()` 无时序/取消保护，若在初始化期间发生删书，`setBooks(allBooks)` 可能用陈旧快照覆盖。建议与其余动作共用 `refreshBooks(seq)`。                                                                                                                                                                                                            |
| L30 | `src/hooks/useHighlights.ts:82`、`src/hooks/useDocumentSearch.ts:42`、`src/components/Sidebar.tsx:93, 103`、`src/contexts/AnnotationsContext.tsx:49` | 多处 effect 依赖数组写作 `[currentBook?.id]`，ESLint exhaustive-deps 应当告警。这些多为有意为之（只在 id 变化时重置），建议统一加 `// eslint-disable-next-line react-hooks/exhaustive-deps` 并注明理由，避免后来者误改。                                                                                                                            |
| L31 | `src/contexts/UIContext.tsx:64-68`                                                                                                                   | `setSettings(merged)` 在 `isLoadedRef.current = true`（`L68`）之前调用，导致紧随其后的持久化 effect（`L77-82`）把刚加载的设置原样写回一次。无害但是多余的 IndexedDB 写入。建议调整顺序：先置 `isLoadedRef`，再 `setSettings`，或让持久化 effect 比对内容是否真的变化。                                                                              |
| L32 | `src/components/Sidebar.tsx:544, 590`                                                                                                                | 在 render 内 `new Date(...).toLocaleDateString()`，每次渲染构造新的 `Intl.DateTimeFormat`（V8 中相对昂贵）。列表项多时累积明显。建议提到模块级常量复用 formatter。                                                                                                                                                                                  |
| L33 | `src/components/DropZone.tsx`                                                                                                                        | 打开文件的卡片区域不可聚焦、无键盘入口。无书打开时键盘用户完全无法开始使用。建议加 `tabIndex={0}` + `role="button"` + Enter 触发，或至少保证 Header 的文件打开按钮可达。                                                                                                                                                                            |
| L34 | `src/components/TtsPlayer.tsx`、`src/components/Sidebar.tsx:335-341, 433-441`                                                                        | TTS 控制按钮与 `✕` 清空按钮只有 `title`，无 `aria-label`。建议补 `aria-label`（`title` 对屏幕阅读器的支持不一致）。                                                                                                                                                                                                                                 |
| L35 | `src/utils/sanitizeConfig.ts:17`                                                                                                                     | `MARKDOWN_ALLOWED_URI_REGEXP` 放行任意 `data:` URI，而 EPUB 侧（`L9`）已收紧为 `data:image/...`，两侧不对称。实际风险被 `electron/main.ts:187-221` 的 `will-navigate` 拦截兜底（非 http/https/mailto/tel 一律不放行），但作为防御深度建议对齐为 `data:image/...`。见待确认项 Q10。                                                                  |
| L36 | `src/utils/readerNavigation.ts:84`                                                                                                                   | `queryHighlightElement` 的兜底分支用**未转义**的 `highlightId` 直接拼 `querySelector`，若 id 含 `"` 或选择器元字符会抛 `SyntaxError` 或匹配错元素。当前调用点传入的都是内部生成的 `hl-${...}` id，可控，但属于防御性瑕疵。建议删掉未转义的兜底分支，或同样用 `CSS.escape` 的值。                                                                    |
| L37 | `src/services/mermaidService.ts:222-242`                                                                                                             | `sanitizeSafe` fail-closed 返回 `''` 时，`svgWithoutStyles` 为空，`L237` 匹配不到 `<svg>` 开标签，走到 `L242` 返回 `'' + styleBlock` —— 一个只有 `<style>` 的字符串。注入后 style 无作用域也无归属元素。建议该分支直接返回空并 warn。                                                                                                               |
| L38 | `src/utils/htmlUtils.ts:42-50`、`src/services/search.ts:8`、`src/services/mermaidService.ts:8-9`                                                     | 三处缓存都有**数量**上限（1000/500/120），但**值大小**无上限：一个 EPUB 章节纯文本可达数 MB，500 个缓存项理论上可占 GB 级内存。建议改为按总字节数预算淘汰，或给单值加上限（如 2MB，超限不缓存）。                                                                                                                                                   |
| L39 | `src/utils/exporter.ts:32, 45`                                                                                                                       | `h.color.toUpperCase()` 与 `new Date(h.createdAt)` 未校验字段合法性（虽然 zod 已校验过）。`h.createdAt` 若非法会输出 `Invalid Date`。建议给默认值兜底。                                                                                                                                                                                             |
| L40 | `src/utils/protectTokens.ts:41`                                                                                                                      | `PROTECT_SOURCE` 的 `<div class="code-block-wrapper[\s\S]*?<\/div>` 分支只匹配到**第一个** `</div>`（即 code-header 的结尾），wrapper 内的 `pre` 靠 `<pre>` 分支接力保护。功能上靠分支接力兜住了，但 wrapper 与 pre 之间会插入 `SEARCH_BLOCK_SEPARATOR`，搜索查询可能在代码块边界处意外跨块匹配。建议把 wrapper 分支改为匹配到 wrapper 真正的闭合。 |

---

## 4.5 已核查并确认「无问题」的维度

下列审查维度经过专项排查**未发现真实问题**，记录在此以避免重复投入：

| 维度                                   | 结论                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **XSS / 注入面**                       | 全项目仅 4 个 `dangerouslySetInnerHTML` sink：`EpubViewer.tsx:164`、`MarkdownViewerContent.tsx:75`、`MermaidDiagram.tsx:87`、`MermaidModal.tsx:236`。**全部**经 `sanitizeSafe` 净化，且 Markdown/EPUB 共用 `documentStream.ts:461` 单一出口，Mermaid 走 `mermaidService.ts:213` + Modal 二次净化。`book.title`、`frontmatter` 值、`error.message` 均为 React 文本子节点，自动转义。**无漏网之鱼。** |
| **正则注入（ReDoS via 用户输入）**     | `search.ts` 用 `indexOf` 而非正则做全文搜索；`documentStream.ts:151/309/346` 对用户文本都做了 `[.*+?^${}()                                                                                                                                                                                                                                                                                          | [\]\\]` 转义（转义集合完整正确，无遗漏）。**用户输入无法构造恶意正则。** |
| **zip-slip（路径穿越写文件）**         | EPUB 解压全程用 JSZip 在内存中完成，不落盘，无写文件路径。**不存在 zip-slip。** `resolvePath`（`epubParser.ts:30-46`）对 `..` 做了栈式归一，也防住了 zip 内路径逃逸。                                                                                                                                                                                                                               |
| **指数型 ReDoS**                       | 对所有含量词/交替的正则逐一推演，最坏为二次（见 M11 的 `PROTECT_SOURCE`），**未发现指数型回溯**。                                                                                                                                                                                                                                                                                                   |
| **写队列卡死**                         | `writeQueue.ts` 与 `mermaidService.ts` 的队列都做了 reject 归一化（错误不毒化链条），mermaid 侧还有 15s 硬超时兜底。**不会因单任务失败永久阻塞。** 但注意 M6/M7 指出的"flush 不抛错 + 无任务超时"是两个独立的缺陷。                                                                                                                                                                                 |
| **Blob URL / FileReader 泄漏**         | EPUB 的 blob URL 全生命周期有 `cleanupEpubBlobUrls` 跟踪，解析失败路径（`epubParser.ts:634-637`）也会清理。`exporter.ts:7-20` 的下载 URL 有 beforeunload 兜底 revoke。**未发现泄漏。**                                                                                                                                                                                                              |
| **数组索引当 key**                     | 全仓库零命中。`FrontmatterPropertiesCard.tsx:12` 还专门做了重复值去重的 key 生成。                                                                                                                                                                                                                                                                                                                  |
| **`&&` 条件渲染出 "0"**                | 所有条件均为字符串长度或布尔比较，无数字直接参与 `&&`。                                                                                                                                                                                                                                                                                                                                             |
| **`useState` 存派生值**                | 未发现。                                                                                                                                                                                                                                                                                                                                                                                            |
| **Context value 未 memo**              | 5 个 Provider 全部 `useMemo`，且 `ProgressProvider` 还把 state 与 setter 拆成两个 Context 避免 setter 消费者被 state 变化波及（`ProgressContext.tsx:7-8, 54-60`）。**这是本项目做得最好的一处。**                                                                                                                                                                                                   |
| **渲染路径中的昂贵 DOM 查询**          | 除 M32 的 keydown 外未发现。`useMarkdownScrollProgress` 还专门缓存了标题位置以避免每帧强制回流（`L55-79`）。                                                                                                                                                                                                                                                                                        |
| **资源泄漏（监听器/定时器/Observer）** | `ResizeObserver`（`useMarkdownScrollProgress.ts:150`）、`MutationObserver`（Mermaid hydration）、`voiceschanged`（`tts.ts:113-121`）、`pagehide`/`beforeunload`/`visibilitychange`（`ReaderContext.tsx:174-181`）、`fullscreenchange`（`UIContext.tsx:127-128`）、`rAF`（两个 scroll hook）全部有对应解绑。IPC 订阅（`useElectronBridge.ts:20-24`）也正确清理。**整体优于同类项目平均水平。**       |
| **依赖已知漏洞**                       | `npm audit --json` 返回 `vulnerabilities: { total: 0 }`（prod 143 / dev 632 个依赖）。                                                                                                                                                                                                                                                                                                              |
| **锁文件与门禁**                       | `package-lock.json` 存在且 CI 用 `npm ci`；`.husky/pre-commit`（lint-staged）、`pre-push`（type-check）、CI（lint + type-check + test + build + 打包冒烟）四道门禁齐全。                                                                                                                                                                                                                            |

---

## 5. 按优先级排序的改进清单

排序依据：**影响面 × 复现概率 ÷ 实施成本**。第一批建议在下一个迭代内处理。共 42 项行动。

### 第一批：正确性、数据安全与防御深度（1-2 个迭代内）

| 序  | 问题                                        | 动作                                                                                          | 预估成本             |
| --- | ------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------- |
| 1   | **S5** Viewer 分支未互斥                    | `App.tsx:56-78` 改为按 `format` 三分派；`useBookContentLoader` 失败路径补对侧清理；加回归测试 | 小（半天）           |
| 2   | **S6** TTS 状态机死锁                       | `tts.ts:379-385` 区分主动/外部取消 + 看门狗                                                   | 小（半天）           |
| 3   | **M28** EPUB 初始位置恢复被反复清理         | `useEpubScrollProgress.ts:131-157` 用 ref 冻结 `initialLocation` 首值                         | 小（1 小时）         |
| 4   | **M26** 文件选择框失败语义混淆              | `useBookFileActions.ts:418-432` 拆分对话框失败与加载失败两个 try 域                           | 小（1 小时）         |
| 5   | **M34** 嵌套 callout 栈溢出                 | `callouts.ts:79` 加深度上限；`markdownParser.ts:276` 包 try/catch 降级                        | 小（半天）           |
| 6   | **M1+M2** 搜索计数与注入不一致              | 统一语料来源为 `cleanHtml`；实现或移除截断；加一致性回归测试                                  | 中（1-2 天，含测试） |
| 7   | **S4** EPUB 解压炸弹                        | 加单条目与解压总量预算                                                                        | 小（半天）           |
| 8   | **M33** 二次净化丢 `BLOCK_REMOTE_RESOURCES` | `documentStream.ts:168-174` 补齐并用测试锁定                                                  | 小（1 小时）         |
| 9   | **M10+L27** 净化配置收敛                    | 共享 FORBID 集合；补 foreignObject 测试用例                                                   | 小（半天）           |
| 10  | **M5+M6+M7** 写入失败不可观测               | `writeQueue` 支持 flush 抛错 + 任务超时；失败走 toast                                         | 小（1 天）           |

### 第二批：性能（大文档可用性，关乎核心体验）

| 序  | 问题                                              | 动作                                                           | 预估成本               |
| --- | ------------------------------------------------- | -------------------------------------------------------------- | ---------------------- |
| 11  | **S1** O(n×m) 逐块 replace（含确定性 token 碰撞） | 4 处改为单次 pass 联合替换；token 加随机前缀                   | 小（半天），收益极大   |
| 12  | **S2** `buildEntityMap` 内存放大                  | 改为 `Int32Array` 平行数组                                     | 中（1 天，需改调用点） |
| 13  | **S3** 高亮逐条正则                               | 合并为交替正则（先做方案 A）；积累到一定量级后上 Aho-Corasick  | 中（1-2 天）           |
| 14  | **M11** `PROTECT_SOURCE` 回溯风险                 | 先加长度上限 + 畸形文档测试；再考虑状态机重写                  | 中（先小后大）         |
| 15  | **M3** Sidebar O(n²)                              | 一次后序遍历打标记                                             | 小（2 小时）           |
| 16  | **M27** 进度落库触发全树重渲染                    | 值相等判断 + `initialScrollPosition` 移出 props + 收窄回调依赖 | 中（1 天）             |
| 17  | **M9** EPUB 图片串行                              | 章节内 `Promise.all` + 分批                                    | 小（半天）             |
| 18  | **M13/M14** 滚动路径开销                          | ResizeObserver 防抖；`persistProgress` 加调用门槛              | 小（半天）             |
| 19  | **M32** 热键路径 DOM 查询                         | "是否有模态打开"改为 Context 派生值                            | 小（1 小时）           |
| 20  | **M35** 编码探测最坏 8 次全量解码                 | fallback 链改为先采样探测、再一次性全量解码                    | 小（半天）             |
| 21  | **M4** TOC id 随机                                | 改为可复现 id                                                  | 小（1 小时）           |
| 22  | **M8** jsdom 进生产路径                           | 环境守卫 + 依赖注入改造                                        | 中（1 天）             |

> 建议在第 11-13 项落地前后各做一次大文档基准测试（10MB Markdown + 300 章 EPUB + 200 条高亮），把解析耗时、内存峰值、滚动帧率钉成基线数字，加到 CI 或文档里。没有基线数字的性能优化无法验证。

### 第三批：结构与可维护性

| 序  | 问题                                 | 动作                                                | 预估成本               |
| --- | ------------------------------------ | --------------------------------------------------- | ---------------------- |
| 23  | **M18** Sidebar 拆分                 | 5 个 Panel 组件 + `TocTree` 递归组件                | 中（1-2 天）           |
| 24  | **M17** `useBookFileActions` 30 参数 | 改为 controller 类或普通模块函数                    | 中（1-2 天，改动面大） |
| 25  | **M19** 队列重复实现                 | 抽 `createSerialQueue()`                            | 小（半天）             |
| 26  | **M20** vite 插件重复注册            | 移除重复；评估正则改写是否仍必要                    | 小（2 小时）           |
| 27  | **M36** `BLOCK_TAGS` 集合两处重复    | 抽取共享常量                                        | 小（30 分钟）          |
| 28  | **M31** 设置面板 Slider 复制 7 遍    | 抽 `<SettingSlider />` 组件，顺手把无障碍名称做对   | 小（半天）             |
| 29  | **M29/M30** 错误边界覆盖与重试       | Header/Sidebar/BottomBar 各包边界；重试强制重建子树 | 小（半天）             |
| 30  | **M15** 节流注释与实现不符           | 修正注释或实现真正的节流                            | 小（1 小时）           |
| 31  | **M16** Blob URL 孤儿                | 时序校验上移                                        | 小（30 分钟）          |
| 32  | **L1-L8** 规范一致性                 | 命名导出、去 `as any`、合并同义 API、去死代码       | 小（半天，可批量）     |

### 第四批：可访问性与体验

| 序  | 问题                                              | 动作                                                           | 预估成本           |
| --- | ------------------------------------------------- | -------------------------------------------------------------- | ------------------ |
| 33  | **M21** 三个模态框无 `role`/`aria-modal`/焦点陷阱 | 抽 `Modal` 基础组件统一承载                                    | 中（1 天）         |
| 34  | **M22** ToastHost 无 `aria-live`                  | 加 `role="status" aria-live="polite"`，错误类用 `role="alert"` | 小（30 分钟）      |
| 35  | **M23** 五个列表 `div+onClick` 键盘不可用         | 列表项改 `<button>`；图标按钮补 `aria-label`                   | 大（2-3 天，横向） |
| 36  | **M25** 表单控件缺可访问名称                      | `label` 关联 `htmlFor`；开关 `role="switch"`；Tab `role="tab"` | 小（半天）         |
| 37  | **M24** 原生 confirm                              | 用 M21 抽出的 `Modal` 替换                                     | 小（半天）         |
| 38  | **L33/L34** DropZone 不可聚焦 / 按钮缺 aria-label | 补 `tabIndex` 与 `aria-label`                                  | 小（1 小时）       |

### 第五批：依赖与工程化

| 序  | 问题                              | 动作                                                                   | 预估成本              |
| --- | --------------------------------- | ---------------------------------------------------------------------- | --------------------- |
| 39  | **L10-L13** 依赖升级              | katex / plugin-react / electron / @types/node 分批升级，每批跑完整回归 | 中（分批，每批 1 天） |
| 40  | **L9** @types/jszip 版本倒退      | 确认正确版本                                                           | 小（30 分钟）         |
| 41  | **L14** CI 门槛                   | 加覆盖率下限与 bundle 体积硬失败                                       | 小（半天）            |
| 42  | **L16-L31, L32-L40** 代码细节清理 | 批量处理                                                               | 小（1 天）            |

---

## 6. 待确认项

以下改动涉及产品决策、架构权衡或需要实测数据支撑，**需要你拍板后我才动手**。

| #   | 待确认项                                                             | 背景                                                                                                                                                                                 | 我的倾向                                                                                                           |
| --- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Q1  | **EPUB 解压是否要挪到主进程？**                                      | 当前在渲染进程用 JSZip 解压，恶意/异常文件会直接杀掉渲染进程。挪到主进程可利用 OS 进程隔离，且能复用已有的 500MB 文件校验，但需要重新设计 IPC 契约（章节 HTML + 图片 blob 的传输）。 | 若目标用户会打开来源不明的 EPUB，值得做；若都是自己的书，加解压预算（S4）就够了。                                  |
| Q2  | **解压后体积上限设多少？**                                           | 需要平衡"能打开正常的图多 EPUB"与"防炸弹"。1GB 是我拍的数，没依据。                                                                                                                  | 建议先统计你手上最大的合法 EPUB 解压后是多大，再定阈值。                                                           |
| Q3  | **M1 的截断到底要不要实现？**                                        | 注释承诺了但没做。实现截断会让"搜索结果数"与"可见标记数"不一致（用户看到的列表比实际多）；不实现则保留错位的可能。                                                                   | 我倾向修好根因（M2 统一语料来源），让不一致根本不发生，然后删掉截断逻辑。                                          |
| Q4  | **TTS 的 10 秒 keepAlive hack 还需要吗？**                           | Chromium 的 15 秒截断是很老的问题，可能早已修复。保留它在部分平台会造成可闻停顿。                                                                                                    | 建议在你的目标平台（至少 Win/mac 各一个主流语音引擎）实测 3 分钟连续朗读，没问题就删掉。                           |
| Q5  | **Mermaid 的 `htmlLabels: true` + `foreignObject` 白名单是否保留？** | `htmlLabels` 让图表文字渲染更精确，但打开了 foreignObject 这条 HTML 通道。                                                                                                           | 保留，但补一条 XSS 回归测试锁定（L27）。如果你不需要 htmlLabels 的排版精度，关掉它更安全。                         |
| Q6  | **可访问性改造的优先级？**                                           | 桌面阅读器是长时间使用的工具，键盘用户诉求真实存在，但改造是横向的、会触碰大量文件。                                                                                                 | 建议排在性能优化之后，作为一个独立迭代做。先做"图标按钮 aria-label + 模态焦点陷阱"这两个低成本高收益的部分。       |
| Q7  | **依赖升级的节奏？**                                                 | electron 43→44、plugin-react 4→6、katex 0.16→0.18 都是跨大版本，一次全升风险高。                                                                                                     | 建议按 katex → plugin-react → @types/node → electron 的顺序分批，每批单独提 PR 并跑完整回归。                      |
| Q8  | **是否需要为 `Sidebar` 的 TOC 树引入虚拟滚动？**                     | 长篇技术书的目录可达数千项。当前全量渲染。                                                                                                                                           | 先把 M3 的 O(n²) 修掉再看实际帧率；大多数书的 TOC 在几百项量级，可能不需要虚拟化。需要你提供"典型大书"的目录规模。 |
| Q9  | **`useBookFileActions` 的重构方向？**                                | 我给了两个方案（controller 类 / 普通模块函数），取舍不同。controller 类改动面大但签名稳定；模块函数改动小但参数墙还在。                                                              | 如果这个模块近期不会有新动作，先别动它——它现在工作正常，重构的收益主要在"下次加功能时"。                           |
| Q10 | **Markdown 的 `data:` URI 白名单是否收紧为 `data:image/...`？**      | `sanitizeConfig.ts:17` 放行任意 `data:`，EPUB 侧（`L9`）只允许 `data:image/`。风险被 `will-navigate` 兜底，但两侧不对称。                                                            | 对齐为 `data:image/...`。除非你确认 Markdown 里需要嵌入非图片的 data URI（如 base64 附件），那是另一个功能决策。   |

---

## 7. 结语

这个仓库最难得的地方不是没有 bug，而是**每一处修复都留下了"为什么"**——M1~M14 的标记注释、ADR-0002 的取舍记录、`CONTEXT.md` 的领域词汇、`withBookGuard` 与 `SerializedWriteQueue` 这类针对性防御。这说明团队是在认真对待"过期异步结果"和"孤儿数据"这类真正难缠的问题，而不是在打地鼠。

当前最值得投入的不是再找几个安全洞（那部分确实做得不错——净化链路完整、注入面无漏网、依赖零漏洞），而是四件事：

1. **把大文档的性能悬崖填平**（S1/S2/S3 + M11 + M27）。这几项都是算法选型问题，不是微优化，改完的收益是数量级的，而且改动范围都很收敛。其中 M27（进度落库触发全树重渲染）影响的是每一次滚动，比大文档场景更普遍。
2. **让失败可见、让状态机不漏**（M5/M6/M7 + S6 + M28）。进度丢失没有提示、TTS 被外部取消后永久卡死、EPUB 打开后视图被拽回——这些都是"用户能感觉到但说不清哪里坏了"的问题，最伤信任，而修起来都只要几行到几十行代码。
3. **给 Sidebar 和 useBookFileActions 拆骨**（M18/M17/M31）。它们现在还能工作，但已经到了"加一个功能要改五个地方"的临界点。`BLOCK_TAGS` 的整份重复（M36）证明 `sanitizeConfig.ts:14` 警告过的 config drift 正在其他地方重演。
4. **可访问性从"不可用"提到"可用"**（M21-M25 + L33/L34）。模态框没有焦点陷阱、Toast 对屏幕阅读器静音、五个核心列表键盘完全进不去——这不是"体验优化"，是功能对一部分用户整体缺失。M21（抽 `Modal`）和 M22（一行 `aria-live`）是投入产出比最高的切入点。

四批里，第一、二批是"不还债就要出事"的，第三批是"不还债就越来越难维护"的，第四批是"不还债就始终缺一角"的。我的建议是：先用一个小迭代把第一批的 10 项清掉（多半都是小时级成本），把 S1/S2/S3 的性能优化单独排一个迭代并配上基准测试，剩下的按节奏推进。
