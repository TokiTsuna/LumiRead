# LumiRead 代码审计报告

> 审计目标：阅读项目当前代码，寻找 bug 和业务逻辑漏洞并提出解决方案。
> 状态：进行中 / 已覆盖核心模块并落地多项修复。

## 2026-09-07 依赖与代码检查收尾

- 构建工具间接依赖 `fast-uri` 从 3.1.5 更新到兼容的 3.1.7；本轮完整 `npm audit` 为零漏洞，锁文件只变更该包。
- 清除 21 条 ESLint 警告，补齐 Hook 的 ref/回调依赖；书签与高亮加载依赖书籍 ID，避免阅读进度更新触发清空和重新加载。Markdown 默认高亮数组保持稳定，目录过滤递归收进 memo 计算，TTS 章节依赖改为明确的派生值。
- 两个 Viewer 的段落间距 CSS 变量使用明确类型；Blob 清理通过稳定回调读取最新 URL 数组，不捕获过期的挂载时快照。
- `npm run lint` 增加零警告门槛，本地和 CI 共用；没有关闭规则或增加检查豁免。
- 回归证据：`tests/hooks/useBookmarks.test.ts` 的『同书进度更新保留书签列表，切书后清空旧书书签』与 `tests/hooks/useHighlights.test.ts` 的『同书进度更新保留高亮列表，切书后清空旧书高亮』。
- 本地验证：完整测试、三组 TypeScript 检查、生产构建、零警告 ESLint、改动文件格式与 diff 检查通过。测试进程仍有约两分钟的退出等待，本轮未声称解决该耗时问题。
- 前次 CI 修复：测试入口使用 Node `describe` suite 等待异步子测试，避免 Node 22 的父测试提前结束；`b97b00b` 的 GitHub CI 已通过。

## 2026-09-07 代码质量报告后续修复

本轮依据 `docs/code-review-2026-09-01.md`，以当前代码与可复现行为确认问题；保留 ADR-0002 的双 Viewer 与共享纯函数管线。逐项状态及未处理建议见原报告新增的后续修复表。

### 已修复与回归证据

- **内容错位与大文档风险（S1/S2/S3/M11/L40）**：随机占位符与单次回填；连续数组存储实体偏移；多模式扫描保留各 Highlight 独立出现序号；线性保护块扫描正确处理嵌套与未闭合输入。
  - `tests/utils/documentStream.test.ts`：『保护占位符字面量不能移动代码块或标题装饰』『嵌套代码 wrapper 整体退出搜索语料，未闭合保护块按剩余内容保护』『多个 Highlight 的出现序号独立计数且跨标签实体偏移不损坏正文』。
  - `tests/utils/htmlUtils.test.ts`：『长正文实体偏移映射使用有界连续内存并保留 UTF-16 边界』。
  - `tests/utils/textMatches.test.ts`：『多高亮匹配保留重叠、出现次数、空白与非 ASCII 大小写语义』；与原生正则独立对照，验证多模式扫描结果。
- **持久化与书架（M5/M6/L29）**：写队列 flush 显式报告失败，调用侧提示后允许导航恢复；失败进度在没有更新值时保留，后续生命周期 flush 可重试；初始化迟到快照不能复活已删除书籍。
  - `tests/utils/writeQueue.test.ts`：『flush 报告已发生的写入失败且确认后允许恢复』。
  - `tests/contexts/ReaderContext.test.ts`：『初始化书架的迟到快照不能复活已删除 BookMetadata』；既有 M5 测试增加存储恢复后重试最新进度的真实 IndexedDB 断言。
- **目录与搜索（M4/L17/L18/L38）**：NAV/NCX 目录身份稳定且重复节点唯一；搜索缓存使用无歧义的书籍/章节键并校验章节内容；限制章节缓存总量与单项体积；结果携带归一化查询。
  - `tests/services/epubParser.test.ts`：『parseEpub 最小完整 EPUB 真实解析链路与资源释放』扩展覆盖 NAV 重开与重复 NCX 节点。
  - `tests/services/search.test.ts`：『章节搜索缓存隔离含分隔符的书籍身份，并在同章内容变更后刷新』。
- **安全边界（L35/L36/L24/L25/L37/M8）**：剥离非图片 data 链接；安全定位含选择器元字符的 Highlight ID；净化结果没有 SVG 根节点时不回填孤立样式，CSS 使用字符转义；生产构建排除 jsdom 测试兜底分支；EPUB 二次净化完整继承共享禁止配置。
  - `tests/utils/sanitizeConfig.test.ts`：『Markdown 只保留图片 data URI，剥离可执行文档链接』。
  - `tests/utils/readerNavigation.test.ts`：『Highlight 导航安全处理选择器元字符及不存在的 ID』。
  - `tests/services/mermaidService.test.ts`：『Mermaid 净化无 SVG 根节点时不重新注入孤立 style』。
- **快捷键（L28）**：键盘事件目标为 document 时不抛异常，输入控件与模态打开时仍隔离全局快捷键。
  - `tests/hooks/useHotkeys.test.ts`：『阅读快捷键接受 document 目标并在输入框和模态打开时保持隔离』。
- **测试失败不可掩盖**：删除 `tests/index.test.ts` 的无条件 `process.exit(0)`，等待汇总测试并自然退出。独立故意失败探针返回退出码 1，确认失败能传到门禁。

### 验证与性能边界

- 完整测试、三组 TypeScript 类型检查、生产构建通过；ESLint 为 0 error、21 条存量 warning；改动文件通过 Prettier 与 `git diff --check`。构建产物扫描无 jsdom 引用。
- 本机 Node/vite-node 下，同进程预热后对比修改前版本：1 MiB 正文、200 条不存在的高亮，三次用时分别为修改前 227/224/189 ms、修改后 198/200/194 ms；中位数 224 → 198 ms。
- 2 万个未闭合 `<pre>` 的保护语料处理：289 → 4 ms。1 MiB 纯文本实体映射原实现观测到约 77 MiB 堆增量；现实现的两组偏移数组固定为每个 UTF-16 单元 8 字节，该样本约 8 MiB 数组存储。堆增量与 ArrayBuffer 存储统计不同，不将两者直接视作同一口径。
- 以上是指定合成样本的本地测量，未验证 50 MiB 整书极限、Electron 实机长时阅读、帧率或安装包运行；不据此宣称所有文档均已达到性能目标。
- 本轮没有提交、推送或发布。原报告未标记完成的架构、无障碍、其他缓存、依赖与性能建议仍待后续处理。

## 审计范围

已覆盖模块：

