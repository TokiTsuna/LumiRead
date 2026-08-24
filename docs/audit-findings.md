# LumiRead 代码审计报告

> 审计目标：阅读项目当前代码，寻找 bug 和业务逻辑漏洞并提出解决方案。
> 状态：进行中 / 已覆盖核心模块并落地多项修复。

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