- 书架/文件打开/去重流程（`ReaderContext.tsx`、`storage.ts`、`fileFingerprint.ts`）
- Markdown 解析与渲染（`markdownParser.ts`、`MarkdownViewer.tsx`、`documentStream.ts`）
- EPUB 解析与导航（`epubParser.ts`、`EpubViewer.tsx`）
- 搜索/高亮/书签（`search.ts`、`useDocumentSearch.ts`、`useHighlights.ts`、`useBookmarks.ts`）
- TTS（`tts.ts`、`TTSContext.tsx`、`TtsPlayer.tsx`）
- Electron 主进程/预加载（`electron/main.ts`、`electron/preload.ts`、`electron/filePayload.ts`）
- UI 组件（`Sidebar.tsx`、`SettingsModal.tsx`、`TextSelectionMenu.tsx`、`MermaidModal.tsx`、`DropZone.tsx` 等）

## 已确认并修复的问题

1. **高亮/搜索注入二次净化剥掉任务清单 `type="checkbox"`**
   - 位置：`src/utils/documentStream.ts`
   - 修复：统一 Markdown URI 白名单
   - 测试：`tests/utils/documentStream.test.ts` 用例『高亮/搜索注入二次净化后任务清单仍保留 checkbox type』

2. **阅读进度持久化并发写可能乱序**
   - 位置：`src/contexts/ReaderContext.tsx`
   - 修复：Promise 链串行化所有进度写入
   - 验证：`npm test` 通过

3. **空文本文件指纹碰撞**
   - 位置：`src/utils/fileFingerprint.ts` / `ReaderContext.tsx`
   - 修复：空/纯空白内容使用 `name:size` 生成指纹
   - 测试：`tests/utils/fileFingerprint.test.ts` 用例『空文本文件指纹按文件名+大小区分，非空仍按内容去重』

4. **DropZone 多文件拖拽静默丢弃**
   - 位置：`src/components/DropZone.tsx`
   - 修复：提示“一次仅支持打开一个文件”

5. **导出文件名超长可能导致下载失败**
   - 位置：`src/utils/htmlUtils.ts`
   - 修复：截断到 80 字符并保留扩展名
   - 测试：`tests/utils/htmlUtils.test.ts` 用例『导出文件名超长时截断并保留扩展名』

6. **文字选择工具栏刚打开就被滚动/缩放误关**
   - 位置：`src/components/TextSelectionMenu.tsx`
   - 修复：增加 250ms 宽限期

7. **EPUB 分页按钮误导性热键提示**
   - 位置：`src/components/EpubViewer.tsx`
   - 修复：移除 `(K / ↑)` / `(J / ↓)` 错误提示

8. **嵌套 Obsidian Callout 解析不完整**
   - 位置：`src/services/markdownParser.ts`
   - 修复：平衡块引用匹配 + 递归处理
   - 测试：`tests/services/markdownParser.test.ts` 用例『嵌套 Obsidian Callout 能完整解析并保留内部内容』

9. **书架/去重全量加载大 Blob（性能）**
   - 位置：`src/services/storage.ts` / `ReaderContext.tsx`
   - 修复：新增轻量 `bookMeta` 存储，`getAllBooks`/去重检查不再加载大文件内容

## 后续改进轮次已落地

- **同一文件路径去重**：Electron payload 增加 `path`，书架按 `sourcePath` 复用条目
- **高亮重复添加提示**：相同文本/位置/颜色阻止重复保存
- **搜索空白归一化一致性**：补充跨多空格/换行回归测试（现有实现已正确）
- **Frontmatter 增强**：支持行内注释剥离、基础嵌套对象
- **EPUB TTS 全书连读**：从当前章节朗读到末尾
- **可访问性**：为文字选择工具栏、Header 打开按钮、BottomBar 回到顶部按钮补充 `aria-label`

## 新一轮审计修复

1. **删除书籍后同一会话重新打开同文件会被“墓碑”永久拦截**
   - 位置：`src/contexts/ReaderContext.tsx`
   - 根因：`deletedBookIdsRef` 删除后从不清理；相同内容指纹会生成相同 `bookId`，重开后书架条目存在但 `handleSelectBook` 仍因 tombstone 直接返回。
   - 修复：文件/示例重新打开并成功持久化后清除该 `bookId` 墓碑；仍保留对“删除瞬间仍在途的旧 select”的拦截能力。

2. **EPUB 章节切换时未取消挂起的滚动 rAF，旧章节进度可能写回新章节**
   - 位置：`src/components/EpubViewer.tsx`
   - 根因：滚动回调用 `requestAnimationFrame` 节流；章节切换只清理 hash 轮询，未取消 pending rAF，旧闭包可能在新章节渲染后执行 `persistProgress`。
   - 修复：`currentChapterIndex` 变化时取消并清空 pending scroll rAF。

3. **书签进度与阅读器实际进度算法不一致**
   - 位置：`src/utils/readerNavigation.ts` / `src/hooks/useBookmarks.ts`
   - 根因：阅读器按章节 HTML 长度加权计算 EPUB 进度，书签却按“章节数等权”计算，导致同一位置书签显示的进度与底部进度条不一致。
   - 修复：`computeProgress` 支持可选 `chapterLengths`，书签保存时传入实际章节长度；未传长度时保持旧等权回退。
   - 测试：`tests/utils/readerNavigation.test.ts` 用例『computeProgress 支持按章节长度加权（书签与阅读器进度一致）』『computeProgress 加权模式不因章节长度数组长度不匹配而崩溃』

4. **Frontmatter 行内注释剥离会误删引号字符串中的 `#`**
   - 位置：`src/services/markdownParser.ts`
   - 根因：旧的 `stripComment` 直接按 `\s+#` 截断，`title: "使用 # 标签"` 会被错误截成 `"使用`。
   - 修复：只在单/双引号之外识别注释 `#`；引号内的 `#` 保留。
   - 测试：`tests/services/markdownParser.test.ts` 用例『Frontmatter 引号内的 # 不应被当作注释剥离』

## 第二轮审计修复

1. **书架选中书籍时，EPUB 解析失败仍会被记为“最近阅读”**
   - 位置：`src/contexts/ReaderContext.tsx`
   - 修复：`handleSelectBook` 对 EPUB 捕获 `loadEpubBlob` 返回值，解析失败直接返回，不更新 `lastReadAt`；同时对 `StorageService.getBook` 增加异常兜底。
   - 补充：损坏/缺失 `rawContent`/`epubBlob` 的旧记录不再假装打开成功。

2. **Markdown 解析异常缺少用户可见兜底**
   - 位置：`src/contexts/ReaderContext.tsx`
   - 修复：`loadMarkdownContent` 捕获 `parseMarkdown` 异常，记录日志并 `alert` 提示，不再让异常从事件处理器静默逃逸。

3. **示例书籍打开链路缺少存储/生成失败兜底**
   - 位置：`src/contexts/ReaderContext.tsx`
   - 修复：`handleOpenSampleMd` / `handleOpenSampleEpub` 对 `StorageService.getBook`、`createSampleEpubBlob` 增加 try/catch。

4. **进度值缺少 NaN 防御，可能把 NaN 写入 IndexedDB**
   - 位置：`src/contexts/ReaderContext.tsx` / `src/services/storage.ts`
   - 修复：`persistProgress` 与 `StorageService.updateProgress` 在写入前校验 `Number.isFinite`，非法值回退为 `0`。

5. **多处 UI 异步点击未捕获 Promise rejection**
   - 位置：`Sidebar.tsx`、`DropZone.tsx`、`Header.tsx`、`MarkdownViewer.tsx`、`MermaidDiagram.tsx`
   - 修复：书架选中/删除、最近阅读、添加书签、Mermaid 渲染 promise 均增加 `.catch`，避免 unhandled rejection。

6. **`saveBook` 非原子写入可能造成书架元数据缺失**
   - 位置：`src/services/storage.ts`
   - 根因：`books` 与 `bookMeta` 两次独立 `put`，第二次失败时会留下“有完整记录但无轻量元数据”的不一致状态。
   - 修复：改为同一 IndexedDB 事务内原子写入 `books` + `bookMeta`。

## 第三轮审计修复

1. **URI scheme 大小写混合绕过 data/blob 拦截提示**
   - 位置：`src/hooks/useMarkdownContentEvents.ts` / `src/hooks/useEpubNavigation.ts` / 新增 `src/utils/linkUtils.ts`
   - 根因：净化白名单大小写不敏感，但点击处理器只用 `startsWith('data:')`/`startsWith('blob:')` 精确小写判断；`DaTa:`/`BLOB:` 等链接无法进入正确的拦截分支（虽然最终会被兜底阻止，但行为不一致且无提示）。
   - 修复：新增 `getHrefScheme`/`isExternalHref`/`isBlockedEmbeddedHref`，统一按 scheme 小写判断；外部 mailto/tel 也按 scheme 识别。
   - 测试：新增 `tests/utils/linkUtils.test.ts` 4 项。

2. **Obsidian 高亮内容未转义导致 HTML 结构破坏**
   - 位置：`src/services/markdownParser.ts`（`processObsidianHighlights`）
   - 根因：`==...==` 捕获的文本直接拼入 `<mark>` HTML，包含 `<`、`</mark>` 等会破坏标签结构或被解析为原始 HTML。
   - 修复：写入 `<mark>` 前使用 `escapeHtml(text)`。
   - 测试：`tests/services/markdownParser.test.ts` 用例『Obsidian 高亮中的 HTML 标签应按文本转义而不是破坏 mark 结构』。

3. **搜索与高亮部分重叠时整个高亮被丢弃**
   - 位置：`src/utils/documentStream.ts`
   - 根因：重叠处理只在高优先级 mark 覆盖低优先级 mark 时整段 pop；部分重叠时高亮的非重叠前缀/后缀也一并丢失。
   - 修复：改为“高优先级优先 + 逐段裁剪”，只移除真正重叠区间，保留非重叠片段。
   - 测试：`tests/utils/documentStream.test.ts` 用例『搜索与高亮部分重叠时保留高亮的非重叠前缀/后缀』。

4. **EPUB 纯文本提取在行内标签边界产生幽灵空格**
   - 位置：`src/utils/htmlUtils.ts`（`getEpubPlainText`）
   - 根因：所有 HTML 标签一律替换为空格，`<p>Hello<em>World</em></p>` 变成 `Hello World`，与高亮语料 `HelloWorld` 不一致，导致搜索命中但无法注入高亮。
   - 修复：用 `HTML_TAG_SPLIT_REGEX` + 块级标签集合重建纯文本；行内标签保持连续，块级标签/保护块保留分隔。
   - 测试：`tests/utils/htmlUtils.test.ts` 用例『getEpubPlainText 内联标签不应产生幽灵空格，块级标签保留分隔』。

5. **ReaderContext 多处业务逻辑漏洞**
   - 位置：`src/contexts/ReaderContext.tsx`
   - 修复项：
     - `flushPendingProgress` 现在返回 `saveChainRef.current`，所有 `await flushPendingProgress()` 真正等待待决进度写入完成。
     - 删除失败时清除 `deletedBookIdsRef` 墓碑，避免书架中仍存在的书无法再次打开。
     - `loadMarkdownContent` 先解析再清理旧 EPUB Blob URL；解析失败返回 `false`，调用方不再把失败文件持久化为“最近阅读”。
     - 选中 EPUB 后保存 `loadEpubBlob` 返回的规范化元数据，而不是书架中的旧 `fullBook`，避免旧章节范围/作者信息回写。

6. **EPUB 跨章节无 hash 导航不清除旧 pendingAnchor**
   - 位置：`src/hooks/useEpubNavigation.ts`
   - 根因：跨章节跳转只在有 hash 时 `setPendingAnchor(hash)`；无 hash 时旧章节的 anchor 残留，抑制新章节的滚动重置并可能尝试滚动到错误位置。
   - 修复：跨章节导航统一 `setPendingAnchor(hash ?? null)`。
   - 测试：新增 `tests/hooks/useEpubNavigation.test.ts`。

7. **MermaidModal 作为 innerHTML 汇点未做二次净化**
   - 位置：`src/components/MermaidModal.tsx` / `src/services/mermaidService.ts`
   - 修复：导出 `sanitizeSvg`，在 `dangerouslySetInnerHTML` 前再次净化。
   - 测试：`tests/components/components.test.ts` 用例『MermaidModal 在 dangerouslySetInnerHTML 之前净化 SVG 防 XSS』。

8. **TextSelectionMenu 滚动/缩放误关 + onClose 不稳定**
   - 位置：`src/components/TextSelectionMenu.tsx`
   - 修复：滚动事件目标在菜单内部时忽略，textarea 内滚动不再关闭工具栏；默认 `onClose` 用 `useCallback` 稳定，避免 TTS 重渲染反复重置 250ms 宽限期。

9. **Electron `shell.openExternal` 未捕获拒绝**
   - 位置：`electron/main.ts` / `src/hooks/useMarkdownContentEvents.ts` / `src/hooks/useEpubNavigation.ts`
   - 修复：主进程 try/catch 记录日志；渲染侧 `.catch(() => {})` 防止 unhandled rejection。

## 第四轮审计修复

1. **保护块不再产生跨块搜索幽灵匹配**
   - 位置：`src/utils/htmlUtils.ts`（`getEpubPlainText`）
   - 根因：`getEpubPlainText` 把 `<pre>` 等保护块替换为空格，而高亮语料 `buildMatchCorpus` 不插入分隔，导致搜索报告 `foo bar` 但 DOM 无法注入高亮。
   - 修复：保护块替换为空串，纯文本与高亮语料一致；搜索不再跨保护块匹配。
   - 测试：更新 `tests/utils/htmlUtils.test.ts` 用例『getEpubPlainText 内联标签不应产生幽灵空格，块级标签保留分隔』，新增 `tests/services/search.test.ts` 用例『保护块不参与搜索文本边界，不产生跨块幽灵匹配』。

2. **Markdown plainText 链式解码造成二次实体解码**
   - 位置：`src/services/markdownParser.ts` / `src/services/search.ts`
   - 根因：plainText 手工依次替换 `&amp;`→`&`、`&lt;`→`<`，`&amp;lt;` 被解成 `<` 而非渲染后的 `&lt;`；`searchDocument` 又 decode 一次，产生无法注入的幽灵搜索命中。
   - 修复：plainText 使用 `decodeHtmlEntities` 单次解码；`searchDocument` 不再对 Markdown plainText 二次解码。
   - 测试：`tests/services/search.test.ts` 用例『Markdown plainText 已是解码文本，searchDocument 不应二次解码实体』；同步修正同文件用例『全文搜索匹配 (searchDocument) 实体与 Markdown/EPUB 支持』的人工输入为已解码文本。

3. **EPUB 单个损坏章节不再导致整书解析失败**
   - 位置：`src/services/epubParser.ts`
   - 根因：spine 循环中 `chapterFile.async('text')` 无 try/catch，任一章节解压失败会让 `parseEpub` 抛错并丢弃整本书。
   - 修复：读取失败时 `console.warn` 并跳过该章节，保留其他有效章节。
   - 测试：`tests/services/epubParser.test.ts` 用例『parseEpub 单个损坏章节不崩溃整书解析并跳过该章』（通过 JSZip.loadAsync 钩子真实模拟解压失败）。

4. **EPUB 换书但章节索引相同时滚动位置未重置**
   - 位置：`src/hooks/useEpubScrollProgress.ts`
   - 根因：`isInitialScrollApplied`/`prevChapterIndexRef` 跨书保留；第二本书也停在 chapter 0 时章节变化 effect 不触发，旧书滚动位置残留。
   - 修复：检测 `chapters` 数组身份变化时重置初始滚动状态并重新 `restoreInitialScroll()`。
   - 测试：新增 `tests/hooks/useEpubScrollProgress.test.ts`。

5. **高亮快速重复添加存在 check-then-act 竞态**
   - 位置：`src/hooks/useHighlights.ts`
   - 根因：重复判断只读 `highlights` state，首次保存完成前 state 未刷新，快速二次点击可写入两条相同高亮。
   - 修复：新增 `pendingHighlightKeysRef` 在保存期间拦截相同键，finally 中释放。

6. **EPUB 行内样式相对 CSS url() 未重写/未中和**
   - 位置：`src/services/epubParser.ts`
   - 根因：只重写 `img`/`image`/`use` 的 src/href，`style` 属性里的 `url('images/bg.png')` 保持相对路径，会在浏览器中解析到应用源，造成破图/异常请求。
   - 修复：遍历 `[style]` 元素，将可解析的相对 `url()` 重写为 blob URL，无法解析的置空。
   - 测试：`tests/services/epubParser.test.ts` 用例『EPUB 行内 style url() 相对图片路径会重写为 blob 或清空』。

7. **EPUB anchor hash 二次解码破坏含百分号字面量 id**
   - 位置：`src/hooks/useEpubNavigation.ts`
   - 根因：调用方（ReaderContext 与点击处理器）已经 `safeDecode`，`scrollToHashAfterRender` 又 decode 一次，`id="100%25"` 被查成 `100%`。
   - 修复：`scrollToHashAfterRender` 不再二次 decode。
   - 测试：新增 `useEpubNavigation` 第二项 hook 测试。

8. **整书保存可能覆盖解析期间产生的新阅读进度**
   - 位置：`src/contexts/ReaderContext.tsx`（`handleSelectBook`）
   - 根因：选中书籍异步解析期间用户仍可滚动，`fullBook` 是解析前读取的旧快照；解析完成后 `saveBook(fullBook)` 会把旧 `readingProgress` 写回，覆盖新进度。
   - 修复：保存前合并 `currentBookRef`/`pendingProgressRef` 中该书的最新进度、位置与章节。

9. **Preload 文件打开队列丢事件/单 handler 覆盖**
   - 位置：`electron/preload.ts`
   - 根因：`openFileHandler` 单引用，二次订阅会覆盖第一个；`MAX_PENDING_QUEUE=3` 在 React 挂载前到达超过 3 个文件事件时会丢弃最早事件。
   - 修复：改用 `Set` 支持多订阅者；队列不再设上限，挂载后逐个派发。

## 第五轮审计（全面代码审查，2026-09-01）

> 本轮为全量代码审查，覆盖 Electron 主进程/预加载、Contexts、services、utils、schemas、构建与 CI，对照既有轮次结论聚焦未覆盖的新问题。共确认 13 项问题（1 高 / 5 中 / 6 低 / 1 建议组），**已于 2026-09-01 当日全部修复落地**（逐项修复方法与测试见下方「第五轮修复记录」），以下条目保留审计时的位置、根因与修复建议原文。

1. **生产 CSP `connect-src` 允许任意远程连接（高）**
   - 位置：`index.html`
   - 根因：`connect-src 'self' ws: http: https:` 为 fetch/XHR/beacon 留下任意远程连接能力，与 M14 `BLOCK_REMOTE_RESOURCES`「离线不外联」防线不一致；渲染进程一旦被注入脚本，书库数据可被静默外传。
   - 建议：生产收紧为 `connect-src 'self'`；开发所需 `ws:`/dev server 地址由 `vite.config.ts` 的 `devCspPlugin` 注入（与 `script-src 'unsafe-inline'` 的处理对称）。

2. **行内数学 `$...$` 误匹配价格场景（中）**
   - 位置：`src/services/markdownParser.ts`（`processMath`）
   - 根因：闭合定界符缺少 Pandoc 的「闭合 `$` 之后不能紧跟数字」规则，`价格 $5，成本 $10` 会把 `$5，成本 $` 误渲染为公式。
   - 建议：闭合断言追加 `(?!\d)`，补回归测试。

3. **EPUB spine 重复 `idref` 产生重复章节 id（中）**
   - 位置：`src/services/epubParser.ts`（spine 解析）
   - 根因：章节 `id` 直接取 spine `idref`；EPUB 规范允许同一 manifest item 在 spine 中出现多次，重复时导致搜索缓存键冲突与 React key 重复。
   - 建议：检测到重复 `idref` 时为后续条目派生唯一 id（如 `${idref}#${order}`）。

4. **Electron 与 Web 两条文本解码管线能力不对等（中）**
   - 位置：`electron/main.ts`（`readFilePayload`）vs `src/utils/encodingUtils.ts`
   - 根因：主进程仅 BOM → jschardet(>0.8) → 非严格 UTF-8 兜底，缺少渲染进程的 Big5/Shift-JIS/EUC-KR/GBK 严格回退链；同一 GBK 文件经对话框/双击打开（主进程）与 Web 拖拽打开（渲染进程）行为不一致，且非严格 UTF-8 兜底使乱码不可检测。
   - 建议：将 `encodingUtils` 的解码链下沉为共享模块供主进程复用（Node 18+ 原生支持 TextDecoder）。

5. **EPUB 全量图片预加载造成内存峰值（中）**
   - 位置：`src/services/epubParser.ts`
   - 根因：解析时对 manifest 全部 image 条目并发解码为 Blob URL；插图密集型大 EPUB 内存瞬间翻倍，且章节内已有按需解码兜底，全量预加载非必需。
   - 建议：移除全量预加载，仅保留封面预载 + 章节内按需解码（或当前章节 ±1 预载）。

6. **IPC handler 未校验消息来源（低，纵深防御）**
   - 位置：`electron/main.ts`（各 `ipcMain.on/handle`）
   - 根因：`shell:openExternal`、`dialog:openFile` 未校验 `event.sender` 是否为主窗口；当前单窗口下风险低，但 `shell:openExternal` 是未来多窗口场景的典型滥用入口。
   - 建议：各 handler 校验 `event.sender` 为主窗口 webContents。

7. **`txt` 格式声明未落地（低）**
   - 位置：`src/types/reader.ts` / `src/hooks/useBookFileActions.ts`
   - 根因：`BookFormat` 含 `'txt'`，但所有 `.txt` 均以 `format: 'markdown'` 入库并按 Markdown 渲染（`_下划线_`/`#`/`==高亮==` 被误渲染），类型值成为幻影。
   - 建议：要么让 txt 走纯文本渲染管线（HTML 转义 + 段落化），要么从类型与 Schema 移除 `'txt'` 并记录设计决策。

8. **`openFilePayload` 扩展名推断存在死分支（低）**
   - 位置：`src/hooks/useBookFileActions.ts`
   - 根因：`(payload.isBinary && ext === '')` 实际不可达（`split('.')` 至少返回一个元素）；格式判断以文件名为主信号、`isBinary` 为辅，主次颠倒。
   - 建议：以 `payload.isBinary` 为第一判据，删除死分支。

9. **主进程 jschardet 全量缓冲区检测（低）**
   - 位置：`electron/main.ts`
   - 根因：50MB 文本文件全量喂给 jschardet，渲染进程侧（`encodingUtils.ts`）已采样 64KB，主进程未对齐。
   - 建议：采样前 64KB 检测（可与第 4 项合并改造）。

10. **`sourcePath` 去重每次全表扫描（低）**
    - 位置：`src/hooks/useBookFileActions.ts` / `src/services/storage.ts`
    - 根因：Electron 打开文件时为找 `sourcePath` 匹配项，每次 `getAllBooks()` 反序列化全部 bookMeta 再 JS `find`。
    - 建议：`bookMeta` 增加 `by-sourcePath` 索引（`DB_VERSION` 升级 3），提供按键查询。

11. **`alert()` 与现有 Toast 体系并存（低）**
    - 位置：渲染层约 20 处错误提示（`useBookContentLoader`、`useBookFileActions`、`DropZone` 等）
    - 根因：关键错误路径仍用阻塞式原生 `alert`，frameless Electron 窗口下体验突兀且冻结渲染进程（含在途写队列）。
    - 建议：渐进替换高频路径（解析失败、文件过大）为 toast。

12. **依赖：移除多余的 `@types/dompurify`（低）**
    - 位置：`package.json`
    - 根因：dompurify 3.2+ 自带官方类型，并存可能导致类型重复声明冲突。
    - 建议：`npm rm @types/dompurify` 后跑 type-check 验证。

13. **可维护性改进（建议）**
    - `src/services/markdownParser.ts`（916 行）按预处理器拆分到 `services/markdown/`（math / callouts / wikilinks / footnotes / calloutStyles），主管线保留编排层，测试同步拆分。
    - `src/hooks/useBookFileActions.ts` 提取 `refreshBooks(seq)` / `clearTombstone(bookId)`，消除 5 处「刷新书架」与 6 处墓碑清理样板重复。
    - `src/components/EpubViewer.tsx` 的 props/context 双轨解析（`props.x !== undefined ? props.x : ctx.x`）提取 `resolveOverride` 帮助函数并注释声明该约定。

### 本轮确认无问题的关键点（防止后续审计重复排查）

- `SEARCH_BLOCK_SEPARATOR`（`\uE000`）为单字符，搜索摘要偏移严格对齐，无错位。
- `documentStream` 高亮/搜索双优先级重叠裁剪算法正确。
- `injectHighlightsSafely` 保护块还原使用函数替换器，无替换模式注入风险。
- `buildBookToSave` / `applyBookMetaProgress` 无原地修改、无进度回滚窗口。
- `openFileDispatcher` 在 React StrictMode 双挂载下 drain-once 语义安全。
- Mermaid 硬限/调用方超时解耦与迟到结果缓存正确，互斥队列不会永久卡死。
- `sanitizeSafe` hook 添加/移除 finally 对称，并发净化下 hook 不泄漏。
- 存储迁移（差集补齐）与「校验 + 写入同事务」防线完备。
- CI 四道门禁、测试注册守卫、`--dir` 打包冒烟完整覆盖。

### 第五轮修复记录（2026-09-01 已落地）

责任人：本会话编码代理；完成时限：本轮会话内；全部 13 项均已修复，无延期项。

1. **CSP 收紧（第 1 项，高）**
   - 修复：`index.html` 生产 CSP 收紧为 `connect-src 'self'`；`vite.config.ts` 的 `devCspPlugin` 仅在开发环境注入 `script-src 'unsafe-inline'` 与 `connect-src 'self' ws: http:`（LAN dev 兼容）。
   - 测试：`tests/services/electron.test.ts` 用例『[M14] index.html CSP img-src 移除远程图片源』扩展——新增断言 `connect-src` 不得包含 `ws:`/`http:`/`https:` 远程许可。

2. **行内数学价格误伤（第 2 项，中）**
   - 修复：`processMath` 闭合 `$` 追加 `(?!\d)` 断言（Pandoc 规则）。
   - 测试：`tests/services/markdownParser.test.ts` 用例『94. 行内数学闭合 $ 后紧跟数字不渲染为公式（CJK 无空格价格场景）』，同时验证真实公式不受影响。

3. **EPUB spine 重复 idref（第 3 项，中）**
   - 修复：`parseEpub` spine 循环以 `seenChapterIds` 去重，重复出现派生 `${idref}-spine-${order}`。
   - 测试：`tests/services/epubParser.test.ts` 用例『96. [第五轮] EPUB spine 重复 idref 时章节 id 保持唯一』。

4. **解码管线统一 + 64KB 采样（第 4、9 项，中/低，合并改造）**
   - 修复：解码链下沉为 `shared/textEncoding.ts` 单一来源；`electron/main.ts` 弃用自研 BOM/jschardet/iconv 逻辑改用统一管线（BOM → 严格 UTF-8 → jschardet(64KB 采样) → Big5/Shift-JIS/EUC-KR/GBK 严格回退 → 非严格 gb18030）；渲染进程导入同步更新；`tsconfig.json` / `tsconfig.electron.json` 纳入 `shared/`。
   - 测试：`tests/utils/encodingUtils.test.ts` 迁移为 `tests/shared/textEncoding.test.ts`（用例 61/85 保留），新增用例『95. jschardet 只采样前 64KB，大缓冲区不整段送入探测』。

5. **EPUB 图片按需解码（第 5 项，中）**
   - 修复：移除 manifest 全量图片预加载；新增 `ensureImageBlobUrl` 按需解码 helper（`imageMap` 仍作全书共享缓存）；`img`/`image`/`use`/行内 `style url()` 四类引用统一走 helper，style 引用同时补齐按需能力（`url()` 引用先异步预解析再同步重写）。
   - 测试：`tests/services/epubParser.test.ts` 用例『97. [第五轮] EPUB 图片按需解码：未引用的 manifest 图片不产生 blob URL』（验证 `blobUrls.length === 2` 且 style url() 解析）；用例 89/45/47 保持通过。

6. **IPC sender 校验（第 6 项，低）**
   - 修复：`electron/main.ts` 新增 `isMainWindowSender`，`window:minimize/maximize/close/isMaximized`、`shell:openExternal`、`dialog:openFile` 六个 handler 全部校验 `event.sender` 为主窗口。
   - 验证：type-check + build 通过；单窗口行为语义不变。

7. **txt 纯文本管线（第 7 项，低，采纳方案 A）**
   - 修复：新增 `src/services/textParser.ts` `parsePlainText`（HTML 转义 + 空行段落化，返回与 `MarkdownParseResult` 同构结果，toc 空/frontmatter null/searchText 与 plainText 同源）；`useBookContentLoader` 按 `metadata.format === 'txt'` 选择解析器；`openFilePayload`/`handleFileLoaded` 将 `.txt` 入库为 `format: 'txt'`；`handleSelectBook`、`searchDocument`、`TTSContext` 同步支持 txt。存量以 markdown 入库的 txt 记录行为不变，重新打开该文件即升级为 txt 条目。
   - 测试：`tests/services/textParser.test.ts` 用例『98. parsePlainText 转义 HTML 特殊字符并按空行段落化』『99. 空文本与空白文本返回空结果』。

8. **isBinary 主判据（第 8 项，低）**
   - 修复：`openFilePayload` 改为 `isEpub = payload.isBinary || ext === 'epub'`，删除不可达死分支 `(payload.isBinary && ext === '')`。
   - 验证：type-check 通过；格式判定语义与主进程 payload 打包约定一致。

9. **by-sourcePath 索引（第 10 项，低）**
   - 修复：`DB_VERSION` 升至 3；`bookMeta` 新增 `by-sourcePath` 索引（upgrade 对存量 v2 库补建）；新增 `StorageService.getBookMetaByPath`，Electron 打开路径改直查替代 `getAllBooks().find` 全表扫描。
   - 测试：`tests/services/storage.test.ts` 用例『100. [第五轮] by-sourcePath 索引：v2 旧库升级补建索引并支持按键直查』（手工构造 v2 旧库验证升级路径）。

10. **alert → 全局 Toast（第 11 项，低）**
    - 修复：新增 `src/utils/toastBus.ts`（进程内发布订阅单例）与 `src/components/ToastHost.tsx`（ReaderLayout 挂载唯一出口，复用 `useToast` 时序）；`MarkdownViewer` 局部 toast 迁移至总线；渲染层 33 处 `alert()` 全量替换为 `showToast`（App/DropZone/Sidebar/Header/useBookContentLoader/useBookFileActions/useBookmarks/useHighlights/useElectronBridge）。
    - 测试：`tests/utils/toastBus.test.ts` 用例『101. toastBus 发布/订阅与幂等退订』；`useHighlights.test.ts` / `useBookmarks.test.ts` 孤儿防御用例从 alert 桩改为订阅 toastBus 断言提示。

11. **依赖清理（第 12 项，低）**
    - 修复：移除 `@types/dompurify`（dompurify 3.2+ 自带类型）；`iconv-lite` 由 dependencies 转为 devDependencies（主进程弃用后仅测试 fixture 编码使用）。
    - 验证：type-check + build 通过。

12. **可维护性 M-3/M-4/M-2（第 13 项，建议）**
    - M-3：`useBookFileActions` 提取 `refreshBooks(seq?)` / `clearTombstone(bookId)`，消除 5 处「刷新书架」try/catch 样板与 7 处墓碑清理重复，六处 useCallback 依赖数组同步收敛。
    - M-4：`EpubViewer` 引入 `resolveOverride` 帮助函数并注释声明 props/context 双轨取值约定。
    - M-2：`markdownParser.ts`（916 行）按预处理器拆分至 `src/services/markdown/`（randomPrefix / calloutStyles / math / highlights / wikilinks / footnotes / callouts 七模块），主文件保留管线编排层（约 327 行）；公共 API（`parseMarkdown` / `extractFrontmatter` / `sanitizeHtml` / `MarkdownParseResult`）不变，调用方与测试零改动。
    - 验证：全量测试通过（解析器 30+ 用例全绿，行为无变化）。

### 第五轮修复总结报告

- **修复情况**：13/13 项全部落地，无延期项。
- **验证证据**：`npm run type-check`（src+shared / node / electron 三配置）通过；`npm test` **224 通过 / 0 失败**（含本轮新增回归用例 94–101 与迁移用例）；`npm run lint` **0 error**（21 warning 均为既有 hooks 提示，本轮新增警告已清零）；`npm run build` 通过（`dist-electron/main.js` 已捆绑 shared 模块，preload 链路不变）。
- **既有测试的同步修正**（行为有意变更，非回归）：CSP 用例改为断言 `connect-src` 无远程许可；useHighlights/useBookmarks 孤儿防御用例改经 toastBus 断言提示；`storage.test.ts` 的 `mutateRawStore` 裸开库版本号随 DB v3 同步更新；epubParser 测试 97 的 style 断言兼容 jsdom 序列化的 `&quot;` 形态（浏览器 DOM 中为真实引号，运行时行为正确）。
- **未解决问题**：无阻塞项。两点设计说明：① txt 采纳方案 A（真实纯文本渲染管线），理由：应用已在 electron-builder 声明 .txt 文件关联，按 Markdown 渲染纯文本属于真实体验缺陷；② EPUB 未引用图片不再预加载，img/image/use/style 四类引用全部保留按需解码兜底，正常书籍渲染结果不变。
- **后续预防措施**：
  1. 新增多窗口/多 frame 前必须保留 `isMainWindowSender` 校验并覆盖新入口；
  2. 新增文本入口（粘贴导入、URL 拉取等）一律复用 `shared/textEncoding`，禁止各自实现解码；
  3. 渲染层错误反馈禁止新增 `alert()`，统一走 `toastBus`（lint 层面可后续加 no-restricted-globals 收敛）；
  4. IndexedDB schema 变更须同步 `storage.test.ts` 的裸开库版本号，并在 upgrade 中为存量 store 补建新索引；
  5. `services/markdown/` 子模块各自对应预处理器，新增 Markdown 扩展语法时独立建文件并在 `parseMarkdown` 编排层接入，避免再次膨胀为巨型文件。

### 第五轮对抗性安全复审（commit `8e4a09e`，2026-09-01）

> 对第五轮全部修复的落地提交执行攻击者视角安全审查：以恶意 EPUB（OPF/spine/style url()）、恶意 .txt/.md 内容、恶意文件名/路径、渲染进程→主进程 IPC 消息、IndexedDB 存量脏数据为输入面，按「基线 → 偏离映射 → source→sink 追踪」三轮执行。

**结论：✅ 未发现可被利用的安全问题；本次提交相对父提交为净安全增强**（CSP 外联面收缩、IPC 新增 sender 校验、解码行为统一），未引入可证实利用的新脆弱点。

逐维度追踪结果：

| 维度          | 攻击假设                                                               | 结果                                                                                                                                                                               |
| ------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| XSS/HTML 注入 | 恶意 .txt 含 `<script>`/`<img onerror>`                                | `parsePlainText` 的 `escapeHtml` 先于 `<br>` 插入执行，`& < > " '` 全覆盖且转义顺序正确（无二次解码链），攻击者无法产出裸标签语法；用例 98 已固化断言                              |
| CSS/资源注入  | 恶意 EPUB `style="url('../../x')"` 或 `use href` 指向任意 zip 条目     | `resolvePath` 对 `..` 仅在栈非空时弹出，路径不可能越过 zip 根；`getZipFile` 仅归档内查表，无文件系统访问；无类型 blob 不满足脚本执行条件；净化与 `BLOCK_REMOTE_RESOURCES` 链路未变 |
| IPC 权限      | 被注入 frame / 未来新窗口调用 `shell:openExternal` / `dialog:openFile` | 6 个 handler 的 `isMainWindowSender` 校验未发现可绕路径（`mainWindow` 销毁由 `isDestroyed()` 拦截，重赋值仅发生在 closed→null 与 activate 重建）；协议白名单保持                   |
| 数据验证      | 恶意 OPF `idref` 注入特殊字符章节 id                                   | `${idref}-spine-${order}` 仅流向 Map 缓存键与 React key，无 `getElementById`/选择器/HTML 拼接 sink                                                                                 |
| 加密/随机数   | 指纹可预测导致书架条目碰撞                                             | SHA-256 主路径未被触碰；`Math.random` 仅用于非安全上下文（toc 节点 id / Mermaid 图表 id），均为存量                                                                                |
| 敏感数据暴露  | toast 携带解析错误信息外泄                                             | React 文本节点自动转义；离线应用 + `connect-src 'self'` 阻断外发通道                                                                                                               |
| 网络边界回归  | CSP 收紧破坏功能                                                       | `parseEpub` 直接消费 IndexedDB Blob 对象，不经 `fetch(blob:)`，无 connect-src 依赖被破坏                                                                                           |
| 依赖变更      | `iconv-lite` 转 devDep 运行时缺失                                      | 主进程已改用 Node 原生 `TextDecoder`（候选标签全支持），`jschardet` 仍为 runtime 依赖                                                                                              |

候选发现处置（置信度 <0.8 或经硬排除丢弃）：

1. **txt 早退路径未经 DOMPurify**（无高亮/搜索时 `injectHighlightsSafely` 直接返回原 html）——降级为咨询项：`escapeHtml` 完备覆盖文本上下文 HTML 元字符，输出恒为 `&lt;script&gt;`，不可利用。
2. **按需解码使 style url() 可解码非 manifest 条目**——丢弃：img/use 同型路径为存量行为，非本次引入，且无执行语义。
3. **chapterId 未过滤 OPF 字符串**——丢弃：无危险 sink。
4. **devCspPlugin 开发态放宽 connect-src**——丢弃：仅 `apply:'serve'`，生产 HTML 恒为 `'self'`（electron.test.ts 用例断言锁定）。

**防御纵深建议（非漏洞）**：若未来 txt 管线扩展（软换行样式、行号锚点等），`parsePlainText` 输出建议显式过一次 `sanitizeSafe`，将安全性从"依赖 escapeHtml 完备性"升级为纵深防御。

## 进一步增强：整书保存全量串行化

- 位置：`src/contexts/ReaderContext.tsx`
- 说明：新增 `enqueueBookSave`，所有 `StorageService.saveBook` 与进度写入共用同一条 `saveChainRef` 串行队列，彻底避免整书快照写回覆盖更新进度的竞态。

## 进一步增强：搜索不跨保护块（代码/数学/Mermaid）

- 位置：`src/utils/protectTokens.ts`、`src/utils/documentStream.ts`、`src/utils/htmlUtils.ts`、`src/services/search.ts`、`src/services/markdownParser.ts`、`src/hooks/useDocumentSearch.ts`、`src/contexts/AnnotationsContext.tsx`
- 说明：引入非空白 `SEARCH_BLOCK_SEPARATOR`，在搜索语料中标记保护块边界，使 `foo bar`/`foobar` 不再跨代码块、数学公式、Mermaid 等块匹配；渲染 HTML 中会剥离该分隔符，不再产生碎片化 `<mark>`。
- 测试：`tests/services/search.test.ts` 用例『Markdown 搜索不应跨代码块匹配 foo bar』『EPUB 搜索不应跨保护块匹配 foobar』、`tests/utils/documentStream.test.ts` 用例『保护块搜索分隔符不会泄漏到渲染 HTML，跨块查询不注入碎片 mark』，并同步修正 `tests/services/electron.test.ts` 用例『[优化项 1 & 2] 保护块占位符同构一致性与二进制单份传输』的结构断言。

## 工程质量改进

1. **引入 ESLint**：新增 `eslint.config.js` 与 `npm run lint`，接入 `typescript-eslint`、`react-hooks`、`react-refresh`；当前 0 error，85 warnings（多为既有 `any` 与 hooks 依赖提示，后续逐步收敛）。
2. **新增 GitHub Actions CI**：`.github/workflows/ci.yml` 在 push/PR 时执行 `npm ci` → `lint` → `tsc --noEmit` → `test` → `build`。
3. **新增真实 IndexedDB 集成测试**：`tests/services/storage.test.ts` 使用 `fake-indexeddb` 验证保存、进度更新、高亮/书签级联删除。

## 验证证据

- `npm test`：当前测试套件通过（含 `tests/utils/linkUtils.test.ts` 4 项新增，及第三/四轮审计新增的各项回归用例）
- `npx tsc --noEmit`：通过
- `npm run build`：通过
- 所有已落地修复均已提交并推送到 `origin/dev`

## 结论

核心模块已完成系统性审计，发现的问题均已给出解决方案，其中 9 项基础修复 + 6 项后续改进 + 第二轮 5 项修复已落地并通过验证。剩余“完整 YAML 解析”等属于进一步增强，不阻塞当前版本。

## 2026-11-09 全量复审（HEAD c8b37ec）

- 轮次性质：13 分区 × 「分区审查 + 对抗复核」双代理 + Lead 门禁实测与独立复核；审查基线 c8b37ec，工作区干净，未修改源码。
- 门禁实测：type-check PASS、ESLint 0 warning PASS、测试 251/251 PASS（127.7s）、生产构建 PASS、`npm audit` 27 漏洞（1 critical dompurify / 7 high，当前配置不可直接利用）。
- 结论：129 条最终发现（HIGH 1 / MEDIUM 57 / LOW 71）。HIGH 为 EPUB 解压预算只校验声明大小、可被伪造中央目录绕过造成 OOM（历史 S4 修复不完整）。
- 本轮最广的新回归：Tailwind 3.4 不生成 `bg-current/10` 等 currentColor 透明度类（327 处使用、构建产物零命中），全应用主题底色/边框层失效。
- 其他重点：EPUB head 外部样式表/内联样式完全未应用；打开路径进度快照回滚；进度落库全树重渲染；依赖漏洞与 CI 无审计门禁；测试假绿（Electron 安全面源码字符串断言、zip bomb 只测声明值、Markdown toc 零断言）。
- 交付：docs/code-review-2026-11-09.md（主报告）、docs/code-logic-2026-11-09.md（逻辑总览）、docs/fix-prompts-2026-11-09.md（129 条修复提示词）。
- 过程工件：.audit/2026-11-09-review/（13 份审查报告 D01-D13、13 份复核报告 V01-V13、merged-findings.json、GATE-RESULTS.md；git 忽略，本地保留）。
- 历史修复复核：S1/S2/S3/M1/M2/M5/M6/M11/M33/M34/L29/L38 等在 HEAD 成立；M3/M9/M13/M18/M20/M21-M25/M27/M29/M32/S4 仍未修复；M30（ErrorBoundary 重试）经复核证伪，不再作为缺陷跟踪。

## 2026-11-10 修复战役（129 条修复提示词落地）

- 轮次性质：按 `docs/fix-prompts-2026-11-09.md` 的 129 条提示词分批实施（Lead + Team 持久成员 + 多波次并行子智能体；每波独立写域、任务看板登记、检查点提交）。基线分支 `dev`。
- 完成度：**123 条 DONE / 4 条 PARTIAL / 2 条 REMAINING（共 129）**。剩余项均为测试装置重构或低风险 UI 清理，不阻塞发布：
  - PARTIAL：B-50（6 个假绿用例中仍剩 components.test「任务清单复选框」1 个手抄副本）、C-43 / C-59（jsdom 测试装置统一 helper 已建立并迁移 14 个文件，另有 ~10 个 hook/组件文件仍用内联装置；`tests/helpers/jsdom.ts`、`jsdomHarness.ts` 已就绪）、C-48（组件可访问性断言仅部分覆盖，FrontmatterPropertiesCard 折叠交互已驱动）。
  - REMAINING：C-39（HelpModal 死 UI 与 SettingsShortcutsTab 双份维护）、C-40（SettingsModal/MermaidModal 的 usePresence 退出动画；同类问题已在 TtsPlayer/MermaidModal 修复，两个弹窗待迁移）。B-21 的高频重渲染已修复（persistProgress 引用稳定 + Viewer 脱离高频订阅），「拆 Book/Actions Context」结构化阶段按计划留作后续。
- 关键成果：
  - **安全/正确性**：EPUB 解压预算按真实字节校验、媒体 fake-indexeddb 生命周期修复、设置读取失败三态（ok/empty/error）不再掩盖存储故障、B-18 打开路径进度快照回滚修复（resolveLatestProgress）、C-67 全局写队列失败不再被误报为「阅读进度保存失败」、C-70 畸形 URI 编码不再抛 URIError。
  - **性能**：首屏 JS **933.9 → 686.8 KB gzip**（Mermaid/KaTeX 真动态化 + CI 预算脚本 `npm run check:first-screen`，阈值 800KB）；构建产物 **91.78 → 8.29 MB**（删除 83.2MB 内置 CJK OTF，改系统衬线栈 + `document.fonts.ready` 门控首屏滚动恢复）；进度落库减少全树重渲染。
  - **类型/测试**：`npm run type-check` 扩为 4 个 tsconfig（新增 `tsconfig.test.json`，全测试树 0 error）；测试套件 495 → **546 项**，全部通过；`widget` 级 ErrorBoundary、Sidebar 拆分（682→299 行 + `src/components/sidebar/`）、C-20 应用内删除确认框（book/highlight/bookmark）。
- 门禁实测（最终稳定树）：`npm run type-check` PASS（4 配置）、`npm run lint` 0 warning PASS、`npm test` **546/546 PASS**（exit 0）、`npm run build` PASS、`npm run check:first-screen` PASS（686.8KB/800KB）、`npm ci` CI 工作流新增首屏预算步骤。
- 环境备注：本机 Windows 上 esbuild 在默认 `%TEMP%` 清理临时文件会 `Access is denied`，构建/测试需把 `TEMP`/`TMP` 指到工作区内目录（CI/Linux 不受影响）；vite-node 运行时会跳过 Electron 开发插件以避免 Windows 上 chokidar 对瞬时目录 `fs.watch` 的 EBUSY 异步错误污染退出码。
- 过程细节：WIP 检查点提交链、修复项与子任务映射、门禁日志保留在本地 `.audit/fix-campaign/`（git 忽略）。
