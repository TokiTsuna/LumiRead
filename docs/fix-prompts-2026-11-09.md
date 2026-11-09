# LumiRead 修复提示词手册（2026-11-09）

> 用法：每个条目是一段可直接粘贴给 AI 编码 agent 的提示词。建议按批次顺序执行，每批结束后统一跑
> `npm run type-check && npm run lint && npm test && npm run build` 并提交。
> 行号基于 HEAD `c8b37ec4bd6086a6ec8a149466ac84db4297438c`；若文件已变更，先重新定位再改。
> 通用约束（每条提示词都应遵守）：保持 `contextIsolation/sandbox` 与 ADR-0002 双 Viewer 架构不变；不引入新依赖；严格 TypeScript；
> 不顺手重构无关代码；新增/更新回归测试并登记到 `tests/index.test.ts`；不要降低现有净化/写队列/时序防御强度。
>
> 配套文档：[全面代码审查报告](code-review-2026-11-09.md)（问题清单、证据与严重度）｜[代码逻辑总览](code-logic-2026-11-09.md)（模块职责与数据流）。
> 每个条目开头标注的 `F-xxx` 是问题编号，可在主报告的总表中按编号检索。

## 总览

- 发现总数：129（HIGH 1 / MEDIUM 57 / LOW 71）
- 批次 A 建议 1 个 PR 只做 1–2 条，便于回滚；批次 B 可按文件/子系统合并 PR；批次 C 随迭代清理。

# 批次 A：P0 / 安全、数据完整性、崩溃与错误内容（第一批必须修）

## 批次 A-01 `F-D06-01` ZIP 解压预算只校验声明大小，实际解压字节不受限：伪造中央目录可绕过 64MB/1GB 预算造成 OOM

- **严重度/分类**：HIGH / 安全
- **位置**：`src/services/epubParser.ts:150-176`
- **历史状态**：历史遗留未修复（S4 只修声明值；docs/code-review-2026-09-01.md:182-207 与 docs/audit-findings.md:272 声称已修复）；与 D11 F-D11-02 为同一风险的两个视角
- **可直接粘贴的修复提示词**：

```text
修复 src/services/epubParser.ts 的解压预算绕过：预算只累计中央目录声明的 _data.uncompressedSize，而 JSZip 3.10.1 会先完整解压、到 DataLengthProbe 的 end 才校验长度并抛 mismatch，伪造或置零声明即可让 64MB/1GB 预算失效并让渲染进程分配数 GB 后崩溃。请改为按实际解压字节记账：用 file.internalStream('uint8array') 的 data 事件累计 chunk 大小，超过单条目或总量剩余额度时 pause() 并 reject 具名 EpubBudgetExceededError（JSZip 没有 abort API，不要写 abort）；解压前的声明值快速失败可保留但只能当提示。预算错误必须与条目损坏分开：安全超限中止整书并 toast，图片/封面不得被 catch 静默降级；失败条目不得计入总量或需回滚。这会改变 [S4] 用例 2 的“超限跳过”语义，请同步更新该用例与注释。保持 parseEpub 签名与 EpubParseResult 不变，不加依赖，严格 TS。验收：新增“篡改中央目录声明为 0/小值 + 实际大条目 → 预算错误中止、无部分书籍”“失败图片重复引用不重复记账”，既有诚实 [S4] 用例按新语义更新；npm run type-check / lint / test 通过。
```

# 批次 B：P1 / 性能悬崖、体验缺陷、可维护性与无障碍（第二批）

## 批次 B-01 `F-D01-01` 直接依赖停留在已知公告范围且 CI 无依赖审计门禁（原 HIGH 的 critical/high 公告在当前配置下均不可触发，降为 MEDIUM）

- **严重度/分类**：MEDIUM / 安全
- **位置**：`package.json:32,46,58,73（关联 .github/workflows/ci.yml:22-35、package-lock.json）`
- **历史状态**：新增（推翻 docs/audit-findings.md:8 的「零漏洞」；与 GATE-RESULTS §5 一致，差异仅在可利用性判断）
- **可直接粘贴的修复提示词**：

```text
把 package.json/package-lock.json 中 4 个直接依赖升到修复范围：dompurify（3.4.14，critical ≤3.4.16）、electron（43.4.1，high 范围 43.0.0-alpha.1–43.8.0，只升同 major 到 ≥43.8.1）、zod（4.4.3，<4.6.6）、vite（6.4.3，≤6.4.3）。在 ci.yml 的 quality job 的 Lint 之后加 npm audit --audit-level=high；不要用 --omit=dev（electron 是实际运行时平台，即使列在 devDependencies 也必须被审计；若 dev 通告造成噪音，改用 --omit=dev 并另加 electron 版本下限断言）。约束：不跨 major 升 electron、不改业务代码与公共 API、不顺手重构。验收：npm audit 无 high/critical；sanitizeConfig/documentStream/mermaidService/sanitizeFactory 用例通过；type-check、lint、test、build 全绿。
```

## 批次 B-02 `F-D06-02` 净化配置显式放行 style 属性且不校验 CSS 值：恶意文档可元素级 UI redressing（<style> 元素已被 DOMPurify 剥离，Lead 实测修正）

- **严重度/分类**：MEDIUM / 安全
- **位置**：`src/utils/sanitizeConfig.ts:41-80,103-120（关联 src/services/epubParser.ts:615-636、src/services/markdownParser.ts:279-281、src/utils/protectTokens.ts:22-34）`
- **历史状态**：历史遗留（原 D06 F-D06-02 / D08 F-D08-03 结论经 Lead 实测修正：style 元素被剥离，style 属性放行成立）
- **可直接粘贴的修复提示词**：

```text
修复 LumiRead 净化配置的 style 属性放行问题（正常阅读/高亮/EPUB 行内样式必须保留）。背景：src/utils/sanitizeConfig.ts 的 MARKDOWN_DOMPURIFY_CONFIG 与 EPUB_DOMPURIFY_CONFIG 都在 ADD_ATTR 中显式放行 'style'，且 DOMPurify 不校验 CSS 值；Lead 用真实 sanitizeSafe 实测，<div style="position:fixed;inset:0;z-index:99999;background:#000"> 可原样保留（能遮挡/伪造应用 UI）。注意：<style> 元素本身会被 DOMPurify 剥离，问题仅在内联 style 属性。请实现 CSS 声明级白名单（方案 B）：新增一个 afterSanitizeAttributes hook（或在净化后对 style 属性做一次解析），只允许 color、background-color、background-image(仅 blob:/data:)、font-*、text-decoration、line-height、margin/padding/width/height（可选）等展示属性；拒绝 position、inset、z-index、transform、pointer-events、display、visibility、content、filter、mix-blend-mode 等布局/覆盖属性。保留 protectTokens 的 span style="display:none"：把该处改为 hidden 属性或项目 CSS 类，并同步 documentStream 的 span 识别与测试。约束：不修改公共 API，不引入依赖；EPUB 内联样式、高亮 mark 样式、Mermaid 相关样式必须保持现状。验收：新增回归用例——position:fixed 等覆盖属性被剥离、background-color/文字样式保留、protect span 仍能被识别为保护块；npm run type-check / lint / test 全绿。
```

## 批次 B-03 `F-D01-02` 解码回退链按「首个 strict 成功」返回，单字节解码必然成功且 big5 抢先：gbk/gb18030 回退不可达，部分 GBK 文本静默乱码

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`shared/textEncoding.ts:39-47,108-141（关联 electron/main.ts:83、src/hooks/useBookFileActions.ts:349）`
- **历史状态**：新增；与 D13 F-D13-02 同根因（测试视角），合并保留本条为源码侧根因
- **可直接粘贴的修复提示词**：

```text
修复 shared/textEncoding.ts 的 decodeTextBuffer：它按「首个 strict 解码成功」返回，且 big5/windows-1252 都在 gbk/gb18030 之前；单字节解码（windows-1252/ascii/koi8-r）对任意字节必然成功，big5 也能把典型 GBK 字节解成另一套乱码，导致 GBK 文本静默乱码。改法：① 所有单字节编码移到候选链末尾；② 当 jschardet 返回单字节编码、置信度 <0.5 或空时，先对 gbk/gb18030/big5/shift-jis/euc-kr 严格解码，用「CJK 字符占比 − C0/C1 控制符惩罚 − 拉丁扩展字符惩罚」评分取最优；③ 保持 text/encoding/isNonUtf8/hasBom 返回结构不变。约束：不引入新依赖、不改 electron/main.ts 与渲染侧调用方式、不顺手重构。验收：新增「两字 GBK」「57KB ASCII + 中文两字」「前 64KB 纯 ASCII + GBK 正文」「真实 windows-1252 法文/德文不误判」用例；既有 GB2312/Big5/Shift-JIS/UTF-16 用例绿；type-check/lint/test 全绿。
```

## 批次 B-04 `F-D04-01` 折叠区块内（或目标已失效时）的高亮/搜索结果跳转静默失败，轮询耗尽与章节反查失败均无用户反馈

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/hooks/useHighlights.ts:198-260`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
在 src/utils/readerNavigation.ts 新增幂等 DOM 助手 revealFoldScope(target: Element): boolean：若 target.getClientRects().length > 0 立即返回 true；否则循环最多 10 次，在 target.closest('.reader-content') 内找出所有位于 target 之前的 .reader-heading[data-section-folded="true"]，只点击最近的一个的 .heading-fold-btn（必须走委托点击，处理器在 src/hooks/useMarkdownContentEvents.ts:143-152，只有它会同步 useMarkdownFolding 的 foldedSectionsRef；直接改 style.display 会被下次 restore 重新藏起来），最后返回 target.getClientRects().length > 0。给 pollAndScrollToElement 增加可选 onExhausted?: () => void（返回类型不变），在 pollUntil 解析为 null 时调用。改造 useHighlights 的 handleSelectHighlight：第 1 步 queryHighlightElement 命中后先 revealFoldScope 成功再 scrollIntoView，失败 showToast('该标注位于已折叠的章节内，请先展开章节') 并返回；第 2 步 document.getElementById(targetId) 同样处理；第 3 步 EPUB idx === -1 与 Markdown 无 chapterHref 的静默退出补 showToast('该标注所属章节已不存在')。改造 useDocumentSearch 的 handleSelectSearchResult：同章分支启动轮询前先对 querySearchHighlightElement(match.matchIndex) 做一次 revealFoldScope，轮询与跨章 pending 执行处都传 onExhausted: () => showToast('未找到目标位置，原文可能已变更')；useHighlights 两处轮询同样传 onExhausted。约束：不引入依赖、不改两个 handle 入参、不改 pollAndScrollToElement 返回类型、保持 ADR-0002 双 Viewer。验收：新增 jsdom 用例覆盖「折叠后点击高亮先展开再 scrollIntoView」「目标不存在时收到 toast」「EPUB chapterHref 反查失败时收到 toast」；npm run type-check、npm run lint、npm test 全绿。
```

## 批次 B-05 `F-D04-04` EPUB 搜索命中被全书累计 60 条上限硬截断，后续章节命中不可达且 Sidebar 谎报“找到 60 条”

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/services/search.ts:84-112`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
src/services/search.ts 的 EPUB 分支（84-112）用全书累计 60 条上限 break，导致 200 章书的命中只覆盖最前几章，Sidebar 又直接把 searchResults.length 当“找到 N 条”，用户无法跳到后续章节且被误导。请改造为分层上限：每章最多 20 条、全书最多 60 条，同时继续累计真实命中总数（只计数不建对象）。保持 searchDocument(book, plainText, chapters, query, mdSearchText): SearchMatch[] 的签名与返回值不变（tests/services/search.test.ts 有约 25 处调用），新增 searchDocumentOutcome(...) 返回 { matches, truncated, totalMatched } 供 useDocumentSearch 使用。useDocumentSearch 增加 searchTruncated、searchTotal 并透传到 AnnotationsContext，Sidebar 在截断时显示「显示前 60 条（共 N 条，未覆盖全部章节）」，非截断时保持原文案。硬约束：App.tsx:86-91 的 expectedMatchCount 与 documentStream.ts:344 的注入上限来源必须继续是“结果数组里本章命中数”，不得改用 totalMatched；不得改变 markdown 分支现有命中语义；不引入依赖、严格 TS。验收：新增 tests/services/search.test.ts 用例「200 章 EPUB 命中超过 60 时 truncated=true 且 totalMatched 正确」「每章命中超 20 条时按章截断且 chapterIndex/matchIndex 正确」「截断时 expectedMatchCount 仍等于本章结果数，注入的 data-search-index 与结果 matchIndex 一一对应」；npm test、npm run type-check、npm run lint 通过。
```

## 批次 B-06 `F-D05-01` 无初始位置时初始恢复标志永不置位，首次进度落库后把视图拉回旧百分比

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/hooks/useMarkdownScrollProgress.ts:153-167`
- **历史状态**：历史遗留未修复（M28 同源缺陷只修了 EPUB 侧；M27 建议的 initialScrollPosition 移出 props 未落地，App.tsx:117 仍在传）
- **可直接粘贴的修复提示词**：

```text
修复 src/hooks/useMarkdownScrollProgress.ts 的初始滚动恢复缺陷：当 initialScrollPosition 为空时立即把 isInitialScrollApplied.current 置 true（对齐 useEpubScrollProgress.restoreInitialScroll 的 !frozenLocation 分支），避免首次进度落库回写 currentLocation 后被当成初始位置再次恢复。用 ref 保存待执行的 100ms 定时器并在重调度前 clearTimeout，回调内重新检查 isInitialScrollApplied.current 与 containerRef.current；不要额外加卸载清定时器（useSafeTimeout 已覆盖）。保留 contentVersion 变化可重试恢复的现有语义（tests/hooks/useMarkdownScrollProgress.test.ts 依赖两次 100ms 调度）。新增 jsdom 用例：无初始位置的书首次 persistProgress 后 scrollTop 不被改写；有初始位置仍恢复到对应百分比。保持公共 API 与双 Viewer 架构不变，不引入依赖。验收：npm run type-check、npm run lint、npm test 通过。
```

## 批次 B-07 `F-D05-04` 选区只在端点判断保护块，跨代码块/Mermaid 的高亮保存成功却永不渲染

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/hooks/useMarkdownTextSelection.ts:53-58 / src/hooks/useEpubTextSelection.ts:54-59`
- **历史状态**：新增（历史 S3/M1/M2 只处理注入语料与占位，未处理选区跨越保护块）
- **可直接粘贴的修复提示词**：

```text
修复两个选区 hook（src/hooks/useMarkdownTextSelection.ts、src/hooks/useEpubTextSelection.ts）只在端点判断保护块的问题：选区跨过 <pre>、代码块 wrapper、Mermaid 容器（EPUB 另有行内 <code>/<svg>/<style>/<script>）时，保存的高亮文本包含注入语料已剔除的内容，永远无法渲染。在端点检查之后新增「选区与保护块相交」检查：用 document.createRange() 已有的 range 对 contentRef.current.querySelectorAll(注入侧保护集) 逐个 range.intersectsNode(el)，命中则不调用 onTextSelected；注入侧保护集从 src/utils/protectTokens.ts 导出（markdown: pre, svg, style, script, .code-block-wrapper, .lumi-mermaid-container；epub: pre, code, svg, style, script），与 replaceProtectedBlocks 保持单一来源。保留现有端点检查集合不变（markdown 仍排除行内 code 端点），避免行为回归。补 jsdom 用例：跨保护块选区不触发回调；跨普通内联标签仍触发；端点已在保护块内仍不触发。保持 API/架构不变，不引入依赖。验收：npm run type-check、npm run lint、npm test 通过。
```

## 批次 B-08 `F-D06-05` Markdown 目录标题未解码实体也未回填数学占位符：侧栏显示 Q&amp;A / %%KATEX_INLINE_…%%

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/services/markdownParser.ts:133-137`
- **历史状态**：新增（D11 F-D11-04 只指出 toc 零断言；历史 L7 只处理语料装饰）
- **可直接粘贴的修复提示词**：

```text
修复 src/services/markdownParser.ts 的目录标题：heading renderer（133-137）把 marked 行内 HTML 去标签后直接作为 flatHeadings.title，未解码实体也未回填数学占位符，导致 # Q&A 显示 Q&amp;A、# 公式 $x$ 显示 %%KATEX_INLINE_<rand>_0%%。请在 renderer 内对 plainTitle 做 decodeHtmlEntities（已从 htmlUtils 导入），并让 processMath 额外返回 mathTextMap（token→原始公式 equation.trim()），用 /%%KATEX_(?:BLOCK|INLINE)_[^%]+%%/g 替换后再 push；不要用 mathMap 的 KaTeX HTML 去标签当标题。正文 HTML 路径不变，公共 API 只增字段。新增含 &、<、行内代码、$...$、$$...$$ 的标题用例，断言 toc[0].title 可读且不含 &amp;/%%KATEX；npm run type-check / lint / test 通过。
```

## 批次 B-09 `F-D07-01` 存储读路径无失败语义：getSettings 吞错且被当成「没存过」，blocked 只 warn 使开库 promise 永不 settle

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/services/storage.ts:343-351`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
在 src/services/storage.ts 为设置读取补失败语义：新增 getSettingsResult(): Promise<{status:'ok'|'empty'|'error'; settings: ReaderSettings; error?: unknown}>，error 分支必须 console.warn 且不得把默认值当作「已读取」；getSettings() 保留为兼容包装。给 getDB() 增加一次性 10s 开库超时，超时 reject StorageUnavailableError。修改 src/contexts/UIContext.tsx：用显式加载状态（pending/ok/error）控制持久化 effect，不要用 settings 对象引用判断是否加载成功（DEFAULT_SETTINGS 是共享常量，引用相等会误判），error 时不把默认值写回 settings/current，并 toast「设置读取失败，本次修改可能不会保存」。ReaderContext.initBooks 与 useBookFileActions.handleSelectBook 捕获 StorageUnavailableError 后 toast。保持 StorageService 其余公共方法与 ADR-0002 不变，不加依赖，严格 TS。验收：tests/services/storage.test.ts 新增「db.get 抛错时 status==='error'」「openDB 超时 reject StorageUnavailableError」，UIContext 新增「读取失败后修改设置不落库」；npm run type-check / lint / test 通过。
```

## 批次 B-10 `F-D07-03` buildBookMetadata 的 existing.sourcePath || sourcePath 使路径永不刷新：旧路径被别的文件占用时会被认领

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/utils/bookMetadata.ts:35`
- **历史状态**：历史遗留未修复（docs/audit-findings.md 第 9 项只记录「新增 by-sourcePath 索引」这一修复，未覆盖索引值的刷新语义）
- **可直接粘贴的修复提示词**：

```text
修复 src/utils/bookMetadata.ts 的 buildBookMetadata：sourcePath 现写作 existing.sourcePath || sourcePath，导致文件被移动/重命名后记录永远保留旧路径，by-sourcePath 索引长期失效；旧路径被另一个文件占用时，那个文件会通过 getBookMetaByPath 认领本记录（进度与注解归属错位）。请改为「本次观察到的路径优先」sourcePath ?? existing.sourcePath 并加注释说明移动语义；同时在 src/hooks/useBookFileActions.ts:236-245 对「按路径命中的记录 id 与本次内容指纹 id 不一致」加显式注释/判定，说明这是「同路径内容被修改（复用条目）」与「路径被别的文件占用」的歧义点，不要把 ?? 当作完整修复。补 tests/utils/bookMetadata.test.ts 两条用例：「existing.sourcePath='a' + 输入 'b' → 'b'」「输入 undefined → 保留 'a'」（现有 tests/utils/bookMetadata.test.ts:41-47 的用例在两种写法下结果一致，不会回归）。保持 BookMetadata 公共类型与 ADR-0002 不变，不加依赖，严格 TS。验收：npm run type-check / lint / test 通过。
```

## 批次 B-11 `F-D08-01` 选区跨保护块/含渲染装饰时高亮可保存但永不渲染（静默孤儿高亮）

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/utils/documentStream.ts:209-213,229-263,265,313-331 (关联 src/hooks/useMarkdownTextSelection.ts:53-58, src/hooks/useEpubTextSelection.ts:54-59, src/utils/protectTokens.ts:123-131, src/utils/documentStream.ts:19-23)`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
在 src/hooks/useMarkdownTextSelection.ts 与 src/hooks/useEpubTextSelection.ts 中修复“跨保护块/含渲染装饰选区产生永不显示的高亮”：mouseup 里在计算 occurrenceIndex 之前，把 range.cloneContents() 挂到临时 div 取 innerHTML，调用 buildMatchCorpus(fragmentHtml, format)，与 selection.toString() 一起做 \s+ 归一后比较；不一致说明选区包含被语料剥离的 pre/code/公式/脚注 ↩ 回链/脚注标题，直接 showToast('所选范围包含代码/公式等受保护内容，暂不支持跨块高亮') 并 return，不调用 onTextSelected。一致时保持既有 occurrenceIndex 算法。不改 Viewer 架构、公共 API，不加依赖，严格 TS。验收：新增用例覆盖“跨 <pre> 选区不产生 TextSelection”“选区内含脚注 ↩ 回链被拒绝”“普通跨段落选区仍正常”，npm run type-check、npm run lint、npm test 通过。
```

## 批次 B-12 `F-D08-07` 重叠高亮只能保留一个：不同文本的包含式重叠（整句→句中词）被静默裁剪，新条目已落库但不渲染

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/utils/documentStream.ts:388-425,314-322,142-156 (关联 src/hooks/useHighlights.ts:102-121,198-252)`
- **历史状态**：新增（原报告 LOW 的机制被推翻：occurrenceIndex 不可能越界；真实问题是重叠位置无法表达 + 重建期裁剪，按更高频场景上调 MEDIUM）
- **可直接粘贴的修复提示词**：

```text
修复重叠高亮静默不渲染：在 src/hooks/useHighlights.ts 的 handleAddHighlight 落库前，用新条目 range.startOffset/endOffset 与该书现有高亮（同 targetId；EPUB 同 chapterHref）的 range 做区间重叠判断（两者 range 都存在时；容差 ±2 覆盖空白归一误差），重叠则 showToast('所选范围与已有高亮重叠，请先删除或错开范围') 并 return false，不落库；同时在 src/utils/documentStream.ts 的注入重建处对“被裁剪成空片段的高亮 mark”做一次聚合 console.warn（带 highlight id），让存量脏数据可观测。搜索 mark（priority 2）裁剪高亮的既有行为保持不变。不要改变 occurrenceIndex 语义与 buildMatchCorpus。新增用例：<p>Hello World</p> 先存 "Hello World" 再选 "World" 被拒绝；不同段落互不影响；EPUB 跨章同文本不误判。不改公共 API 与 ADR-0002，不加依赖，严格 TS，门禁通过。
```

## 批次 B-13 `F-D10-01` Tailwind 3.4 从未生成 *-current/<alpha>（327 处）：边框回落 #e5e7eb、半透明底色/次要文字失效；原修复方案漏掉 /2 /3 /4

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`tailwind.config.js:7-69；src/index.css:80-124；关联 src/components/markdown/FrontmatterPropertiesCard.tsx:32、src/components/epub/EpubChapterHeader.tsx:24、src/components/epub/EpubChapterPagination.tsx:29-35`
- **历史状态**：新增（历史 L5 只建议改用 border-current，未涉及 /alpha 生成）
- **可直接粘贴的修复提示词**：

```text
只改 tailwind.config.js 修复半透明 currentColor 工具类：Tailwind 3.4.19 不会为 current 生成 /NN 类（dist 产物中 current\/ 命中 0，导致边框回落 Preflight #e5e7eb、底色/次要文字失效）。在 theme.extend.colors 新增 current 颜色函数（opacityValue 未定义返回 currentColor，否则返回 color-mix(in srgb, currentColor calc(opacityValue * 100%), transparent)），并在 theme.extend.opacity 补 2/3/4 三个刻度（否则 bg-current/2、/3、/4 仍不生成）。验收：npm run build 后 grep dist CSS 必须命中 .bg-current\/2、.bg-current\/3、.bg-current\/4、.bg-current\/10、.border-current\/15、.text-current\/80、.divide-current\/10；五套主题边框随主题变色；type-check/lint/test 全绿。
```

## 批次 B-14 `F-D10-04` “双栏分页”没有固定列高：自动高度下 CSS 多列被均衡排布，阅读顺序断裂且无翻页控件

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/components/EpubViewer.tsx:131,141-166；src/components/settings/SettingsTypographyTab.tsx:439-468；src/components/epub/EpubChapterPagination.tsx:24-66`
- **历史状态**：新增（历史文档仅在 schema 出现 readingMode，无分页实现审计）
- **可直接粘贴的修复提示词**：

```text
背景：EpubViewer.tsx:131-166 的“双栏分页”只给 article 加 columns-2，article 与父容器都没有高度约束，CSS 多列按 column-fill:balance 均衡成两列，右列接续内容在滚动区顶部，阅读顺序断裂；EpubChapterPagination 只切章节，没有翻页控件。改法：为分页模式新增 .epub-content--paginated 类，定义固定列高 + column-fill:auto，分页时滚动容器改 overflow-x:auto/overflow-y:hidden + scroll-snap-type:x mandatory，并在章末补上一页/下一页按钮（按容器 clientWidth 翻页）；若产品暂不做分页，把设置文案改为“双栏（横向翻列）”并允许横向滚动。约束：保持 ADR-0002 双 Viewer、不改 ReaderSettings 类型、连续滚动模式行为不变、不引入依赖。验收：新增交互测试断言分页模式存在翻页按钮且点击后 scrollLeft 变化；1440×900 手动确认左列读完可横向翻到右列；type-check/lint/test 全绿。
```

## 批次 B-15 `F-D10-05` 划词工具栏的批注弹层只做向上避让、无视口底部夹取：屏幕底部划词时“保存高亮”在视口外且无法滚动自救

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/components/TextSelectionMenu.tsx:99-106,146-153,219-260；关联 :52-67`
- **历史状态**：新增（历史 audit-findings:209-212 修的是滚动/缩放误关与 onClose 稳定，与定位边界无关）
- **可直接粘贴的修复提示词**：

```text
背景：src/components/TextSelectionMenu.tsx:99-106 的定位只在 rect.top<60 时把工具栏翻到下方，其余一律上移 46px，没有底部夹取；批注弹层（:219-260）从工具栏下方展开，在屏幕底部划词时“保存高亮”落到视口外；根容器 fixed 不可滚动，滚动阅读区又会触发 :52-67 的 onClose，鼠标用户无法自救。改法：抽 computeMenuPosition(rect, viewportW, viewportH, menuW, menuH) 纯函数按“下方够就放下方，否则上方，再不行夹到 viewportH-menuH-8”计算 top；menuH 在弹层开合时用 ref 量一次；弹层加 max-height+overflow-y:auto；补 role=toolbar、打开时聚焦、Escape 关闭且不丢弃已输入内容。约束：不改 TextSelectionData 与回调签名，不引入依赖。验收：新增纯函数单测覆盖视口四角+底部越界+弹层展开 6 组；手动在窗口底部划词能保存批注；type-check/lint/test 全绿。
```

## 批次 B-16 `F-D10-06` 示例 EPUB 全部样式写在 head 的 <link rel=stylesheet>，而管线只取 body.innerHTML：示例书渲染为无排版纯段落、37 行 CSS 为死代码（根因属 epubParser 分区）

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/assets/sampleEpub.ts:21-58,64-67；关联 src/services/epubParser.ts:615-618（根因归属 epubParser/D08，不在本条修复范围）`
- **历史状态**：新增（示例数据从未有测试/审计；EPUB 外部样式表能力缺失建议在 epubParser/D08 分区补登）
- **可直接粘贴的修复提示词**：

```text
背景：src/assets/sampleEpub.ts 生成的示例 EPUB 把全部排版写在 OEBPS/style.css，章节通过 head 的 <link rel=stylesheet> 引用；但 src/services/epubParser.ts:615-618 只取 chapterDoc.body.innerHTML，head 的 link/style 全部丢弃，style.css 从未被读取，所以示例书的 .original 边框底色、.commentary 弱化、首行缩进永远不会生效，37 行 CSS 是死代码。改法（只在 sampleEpub.ts 内完成）：把这几类样式改成内联 style 属性（不要用 body 内 <style>，避免与 sanitize 侧禁止 <style> 的修复冲突），删除 zip.file('OEBPS/style.css', ...) 与五章 head 里的 <link>，章节文本与结构不变。约束：不改 epubParser、不改章节数/标题/顺序，不引入依赖。验收：新增用例用 createSampleEpubBlob() + parseEpub 断言 5 章、首章标题“第一篇 始计篇”、章节 HTML 含 border-left 内联样式且不再含 <link；type-check/lint/test 全绿。
```

## 批次 B-17 `F-LEAD-01` EPUB 外部样式表与 head 内联样式完全未应用：真实 EPUB 的排版/字体/版式全部丢失（示例书 37 行 CSS 是死代码）

- **严重度/分类**：MEDIUM / 正确性
- **位置**：`src/services/epubParser.ts:615-636（关联 src/assets/sampleEpub.ts:21-58,64-67；对照 src/components/EpubViewer.tsx:159-166）`
- **历史状态**：Lead 新增（D10 复核指出示例侧死代码，根因在 epubParser；D06/D08 只覆盖了 body 内联 <style> 的错误结论）
- **可直接粘贴的修复提示词**：

```text
为 LumiRead 的 EPUB 渲染补上样式表支持（当前 parseEpub 只取 body.innerHTML，head 的 <link rel=stylesheet> 与 <style> 全部丢弃，真实 EPUB 排版失效，示例书的 style.css 是死代码）。请在 src/services/epubParser.ts 中：1) 解析章节时收集 head 内 <style> 文本，并把 <link rel="stylesheet" href="..."> 按 zip 相对路径解析后读取 CSS 文本；2) 对收集到的 CSS 做安全净化：删除 @import、expression、javascript:、远程 http(s)/file url()，只保留 zip 内资源与安全声明；3) 用与 mermaidService.scopeCss 类似的思路把选择器作用域限定到当前章节容器（给章节容器加 data-epub-chapter 属性），避免跨章/跨应用样式泄漏；4) 远程与无法解析的样式表静默忽略，不得导致整书解析失败。约束：不改变 parseEpub 公共签名与返回结构（可在 EpubChapter 增加可选字段或直接拼接进 htmlContent），不引入依赖，保留现有 sanitizeEpubHtml 调用。验收：构造含 head <style> 与相对 <link> 的 EPUB，断言渲染 HTML 含 scoped 样式且无全局选择器；含 @import/远程 url() 的 CSS 必须被剥离；示例 EPUB 的 .original/.commentary 样式生效；npm run type-check / lint / test 全绿。
```

## 批次 B-18 `F-D03-01` 同一本书异步解析期间的新进度被点击时快照回退：EPUB 打开路径与同书 select 可稳定复现，Viewer 重挂载后 restore 再按旧位置写回

- **严重度/分类**：MEDIUM / 并发
- **位置**：`src/hooks/useBookFileActions.ts:258-300（另 369-403、468-496、535-566、577-647；src/hooks/useBookContentLoader.ts:142-163；src/hooks/useEpubScrollProgress.ts:168-175；src/hooks/useMarkdownScrollProgress.ts:158-164；src/App.tsx:103-104,116-117）`
- **历史状态**：历史遗留未修复（docs/audit-findings.md:260-263 的第四轮 #8 只修了 handleSelectBook 的保存副本；docs/audit-findings.md:446-449 的「全量串行化彻底避免整书快照写回覆盖进度」只保证顺序、不保证快照内容，对打开路径不成立）
- **可直接粘贴的修复提示词**：

```text
修复同一本书异步解析期间的进度回退：src/hooks/useBookFileActions.ts 的 openFilePayload（258-300）、handleFileLoaded（369-403）、handleOpenSampleMd（468-496）、handleOpenSampleEpub（535-566）都用点击时 getBookMeta 快照构造 metadata，loadEpubBlob 在 src/hooks/useBookContentLoader.ts:142-151 把它固化成 mergedMetadata，解析结束的 setCurrentBook/setOpenSequence（:160-161）会让 App（src/App.tsx:103-104/116-117）按旧 currentLocation/currentChapterIndex 重挂载 Viewer；而解析期间用户滚动产生的新进度已被写进 bookMeta，随后打开路径的整书 saveBook 用快照覆盖，重挂载后 useEpubScrollProgress.ts:168-175 / useMarkdownScrollProgress.ts:158-164 又按旧位置触发一次 persistProgress 再覆盖一次。请：① 把 currentBookRef/pendingProgressRef 注入 useBookContentLoader（或提供 resolveLatestProgress(bookId) 回调），在两个 loader 提交前，若 metadata.id === currentBookRef.current?.id 或 pendingProgressRef.current?.bookId === metadata.id，用其 readingProgress/currentLocation/currentChapterIndex 覆盖提交的 metadata（currentChapterIndex 仍需 clamp 到章节范围），保证重挂载位置是最新的；② 四条打开路径在 enqueueBookSave 前用 buildBookToSave(bookData, currentBookRef.current, pendingProgressRef.current, Date.now()) 生成保存副本（对齐 handleSelectBook:632-641），并把新依赖补进 useCallback；③ 同书 select 无需额外改动，loaders 的修复会一并覆盖。不改两个公开 handler 签名与 ADR-0002，不加依赖，严格 TS。验收：fake-indexeddb + 可控延迟 loader 用例「打开/重开当前书 → 解析中 persistProgress(新值) → 解析完成 → 断言 bookMeta、books、currentBook.currentLocation/currentChapterIndex 与 Viewer 初始位置均为新值」，另补一条「同书 select 解析中滚动不回退」；npm run type-check、npm run lint、npm test 通过。
```

## 批次 B-19 `F-D05-02` 主题切换/关闭 Mermaid 期间的在途渲染无陈旧校验，旧主题 SVG 覆盖新状态并持久停留

- **严重度/分类**：MEDIUM / 并发
- **位置**：`src/hooks/useMermaidHydration.ts:100-103,136-142`
- **历史状态**：新增（与迟到结算守卫 M12 同源但路径不同：M12 只保护 onLateSettled，未保护正常 .then/.catch 与主题切换跳过策略）
- **可直接粘贴的修复提示词**：

```text
修复 src/hooks/useMermaidHydration.ts 水合竞态：主题切换时对所有 data-mermaid-rendered=loading 容器直接 continue，而旧渲染 .then/.catch 无状态校验就写回，导致切换主题后图表停留旧主题、关闭 Mermaid 后旧渲染又把 SVG 写回。改法：仅「loading 且 data-mermaid-theme 等于当前主题」时跳过，主题不符则更新 theme 属性并重新入队（全局串行队列保证顺序）；在 .then/.catch 注入前统一校验 isConnected、状态仍为 loading、theme 等于本次 themeAtRender，否则丢弃；.catch 与迟到 onLateSettled 共用同一套守卫与同一 themeAtRender。补两条 jsdom 用例：渲染中切换主题后最终 SVG 为新主题；渲染中禁用后不出现 SVG。不引入新依赖，保持公共 API。验收：npm run type-check、npm run lint、npm test 通过。
```

## 批次 B-20 `F-D01-06` 重型可选依赖全部进入首屏静态图：初始 JS 3.09MB（入口+6 个 modulepreload），manualChunks 只拆文件不改变加载时机，体积告警阈值被抬高

- **严重度/分类**：MEDIUM / 性能
- **位置**：`vite.config.ts:110-124（关联 src/App.tsx:10-11、dist/index.html:19-25、GATE-RESULTS.md:33-40）`
- **历史状态**：与历史 L14（缺 bundle 体积门槛）及 lead 观测 #7 相关；「首屏未懒加载」的实测证据为本轮新增
- **可直接粘贴的修复提示词**：

```text
降低首屏 JS：src/App.tsx 静态导入两个 Viewer，静态链引入 mermaid（721kB）、katex（261kB）、markdown 依赖（1,048kB），dist/index.html 因此 modulepreload 全部 chunk，冷启动解析约 3.09MB JS。请先做 mermaidService 的使用点 await import('../services/mermaidService')（API 已异步，收益最大），再评估 katex（首次遇公式时动态 import；若解析管线必须同步则改为解析前预加载），或退一步用 React.lazy+Suspense 懒加载两个 Viewer；把 chunkSizeWarningLimit 降到 700，并在 CI 加脚本断言最大 chunk ≤700kB。约束：遵守 ADR-0002 不合并 Viewer，不改阅读行为，不顺手重构。验收：dist/index.html 不再 preload diagram/math，最大 chunk ≤700kB，type-check/lint/test/build 全绿。
```

## 批次 B-21 `F-D02-01` 进度落库无条件重建 currentBook/books，26 字段单值无隔离 → 每次落库全树重渲染（M27 未修复；但“拆 Book/Actions Context”不足以修复，需先稳定 persistProgress/selectTocItem 并让 Viewer 脱离高频对象订阅）

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/contexts/ReaderContext.tsx:119-150,236-274,331-388`
- **历史状态**：历史遗留未修复（M27，docs/code-review-2026-09-01.md:500-523；该文 :52 明确性能/架构拆分保留原状态）
- **可直接粘贴的修复提示词**：

```text
背景：LumiRead 状态层。src/contexts/ReaderContext.tsx 的 writePendingProgress（119-150 行）每次进度落库成功都无条件浅拷贝 currentBook（id 匹配时）且 prev.map 恒返新数组，使 26 字段的 contextValue（331-388 行）每 ≤1.5s 重建。两个 Viewer 自己就是 useReader() 消费者（MarkdownViewer.tsx:36-46、EpubViewer.tsx:39-48），React.memo 无效；且 persistProgress（ReaderContext.tsx:236-274，依赖 currentBook）与 selectTocItem（useTocNavigation.ts:93-130，依赖 currentBook）也不稳定。改法分两步：① 小步：now = Date.now() 移出 updater；仅当 readingProgress/currentLocation/currentChapterIndex 都未变化时跳过 setCurrentBook/setBooks（比较时不看 lastReadAt）。② 结构性：把 persistProgress 改为读 currentBookRef.current、selectTocItem 改为只依赖派生 primitive（currentBook?.format）或 ref，使动作身份恒定；再新增 ReaderBookContext（books/currentBook/parseResult/toc/activeTocId/currentChapterIndex/pendingAnchor/isLoading/openSequence）与 ReaderActionsContext（动作+setter+hiddenFileInputRef），useReader 保留兼容门面并逐个迁移。注意：Viewer 消费 books/currentBook，拆 Context 后仍会重渲染，必须同时让 Viewer 不再订阅含高频进度字段的对象（打开时 ref 冻结 currentBook、WikiLink 点击时经 ref 取 books），或把进度显示拆到独立状态。③ 两个 Viewer 的 initialScrollPosition/initialLocation 改为挂载时读一次（useMarkdownScrollProgress.ts:154-167、useEpubScrollProgress.ts:51/153-180 已有 isInitialScrollApplied 语义）。约束：不改公共行为与 ADR-0002，不引入新依赖，严格 TS。验收：type-check/lint/test 通过；新增用例『相同进度/位置/章节重复写入不产生新的 currentBook/books 引用』『persistProgress 在 currentBook 对象变化后引用不变』；现有 tests/contexts/ReaderContext.test.ts 的节流/unmount 用例保持绿。
```

## 批次 B-22 `F-D02-03` toggleTts 在主线程同步构建/切分整书纯文本（EPUB 逐章 getEpubPlainText 无缓存 + MD/TXT 整本 plainText 再切句），点击到出声之间阻塞

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/contexts/TTSContext.tsx:97-116（关联 src/utils/htmlUtils.ts:226-270、src/services/tts.ts:380-398）`
- **历史状态**：新增（本轮独立验证 Lead 观测 A5；历史 docs/audit-findings.md:9 只记录 TTS 依赖收敛，未涉及文本构建成本）
- **可直接粘贴的修复提示词**：

```text
背景：src/contexts/TTSContext.tsx:97-116 的 toggleTts 在点击同步路径上为 EPUB 做 chapters.slice(currentChapterIndex).map(getEpubPlainText).join（htmlUtils.ts:268 无缓存），Markdown/TXT 分支则把整本 plainText 交给 ttsService.startReading，后者又同步 splitTextIntoSentences（services/tts.ts:386）。大书会造成秒级主线程阻塞与数十 MB 字符串峰值，每次点击重算。改法：① 新增纯函数 buildRemainingBookText(chapters, fromIndex, budgetChars = 2_000_000)，内部按 chapter.id 缓存纯文本并累计预算，超预算停止追加（不承诺跨章续接）；② toggleTts 先置 isPreparingText 状态（供 TtsPlayer 显示“准备中”），await 一个宏任务让出首帧后再构建并调用 startReading；③ MD/TXT 分支同样按 budgetChars 截断并提示，不要把 50MB 文本整本切句；④ 不改 startReading(fullText, startIndex?) 签名；若要做自动续章，另立任务给 ttsService 增加显式 API。约束：不引入新依赖，不动 ADR-0002，严格 TS，不顺手重构无关代码。验收：type-check/lint/test 通过；新增用例『预算内按章抽取且缓存命中不重复解析同章 HTML』『超预算停止点可预期（不重不漏）』。
```

## 批次 B-23 `F-D03-02` handleSelectBook 每次点书架都整书重写：50MB 文本真实克隆/写盘，EPUB Blob 虽按引用存储但整记录重写与全局写队列占用仍成立

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/hooks/useBookFileActions.ts:632-644（关联 613-619；src/hooks/useBookContentLoader.ts:142-151；src/services/storage.ts:115-131；src/utils/writeQueue.ts:9-10,26-63,78-89；src/contexts/ReaderContext.tsx:60-61）`
- **历史状态**：新增（D07 §3.1 性能观察 1 已记录同一事实；本条给出根因定位与最小修复，与 V07 的 F-D07-02 语义修正互补）
- **可直接粘贴的修复提示词**：

```text
修复 handleSelectBook 的整书重写：src/hooks/useBookFileActions.ts:641 每次点书架都 saveBook(bookToSave)，把完整 BookData 写回（文本的 50MB rawContent 会真实结构化克隆并写盘；EPUB 的 epubBlob 在 Chromium IDB 虽按引用存储，但仍会重写整条 books 记录并占住全局 serializedWriteQueue）。请在 StorageService 增加 saveBookMeta(book: BookData)（复用私有 toBookMetadata，只 bookMeta.put、不碰 books），handleSelectBook 的保存改为 saveBookMeta(bookToSave)；打开/示例路径仍用 saveBook。保留 enqueueBookSave 的串行语义与墓碑顺序；books 内的 totalChapters/lastReadAt 将滞后，读取侧已以 bookMeta 为准，不影响显示。不改 saveBook 语义与公开类型、不加依赖、严格 TS。验收：storage 新增用例「saveBookMeta 只写 bookMeta、不改 books 记录」；handleSelectBook 集成用例断言 books.rawContent/epubBlob 不变、bookMeta.lastReadAt 与合并后的进度已更新；npm run type-check、npm run lint、npm test 通过。
```

## 批次 B-24 `F-D05-03` ResizeObserver 无防抖，内容尺寸变化反复 O(H) 重建标题位置缓存（历史 M13 未修复）

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/hooks/useMarkdownScrollProgress.ts:145-151`
- **历史状态**：历史遗留未修复（docs/code-review-2026-09-01.md M13；第五轮修复表第二批第 18 项仍为待办）
- **可直接粘贴的修复提示词**：

```text
修复 src/hooks/useMarkdownScrollProgress.ts:145-151 的 ResizeObserver 无防抖问题（历史 M13）：Mermaid 水合、图片/字体加载、折叠与侧栏切换都会触发 rebuildHeadingCache，每次对全部 .reader-heading 调 querySelectorAll 与布局属性读取。改为 120ms 防抖 + 记录上次 contentRect 宽高（相同则跳过），cleanup 中 disconnect 并清定时器；保留 contentVersion 主动重建路径。补一条 mock ResizeObserver 连续触发的用例，断言一次突发只重建一次、尺寸不变不重建。保持接口与 ScrollSpy 行为不变，不引入依赖。验收：npm run type-check、npm run lint、npm test 通过。
```

## 批次 B-25 `F-D05-05` occurrenceIndex 计算克隆整个选区前缀 DOM 并序列化，大文档每次划词成本过高

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/hooks/useMarkdownTextSelection.ts:81-96 / src/hooks/useEpubTextSelection.ts:72-87`
- **历史状态**：新增（历史性能条目只覆盖解析/注入/搜索，未覆盖划词路径）
- **可直接粘贴的修复提示词**：

```text
优化两个选区 hook 的 occurrenceIndex 计算成本：当前每次 mouseup 都用 Range.cloneContents() 克隆选区前的全部 DOM，再 innerHTML 序列化并 buildMatchCorpus，大文档选区靠后时产生数十 MB 临时对象与主线程阻塞。在 utils/documentStream.ts 新增 buildCorpusFromRange(range, format)：TreeWalker 顺序遍历文本节点、跳过保护块子树、在块级边界插入 '\n'，语义与 buildMatchCorpus 对齐，并同时返回前缀长度以便一次遍历完成 occurrence 判定；两个 hook 改为复用它。补单测：同一 DOM 前缀的输出与 buildMatchCorpus(prefixHtml) 完全一致（含块边界/保护块/实体）。保持回调数据结构不变，不引入依赖。验收：npm run type-check、npm run lint、npm test 通过。
```

## 批次 B-26 `F-D06-03` EPUB 首开对全书被引用图片/use/style url() 串行 await 解码，按需仅跳过完全未引用条目（历史 M9 未修复）

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/services/epubParser.ts:483-650`
- **历史状态**：历史遗留未修复（M9；docs/code-review-2026-09-01.md:354-357 的建议未落地；docs/audit-findings.md:294-297,371-373 只移除了未引用 manifest 图片的全量预加载）
- **可直接粘贴的修复提示词**：

```text
优化 src/services/epubParser.ts 的 EPUB 首开性能：spine 循环内对 img/image（514-550）、use（552-580）、style url()（585-613）逐条 await ensureImageBlobUrl，且打开时全书被引用图片都会解码，插图密集 EPUB 首开串行解压、全书图片 Blob 常驻。请改为章节内先收集去重引用（imageMap + Set），再以并发上限 4-8 分批 Promise.all 解码，完成后同步重写 DOM；保持 imageMap 缓存、预算登记（每个唯一条目只登记一次、失败不重复计数）、失败清空与 blobUrls 登记语义不变。补多图章节去重/失败降级用例，并用 100 章×20 图规模记录一次实测耗时/blob 数（不要写死断言）。npm run type-check / lint / test 通过。
```

## 批次 B-27 `F-D06-04` highlights.ts/wikilinks.ts 代码块回填仍是逐块全文档 replace，O(m×n)（历史 S1 同根残留）

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/services/markdown/highlights.ts:21-23`
- **历史状态**：历史遗留未修复（S1 根因残留；docs/code-review-2026-09-01.md:97-136 只修了 documentStream/markdownParser/math.ts）
- **可直接粘贴的修复提示词**：

```text
修复 src/services/markdown/highlights.ts:21-23 与 wikilinks.ts:49-51 的代码块回填：当前每个受保护代码块执行一次全文档 replace，m 块 × n 字符为 O(m×n)，2000 块 + 5MB 正文会产生数十 GB 级扫描并冻结主线程。改为与 footnotes.ts/math.ts 一致的单次正则回填：temp.replace(new RegExp('%%LUMI_HL_CODE_' + randPrefix + '_(\\d+)%%', 'g'), (token, i) => codeBlocks[Number(i)] ?? token)，wikilinks 同理，用回调避免替换模式解释；保持 token 随机前缀与输出逐字不变，不引入依赖，严格 TS。与围栏识别公共模块（F-D06-08）一并抽取，避免复制旧 forEach。补大量代码块含 ==/[[/$/[^1] 的输出一致性用例；npm run type-check / lint / test 通过。
```

## 批次 B-28 `F-D08-02` 高亮文本长度无上限：Aho-Corasick trie 按字符分配 Map 节点，大选区可致内存爆炸且持久化后整本书每次注入都重建

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/utils/textMatches.ts:26-47,67-68 (关联 src/utils/documentStream.ts:265,314-318, src/hooks/useHighlights.ts:96-98, src/schemas/reader.ts:42-62)`
- **历史状态**：新增（关联历史 S3 的 Aho-Corasick 改造：解决了 O(h×n)，但未给模式长度/总量预算）
- **可直接粘贴的修复提示词**：

```text
修复超长高亮的内存悬崖：① src/hooks/useMarkdownTextSelection.ts / useEpubTextSelection.ts 在 selectedText 生成后立即检查长度（>10000 直接 toast 并 return，避免再做 cloneContents/buildMatchCorpus）；② src/hooks/useHighlights.ts 的 handleAddHighlight 在 trim 后同样以 10000 为上限拒绝并 toast；③ src/utils/documentStream.ts 的 injectHighlightsSafely 过滤 h.text.length > 10000 的存量高亮并聚合 console.warn，src/utils/textMatches.ts 的 forEachTextMatch 对归一后超预算的模式跳过并 warn，保持 lengths[pattern] 索引与 occurrence 语义不变；④ src/schemas/reader.ts 只给 highlightSchema.text 加 .max(10000)（note 不加）。不要引入第二条 indexOf 匹配路径。不改公共 API 与 ADR-0002，不加依赖，严格 TS。验收：新增“10 万字符高亮被拒绝且不建 trie”“200 条常规高亮仍全部命中”“超长模式跳过时其余模式结果不变”用例，门禁通过。
```

## 批次 B-29 `F-D09-01` Sidebar TOC 活跃态在 render 体内逐节点递归子树：O(n·depth)，EPUB 下每次访问都做两次 href 归一化

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/components/Sidebar.tsx:152-168、184-185、267-269；src/contexts/ReaderContext.tsx:119-150、331-388；src/services/epubParser.ts:80-112`
- **历史状态**：历史遗留未修复（2026-09-01 M3）；本轮修正归一化次数与修复代码的 Map 键
- **可直接粘贴的修复提示词**：

```text
在 src/components/Sidebar.tsx 修复 TOC 活跃态判定：把 checkIsDirectActive/isItemOrChildActive（152-168）与 184-185 的逐节点调用改为一轮后序遍历，产出 Map<string,{direct,descendant}>（以 item.id 为键，不要以对象为键，因为 129-133 会 {...item} 克隆，过滤态对象键会全部失配）；renderTocList 只做 O(1) 查表；activeTocId 为 null 时短路返回空 Map；hasActiveDescendant 只给 level===1 使用。useMemo 依赖 [toc, tocFilter, activeTocId]。保持点击/折叠/筛选/样式不变，不引入依赖，严格 TS。验收：新增 tests/components/Sidebar.test.ts（登记到 tests/index.test.ts 的 registeredTestFiles）覆盖『过滤态仍只亮当前项』『同章多锚点只亮章节级条目』『祖先链标记』『activeTocId=null 不遍历』，跑 type-check/lint/test。
```

## 批次 B-30 `F-D10-02` 两个 Viewer 的 React.memo 结构性失效：Context 订阅绕过 memo，进度落库每 ≤1.5s 触发重渲染并重绑内容区/滚动监听

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/components/MarkdownViewer.tsx:36-46,132-147,199；src/components/EpubViewer.tsx:39-48,180；src/contexts/ReaderContext.tsx:106-163,236-274,331-388；src/hooks/useMarkdownContentEvents.ts:258-272；src/hooks/useMarkdownScrollProgress.ts:81-126；src/App.tsx:104,117`
- **历史状态**：历史遗留未修复（M27，code-review-2026-09-01.md:500-523）+ 新结论（context 订阅使删 prop 不足以恢复 memo；同类判断见 :628 L6）
- **可直接粘贴的修复提示词**：

```text
背景：MarkdownViewer.tsx 与 EpubViewer.tsx 用 React.memo 包裹，但内部直接 useReader() 消费整个 ReaderContext，而 ReaderContext.tsx:106-163 每次进度落库无条件重建 currentBook/books，memo 永远命中不了；useMarkdownContentEvents.ts:258-272 以 books/currentBook 为依赖、useMarkdownScrollProgress.ts:81-126 以 persistProgress 为依赖，导致每 1.5 秒重绑 click/change 与 scroll 监听。改法：①两个 hook 内用 ref 保存 books/currentBook/persistProgress 最新值，effect 依赖改为稳定 ref，监听器只绑一次；②ReaderContext.writePendingProgress 增加值相等判断（进度/位置/章节未变返回 prev，books 无变化返回原数组）；③保持 ADR-0002 双 Viewer 与 props/context 双轨 API，不改公共类型，不引入依赖。验收：新增用例断言同值进度写两次 currentBook 引用不变、内容区 click 监听只注册一次；type-check/lint/test 全绿。
```

## 批次 B-31 `F-D10-03` 衬线字体链路：83.17MB 未子集化 OTF（占 dist 90.7%）+ font-display:swap + 仅 400 字重却要求 700 导致合成粗体

- **严重度/分类**：MEDIUM / 性能
- **位置**：`src/index.css:7-27,195-199,232-239；tailwind.config.js:79；src/main.tsx:16-18；src/hooks/useMarkdownScrollProgress.ts:154-167；src/hooks/useEpubScrollProgress.ts:168-180`
- **历史状态**：新增（GATE-RESULTS:42 记录体积但未归因；历史两报告无字体条目；lead-observations A7 只谈 JS chunk）
- **可直接粘贴的修复提示词**：

```text
背景：src/index.css:7-27 内联三份寒蝉锦书宋 OTF（Regular 27.00MB、Italic 24.61MB、Soft 31.56MB，合计 83.17MB，占 dist 91.73MB 的 90.7%），都只有 400 字重，而 index.css:195-199 让衬线 h1/h2 用 Soft 家族 + font-weight:700，只能合成粗体；font-display:swap 还会重排，与两个 Viewer 挂载后 100/120ms 的初始位置恢复冲突。改法：①三份 OTF 转 WOFF2 并按常用汉字 unicode-range 子集化（先确认字体授权），或改系统 CJK 衬线栈并删除内置字体；②font-display 改 optional 或补 size-adjust/ascent-override；③serif 标题字重降到 400–600 或补 700 face；④删除 src/main.tsx:16-18 的 @fontsource/playfair-display 导入；⑤初始位置恢复前 await document.fonts.ready。约束：不改 ReaderSettings 类型与设置面板可见名称，不引入依赖。验收：build 后 dist 字体总量显著下降；衬线大标题不再是合成粗体；type-check/lint/test 全绿。
```

## 批次 B-32 `F-D02-02` 错误边界布局缺口：常驻 UI 组件与浮层无局部边界，任一渲染异常卸载整个阅读会话（M29 未修复；但非“白屏且无自救入口”）

- **严重度/分类**：MEDIUM / 可维护性
- **位置**：`src/App.tsx:132-150,169-176（关联 src/main.tsx:33-38、src/components/ErrorBoundary.tsx:37-68）`
- **历史状态**：历史遗留未修复（M29，docs/code-review-2026-09-01.md:541-545，未被 :11-46 修复表覆盖）
- **可直接粘贴的修复提示词**：

```text
背景：src/App.tsx 只给 {viewer}（140-142）、SettingsModal（169-173）、HelpModal（174-176）包了 ErrorBoundary；Header（134）、Sidebar（137）、BottomBar（150）、TextSelectionMenu/TtsPlayer/ToastHost（144-146）直连 main.tsx:35 的根边界，任一渲染异常会卸载整个阅读会话（进度由 Provider 卸载 flush 落库，但当前书上下文丢失）。改法：在 App.tsx 内新增紧凑 fallback（如 const inlineFallback = (label: string) => <div role="status" className="p-2 text-[11px] text-current/50">{label}异常</div>，不新建文件），为上述 6 处各包 ErrorBoundary；fallback 里提供“回到书架”按钮以逃生（调用 setCurrentBook 等既有 setter）。resetKey 用能表达重试时机的原始值：Sidebar/TextSelectionMenu → `${currentBook?.id ?? 'none'}-${openSequence}`，BottomBar → `${currentBook?.id}-${currentChapterIndex}`，TtsPlayer → ttsState.isPlaying，ToastHost → toasts.length（不要传每次新构造的对象/数组）。不要把 viewer 的边界扩展到整个 main。约束：不改 ErrorBoundary 组件本身，不动 ADR-0002，无新依赖，严格 TS。验收：type-check/lint/test 通过；用渲染测试分别向 Header/Sidebar/BottomBar/TtsPlayer/ToastHost 注入抛错子组件，断言主阅读区仍可交互且不卸载 ReaderProvider；记录手测步骤。
```

## 批次 B-33 `F-D04-02` useHotkeys 与 Sidebar 各挂一个 window keydown 并在首行做全文档 [data-modal] 查询，Ctrl+F 重复处理且有一处被丢弃的 focus 定时器（M32 未修）

- **严重度/分类**：MEDIUM / 可维护性
- **位置**：`src/hooks/useHotkeys.ts:23-29,32-37,137-138`
- **历史状态**：历史遗留未修复（REGRESSION 风险面扩大）
- **可直接粘贴的修复提示词**：

```text
src/hooks/useHotkeys.ts:23-29 与 src/components/Sidebar.tsx:64-83 各挂了一个 window keydown 监听，且都首行执行 document.querySelector('[data-modal]')（无标签名，未命中即遍历整棵文档树）；Ctrl+F 因此被处理两次，且 Sidebar.tsx:78 丢弃了 focusSearchInput() 返回的 cleanup（连按会叠加 50ms 定时器）。请删除 Sidebar.tsx:64-83 的重复监听，并在删除前保证“Ctrl+F 重新聚焦搜索框”能力不丢：在 src/contexts/UIContext.tsx 增加 searchFocusRequest: number 与 requestSearchFocus()（useState 计数 + useCallback(n => n + 1)），useHotkeys 的 Ctrl+F 分支改为 setIsSidebarOpen(true); setSidebarTab('search'); requestSearchFocus();，Sidebar 增加监听 searchFocusRequest 的 useEffect 调用 focusSearchInput()（保留现有 58-62 的 tab 切换聚焦）。同时把“是否有模态打开”从 DOM 查询改为状态：在 UIContext 增加 registerModal(id): () => void 与派生值 isAnyModalOpen，SettingsModal/HelpModal/MermaidModal 挂载时注册、卸载时注销（Mermaid 模态状态在 useMermaidModal 内，不要上提），useHotkeys 用 isAnyModalOpen && e.key !== 'Escape' 替换 DOM 查询。约束：不改快捷键语义（模态打开时 Escape 仍放行）、不改三个模态的公共 props、不引入依赖。验收：tests/hooks/useHotkeys.test.ts 增补「模态注册期间非 Escape 键被隔离、注销后恢复」「Ctrl+F 只触发一次聚焦请求」；npm run type-check、npm run lint、npm test 全绿。
```

## 批次 B-34 `F-D09-02` Sidebar 单组件 622 行承担 5 个 Tab，递归渲染函数定义在 render 体内，状态与数据源重复

- **严重度/分类**：MEDIUM / 可维护性
- **位置**：`src/components/Sidebar.tsx:11-622（41-45 本地状态、86-103 双份搜索状态、171-275 render 体内递归、299-319 Tab）`
- **历史状态**：历史遗留未修复（2026-09-01 M18）
- **可直接粘贴的修复提示词**：

```text
采纳审查员提示词。补充：拆分后 filterTocTree、活跃态 Map、日期格式化必须是纯函数并各自单测；TocTree 用 React.memo 时 activeFlags（Map）走 props 传入，不要把 Context 消费留在树内部；新增测试文件登记到 tests/index.test.ts。
```

## 批次 B-35 `F-D09-03` Sidebar 五组列表与 DropZone 最近阅读是 div+onClick，键盘/AT 无法完成导航；修复应为『主体按钮 + 动作按钮兄弟』而非嵌套 button

- **严重度/分类**：MEDIUM / 无障碍
- **位置**：`src/components/Sidebar.tsx:197-199、360-372、457-461、523-527、583-587（行内动作按钮 218-229、392-407、547-556、597-606）；src/components/DropZone.tsx:151-159`
- **历史状态**：历史遗留未修复（2026-09-01 M23）；DropZone 最近阅读为 M23 未覆盖的补充；本轮修正『行改 button』的嵌套结构错误
- **可直接粘贴的修复提示词**：

```text
让 src/components/Sidebar.tsx 的 5 组列表行与 src/components/DropZone.tsx:151 的最近阅读行键盘可达，但不要嵌套 button：每行外层保持 div，行主体改成 <button type="button" className="flex-1 text-left …"> 触发 selectTocItem/handleSelectBook/handleSelectSearchResult/handleSelectHighlight/handleSelectBookmark，折叠（218-229）与删除（392-407/547-556/597-606）按钮作为兄弟节点保留，不再依赖 e.stopPropagation 防误触；时间紧可先给行 role="button" tabIndex={0}+Enter/Space 作过渡并在 PR 注明后续结构。同时补图标按钮 aria-label、折叠按钮 aria-expanded、hover-only 按钮 focus-visible:opacity-100。不改导航语义与数据来源，不引入依赖，严格 TS。验收：jsdom 用例断言 Tab 可达、Enter/Space 触发、删除按钮不触发行选中、DOM 无 button 嵌套 button，跑 type-check/lint/test。
```

## 批次 B-36 `F-D09-04` 三个模态都没有 role=dialog/aria-modal/焦点陷阱/焦点归还

- **严重度/分类**：MEDIUM / 无障碍
- **位置**：`src/components/SettingsModal.tsx:69-78（面板 75-78、标题 86）、src/components/HelpModal.tsx:12-17、src/components/MermaidModal.tsx:136-144（面板 141-144、标题 149）`
- **历史状态**：历史遗留未修复（2026-09-01 M21）
- **可直接粘贴的修复提示词**：

```text
为 SettingsModal.tsx、MermaidModal.tsx 补齐对话框语义与焦点管理，不引入依赖：把 role="dialog" aria-modal="true" aria-labelledby={titleId} 加在内层面板（Settings 75 行 div / Mermaid 141 行 div），给现有标题补 id（Mermaid 的标题 span 改成 h2）；打开时保存 document.activeElement 并把焦点移到面板（tabIndex={-1}）或首个可聚焦元素，关闭/卸载时归还；实现 Tab/Shift+Tab 面板内首尾循环。保留现有 Escape（Settings 走 useHotkeys，Mermaid 走自身 keydown）、data-modal、overlay 点击关闭与 DOM 结构；HelpModal 未接入口前不改。验收：新增 tests/components/modals.a11y.test.ts 断言 role/aria-modal/labelledby、初始焦点、Tab 循环、关闭后焦点归还，跑 type-check/lint/test。
```

## 批次 B-37 `F-D09-05` ToastHost 没有 aria-live/role，且无消息时整个容器卸载（live region 未常驻）

- **严重度/分类**：MEDIUM / 无障碍
- **位置**：`src/components/ToastHost.tsx:15-21（关联 src/hooks/useToast.ts:44-52、src/utils/toastBus.ts:14-22）`
- **历史状态**：历史遗留未修复（2026-09-01 M22）
- **可直接粘贴的修复提示词**：

```text
采纳审查员提示词。补充：常驻空容器不要 display:none/aria-hidden；若区分错误，showToast(msg,type?) 的 type 作为可选第二参数并在同一父节点下放两个常驻 region（status 与 alert），不要在同一节点切 role。不改展示时长/位置/样式，不引入依赖，严格 TS。验收：tests/components/ToastHost.test.ts 断言首帧即存在 live region、发布后文本出现、卸载后订阅移除，跑 type-check/lint/test。
```

## 批次 B-38 `F-D09-06` 设置面板 7 份 Slider + range/select/switch/tab/主题卡缺可访问名称与状态语义，且 SettingsModal 的 4 Tab 同样是重复 JSX

- **严重度/分类**：MEDIUM / 无障碍
- **位置**：`src/components/settings/SettingsTypographyTab.tsx:208-403、SettingsSpeechTab.tsx:90-183/42-46、SettingsAppearanceTab.tsx:25-56/74-85、src/components/Sidebar.tsx:299-319、src/components/SettingsModal.tsx:110-158`
- **历史状态**：历史遗留未修复（2026-09-01 M25 + M31 同根合并）；本轮扩大到 SettingsModal 4 Tab 与主题/字体/预设/倍速选中态
- **可直接粘贴的修复提示词**：

```text
消除设置面板 7 份 Slider 模板并补齐控件语义：新建 src/components/settings/SettingSlider.tsx（label/value/min/max/step/unit/onChange/formatValue），内部 useId() + <label htmlFor> + aria-valuetext（如 "18px"），± 按钮加 aria-label（如 "减小字号"）；替换 SettingsTypographyTab.tsx:208-403 的 5 处与 SettingsSpeechTab.tsx:90-183 的 2 处。语音 select 补 label/htmlFor。Mermaid 开关改 role="switch" aria-checked={settings.enableMermaid} + aria-labelledby 指向标题。主题卡/字体卡/预设/倍速 pill 补 aria-pressed。Sidebar 与 SettingsModal 的 Tab 二选一：完整 tablist/tab/tabpanel + roving tabindex + 左右方向键，或保持原生 button 只加 aria-pressed/aria-current（不要半套）。不改设置字段与写入路径，不引入依赖，严格 TS。验收：新增 Slider/开关/Tab/主题卡的名称、状态与 onChange 载荷测试，跑 type-check/lint/test。
```

## 批次 B-39 `F-D11-01` 「封面提取」用例是自证式：断言写在测试内复刻的循环上，且规则与生产实现相反

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/services/epubParser.test.ts:391-416`
- **历史状态**：新增（历史 audit-findings.md 仅记录 M6 修复与用例名，未审查该用例是否触达生产代码）
- **可直接粘贴的修复提示词**：

```text
tests/services/epubParser.test.ts:391-416 的『36. [M6] EPUB 封面提取防 XHTML 误认与 cover-image 优先级』在测试内部重写了一遍封面选择循环（L397-415），从不调用 parseEpub，且 !coverId 条件与 src/services/epubParser.ts:296-299（后出现的 cover-image 覆盖前者）相反。请先在同文件 test('26. …')（:163-322）补断言：result.metadata.coverUrl === result.coverBlobUrl 且以 'blob:' 开头（该夹具已有 cover-image + 真实 PNG，见 :208、:218-227）；再重写 test 36 为真实行为测试：用 JSZip 构造含两个 properties="cover-image" 图片项、cover.xhtml 页面项、以及仅 <meta name="cover" content="..."/> 的 EPUB2 变体，断言 result.metadata.coverUrl 指向预期图片、封面 XHTML 不被当图片解码、无封面时 coverUrl 为 undefined。约束：不改公共 API、不加依赖、不顺手重构 parseEpub；若规范要求 first-wins 则同提交修 epubParser.ts:297。验收：新用例能捕获 first/last-wins 与 XHTML 误认两类回归，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 B-40 `F-D11-02` 解压炸弹用例只验证「声明大小」，实际解压字节零断言——绿灯不能证明防护有效

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/services/epubParser.test.ts:1249-1351`
- **历史状态**：与历史 S4 相关（audit-findings.md:373 记录 S4 修复与用例，但测试只覆盖声明值；历史遗留未升级）
- **可直接粘贴的修复提示词**：

```text
tests/services/epubParser.test.ts:1249-1351 的 [S4] 用例只用 JSZip 现场打包（中央目录大小诚实）验证了「声明大小」预算，而 src/services/epubParser.ts:151-156 只累计 _data.uncompressedSize（0/缺失记为 0），:188-190 解压后字节从不复核，:347-351 图片侧同样只记声明值。因此这三条用例无法区分「只有声明值校验」与「声明值+实际字节双重校验」；将来补上解压后校验层再删掉它不会有任何红灯（注意：删掉现有 registerEntry 会让 :1309 变红，所以本条不是「整个防护无效」而是「安全维度未锁死」）。请：1）在 decodeZipText/ensureImageBlobUrl 解压后按 bytes.length/blob.size 二次记账，声明为 0 视为未知并强制解压后校验；2）新增两条回归用例——把已 load 的 zip 条目 _data.uncompressedSize 篡改为 0 后断言仍被拦截，以及把条目 async() 打桩返回 5MB 而声明 1KB 时断言被跳过且告警（用 createObjectURL 调用计数佐证未发生实际解压）。约束：不改 parseEpub 公共签名与返回结构、不加依赖。验收：两条新用例在 HEAD 上失败、修复后通过，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 B-41 `F-D11-03` Electron 安全面只被「读源码字符串」守护：IPC sender 守卫、体积上限、扩展名/导航白名单零行为测试

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/services/electron.test.ts:160-177`
- **历史状态**：与历史 S-2 相关（sender 校验在第五轮加入，测试一直是源码字符串断言；历史遗留未修复）
- **可直接粘贴的修复提示词**：

```text
tests/services/electron.test.ts:160-177 用 readRepoFile 读 electron/main.ts 源码做 indexOf/includes 断言，因此删除 isMainWindowSender 六处守卫、放开 500MB/50MB 上限、给 ALLOWED_EXTENSIONS 加白名单外扩展名都不会让测试失败。请把 electron/main.ts 的纯策略抽成可导入函数（isAllowedExtension、isAllowedExternalUrl、isAllowedNavigationUrl、checkFileSizeLimit，放在不 import electron/main.ts 的新模块里避免顶层副作用），并把六个 ipcMain.on/handle 收拢到 createIpcHandlers({ isTrustedSender, getWindow }) 工厂；在 electron.test.ts 用假 event 断言非主窗口发送者被拒绝、主窗口放行，并覆盖扩展名白名单、50MB/500MB 边界（恰好等于上限放行、+1 字节拒绝）、will-navigate 只允许 dist/index.html 与 dev server origin。约束：不改 IPC 通道名、不改 contextIsolation/sandbox 配置、不加依赖。验收：新增用例能覆盖上述回归，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 B-42 `F-D11-04` Markdown toc 在全仓库零断言：heading 树与 id/targetId 契约无回归保护

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/services/markdownParser.test.ts:4-79`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
tests/services/markdownParser.test.ts 从未断言 parseMarkdown().toc，而 src/services/markdownParser.ts:37-66 的 heading 树构造与 :136/:140-141 的 id/heading-N/data-heading-id 是 Sidebar 目录和标题跳转的唯一数据源。请新增用例：用 # 甲 / ## 甲1 / ### 甲1a / ## 甲2 / # 乙 文档断言 toc 的层级嵌套、level、targetId，并用 deepEqual 比对完整树；再补跳级（### 后直接 #）与连续同级标题两个边界；额外断言 toc 遍历出的所有 targetId 都能在 html 的 data-heading-id 中找到（防止 id 漂移导致点击无反应）。约束：不改 parseMarkdown 返回结构、不导出私有函数、不加依赖。验收：新用例在 HEAD 上通过且能捕获 >=→>、targetId 缺失两类人为回归，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 B-43 `F-D11-05` TTS 用例靠直写私有字段注入，状态机一半路径无覆盖；且不恢复全局桩导致顺序耦合

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/services/tts.test.ts:4-90`
- **历史状态**：与历史 S6 相关（code-review-2026-09-01.md:247；恢复路径有测试，看门狗从未被测）
- **可直接粘贴的修复提示词**：

```text
tests/services/tts.test.ts 通过 (ttsService as any).synth 直写私有字段注入假引擎（:25-38、:208-212、:260-268、:312-320），且 test 29（:196-221）打完桩不在 finally 恢复；因此 src/services/tts.ts:138-154 的 10s 看门狗、resume() 句边界重播（:484-489）、stop() 摘除 utterance 回调（:527-529）三大 S6 修复点全无测试、删除后仍全绿（注意 pause() 是有覆盖的，见 tts.test.ts:77/84，不要把它列进缺口）。请给 TtsService 增加可选构造参数注入 SpeechSynthesisLike（默认取 window.speechSynthesis，保持 ttsService 单例与公共 API 不变），把四处 (as any).synth 改为注入假引擎并在 finally 复位；用 node:test 的 mock.timers 同时推进 setInterval 与 Date.now，覆盖「引擎静默死亡超过 15s 后恢复一次、连续 3 次上限后停止」；再补 stop() 后旧 utterance 迟到 onerror('interrupted') 不得复活的用例，以及 resume() 在 speaking===false && pending===false 时重播当前句的分支。约束：不改 TtsState 结构、不加依赖、不动 Context 层。验收：删除看门狗或 stop() 摘回调会让新用例失败，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 B-44 `F-D11-06` storage.test.ts 的性能探针可被「换 API」绕过，竞态用例用 20ms 睡眠且依赖 idb 内部直通语义

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/services/storage.test.ts:379-408`
- **历史状态**：新增（历史 S4/M1 只记录存储语义修复，未审查探针有效性）
- **可直接粘贴的修复提示词**：

```text
tests/services/storage.test.ts:489-520 的「热路径不读 books 值」探针只插桩 IDBObjectStore.get 与 IDBIndex.getAll（:379-408），若有人把懒迁移改成 db.getAll('books') 探针计数仍为 0、:509-514 断言照旧通过；:590-651 的竞态用例用 setTimeout(20) 制造窗口，慢机上会退化为空断言，且其 getAllKeys 补丁返回 Promise 依赖 idb 内部直通（node_modules/idb/build/index.js:140-157、226-241），升级 idb 后行为不可预期。请：补齐 IDBObjectStore.prototype.getAll 与 IDBIndex.prototype.get 的插桩（getAllFromIndex 已由 index.getAll 覆盖，getAllKeys 只出键不必计入值读取）；用「补丁被触发时 resolve 的信号 Promise」替代 20ms 睡眠（在 getAllKeys 补丁内先 resolve keyScanStarted 再等门），彻底去掉墙钟依赖；给竞态用例与探针用例加 { timeout: 5000 } 并注释 idb 依赖。约束：不改 StorageService 公共 API 与 DB schema、不加依赖。验收：把迁移改成 db.getAll('books') 会让新断言失败，慢机重复运行不再靠睡眠碰运气，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 B-45 `F-D12-01` 三个 hook 的选中结果跳转入口零覆盖，跨章导航竞态没有真实回归锚点

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/hooks/useDocumentSearch.test.ts:11,66-71; tests/hooks/useBookmarks.test.ts:10,78-84; tests/hooks/useHighlights.test.ts:15,90-99; src/hooks/useDocumentSearch.ts:62-117; src/hooks/useBookmarks.ts:150-250; src/hooks/useHighlights.ts:198-287`
- **历史状态**：新增（历史只覆盖列表稳定性，见 docs/audit-findings.md:12；select 从未有真实测试）
- **可直接粘贴的修复提示词**：

```text
为 useDocumentSearch/useBookmarks/useHighlights 补选中跳转回归测试，只改测试文件。不要给 hook 增加新 option，也不要 mock hook 内部模块。useDocumentSearch 的 Harness 必须传 currentChapterIndex 与记录型 setCurrentChapterIndex，并在记录后 rerender 新索引；useBookmarks 再传记录型 setReadingProgress；useHighlights 构造 mark[data-highlight-id]、targetId 元素与不同 chapterHref 的章节表。用真实 DOM 元素并 stub scrollIntoView/scrollBy 记录调用，poll 间隔可缩短但不要改生产签名。断言：同章只滚动一次；跨章 setCurrentChapterIndex 恰好一次、且新索引渲染后滚动一次；连续两次选择时旧 navigationId 不执行；手动切到别的章清空 pending；书签 chapterIndex+chapterLocalPercent、chapterTitle、等权比例三级 fallback 各一次；高亮 mark、targetId、chapterHref 三级 fallback，并补 handleExportHighlights 空/非空返回与 toast。验收：把对应分支改坏时新用例必须失败；npm run type-check / lint / test 通过。
```

## 批次 B-46 `F-D12-02` useBookFileActions 只测 picker 分派与纯函数，打开/选择/删除主链路无覆盖

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/hooks/useBookFileActions.test.ts:35-203,205-304; src/hooks/useBookFileActions.ts:180-315,317-420,449-575,577-661,663-720`
- **历史状态**：与 M26 相关（docs/code-review-2026-09-01.md:462）；M1/M2 是 useBookFileActions.ts:18,51 的源码注释，不是 docs/audit-findings.md 的 M1/M2
- **可直接粘贴的修复提示词**：

```text
为 useBookFileActions 建真实 IndexedDB 集成 Harness（fake-indexeddb + 真实 StorageService，setter 用 React useState 或可记录实现，禁止全 noop）。覆盖：openFilePayload 的 markdown/txt/epub、缺 content/data、不支持扩展名、指纹去重、sourcePath 复用 id、保存失败 toast 与墓碑回滚；handleFileLoaded 的 50MB/500MB 边界与读取失败；handleSelectBook 的 bookMeta 新进度合并、损坏记录早退、墓碑与过期 seq、解析失败不写 lastReadAt；handleDeleteBook 的级联删除后清空 currentBook/parse/TOC/activeTocId/chapterIndex、删除失败回滚墓碑、非当前书删除不清 UI；可选补 handleOpenSampleMd/Epub。断言最终 storage 状态与 toast，不改生产代码。
```

## 批次 B-47 `F-D12-03` 两个 scroll-progress hook 的进度计算/持久化/章节切换路径完全未测试

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/hooks/useEpubScrollProgress.test.ts:24-25,46-53; tests/hooks/useMarkdownScrollProgress.test.ts:49-57; src/hooks/useEpubScrollProgress.ts:63-104,212-233; src/hooks/useMarkdownScrollProgress.ts:81-115`
- **历史状态**：与 M28 相关（docs/code-review-2026-09-01.md:525；初始恢复已有测试，进度主路径为新增缺口）
- **可直接粘贴的修复提示词**：

```text
把两个 scroll-progress hook 的测试改为可控 rAF 队列：保存 rAF callback 并在 React.act 内手动 flush，传入记录参数的 onScrollProgress/persistProgress/onActiveHeadingChange。useEpubScrollProgress 断言 0/50/100% 与多章加权总进度、章节切换时写入 (progress,'0',chapterIndex)、pendingAnchor 存在时不把 scrollTop 归零、卸载时取消 rAF 与恢复定时器；useMarkdownScrollProgress 断言整数节流、两位小数 persist、ScrollSpy 触发与 ResizeObserver 重建，并先覆写 heading 的 offsetParent/offsetWidth/offsetHeight（jsdom 默认 offsetParent=null），否则缓存为空。只改测试，不改公共 API。验收：改坏加权公式、persist 参数或 pendingAnchor 抑制时新用例必须红；type-check/lint/test 通过。
```

## 批次 B-48 `F-D12-04` useHotkeys 仅覆盖 t 键，Escape/Ctrl+F/导航键/TTS/卸载清理均无测试

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/hooks/useHotkeys.test.ts:45-68; src/hooks/useHotkeys.ts:31-37,39-53,58-134; src/components/Sidebar.tsx:64-83`
- **历史状态**：与 L28 相关（docs/audit-findings.md:36）
- **可直接粘贴的修复提示词**：

```text
扩展 useHotkeys 测试：以 AppProviders 渲染并表驱动断言 Ctrl/Cmd+F 打开 search tab（textarea 聚焦时仍生效）、Escape 关闭 Settings/Help/清空 textSelection、输入框 Escape 先 blur、j/k 与 Arrow 调用 reader-scroll-container.scrollBy({top:±120})、m 切侧栏、F11 调 toggleFullscreen、空格按 ttsState.isPlaying/isPaused pause/resume、repeat/修饰键被忽略、模态打开时非 Escape 键被忽略；unmount 后再派发 't' 断言主题不变。可再挂载 Sidebar 断言重复 Ctrl+F 监听不产生双开/双 focus。用真实 UI/TTS 状态断言，不 mock hook 内部；不改生产代码。
```

## 批次 B-49 `F-D12-05` useEpubNavigation 的安全相关链接分支（外部/data/blob/同章 hash）零覆盖

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/hooks/useEpubNavigation.test.ts:63-65,103-200; src/hooks/useEpubNavigation.ts:156-177,183,225-227; electron/main.ts:187-237`
- **历史状态**：与 URI scheme 修复相关（docs/audit-findings.md:166-170）与 anchor 二次 decode 修复（:254-258）；linkUtils 有单测，hook 分支从未覆盖
- **可直接粘贴的修复提示词**：

```text
为 useEpubNavigation 补链接拦截表驱动测试，只改测试。渲染带 https、mailto、tel、data:、blob:、同章 #hash、跨章 path#hash、未知 path 的锚点并点击，断言事件 defaultPrevented/stopPropagation（父元素监听计数）、Electron 模式 electronAPI.openExternal 的精确 URL、web 模式 https 的 window.open('_blank','noopener,noreferrer')；mailto/tel 在 jsdom 中 window.location.href 不可 spy，改用 virtualConsole 捕获跳转未实现或只断言未调用 openExternal/window.open，不要为测试改源码。再断言同章 hash 只 scrollIntoView 一次、跨章 setPendingAnchor 精确值、未知 path 无导航、currentChapterIndex 变化后旧 hash 轮询不滚动新章、unmount 后点击无外部调用。注意 javascript: 没有独立分支，按通用 preventDefault 语义断言。验收：改坏 isExternalHref/isBlockedEmbeddedHref 接线或删除 preventDefault 时新用例红；type-check/lint/test 通过。
```

## 批次 B-50 `F-D13-01` 至少 6 个“用例”不导入被测单元、只对手抄副本断言（假绿）

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/contexts/ReaderContext.test.ts:7-64; tests/components/components.test.ts:92-275,611-700; tests/utils/readerNavigation.test.ts:23-41`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
在 tests/contexts/ReaderContext.test.ts、tests/components/components.test.ts、tests/utils/readerNavigation.test.ts 中清理手抄式假测试（用例 48/57/51/55/60/62 与 66 后半段）：测试内自建的 pendingNav/shouldSkip/calcProgress 副本不导入被测单元，源码改坏也全绿。请逐个替换：① 48 改为渲染真实 useDocumentSearch/useHighlights/useBookmarks（harness 补传 currentChapterIndex/setCurrentChapterIndex），断言跨章 pendingNavigation 在手动切章、重新搜索、同章直接 poll 下的执行/失效；② 57 改为渲染 useBookFileActions，用 { name: 'huge.epub', size: 600*1024*1024 } as unknown as File 调用 handleFileLoaded，断言 showToast 文案与不落库；③ 51/66 改为切换 enableMermaid 驱动真实 useMermaidHydration（缓存可注入 renderFn），断言 disabled→enabled 后进入渲染流程；④ 55、62 与 readerNavigation.test.ts:23-41 的 calcProgress 直接删除（63/64/78 已真实覆盖，删除前确认无独有断言）。约束：不改生产 API，不引入测试库，保持 Node Test Runner + vite-node；验收：故意改坏 useDocumentSearch.ts:98-117、TextSelectionMenu.tsx:118、useBookFileActions.ts:329 时新测试必须失败，npm test、npm run type-check、npm run lint 通过。
```

## 批次 B-51 `F-D13-02` 编码回退链测试只覆盖 jschardet 高置信路径，短 GBK/无检测路径被双字节候选吞掉

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/shared/textEncoding.test.ts:37-84; shared/textEncoding.ts:39-47,113-150`
- **历史状态**：历史条目关联
- **可直接粘贴的修复提示词**：

```text
shared/textEncoding.ts:39-47 的回退链把 windows-1252（以及 big5/shift-jis/euc-jp/euc-kr）排在 gbk/gb18030 之前，而 :113 只接受 confidence≥0.5 的检测结果；jschardet 对含 ≤3 个常用双字节字符的输入（如 GBK 字节的 hello 中文）GB2312 置信度只有 0.01，最终会由 windows-1252（永不 fatal）或 big5（能吞下 D6D0/CEC4）先成功，返回 mojibake 且 gbk/gb18030 与末尾兜底不可达。现有 3 个用例只用长样本走检测成功路径，无法暴露。请先补红测试（tests/shared/textEncoding.test.ts）：用 mock.method 改写 jschardet.detect 为 low-confidence/throw/null 三种，断言 GBK 字节的 hello 中文、中文仍解码为原文；再用 spy 断言 200KB 输入下 detect 实参长度 ≤65536；补 UTF-16BE BOM 与非法二进制边界。然后修源码：无可靠检测时不要“首个 strict 成功即返回”，优先非致命 gb18030 并如实上报 encoding，或对 CJK 候选做启发式选择；windows-1252 至少要移到 gb18030 之后（仅此一步不足以修复 big5 先吞的问题）。约束：不引入新依赖，保持 decodeTextBuffer 返回结构；验收：新用例在 HEAD 红、修复后绿，npm test、npm run type-check、npm run lint 通过。
```

## 批次 B-52 `F-D13-03` exporter 测试遗留 120s ref 定时器，测试进程无法按用例结束时间退出

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/utils/exporter.test.ts:61-64; src/utils/exporter.ts:59-69; GATE-RESULTS.md:22,26; docs/audit-findings.md:13`
- **历史状态**：历史遗留未修复
- **可直接粘贴的修复提示词**：

```text
tests/utils/exporter.test.ts 真实调用 exportHighlightsToMarkdown 后，src/utils/exporter.ts:60 注册的 120000ms revoke 定时器没有 unref、没有 clear，测试也无 mock.timers/afterEach 出口，导致 Node 进程在用例结束后仍被挂住（历史上限约两分钟；127.7s 与 120s 的具体拆分需实测，不要直接断言两者相等）。请在该用例用 node:test 的 mock timers（apis:['setTimeout']）或可注入调度器：捕获 createObjectURL 收到的 Blob 并断言 Markdown 含书名/作者/高亮引用/批注，然后 tick(120000) 断言 URL.revokeObjectURL 恰好调用一次、pending 集合被清空；测试结束不得残留定时器。若 mock timers 与 fake-indexeddb 冲突，则给 exporter 增加可选注入的 revoke 调度器（默认行为不变）。约束：不改导出公共 API 的默认行为、不引入新依赖；验收：npm test 退出前无 120s 级残留定时器（可用 process.getActiveResourcesInfo 佐证），type-check/lint/test 全绿。
```

## 批次 B-53 `F-D13-04` ErrorBoundary 测试只覆盖默认 fallback happy path，resetKey/函数 fallback/onError/重挂载语义全无断言

- **严重度/分类**：MEDIUM / 测试
- **位置**：`tests/components/ErrorBoundary.test.ts:4-81; src/components/ErrorBoundary.tsx:27-35,77-85; src/App.tsx:140,170,174`
- **历史状态**：历史条目关联
- **可直接粘贴的修复提示词**：

```text
tests/components/ErrorBoundary.test.ts 只验证“外部把 shouldThrow 翻成 false 后点重试能渲染”，没有验证错误子树是否被重建、resetKey、函数式 fallback 的 reset 参数与 onError 回调；src/App.tsx:140/170/174 三处依赖 resetKey，却完全没有回归锚点；capturedErrors.length>0 会被 React 自身的 defaultOnCaughtError 日志满足，证明不了 componentDidCatch。请扩展该测试：子组件用 useState 记录 mountCount 与内部计数，抛错→fallback→翻转错误源→点击重试，断言 mountCount===2 且内部状态归零；新增 resetKey 变化清除错误、resetKey 未变不清除两个用例；新增 fallback={(error, reset)=>...} 点击 reset 恢复的用例；断言 onError 收到 error 与 errorInfo，console.error 捕获收窄到 '[LumiRead ErrorBoundary]' 前缀。约束：不改 ErrorBoundary 公共 API、不引入 testing-library；验收：故意删除 componentDidUpdate 的 resetKey 分支或 onError 调用时测试必须失败，type-check/lint/test 通过。
```

## 批次 B-54 `F-D01-03` macOS 打包必然失败：mac.icon 指向 256×256 PNG，electron-builder 要求 icns ≥512（修复需同时处理绘制坐标缩放与 ICO/PNG 尺寸一致性）

- **严重度/分类**：MEDIUM / 工程化
- **位置**：`package.json:164-165、scripts/generate-icons.mjs:11-12,185-193（关联 node_modules/app-builder-lib/out/util/iconConverter.js:239-254、macPackager.js:51）`
- **历史状态**：新增（历史审查未覆盖 mac 图标；与 F-D01-11 的生成器未接构建同源）
- **可直接粘贴的修复提示词**：

```text
修复 macOS 打包：package.json:165 的 mac.icon 指向 build/icon.png，而 scripts/generate-icons.mjs:11-12 只生成 256×256；electron-builder 26.15.3 的 iconConverter.js:251-254 对 icns 要求源 ≥512，mac 打包必抛 ERR_ICON_TOO_SMALL。注意不能只改 width/height 为 1024：脚本所有绘制坐标按 256 硬编码（:15-114），ICO 目录项硬编码 256 并原样嵌入 pngBuffer（:185-193）。请：① 引入 scale 因子对全部坐标/线宽缩放，渲染 1024×1024 的 build/icon.png；② 另渲染 256×256 源图生成 build/icon.ico，目录项宽高与内嵌 PNG 真实尺寸一致；③ 把生成脚本接入 electron:build* 前置步骤，并在 CI 加「icon.png ≥512×512、icon.ico 最大边 ≥256 且目录项与镜像尺寸一致」的只读断言。约束：不引入图像库、不改打包目标/appId/Windows 资源、不顺手重构。验收：macOS 上 npm run build && npx electron-builder --mac --dir 通过；Windows --win --dir 仍通过；图标视觉比例正确。
```

## 批次 B-55 `F-D01-04` CI 打包冒烟只验 Linux 解包目录且只在 push 触发，Windows NSIS/portable 与 installer.nsh 从未被验证

- **严重度/分类**：MEDIUM / 工程化
- **位置**：`.github/workflows/ci.yml:37-43,66-67（关联 package.json:98-160、build/installer.nsh）`
- **历史状态**：历史遗留（docs/audit-findings.md:349 与 docs/code-review-2026-09-01.md:695 的「--dir 完整覆盖」不成立；L14 只提覆盖率/体积门槛）
- **可直接粘贴的修复提示词**：

```text
修复 CI 打包覆盖：ci.yml 的 package-smoke 只在 push 触发且跑 electron-builder --linux --dir，无法验证唯一交付的 Windows NSIS/portable、installer.nsh 与 BMP/ico 资产，注释却宣称完整校验。请新增 windows-latest job（PR 也触发）：npm ci、npm run build、npx electron-builder --win --dir；再在 push main/dev 或 tag 时跑 npx electron-builder --win nsis portable 并设 CSC_IDENTITY_AUTO_DISCOVERY=false，让 installer.nsh 真正被 makensis 执行；修正误导注释。约束：不改打包产物结构与 appId，不新增依赖，不顺手重构。验收：故意写错 installer.nsh 时 CI 失败；正常分支全绿且能看到 win-unpacked 产物。
```

## 批次 B-56 `F-D01-05` cjsPreloadPlugin 重复注册且正则改写在 HEAD 产物上完全不生效（历史 M20 未修复；closeBundle 并发已由 Rollup 实现证实）

- **严重度/分类**：MEDIUM / 工程化
- **位置**：`vite.config.ts:8-28,86-98（产物 dist-electron/preload.cjs:5,77-78）`
- **历史状态**：历史遗留（docs/code-review-2026-09-01.md:425-431 M20；HEAD 仍存在）
- **可直接粘贴的修复提示词**：

```text
清理 vite.config.ts 的 cjsPreloadPlugin：它被注册两次（preload 子构建与顶层 L98），但 preload 已用 rollupOptions.output.format='cjs' + external electron，产物 preload.cjs 由 Rollup 直接生成 require，插件里的 import/export 正则不匹配任何内容；顶层注册还在 renderer 的 closeBundle 里与子构建并发读写 preload.cjs。请删除该函数及两处注册，保留 format/entryFileNames，并在构建后或 CI 断言 preload.cjs 不含 import 且含 require('electron')。约束：不改 preload 公共 API、IPC 通道与窗口安全配置，不顺手重构。验收：npm run build 后 Electron 正常加载 preload，type-check/lint/test 全绿。
```

## 批次 B-57 `F-D01-N01` electron-builder 会把全部 production dependencies 打进 asar：安装包冗余约 150MB+，与「全量打包」的构建契约矛盾

- **严重度/分类**：MEDIUM / 工程化
- **位置**：`package.json:26-47,94-97（对照 node_modules/app-builder-lib 的 files 语义）`
- **历史状态**：新增（历史审查与本轮 D01 均未覆盖 asar 实际内容；D01 §1.5 不变量 8 与 §4.8 的「asar 只含 dist/ 与 dist-electron/」为未经验证的正面结论）
- **可直接粘贴的修复提示词**：

```text
降低安装包体积并修正构建契约：package.json:94-97 的 build.files 只列了 dist/**/*、dist-electron/**/*，但 electron-builder 26.15.3 会无条件把全部 production dependencies 复制进 app.asar（app-builder-lib 的 computeNodeModuleFileSets/NodeModuleCopyHelper 行为，见 node_modules/app-builder-lib/scheme.json 的 files 描述）。而本项目 dist/dist-electron 已完全打包（dist-electron/main.js 含 jschardet 逻辑），运行时不 require 任何生产依赖。请把 package.json 的 20 个 dependencies 全部迁到 devDependencies（或给出经实测的 electron-builder 排除方案），随后在 electron-builder --dir 产物上执行 asar list 断言不含 node_modules/，并把该断言加入 package-smoke 的 Linux job 与新的 Windows job。约束：不改打包目标、appId、图标与 files 的 dist/dist-electron 白名单；不引入新工具。验收：release/*/resources/app.asar 中无 node_modules；--win --dir、--linux --dir 通过；打包后应用实机可打开 md/epub；type-check/lint/test 全绿。
```

# 批次 C：P2 / 低风险改进与测试补强（可随迭代清理）

## 批次 C-01 `F-D01-07` CSP 缺 frame-src 'none'（历史 M12 未修复；但 frame-ancestors 写进 meta 会被浏览器忽略，原修复一半无效）

- **严重度/分类**：LOW / 安全
- **位置**：`index.html:5-8（构建产物 dist/index.html:5-8）`
- **历史状态**：历史遗留（docs/code-review-2026-09-01.md:376-380 M12；历史建议同样把 frame-ancestors 写进 meta，属继承错误）
- **可直接粘贴的修复提示词**：

```text
在 index.html 的 CSP 末尾追加 frame-src 'none';（frame-ancestors 不要写进 meta，浏览器会忽略；若确需该指令，另经响应头注入）。同步在 tests/services/electron.test.ts 的 CSP 用例里断言 frame-src 'none' 存在。约束：不改 dev CSP 的 apply:'serve' 语义、不动导航/IPC 代码。验收：生产 dist/index.html 含该指令且测试通过。
```

## 批次 C-02 `F-D06-N01` EPUB 资源 URL 重写只覆盖 img/image/use/style，srcset/poster/media/background 相对引用仍会解析到应用源或本地文件

- **严重度/分类**：LOW / 安全
- **位置**：`src/services/epubParser.ts:514-613`
- **历史状态**：新增（历史第四轮/第五轮只覆盖 img/image/use/style url()，见 docs/audit-findings.md:250-252,371-373；未覆盖 srcset/poster/media/background）
- **可直接粘贴的修复提示词**：

```text
修复 src/services/epubParser.ts 的资源 URL 重写覆盖不全：spine 章节只预解析 img/image（514-550）、use（552-580）与 [style]（585-613），但 sanitizeEpubHtml（636）使用的 EPUB_DOMPURIFY_CONFIG 未禁用 video/audio/source/track，DOMPurify 默认还允许 srcset/poster/background 属性；BLOCK_REMOTE 只删远程 URL，相对值原样保留，于是 <img srcset="../../x.png 2x">、<video poster="../../x.png">、<table background="../../x.png"> 会落到应用源/本地文件，违背 543-548 行“未解析相对路径一律清空”的承诺。请把预解析改为统一 URL 属性 pass：收集 src/href/xlink:href/poster/background 与 srcset 候选 URL，逐个 resolvePath+ensureImageBlobUrl，成功写 blob、失败/非法删除；如决定不支持 EPUB 音视频，可在 EPUB_DOMPURIFY_CONFIG 禁掉 video/audio/source/track 与 srcset/poster/background（同步更新 tests/utils/sanitizeConfig.test.ts 断言）。补三类相对引用用例，保留既有 img/use/style 行为与预算语义；npm run type-check / lint / test 通过。
```

## 批次 C-03 `F-D08-04` BLOCK_REMOTE_RESOURCES hook 的远程判定不完整：内部空白、https:host、反斜杠 UNC、input[type=image]、feImage 均可绕过

- **严重度/分类**：LOW / 安全
- **位置**：`src/utils/sanitizeFactory.ts:18,21-26,28-35,43-54,62-77 (关联 node_modules/dompurify/dist/purify.cjs.js:301,315,328,2021)`
- **历史状态**：新增（M14 与复审-2 已覆盖协议相对 //、srcset、poster；本条补全剩余变体）
- **可直接粘贴的修复提示词**：

```text
在 src/utils/sanitizeFactory.ts 收紧 blockRemoteAutoLoadHook 的远程判定：不再用 REMOTE_SCHEME_REGEX + trim()，改为把属性值交给 URL 解析（new URL(value, 'https://placeholder.invalid/')，catch 时视为非远程），当 protocol 为 http:/https: 时删除属性并打 data-lumi-blocked-remote="true"；该方式同时覆盖内部制表符/NUL、https:host（无 //）、反斜杠 UNC 开头与协议相对 //host。另把 input（仅 type 大小写不敏感等于 image）加入需要剥离 src 的集合，并把 feimage 加入 href/xlink:href 集合（feImage 在 DOMPurify 默认 SVG 白名单内且会加载远程图片）。srcset/poster/<a href> 行为保持不变。新增用例覆盖上述四种绕过与 input[type=image]、feImage，门禁通过。
```

## 批次 C-04 `F-D04-05` 添加书签无重复/in-flight 防御且无成功反馈，任意两次点击即写入两条相同书签

- **严重度/分类**：LOW / 正确性
- **位置**：`src/hooks/useBookmarks.ts:77-132`
- **历史状态**：历史条目关联
- **可直接粘贴的修复提示词**：

```text
useBookmarks.handleAddBookmark（77-132）既没有 in-flight 去重也没有成功提示：连点两次就会写入两条只有 id/createdAt 不同的书签（storage.ts:312-326 只校验书籍存在，不去重）。请参照 useHighlights.ts:57,102-121,141,168 补 pendingBookmarkKeysRef: Set<string>，键用 bookId +（EPUB 用 chapterIndex + Math.round(chapterLocalPercent)，Markdown 用 Math.round(currentProgress)），写入前判断重复（含已存在列表与 in-flight 集合），重复则 showToast('当前位置已有书签') 并返回，finally 中释放键；成功分支补 showToast('已添加书签')。约束：不改 handleAddBookmark 的 () => Promise<void> 签名、不改 storage 层、不引入依赖、不引入 alert。验收：新增 tests/hooks/useBookmarks.test.ts 用例「并发两次添加只落库一条且第二次提示」「连续两次点击只产生一条书签」；npm test、npm run type-check、npm run lint 通过。
```

## 批次 C-05 `F-D04-N01` EPUB 书签兜底回退用等权公式反推长度加权百分比，兜底路径可能跳到错误章节

- **严重度/分类**：LOW / 正确性
- **位置**：`src/hooks/useBookmarks.ts:182-186`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
src/hooks/useBookmarks.ts:182-186 的 EPUB 书签兜底回退用等权公式 Math.floor(percent / 100 * chaptersCount) 反推章节，而写入侧 computeProgress（src/utils/readerNavigation.ts:207-221）是按章节 HTML 长度加权计算百分比的；章节长度差异大时兜底会跳到错误章节。请在 src/utils/readerNavigation.ts 新增纯函数 resolveWeightedProgress(percent: number, chapterLengths: number[] | undefined, chaptersCount: number): { chapterIndex: number; localRatio: number }：有合法 chapterLengths 时用累计字符落点求章节与章内比例（与 computeProgress 的加权公式互逆），缺失时退回现有等权逻辑；把 useBookmarks.ts:182-186 改为调用它（可在 handleSelectBookmark 顶部统一算一次 chapterLengths 复用）。不要改 Priority 1/2 行为、不改 Bookmark 类型、不引入依赖。验收：新增 tests/utils/readerNavigation.test.ts 用例「章节长度极端的 EPUB 书签，加权 percent 经 resolveWeightedProgress 还原出原 chapterIndex 且误差 < 1%」「chapterLengths 缺失时退回等权」；npm run type-check、npm run lint、npm test 全绿。
```

## 批次 C-06 `F-D05-06` occurrenceIndex 前缀完整匹配计数与注入端全局非重叠序号在自重叠文本上错位（原修复方案会改错段）

- **严重度/分类**：LOW / 正确性
- **位置**：`src/hooks/useMarkdownTextSelection.ts:89-93（EPUB 同构 82-84）`
- **历史状态**：新增（与历史 S3「高亮独立出现序号」相关，但 S3 修的是注入端一次扫描，未修选区端计数口径）
- **可直接粘贴的修复提示词**：

```text
countMatchesInCorpus(前缀, 文本) 以「前缀内完整匹配数」作为 occurrenceIndex，而注入端 forEachTextMatch 是全局非重叠扫描：ababa 中选 offset 2 的 aba 会得到 0，注入端把它画到 offset 0，高亮落到相邻位置。注意不要把修法改成「统计起点 < startOffset 的匹配数」——那会把第一段的选区映射到下一段的 occurrence 1，反而错段（tests/utils/documentStream.test.ts 已锁定该语义）。正确做法：在划词侧用延展到选区结束的前缀语料，按与注入端一致的非重叠规则判断「是否存在起点恰为 startOffset 的匹配」，不存在时视为不可表示、不回调 onTextSelected（或降级为无位置批注）。两个选区 hook 同步修改，补 ababa 自重叠与中文重复字用例。验收：type-check、lint、npm test 通过。
```

## 批次 C-07 `F-D05-08` WikiLink 同文档判定用大小写敏感全等，大小写不一致的页内链接触发整书重载

- **严重度/分类**：LOW / 正确性
- **位置**：`src/hooks/useMarkdownContentEvents.ts:165-166,194-206`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
src/hooks/useMarkdownContentEvents.ts:166 的同文档 WikiLink 判定用 targetDoc === currentBook?.title 严格全等，大小写不同会落入跨文档分支并 find 到当前书自身，触发 onSelectBook 整书重载。改为归一化比较（basename、去扩展名、toLowerCase），并在跨文档 find 中排除 b.id === currentBook?.id；补 [[mynote#H]] 页内跳转不触发 onSelectBook 的用例（不要在该用例里断言路径式别名的行为，那是另一条 not-found 分支）。验收：type-check、lint、npm test 通过。
```

## 批次 C-08 `F-D05-09` 跨章带 hash 的链接在目标章节找不到锚点时，滚动容器保留旧章节偏移，用户落在新章节中部

- **严重度/分类**：LOW / 正确性
- **位置**：`src/hooks/useEpubNavigation.ts:94-101 / src/hooks/useEpubScrollProgress.ts:212-218`
- **历史状态**：新增（历史第四轮修复 6 只处理「跨章无 hash 清旧 anchor」，未处理「有 hash 但找不到」的落点）
- **可直接粘贴的修复提示词**：

```text
src/hooks/useEpubNavigation.ts 的 scrollToHashAfterRender 在 15 次轮询（≈750ms）找不到锚点时会静默清空 pendingAnchor，但 useEpubScrollProgress.ts:215-218 因为换章时 pendingAnchor 非空而跳过了 scrollTop = 0，导致跨章坏锚点链接把用户留在新章节的旧滚动偏移处。请在轮询耗尽时区分「本次导航发生了换章」（调用方传入或对比 currentChapterIndex），换章场景下清空 anchor 后把 containerRef.current.scrollTop 置 0（或通过回调通知使用方重置），并保证章内位置持久化与实际落点一致；同章坏锚点保持现状（不滚动）。补 jsdom 用例：跨章链接指向不存在的 id 时最终 scrollTop === 0、pendingAnchor === null；同章坏锚点 scrollTop 不变。不引入依赖，保持公共 API。验收：npm run type-check、npm run lint、npm test 通过。
```

## 批次 C-09 `F-D06-07` EPUB 编码提示在前 512 字节任意位置匹配 encoding=：正文示例可让整章按错误编码解成乱码

- **严重度/分类**：LOW / 正确性
- **位置**：`src/services/epubParser.ts:140-148`
- **历史状态**：新增（历史测试 93 只覆盖真实 GBK 声明路径）
- **可直接粘贴的修复提示词**：

```text
修复 src/services/epubParser.ts 的编码提示误判：extractXmlEncodingHint（140-148）在前 512 字节任意位置匹配 encoding=，正文示例里的 encoding="windows-1252" 会让 TextDecoder 把 UTF-8 中文解成 mojibake。请把正则锚定为文档开头的 XML 声明（允许 BOM），补充 <meta charset> 识别，并优先严格 UTF-8、仅失败时才使用非 UTF-8 提示；同时修正函数注释里声称支持 meta charset 但实现没有的说明。补 UTF-8 正文含 encoding="windows-1252" 不乱码、真实 GBK 声明仍正常的用例（用例 93 保持）；npm run type-check / lint / test 通过。
```

## 批次 C-10 `F-D06-08` 代码保护正则只识别 3 个反引号围栏，4+ 围栏/未闭合围栏内的内容仍被 ==、[[、$、[^1] 改写（四处重复实现）

- **严重度/分类**：LOW / 正确性
- **位置**：`src/services/markdown/highlights.ts:11`
- **历史状态**：新增（S1 的 token/回填重构未涉及围栏识别边界；四处重复属既有维护性问题）
- **可直接粘贴的修复提示词**：

```text
修复四个 Markdown 预处理器的代码保护（highlights.ts:11、wikilinks.ts:12、math.ts:17、footnotes.ts:17）：正则只识别 3 个反引号，4+ 围栏与未闭合围栏保护失败，==/[[/$/[^1] 会在代码块内被改写。抽共享 protectCodeBlocks：按行识别 ≥3 个同字符围栏（闭合长度 ≥ 开启长度）、同长度行内代码配对、未闭合围栏保护到文末，四模块复用其单次正则回填；与 F-D06-04 一并抽取，不要复制旧 forEach。补 4/5 反引号、未闭合围栏、双反引号行内代码用例，断言代码块原文逐字保留；npm run type-check / lint / test 通过。
```

## 批次 C-11 `F-D07-05` keepAlive 心跳在每个 10s 边界强制 pause()+resume()（仅单句 >10s 触发），历史 L22 workaround 仍在

- **严重度/分类**：LOW / 正确性
- **位置**：`src/services/tts.ts:138-154`
- **历史状态**：历史遗留未修复（docs/code-review-2026-09-01.md 的 L22 与待确认项 Q4；HEAD 代码基本逐字相同）
- **可直接粘贴的修复提示词**：

```text
在 src/services/tts.ts 拆分 keepAlive 的双职责：startKeepAlive 里每 10s 的 synth.pause()+resume()（tts.ts:142-143）是绕 Chromium 15s 截断的历史 workaround，会在部分语音引擎上造成可闻停顿；看门狗（!speaking && !pending && idle > 15s → recoverPlayback）必须保留。请把心跳式 pause/resume 收进一个可配置开关（模块级常量 + 构造参数 enableLegacyKeepAlive，默认保持开启，并注释写明「关闭前需在目标平台实测 3 分钟连续朗读」），看门狗仍按 10s 检查。注意 interval 在 startReading/speakSentence/resume 三处都会重建（目前是「按句重置」），改的时候保持这一语义。不得改变对外 API（pause/resume/togglePlayPause/stop 不变），不加依赖，严格 TS。验收：tests/services/tts.test.ts 新增「关闭心跳后看门狗仍能在静默超阈值后 recoverPlayback」「心跳开启时单条长 utterance 会触发 pause/resume」；npm run type-check / lint / test 通过。
```

## 批次 C-12 `F-D07-N01` 书架条目打不开时完全静默：!fullBook 与「损坏记录」两条分支直接 return，无 toast、无清理

- **严重度/分类**：LOW / 正确性
- **位置**：`src/hooks/useBookFileActions.ts:599`
- **历史状态**：新增（与 docs/audit-findings.md:26 记录的 L3 幽灵 meta 修复同源，但历史修复只阻断新增脏记录，未覆盖已存在脏条目点击后静默失败）
- **可直接粘贴的修复提示词**：

```text
修复 src/hooks/useBookFileActions.ts 里书架条目打开失败的静默返回：if (seq !== loadSeqRef.current || !fullBook) return; 与下方「Corrupt/legacy record」的 return 都让点击书架毫无反馈（幽灵 bookMeta 或损坏的 books 记录会永久不可打开）。请在这两处补 showToast：!fullBook 时提示「该书籍数据已损坏，已从书架移除」，并通过 enqueueBookSave(() => StorageService.deleteBook(bookId)) 走串行写队列清理 + refreshBooks()（不要直接调 StorageService）；损坏记录分支至少提示「书籍数据不完整，请重新打开该文件」。保持 handleSelectBook 其余时序/seq 校验不变，不改公共 API，不加依赖，严格 TS。验收：新增「getBook 返回 undefined 时触发 toast 且调用 deleteBook/refreshBooks」用例；npm run type-check / lint / test 通过。
```

## 批次 C-13 `F-D08-05` 导出 Markdown 未转义书名/作者（历史 L19/L39）：EPUB <dc:creator> 换行可破坏导出结构；color/createdAt 的崩溃指控在正常路径不成立

- **严重度/分类**：LOW / 正确性
- **位置**：`src/utils/exporter.ts:25-32,38-45,53-54 (关联 src/services/epubParser.ts:258-269, src/hooks/useBookContentLoader.ts:142-151, src/schemas/reader.ts:47,60, src/services/storage.ts:298-301)`
- **历史状态**：历史遗留未修复（docs/code-review-2026-09-01.md 的 L19/L39，HEAD 仍存在）
- **可直接粘贴的修复提示词**：

```text
在 src/utils/exporter.ts 加固导出文本：新增 escapeMarkdownText（把 \r\n? 归一为 \n，并转义反斜杠、#、*、_、[、]、<、>、| 与换行），用于 book.title、book.author；h.color 用白名单（yellow/green/blue/pink/purple）兜底为 YELLOW；new Date(h.createdAt) 用 Number.isFinite(date.getTime()) 判断，非法回退“未知”。h.text/h.note 已按行加 > 前缀，保持现状。注意 title/author 的脏数据主要来自 EPUB <dc:creator>/<dc:title> 的 textContent（只 trim），不是 frontmatter（frontmatter 不参与 book.title）。新增用例：author 含 \n# 伪造标题 不产生新标题行、POSIX 文件名含换行时 title 不破坏结构、createdAt: Infinity 输出“未知”、color 非法回退。不改导出格式与函数签名，不加依赖，严格 TS，门禁通过。
```

## 批次 C-14 `F-D08-06` sanitizeFilename 的 80 字符上限可被超长扩展名突破（历史修复不完整）

- **严重度/分类**：LOW / 正确性
- **位置**：`src/utils/htmlUtils.ts:337-347 (关联 src/utils/exporter.ts:53-54)`
- **历史状态**：历史遗留未修复（docs/audit-findings.md:81-84 第 5 项“截断到 80 字符并保留扩展名”实现不完整）
- **可直接粘贴的修复提示词**：

```text
修正 src/utils/htmlUtils.ts 的 sanitizeFilename：仅当扩展名长度 ≤16 时保留扩展名，否则把整个字符串当 base；截断后再对最终结果做一次硬上限 slice(0, MAX_FILENAME_LENGTH)（如需严格按 code point 截断可用 Array.from 避免切断代理对），保证任何输入输出 ≤80 字符。新增用例：'A.' + 'b'.repeat(200)、100 字符伪扩展名、250+ 字符无点/多书名，断言输出长度 ≤80 且真实扩展名（.md）仍保留。不改函数签名与调用方，不加依赖，严格 TS，门禁通过。
```

## 批次 C-15 `F-D08-N01` 高亮文本与搜索 query 被二次实体解码：字面 &amp; 类文本会缩短、错位或整条 0 命中

- **严重度/分类**：LOW / 正确性
- **位置**：`src/utils/documentStream.ts:317,336,143 (关联 src/hooks/useMarkdownTextSelection.ts:60, src/hooks/useEpubTextSelection.ts:61)`
- **历史状态**：新增（历史 docs/audit-findings.md:225-229 修的是 plainText/searchText 链式二次解码，未覆盖注入侧对已解码高亮/查询再解码）
- **可直接粘贴的修复提示词**：

```text
修复高亮/搜索文本的二次实体解码：src/utils/documentStream.ts 中 forEachTextMatch 的输入改为 validHighlights.map(h => h.text.trim())（不再 decodeHtmlEntities），搜索 query 直接用 cleanSearchQuery（删除 336 行的 decode），countMatchesInCorpus 的 target 用 targetText.trim()（删除 143 行的 decode）；这些字符串来自 selection.toString()/用户输入，已是解码后的文本，再解码会把字面 &amp; 变成 &，导致高亮只包住 &、短语高亮整体 0 命中、搜索结果数与 data-search-index 漂移。buildMatchCorpus/buildEntityMap 对 HTML 语料的单次解码保持不变。如果担心历史数据里存在实体编码的 highlight text，可在加载时做一次性迁移（检测 &...; 并按需解码后回写），不要在每次注入时猜。新增用例：渲染文本为字面 &amp; 的文档，高亮 foo &amp; bar 能完整命中；搜索 &amp; 的 mark 数与 searchDocument 结果数一致。不改公共 API，不加依赖，严格 TS，门禁通过。
```

## 批次 C-16 `F-D08-N02` 搜索计数用 toLowerCase()+indexOf、注入用 RegExp /i：特殊字符下结果数与 data-search-index 漂移

- **严重度/分类**：LOW / 正确性
- **位置**：`src/services/search.ts:52-112 对照 src/utils/documentStream.ts:336-360 (关联 src/App.tsx:85-91)`
- **历史状态**：新增（跨模块；根因在 src/services/search.ts，但与 D08 的 expectedMatchCount/data-search-index 契约直接相关；若 D06/D11 也覆盖搜索请去重保留一条）
- **可直接粘贴的修复提示词**：

```text
统一搜索计数与注入匹配的大小写/非重叠语义：src/services/search.ts 目前用 toLowerCase()+indexOf，而 src/utils/documentStream.ts:336-360 用 new RegExp(query,'gi')，在 İ、K(U+212A)、Å(U+212B)、ẞ、希腊 ς/σ 等字符上 toLowerCase 与 RegExp /i 的 Canonicalize 结果不同，导致 searchDocument 结果数与注入 mark 数漂移、data-search-index 与列表 matchIndex 错位（点击跳到错误位置或无 mark）。请抽出一个共享匹配函数（如从 textMatches.ts 导出基于 canonicalUnit 的 findMatchesInCorpus(corpus, query)，或在 search.ts 中改成与注入一致的 new RegExp(escape(query).replace(/\s+/g,'\\s+'), 'gi') 直接在 mdSearchText/getEpubSearchText 上扫描），让两侧使用同一大小写折叠、同一空白归一、同一非重叠推进；不要改动 forEachTextMatch 的 occurrence 语义。新增用例：土耳其 İ、希腊 ς/σ、Kelvin 符号下 searchDocument 与注入 mark 数一致且索引一一对应。不加依赖，严格 TS，门禁通过。
```

## 批次 C-17 `F-D09-07` TOC 活跃态语义：EPUB 同 XHTML 多锚点在换章路径全部点亮；level≥2 祖先链不显示活跃后代样式

- **严重度/分类**：LOW / 正确性
- **位置**：`src/components/Sidebar.tsx:152-157、203-212、258-262；src/components/EpubViewer.tsx:125-129；src/services/epubParser.ts:80-112、402-418、445-465`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
修复 src/components/Sidebar.tsx 的 TOC 活跃语义：在 checkIsDirectActive（152-157）中把『id/targetId 命中』与『href 路径命中』分开——item.href 的路径匹配只对 !item.hash 的章节级条目返回 true，避免同一 XHTML 的多个锚点条目同时 active；同时让 level 2/3 的样式分支（206-212）也使用 hasActiveDescendant。不要为此改 EpubViewer 的 props 或 activeTocId 的存储格式（子锚点精确高亮另立任务）。不改点击导航与折叠行为，不引入依赖，严格 TS。验收：新增用例覆盖『同 XHTML 的章节级条目 + 多个 hash 条目只亮章节级条目』『3 级目录中间层对活跃后代有标记』，跑 type-check/lint/test。
```

## 批次 C-18 `F-D09-08` TOC 过滤与折叠状态冲突（折叠区块内命中子项不可见）+ 编号随过滤重排；父级命中保留全部子级属可辩论语义

- **严重度/分类**：LOW / 正确性
- **位置**：`src/components/Sidebar.tsx:129-133、182、188-193、267-269`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
修复 src/components/Sidebar.tsx 的 TOC 过滤语义：tocFilter 非空时忽略 collapsedItems（或自动展开命中项的祖先链），确保折叠区块内的命中子项一定可见；编号 188-193 改为基于原始树索引，或在过滤态隐藏编号；父级命中时 129-133 的 children 回退二选一（只显示 filteredChildren，或保留全量子级但在 UI 标注『匹配章节（含全部子节）』）并在 PR 说明产品语义。不改无过滤时的折叠交互，不引入依赖，严格 TS。验收：新增用例覆盖『折叠后过滤命中子项可见』『编号不随过滤重排或过滤态隐藏』，跑 type-check/lint/test。
```

## 批次 C-19 `F-D09-09` 设置实时预览字号被夹在 13–22、不反映版宽/段距；maxWidth 默认 820 与预设均不在 step=50 网格上

- **严重度/分类**：LOW / 正确性
- **位置**：`src/components/SettingsModal.tsx:161-196（夹取 185）；src/components/settings/SettingsTypographyTab.tsx:63-134、208-403、387-395；src/services/storage.ts:42`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
修正设置面板预览与取值：SettingsModal.tsx:182-193 的预览段落改用真实字号（12–36，去掉 13–22 夹取），把 settings.maxWidth 应用到预览内层容器并用 paragraphSpacing 控制段距（加第二段文字）；标题行补 maxWidth/paragraphSpacing 显示。SettingsTypographyTab.tsx 的 maxWidth 滑块（387-395）把 step 改为 10（schema 已是 600–1400 连续数，无需改 schema），确保默认 820、预设 780/820/860/920 与 ±50 都落在合法步进上；如坚持 step=50，则同步把 storage.ts:42 默认值与 4 个预设改成 50 的倍数并说明视觉变化。不改设置字段与持久化路径，不引入依赖，严格 TS。验收：新增用例断言默认/预设应用后 input.value 等于 settings.maxWidth、预览字号等于设置值，跑 type-check/lint/test。
```

## 批次 C-20 `F-D09-13` 破坏性操作体验不一致：删书用原生 confirm，删高亮/书签无确认无撤销无成功反馈且按钮仅 hover 可见

- **严重度/分类**：LOW / 正确性
- **位置**：`src/components/Sidebar.tsx:392-407（confirm 在 396）、547-556、597-606；src/hooks/useHighlights.ts:182-196；src/hooks/useBookmarks.ts:134-148`
- **历史状态**：历史遗留未修复（2026-09-01 M24 删书）+ 新增（标注删除无确认/撤销与 hover-only 可见性）
- **可直接粘贴的修复提示词**：

```text
采纳审查员提示词。风险提示：做 5s 撤销需保留被删记录完整快照并处理 serializedWriteQueue 顺序，若无把握先统一加应用内确认（复用 F-D09-04 的 Modal），撤销另立任务；『触屏常显』用 @media (hover:none)。保持级联删除与写队列语义不变，不引入依赖，严格 TS。验收：新增删除流程用例（确认/取消/撤销）与键盘可见性断言，跑 type-check/lint/test。
```

## 批次 C-21 `F-D10-08` 示例 EPUB 第四篇引文系统性误植：不可胜→不可赢（实际 6 处，非 4 处）

- **严重度/分类**：LOW / 正确性
- **位置**：`src/assets/sampleEpub.ts:144（关联 :146）`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
背景：src/assets/sampleEpub.ts:144 第四篇《军形篇》引文把“不可胜”误写成“不可赢”，共 6 处（先为不可赢、以待敌之可赢、不可赢在己、可赢在敌、能为不可赢、不能使敌之必可赢），而同段 :146 释义仍写“不可战胜”，示例书内部自相矛盾；原文是“先为不可胜，以待敌之可胜。不可胜在己，可胜在敌。故善战者，能为不可胜，不能使敌之必可胜”。改法：仅把该行 6 个“赢”改回“胜”，不动其他章节文字与 HTML 结构。约束：不改章节数、标题、class 名，不引入依赖。验收：grep sampleEpub.ts 不再出现“不可赢/可赢”；新增用例断言第四章 HTML 含“先为不可胜”且不含“不可赢”；type-check/lint/test 全绿。
```

## 批次 C-22 `F-D10-10` TTS 播放条退出动画被提前卸载截断（CSS 200ms vs usePresence 120ms）

- **严重度/分类**：LOW / 正确性
- **位置**：`src/components/TtsPlayer.tsx:29-37；src/index.css:459-479；src/hooks/usePresence.ts:19-41`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
背景：src/components/TtsPlayer.tsx:29-32 用 usePresence(isVisible,120) 控制挂载期，而 src/index.css:459-473 的 .tts-player 淡入淡出过渡是 200ms，停止朗读时元素在 120ms 就被卸载，退出动画在约 60% 处被切断；Sidebar 用的是 200ms 且与 CSS 对齐。改法：把 usePresence 的 exitMs 改为 200（或抽 TS/CSS 共享常量），并把 isExiting 映射为 data-exiting。约束：不改 CSS 视觉参数与 TTS 状态机，不引入依赖。验收：新增渲染测试断言停止朗读后元素在 200ms 内仍挂载且带 data-exiting，超过后卸载；type-check/lint/test 全绿。
```

## 批次 C-23 `F-D10-11` Frontmatter 嵌套对象/数组内对象渲染为 [object Object]，YAML 空值渲染为字符串 null

- **严重度/分类**：LOW / 正确性
- **位置**：`src/components/markdown/FrontmatterPropertiesCard.tsx:79-91,92-104,114-118；关联 src/services/markdownParser.ts:74-109`
- **历史状态**：新增（历史只做解析侧嵌套支持，UI 未跟进）
- **可直接粘贴的修复提示词**：

```text
背景：src/components/markdown/FrontmatterPropertiesCard.tsx 的 tags 分支（:79-91）、数组分支（:92-104）与标量分支（:114-118）统一用 String(value) 渲染，而 extractFrontmatter 用 yaml.parse 会返回嵌套对象/对象数组/null，于是属性卡显示 [object Object] 或 null。改法：新增纯函数 formatFrontmatterValue(value: unknown): string（null/undefined→'—'；Date→ISO 日期；Array/object→JSON.stringify；其余 String(value)），三个分支都改用它；保持 makeArrayKeys 的 key 逻辑不变。约束：不改 frontmatter 类型与折叠交互，不引入依赖。验收：在 tests/components/FrontmatterPropertiesCard.test.ts 断言 {cover:{image:'a.png'}} 渲染文本含 a.png 且不含 [object Object]、{cover:null} 不含 'null'、{authors:[{name:'甲'}]} 同理；type-check/lint/test 全绿。
```

## 批次 C-24 `F-D10-12` .reader-content * 的 user-select:text 覆盖内容区所有 select-none（Mermaid 容器、标题折叠按钮与 # 锚点）

- **严重度/分类**：LOW / 正确性
- **位置**：`src/index.css:148-155；关联 src/services/markdownParser.ts:141-142,175、src/hooks/useMarkdownTextSelection.ts:53-58`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
背景：src/index.css:152-155 用 .reader-content * {user-select:text} 让正文可选，但该规则与 Tailwind .select-none 特异性相同且在编译产物中位于其后，导致内容区内所有 select-none（markdownParser.ts:175 的 Mermaid 容器、:141-142 的折叠按钮与 # 锚点）失效，在图表上拖拽会形成“有选区但无工具栏”的空动作。改法：在通配规则之后追加 .reader-content .select-none, .reader-content .select-none * { user-select:none; -webkit-user-select:none; }，不要用 !important。约束：不改变正文可选性、不改 markdownParser 类名、不引入依赖。验收：手动在 Mermaid 图与 # 锚点上拖拽不再出现选区，正文选择/高亮不受影响；type-check/lint/test 全绿。
```

## 批次 C-25 `F-D10-13` 主题“反色”按钮把 bg-current 与 text-theme-paper-bg 用在同一元素：前景/背景解析为同一颜色（悬停图标消失、错误页按钮文字不可见）

- **严重度/分类**：LOW / 正确性
- **位置**：`tailwind.config.js:27-68；src/index.css:80-124；使用点（属 D09）：src/components/DropZone.tsx:94-107、src/components/ErrorBoundary.tsx:53-56、src/components/HelpModal.tsx:22-25,61-66、src/components/Sidebar.tsx:290-294`
- **历史状态**：新增（跨分区：组件属 D09，两轮历史报告与 D02/D09 均未覆盖；若主报告按 D09 合并请保留本条）
- **可直接粘贴的修复提示词**：

```text
背景：主题的反色按钮写法 bg-current text-theme-paper-bg（src/components/DropZone.tsx:105、ErrorBoundary.tsx:53、HelpModal.tsx:22/63、Sidebar.tsx:292）在同元素上同时改背景与文字色，而 CSS 的 currentColor 取元素自身 color，导致 bg 与文字都解析为 #FDFBF7：DropZone 上传图标与 Sidebar 移动端关闭图标悬停时消失，ErrorBoundary“重试”文字不可见；且 text-theme-paper-bg 固定为 paper 背景色，暗色主题下本就不对。改法：①在 src/index.css 的 .theme-paper/.theme-sepia/.theme-dark/.theme-forest/.theme-amber 中补 --theme-bg/--theme-fg（分别指向对应 --color-*-bg / --color-*-text）；②把上述 5 处改为 bg-[var(--theme-fg)] text-[var(--theme-bg)]（或提取统一反色按钮类）；③清理 tailwind.config.js:27-68 中除 paper 外没有任何工具类消费的 theme.* 颜色。约束：不改视觉尺寸与交互，不引入依赖；HelpModal 若按 D09 F-D09-10 删除，可只改其余 4 处。验收：悬停 DropZone 上传图标、Sidebar 移动端关闭按钮时图标可见；五套主题下反色按钮对比度正常；type-check/lint/test 全绿。
```

## 批次 C-26 `F-D02-06` settings 持久化无防抖（滑块每步一次全量写）+ updateSettings/resetSettings 为 async 空壳；StrictMode 双加载覆盖用户改动在静态时序上不可达，原修复方案无效

- **严重度/分类**：LOW / 并发
- **位置**：`src/contexts/UIContext.tsx:62-96（关联 src/main.tsx:34）`
- **历史状态**：历史遗留（L31 的“加载后回写”现象在 HEAD 仍存在，但其因果表述需修正；StrictMode 双加载与 async 空壳为本轮新增分析，其中 StrictMode 部分不成立）
- **可直接粘贴的修复提示词**：

```text
背景：src/contexts/UIContext.tsx 的设置持久化 effect（77-82 行）在每次 settings 变化时立即全量 saveSettings，拖动 range 滑块一次会产生十余次 IndexedDB 写；updateSettings/resetSettings（84-96 行）声明为 async 但内部不 await 任何持久化，返回的 Promise 是空壳（SettingsModal.tsx:31/42、TTSContext.tsx:142-164 均不 await）。改法：① 把 updateSettings/resetSettings 改为同步 void（如外部确需“已落库”语义，则改为真正 await StorageService.saveSettings(next) 并更新 UI 文档）；② 持久化 effect 加 200-300ms 防抖 + isEqualSettings 短路，并在 pagehide/beforeunload 时同步 flush 一次待写设置；③ 删除“调整 setSettings/isLoadedRef 顺序以消除回写”的改法（effect 在 commit 后运行，顺序无效）；如要防未来双挂载，用 let cancelled=false + cleanup 取消，不要用 isLoadedRef 提前 return。约束：不改 settings 的存取 schema 与默认值，不引入新依赖，严格 TS。验收：type-check/lint/test 通过；新增用例『连续 updateSettings 在防抖窗口内只落库一次且最终值为最后一次』『unload flush 后最后一次改动已持久化』；现有 UIContext.test.ts 的 cycleTheme 用例保持绿。
```

## 批次 C-27 `F-D03-04` 删除书籍全局 loadSeqRef++ 过度失效：静默丢弃无关的在途打开（但该 bump 对目标书自身不能由墓碑替代）

- **严重度/分类**：LOW / 并发
- **位置**：`src/hooks/useBookFileActions.ts:663-673（关联 599-600、625-626；src/hooks/useBookContentLoader.ts:126-129,153,155-163）`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
修复删除的过度失效：src/hooks/useBookFileActions.ts:667-669 的 handleDeleteBook 无条件 loadSeqRef.current++，会把与本次删除无关的在途打开（另一本书、启动文件触发）一起作废，使 handleSelectBook 静默放弃。请改为定向失效：hook 内新增 inFlightBookIdRef，handleSelectBook 开始时写入目标 bookId、在成功/失败/早退时清空；仅当 inFlightBookIdRef.current === bookId 时才递增 loadSeqRef。注意不能删掉对「被删书自身在途 select」的失效——loadEpubBlob 在 useBookContentLoader.ts:155-163 已先提交 setCurrentBook/setOpenSequence，:626 的第二次墓碑检查拦不住「显示已删书」。保留 setIsLoading(false) 与墓碑逻辑。不改公共 API、不加依赖、严格 TS。验收：新增「打开 B 期间删除 A 不打断 B」「删除 B 自身仍取消在途打开且不显示被删书」两条时序用例；npm run type-check、npm run lint、npm test 通过。
```

## 批次 C-28 `F-D07-02` 写队列 30s 超时不取消底层写入：失败提示与真实落库脱节，且卡死事务会拖住后续事务（顺序破坏结论不成立）

- **严重度/分类**：LOW / 并发
- **位置**：`src/utils/writeQueue.ts:26-63`
- **历史状态**：历史条目关联（M7 修复的残留语义问题）
- **可直接粘贴的修复提示词**：

```text
修复 src/utils/writeQueue.ts 的超时语义：当前 Promise.race([task(), timeout]) 超时后只 reject 调用方并推进队列，底层 IndexedDB 事务并未取消（不会造成顺序错乱——同连接重叠 readwrite 事务由 IDB 按创建顺序串行；但会「提示失败/结果未知」与真实落库不一致，且卡死事务拖住后续事务导致每次 30s 雪崩）。请在 src/services/storage.ts 的 saveBook/deleteBook 内部用 setTimeout(() => tx.abort(), timeoutMs) 包住 tx.done，超时 abort 并 reject WriteAbortedError（run() 增加可选 { timeoutMs }，saveBook 类大写入按体积放大）；无法 abort 的超时在 flush() 抛 WriteTimeoutError，src/hooks/useBookFileActions.ts 的 handleDeleteBook 超时分支不得再 clearTombstone，改为提示「删除超时，结果未知」并 refreshBooks() 重同步；更正 writeQueue.ts 里「链条照常推进」的注释。其他队列调用语义不变，不加依赖，严格 TS。验收：tests/utils/writeQueue.test.ts 新增「超时后底层任务迟到 resolve 时 flush 抛 WriteTimeoutError」「传入 timeoutMs 覆盖默认值」；npm run type-check / lint / test 通过。
```

## 批次 C-29 `F-D01-09` buildBinaryPayload 注释称 zero-copy，实际对每个 EPUB 做一次整块复制（修复需返回 buffer.buffer 而非再 slice）

- **严重度/分类**：LOW / 内存
- **位置**：`electron/filePayload.ts:19-27`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
修复 electron/filePayload.ts 的 buildBinaryPayload 注释与实现：注释写 zero-copy，但 buffer.buffer.slice(...) 会复制整块，IPC 结构化克隆还会再复制一次。请改成：仅当 buffer.byteOffset === 0 且 buffer.byteLength === buffer.buffer.byteLength 时直接返回 buffer.buffer（不要调用 .slice），否则保留安全复制或改为 Uint8Array；把注释改为说明 IPC 结构化克隆存在一次复制。约束：保持 BinaryPayloadResult.data: ArrayBuffer 契约与调用方不变，不改 IPC 通道。验收：type-check/lint/test 通过；大 EPUB 打开路径行为不变，新增/调整针对独占与非独占 Buffer 的单测（若有测试基建）。
```

## 批次 C-30 `F-D07-04` Mermaid SVG 缓存无字节预算、FIFO 淘汰且 src/ 从不调用 clearMermaidCache

- **严重度/分类**：LOW / 内存
- **位置**：`src/services/mermaidService.ts:8-17`
- **历史状态**：历史遗留未修复（docs/code-review-2026-09-01.md 的 L26 FIFO 不更新热度、L38 缓存值大小无上限；HEAD 仍存在，另新增「src/ 从不清空」这一事实）
- **可直接粘贴的修复提示词**：

```text
优化 src/services/mermaidService.ts 的 SVG 缓存：当前只有 120 条数量上限、FIFO 淘汰、无单值体积限制，且 src/ 内从不调用 clearMermaidCache()，长会话可常驻数十 MB。请改为按总字节预算（建议 24MB）+ 单条上限（2MB，超限不缓存）淘汰，get 命中时 delete+set 实现 LRU，并把 cacheKey 从「整段源码」改为 theme:hash（对 cleanCode 做 32 位 FNV）避免键持有源码；在 src/hooks/useBookContentLoader.ts 的 loadMarkdownContent/loadEpubBlob 清理搜索缓存的同一处调用 clearMermaidCache()。保持 renderMermaidSvgSafe/getCachedMermaidSvg/sanitizeSvg 公共签名不变，不加依赖，严格 TS。验收：tests/services/mermaidService.test.ts 新增「超出字节预算按 LRU 淘汰」「单条超限不入缓存」「clearMermaidCache 后 getCachedMermaidSvg 返回 null」；npm run type-check / lint / test 通过。
```

## 批次 C-31 `F-D02-08` UIContext 单值聚合 settings + 6 项 UI 状态 + textSelection，下游以整个 ui 对象为依赖的回调/effect 频繁失效

- **严重度/分类**：LOW / 性能
- **位置**：`src/contexts/UIContext.tsx:164-206（关联 src/components/TextSelectionMenu.tsx:25,52-67、src/hooks/useHotkeys.ts:98-107,139-153）`
- **历史状态**：与历史 M27（Context 波及面）同族但不同文件/根因；L3 同义双 API 仍未修复（属组件分区）
- **可直接粘贴的修复提示词**：

```text
背景：src/contexts/UIContext.tsx:164-206 把 settings、6 项 UI 开关与 textSelection 聚合成同一个 context value；src/components/TextSelectionMenu.tsx:25 的 defaultOnClose 依赖整个 ui 对象（全仓唯一），配合 :52-67 的 scroll/resize 监听 effect（依赖 onClose）导致任意 UI 设置变化都会重置 250ms 宽限期；src/hooks/useHotkeys.ts 的 keydown effect 也因 cycleTheme 依赖 settings 而每次设置变更重绑。改法：把 TextSelectionMenu.tsx:25 的依赖收窄为 [ui.setTextSelection]；useHotkeys 的 cycleTheme 改为从 ref 读取当前主题或在 effect 内用 settings.theme 派生（可选）。约束：不拆文件就不拆 Context 也可，不引入新依赖，严格 TS，不改快捷键行为。验收：type-check/lint/test 通过；新增/补充用例断言『UI 主题变化不导致 TextSelectionMenu 的 onClose 引用变化』（可用渲染计数或源码约束）。
```

## 批次 C-32 `F-D02-N01` TTSContext 的 contextValue 随每次进度落库重建（toggleTts 依赖整个 currentBook 对象），4 个 TTS 消费者被连带重渲染

- **严重度/分类**：LOW / 性能
- **位置**：`src/contexts/TTSContext.tsx:97-116,166-198`
- **历史状态**：新增（2026-09-07 记录“TTS 章节依赖改为明确的派生值”只修了自动停止 effect，docs/audit-findings.md:9，未覆盖 toggleTts 的 Context 值身份）
- **可直接粘贴的修复提示词**：

```text
背景：src/contexts/TTSContext.tsx:97-116 的 toggleTts 只使用 currentBook?.format，却把整个 currentBook 对象放进 useCallback 依赖（116 行），导致每次阅读进度落库（ReaderContext.tsx:119-133 重建 currentBook）都会让 toggleTts 换身份，进而重建 TTSContext 的 value（166-198 行），Header/TtsPlayer/TextSelectionMenu/useHotkeys 全部被连带重渲染。改法：把 toggleTts 依赖里的 currentBook 改为 currentBook?.format（实现代码无需改动）；如未来需要 bookId，再单独派生 currentBook?.id。不新增 Context，不动 TTS 服务与 ADR-0002。约束：严格 TS，不引入新依赖，不改公共行为。验收：type-check/lint/test 通过；新增用例『同一本书进度落库后 toggleTts 引用不变』。
```

## 批次 C-33 `F-D04-03` 三个标注/搜索 hook 的回调依赖整个 currentBook，每次进度落库重建 9 个回调并击穿 AnnotationsContext memo（影响被夸大，降级）

- **严重度/分类**：LOW / 性能
- **位置**：`src/hooks/useHighlights.ts:171-179`
- **历史状态**：历史遗留未修复
- **可直接粘贴的修复提示词**：

```text
useHighlights.ts:171-179、useBookmarks.ts:132/219-227、useDocumentSearch.ts:59 的 useCallback 依赖整个 currentBook 对象，而 ReaderContext.writePendingProgress（119-150）每次进度落库都无条件浅拷贝 currentBook（useMarkdownScrollProgress.ts:105 每次滚动还传 progress.toFixed(2) 作为 currentLocation），导致约每 1.5s 一次 9 个回调重建、AnnotationsContext 的 15 项 useMemo 失效。请把依赖收窄为标量：在三个 hook 内派生 const currentBookId = currentBook?.id; const currentBookFormat = currentBook?.format;，回调体改用这两个值，把对象依赖从依赖数组移除；useDocumentSearch 传给 searchDocument 的 book 参数用 useMemo(() => currentBook ? { id: currentBook.id, format: currentBook.format } : null, [currentBookId, currentBookFormat]) 构造稳定对象。约束：不改 hook 入参签名、不动 AnnotationsContextType 字段、不要修改 src/contexts/ReaderContext.tsx 与 src/hooks/useMarkdownScrollProgress.ts（M27 另一半由状态层/阅读器分区处理）。验收：新增用例断言「同一本书仅 readingProgress/currentLocation 变化时 handleAddHighlight、handleAddBookmark、handleSearch、handleSelectHighlight 引用稳定」（可参考 tests/hooks/useHighlights.test.ts 现有 harness）；npm run type-check、npm run lint、npm test 通过。
```

## 批次 C-34 `F-D01-10` 窗口加载失败无 catch：未处理 rejection，且无用户可见提示

- **严重度/分类**：LOW / 可维护性
- **位置**：`electron/main.ts:180-184`
- **历史状态**：新增（历史对抗性复审覆盖了导航/IPC 错误，未覆盖 load 失败）
- **可直接粘贴的修复提示词**：

```text
修复 electron/main.ts:180-184 的窗口加载失败处理：loadURL/loadFile 返回的 Promise 未 catch，dist 缺失或 dev server 不可达时会成为未处理 rejection（Electron 43/Node 22 默认可能退出主进程），用户只看到空白无边框窗口。请给两个分支加 .catch：console.error 记录、dialog.showErrorBox('启动失败', String(err))、app.quit()（dev 分支同样处理）；可顺带记录 render-process-gone。约束：不改窗口安全配置与 IPC，不新增依赖。验收：人为把 dist/index.html 改坏后启动应用能看到错误提示并退出；正常启动行为不变。
```

## 批次 C-35 `F-D02-07` isLoading 是死状态：对外暴露、参与 memo 依赖，但全应用零消费者，大文件打开期间无加载反馈

- **严重度/分类**：LOW / 可维护性
- **位置**：`src/contexts/ReaderContext.tsx:29,74,342,371（关联 src/hooks/useBookContentLoader.ts:62/90/120/173）`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
背景：src/contexts/ReaderContext.tsx:29/74/342/371 暴露并维护 isLoading，但 src/components 中 grep 零命中，大 EPUB 解析期间用户看不到任何反馈，同时 true/false 两次变更各触发一次全树重渲染；写入方 useBookContentLoader.ts:62/90/120/173 与 useBookFileActions.ts:671 均正常配对（被新加载顶替时由新加载置 false，不存在卡 true）。改法（推荐 a）：在 App.tsx 的 main 顶部或 Header 渲染一个 role="status" aria-live="polite" 的细进度条/“正在解析”提示，消费 useReader().isLoading，覆盖 loadEpubBlob 的 await 区间；若选择删除，则同步清理 ReaderContext 的字段/依赖与 useBookContentLoader/useBookFileActions 的注入参数。约束：不改解析器，不引入新依赖，严格 TS，不动 ADR-0002。验收：type-check/lint/test 通过；若选 (a) 补一条渲染断言（isLoading=true 时提示可见），若选 (b) 补源码扫描断言 src/components 不再出现 isLoading。
```

## 批次 C-36 `F-D03-05` 两条打开流水线（Electron payload / Web File）约 110 行近似复制且已语义漂移

- **严重度/分类**：LOW / 可维护性
- **位置**：`src/hooks/useBookFileActions.ts:180-315,317-420（关联 :240-245 vs :365-367；:248-265 vs :369-375；:267-300 vs :377-403；:329-336）`
- **历史状态**：历史条目关联（Lead 观察 #14 已记录同一重复事实；D12 F-D12-02 的主链路测试缺口与本条互补，不重复计数）
- **可直接粘贴的修复提示词**：

```text
采纳原修复提示词：重构 src/hooks/useBookFileActions.ts 两条近乎复制的打开流水线（openFilePayload 180-315 / handleFileLoaded 317-420），提取模块内 beginOpenSeq()、buildOpenMetadata(input)、persistLoadedBook(bookData, bookId) 三个 helper，两条路径只负责取得 fingerprint/content/blob 与可选 sourcePath；保持两个公开 handler 签名、toast 文案与 seq/墓碑行为不变，不引入依赖，严格 TS。验收：现有 useBookFileActions 用例全绿，并新增「两入口对同一内容生成相同 metadata/持久化结果」用例；npm run type-check、npm run lint、npm test 通过。
```

## 批次 C-37 `F-D04-06` useTocNavigation 的 scrollToSection 无任何消费者，resolveEpubTocJump 第三个形参从未使用

- **严重度/分类**：LOW / 可维护性
- **位置**：`src/hooks/useTocNavigation.ts:24-28,82-91,132`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
src/hooks/useTocNavigation.ts 返回的 scrollToSection 在全仓库没有任何消费者（只在 ReaderContext.tsx:53 接口声明与 322/356/385 的 useMemo 透传出现），且它绕过 selectTocItem 的 EPUB setPendingAnchor 逻辑；resolveEpubTocJump 的第三个形参 _currentChapterIndex 函数体从不使用。请删除 scrollToSection 及其在 ReaderContextType/useMemo 中的透传与相关 import，删除 _currentChapterIndex 形参，并同步更新 useTocNavigation.ts:111 的调用与 tests/hooks/useTocNavigation.test.ts:33/40/52 三处调用（顺带确认无“依赖当前章”的 JSDoc 暗示）。约束：不改 selectTocItem 行为、不动 EPUB 导航、不引入依赖。验收：grep -rn scrollToSection src tests 无残留；npm run type-check、npm run lint、npm test 全绿。
```

## 批次 C-38 `F-D04-07` useSettingsTts 在 useState/useEffect 之前 throw（条件式 hook 调用），且与 TTSContext 重复同步 settings

- **严重度/分类**：LOW / 可维护性
- **位置**：`src/hooks/useSettingsTts.ts:27-42,73-82`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
把 src/hooks/useSettingsTts.ts 的签名改为必填 useSettingsTts(options: UseSettingsTtsOptions): UseSettingsTtsResult（删除 useContext(UIContext) 兜底与 if (!settings) throw），由唯一调用点 src/components/SettingsModal.tsx:48 直接传 { settings, isOpen }；同时删除 useSettingsTts.ts:73-82 的 settings→ttsService 同步 effect（src/contexts/TTSContext.tsx:54-66 已全局同步，且 ttsService.setRate/setPitch/setVoiceByName 有等值短路），不要新增 syncFromSettings 之类的新 API。保留 loadVoices 与 ttsService.subscribe 逻辑及 voiceschanged 两条分支的对称 cleanup。约束：不改 UseSettingsTtsResult 字段、不改 ttsService 公共方法、不改 SettingsModal 对外 props。验收：tests/hooks/ 新增 useSettingsTts 用例覆盖「打开时加载 voices」「关闭时不挂 voiceschanged 监听且重开后不泄漏」「删同步 effect 后改语速仍通过 TTSContext 生效」；npm run type-check、npm run lint、npm test 全绿。
```

## 批次 C-39 `F-D09-10` HelpModal 是不可达死 UI，快捷键说明与 SettingsShortcutsTab 双份维护且内容已漂移

- **严重度/分类**：LOW / 可维护性
- **位置**：`src/components/HelpModal.tsx:5-9；src/App.tsx:174-176；src/hooks/useHotkeys.ts:103-107；src/contexts/UIContext.tsx:27-29/57/178-180`
- **历史状态**：新增（历史 M21 仅涉模态 a11y，未发现其不可达）
- **可直接粘贴的修复提示词**：

```text
采纳审查员提示词。补充清理清单：删除 HelpModal 时同时删 src/App.tsx:18/174-176、UIContext.tsx:27-29/57/178-180、useHotkeys.ts:11/14/103-107/122/144/147，并更新 tests/index.test.ts；若选方案 (a)，入口按钮带 aria-haspopup="dialog"，且与 F-D09-04 的 ModalShell 一起做。
```

## 批次 C-40 `F-D09-11` SettingsModal/MermaidModal 的 usePresence 退出动画不可达（父级 gate 同提交卸载子树，plan 002 标 DONE 但验收不成立）

- **严重度/分类**：LOW / 可维护性
- **位置**：`src/components/SettingsModal.tsx:45-46、66、71；src/components/MermaidModal.tsx:14、133、138；src/App.tsx:169-173；src/components/MarkdownViewer.tsx:185-194；src/hooks/useMermaidModal.ts:33-35；src/index.css:397-399；plans/002-modal-toast-exit.md:3/155-162`
- **历史状态**：新增（plan 002 标 DONE；D05 §4 第 8 条已把 MermaidModal 侧记作『产品级小瑕疵未单列』，合并时二选一）
- **可直接粘贴的修复提示词**：

```text
采纳审查员提示词。补充两种可行实现：① SettingsModal 直接删 App.tsx:169-173 的 {isSettingsOpen && …} gate；Mermaid 把 useMermaidModal 的 close 改为 setModalDiagram(prev => prev ? { ...prev, isOpen: false } : null)，MarkdownViewer 保持 {modalDiagram && …} 常挂，退出后再清 svgHtml/code（否则旧 SVG 常驻内存）。② 或保留两个 gate，删除 usePresence/data-exiting 并更新 plan 002 的验收条件。二选一，不要一半。保留 data-modal 与 Escape/overlay 语义，不引入依赖，严格 TS。验收：新增用例断言关闭时先出现 data-exiting="true" 再卸载（或按所选方案断言无死代码），跑 type-check/lint/test。
```

## 批次 C-41 `F-D09-14` Sidebar 渲染层遗留：option 硬编码深色 + 内联 style 违反 .cursorrules，与主题系统脱节

- **严重度/分类**：LOW / 可维护性
- **位置**：`src/components/Sidebar.tsx:483-506（options 488-505）、176-180（内联 style 179）`
- **历史状态**：历史遗留未修复（2026-09-01 L4/L5）
- **可直接粘贴的修复提示词**：

```text
采纳审查员提示词。option 的颜色类可直接删除并给 select 设 color-scheme: light dark；引导线用 border-current opacity-95 类替代内联 style。不改变选择器行为与布局，不引入依赖，严格 TS。验收：lint 与 type-check 通过，人工检查浅色主题 option/引导线使用主题色并记录在报告。
```

## 批次 C-42 `F-D10-07` MermaidDiagram.tsx 是生产路径未引用的死组件，真实 Mermaid 走 useMermaidHydration

- **严重度/分类**：LOW / 可维护性
- **位置**：`src/components/MermaidDiagram.tsx:9-56,83-89；关联 src/hooks/useMermaidHydration.ts:31-184、tests/components/components.test.ts:796-970`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
背景：src/components/MermaidDiagram.tsx 有一套自己的 requestId/迟到结果渲染语义，但全仓库没有生产代码引用它（真实 Mermaid 由 useMermaidHydration 扫描 .lumi-mermaid-container 后 innerHTML 注入），只有 tests/components/components.test.ts 的 M13/M12 用例在测它。改法：删除该组件与两个用例，新增 tests/hooks/useMermaidHydration.test.ts（登记到 tests/index.test.ts）覆盖 loading→success、失败错误占位与 .lumi-mermaid-retry-btn、主题切换重渲染、onLateSettled 不覆盖已 error 容器。约束：不改 mermaidService 公共 API 与 useMermaidHydration 签名，不引入依赖。验收：新用例覆盖 4 条路径、删除后无孤儿引用；type-check/lint/test 全绿。
```

## 批次 C-43 `F-D13-07` jsdom 全局注入在 5-6 个文件复制 10+ 处，安装集合不一致且异常路径会泄漏

- **严重度/分类**：LOW / 可维护性
- **位置**：`tests/contexts/ReaderContext.test.ts:94-158; tests/contexts/UIContext.test.ts:42-57,119-127; tests/components/components.test.ts:281-294,401-414,538-551,615-628,706-719,762-794; tests/components/FrontmatterPropertiesCard.test.ts:8-25; tests/components/ErrorBoundary.test.ts:8-21`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
tests 中 JSDOM 全局注入被复制 10+ 次且安装集合不一致（ReaderContext 9 项、Frontmatter 8 项、components/ErrorBoundary 6 项）；ReaderContext.test.ts:94-158 的 renderReaderHarness 在 try 之外改 window/document 等全局，import/渲染抛错时 cleanup 不会执行，污染后续文件；components.test.ts:762-794 用 require('jsdom')；所有 JSDOM window 几乎都不 close（全仓仅 2 处）。请新建 tests/helpers/jsdom.ts，导出 async installDomGlobals(): { dom, restore }，统一安装/恢复 9 项（window、document、HTMLElement、Node、MutationObserver、IS_REACT_ACT_ENVIRONMENT、requestAnimationFrame、cancelAnimationFrame、alert），helper 内部 try/finally 保证失败即恢复，restore 内 dom.window.close()；把 6 个相关测试文件改为 await import + try/finally（或 afterEach）调用，require('jsdom') 全部换成 await import。约束：不引入依赖、不改测试断言语义；验收：任一用例人为抛错不影响后续文件，type-check/lint/test 全绿。
```

## 批次 C-44 `F-D04-N02` 折叠按钮没有 aria-expanded，折叠状态对读屏不可判定

- **严重度/分类**：LOW / 无障碍
- **位置**：`src/hooks/useMarkdownFolding.ts:90-101`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
折叠按钮（src/services/markdownParser.ts:141 渲染的 .heading-fold-btn）缺少展开/折叠状态语义，src/hooks/useMarkdownFolding.ts:90-101 只写 data-section-folded 与视觉 class。请在 applyFoldToHeading 写入折叠状态后同步设置 headingEl.querySelector('.heading-fold-btn') 的 aria-expanded（折叠时为 "false"、展开时为 "true"，注意方向别写反），并在 markdownParser.ts:141 的初始按钮 HTML 上补 aria-expanded="true"。不要新增包装元素、不要改折叠算法、不要动 data-section-folded 的语义（它同时被 useMarkdownFolding 读取）、不引入依赖。验收：新增 tests/hooks/useMarkdownFolding.test.ts 用例「toggleFold 后按钮 aria-expanded 从 true 变 false 再变回 true」「内容重建后 restore 恢复折叠时 aria-expanded 同步为 false」；npm run type-check、npm run lint、npm test 全绿。
```

## 批次 C-45 `F-D09-12` Header 三个窗口控制按钮 focus:outline-none 且无替代焦点环、12×12px 点击目标、图标仅 hover 可见

- **严重度/分类**：LOW / 无障碍
- **位置**：`src/components/Header.tsx:173-245（focus:outline-none 183/208/234；SVG opacity-0 group-hover/traffic:opacity-100 187/212/238）`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
采纳审查员提示词。补充：最大化按钮的 aria-label 改为 {isMaximized ? '还原窗口' : '最大化窗口'}（当前只有 title 随状态变化）；focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current。保留 aria-label、title 与 IPC 调用，不改变布局，不引入依赖，严格 TS。验收：新增 Header 渲染用例断言按钮可聚焦且含可访问名称、最大化时 aria-label 为还原，跑 type-check/lint/test。
```

## 批次 C-46 `F-D09-N01` Sidebar 的目录筛选/全文搜索/颜色筛选控件只有 placeholder 或选项文本，没有可访问名称

- **严重度/分类**：LOW / 无障碍
- **位置**：`src/components/Sidebar.tsx:327-341、423-448、483-506`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
给 src/components/Sidebar.tsx 的 TOC 筛选输入（327-333）、全文搜索输入（423-430）、笔记颜色 select（483-506）补 aria-label（分别为『筛选目录章节』『搜索文档全文』『按高亮颜色筛选笔记』），两个 ✕ 清空按钮补 aria-label（『清空筛选』『清空搜索』）。placeholder 保留不变。不改布局、行为与数据来源，不引入依赖，严格 TS。验收：新增 jsdom 用例断言三个控件与两个清空按钮都有可访问名称，跑 type-check/lint/test。
```

## 批次 C-47 `F-D10-09` 阅读交互层无障碍缺口（历史 L34 仍未修复）：TTS 4 个图标按钮仅 title、Frontmatter 折叠无 aria-expanded、工具栏无 role/焦点/Escape、分页按钮缺 type

- **严重度/分类**：LOW / 无障碍
- **位置**：`src/components/TtsPlayer.tsx:76-112、src/components/markdown/FrontmatterPropertiesCard.tsx:33-37、src/components/TextSelectionMenu.tsx:146-153、src/components/epub/EpubChapterPagination.tsx:32-58`
- **历史状态**：历史遗留未修复（L34，code-review-2026-09-01.md:666）
- **可直接粘贴的修复提示词**：

```text
背景：src/components/TtsPlayer.tsx:76-112 的 4 个图标按钮（上一句/播放暂停/下一句/停止）只有 title 没有 aria-label（历史 L34 已指出，HEAD 未修）；FrontmatterPropertiesCard.tsx:33-37 折叠按钮不暴露 aria-expanded；TextSelectionMenu.tsx:146-153 浮层没有 role=toolbar、不接管焦点、没有 Escape 关闭；EpubChapterPagination.tsx:32-58 两个 button 缺 type=button。改法：给 TTS 4 个按钮补中文 aria-label（播放暂停用动态 label，不加 aria-pressed），语速按钮补 aria-pressed；Frontmatter 补 aria-expanded 与 aria-controls；工具栏加 role=toolbar aria-label、打开时聚焦首个按钮、Escape 关闭；分页按钮补 type=button。约束：不改视觉类名与交互，不引入依赖，不改公共 props。验收：新增 jsdom 用例断言 TTS 按钮具备可访问名称、折叠后 aria-expanded=false、工具栏存在 role=toolbar；type-check/lint/test 全绿。
```

## 批次 C-48 `F-D13-08` 组件测试零可访问性断言；FrontmatterPropertiesCard 折叠交互未被驱动

- **严重度/分类**：LOW / 无障碍
- **位置**：`tests/components/components.test.ts:1-1181; tests/components/FrontmatterPropertiesCard.test.ts:54-98; tests/components/ErrorBoundary.test.ts:51-66; src/components/markdown/FrontmatterPropertiesCard.tsx:33-37,67`
- **历史状态**：历史条目关联
- **可直接粘贴的修复提示词**：

```text
组件测试全部只断言 textContent/innerHTML/class，tests 内 aria-/role/tabIndex/focus 命中为 0；FrontmatterPropertiesCard 的折叠按钮从未被点击，且组件本身缺少 aria-expanded/aria-controls。请在现有 createRoot 测试内补无障碍断言：Frontmatter 先给按钮加 aria-expanded={isOpen}/aria-controls，测试点击后断言 aria-expanded 翻转、body 开合类正确；MermaidModal 补 role="dialog"/aria-modal 并断言 Escape/关闭按钮可关闭；ErrorBoundary fallback 按钮断言 type=button 与可点击；ToastHost 若纳入本次范围则补 role=status/aria-live 断言。约束：不引入 testing-library 或新依赖，不改组件公共 API（仅补 ARIA 属性）；验收：删除任一 ARIA 属性或键盘处理时测试失败，type-check/lint/test 全绿。
```

## 批次 C-49 `F-D11-07` CSP 守护用例锁死了当前指令清单：它会把「缺 frame-ancestors/frame-src」认证为预期

- **严重度/分类**：LOW / 测试
- **位置**：`tests/services/electron.test.ts:179-212`
- **历史状态**：与历史 M12/M14 相关（audit-findings.md:357 记录 CSP 用例扩展；缺口本身仍存在）
- **可直接粘贴的修复提示词**：

```text
tests/services/electron.test.ts:179-212 用精确字符串清单断言 index.html 的 CSP，把当前缺失 frame-ancestors/frame-src 的指令集固化为「预期」，且无法区分放宽与收紧。请改为把 CSP 解析成 directive→token 映射后做性质断言：object-src 必须为 'none'、img-src 只允许 'self' data: blob:、connect-src 不得含 http/https/ws、script-src 不得含 'unsafe-inline'/'unsafe-eval'，并显式要求 frame-ancestors 'none' 与 frame-src 'none'（该条在 HEAD 上应失败，作为 M12 修复的红色锚点；若本轮不动 index.html，请用 test(..., { todo: 'M12 未修复' }) 明确标注）。保留现有的 img-src 精确断言（:187-191）与 connect-src 负向断言（:207-211）。约束：只改测试，不改 CSP 本身、不加依赖。验收：把 img-src 加 https: 或去掉 object-src 或压低 frame-ancestors 都会让用例失败，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 C-50 `F-D11-08` console.warn 零告警断言在 search 用例里是空转的（mismatch 告警分支不可达）

- **严重度/分类**：LOW / 测试
- **位置**：`tests/services/search.test.ts:127-135`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
tests/services/search.test.ts:127-135 调用 injectHighlightsSafely(parsed.html, [], 'energy', 'markdown') 时没有传第 5 参 expectedMatchCount，而 src/utils/documentStream.ts:367 的 mismatch 告警以 expectedMatchCount !== undefined 为前提，因此 assert.equal(warnMock.mock.callCount(), 0) 无法覆盖该告警（它只能捕获 documentStream.ts:198-204 的保护令牌不配对其他告警）。请把该调用改为传入 searchResults.length 后再断言零告警（与同文件 :389-394、:471-478 一致），或在删除该段的同时注释说明告警分支的可达条件。约束：只改测试，不改 injectHighlightsSafely 签名与告警逻辑。验收：把 searchDocument 的计数改成错误值能让该断言失败，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 C-51 `F-D11-09` 「链接协议匹配器」在测试内被重新实现了一遍：断言对象是测试自己的箭头函数

- **严重度/分类**：LOW / 测试
- **位置**：`tests/services/markdownParser.test.ts:396-408`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
tests/services/markdownParser.test.ts:396-408 在测试体内自定义了 isExternalOrAppUrl 并对它做 5 条断言，从未引用生产实现 src/utils/linkUtils.ts:9-20 的 isExternalHref，因此断言是自证且语义与生产不同（生产做 scheme 小写归一与合法性校验）。请删除本地箭头函数，改用 isExternalHref 并补 'MAILTO:a@b'（应 true）与 'javascript:alert(1)'、'file:///etc/passwd'（应 false）；本用例前半段对 parseMarkdown 输出 href="mailto:..."/"tel:..." 的断言保留。约束：只改测试、不复制 tests/utils/linkUtils.test.ts 已有用例、不加依赖。验收：把 isExternalHref 改成恒 false 能让新断言失败，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 C-52 `F-D11-10` EPUB 解析失败路径的 blob 回收没有任何「已产生 blob 后失败」的用例

- **严重度/分类**：LOW / 测试
- **位置**：`tests/services/epubParser.test.ts:903-998`
- **历史状态**：与历史「Blob URL 泄漏已核查无问题」结论相关（code-review-2026-09-01.md:687），该结论只对成功路径成立
- **可直接粘贴的修复提示词**：

```text
tests/services/epubParser.test.ts 中唯一能产生 blob 后再失败的用例并不存在：test '91'（:903-998）走到 src/services/epubParser.ts:697-700 的失败回收，但夹具没有 cover-image/图片且 revokeObjectURL 是空函数（:914），删除 cleanupEpubBlobUrls(blobUrls) 也不会失败；[S4] 用例（:1309）也走同一 catch，但同样没有 blob。请给 test '91' 的夹具加一个 properties="cover-image" 的有效 PNG 与一个正文章节图片，把 createObjectURL 记为数组、revokeObjectURL 记为集合，断言 parseEpub reject 后所有已创建的 blob URL 都被恰好回收一次（集合相等）；同时把 test('45. …') 里已建立但从未断言的 revokedUrls（:428-433）接上断言或删除。约束：不改 parseEpub 的清理逻辑与返回结构、不加依赖。验收：删除 :698 的调用会让用例失败，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 C-53 `F-D11-11` EPUB 夹具在 1,351 行里手工重复 10 份，任何 OPF/container 结构调整要改 10 处

- **严重度/分类**：LOW / 测试
- **位置**：`tests/services/epubParser.test.ts:185-215`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
tests/services/epubParser.test.ts 在 10 个用例里逐字复制 META-INF/container.xml 与 OEBPS/content.opf 模板（:188、:444、:584、:677、:765、:836、:924、:1036、:1136、:1194，另有 :1275 的局部 makeEpub），字段已经开始漂移。请抽出 buildEpub({ title, author, manifestItems, spineIdrefs, files }) 与 installEpubBrowserStubs() 两个 helper（复用文件内 :1107-1125 与 :1272-1285 的写法），把各用例改为只声明差异；顺手用 helper 补一个「缺 dc:title 时回退 未知书名」的用例。约束：不改任何断言语义、不改 parseEpub 实现、不加依赖。验收：所有原用例断言保持不变且全绿，npm run type-check、npm run lint、npm test 通过。
```

## 批次 C-54 `F-D11-12` TTS「章节切换停止播放」用例是自证式：测试自己调用 stop() 再断言 stop 被调用

- **严重度/分类**：LOW / 测试
- **位置**：`tests/services/tts.test.ts:243-291`
- **历史状态**：与历史 New Bug 4.1 / TTS 停止语义相关；该用例自加入起就未真正触达调用方
- **可直接粘贴的修复提示词**：

```text
tests/services/tts.test.ts:243-291 的用例标题是「EPUB 章节切换或切书停止 TTS (New Bug 4.1)」，但 :270-275 只是把 ttsService.stop 换成计数包装，:283 由用例自己调用 ttsService.stop()，:285 再断言 stopCallCount >= 1——断言由测试自身满足，与章节切换无关；删除切书停止朗读的调用方逻辑这条用例仍然全绿。请删除 spy 包装与 :285 断言，改为在真实的切书/切章调用点驱动一次切换并断言 ttsService.getState().isPlaying === false；若该调用点不在本文件可测范围（属 Context 层），则把用例改名为「stop() 后播放状态归零」并移除 New Bug 4.1 的标题承诺。约束：只改测试、不新增测试文件（避免触碰 tests/index.test.ts 注册守卫）、不加依赖。验收：删除「切书 → stop」调用会让新用例失败，npm run type-check、npm run lint、npm test 全绿。
```

## 批次 C-55 `F-D12-06` useBookmarks 成功用例用已废弃的 alert 桩断言无失败提示，toastBus 未观测

- **严重度/分类**：LOW / 测试
- **位置**：`tests/hooks/useBookmarks.test.ts:69-70,158-165; tests/hooks/useHighlights.test.ts:81-82; src/hooks/useBookmarks.ts:9,120,126`
- **历史状态**：历史遗留未修复（第五轮 alert→toast 迁移见 docs/audit-findings.md:392-393）
- **可直接粘贴的修复提示词**：

```text
修正 useBookmarks 成功用例：subscribeToast 后在 handleAddBookmark 成功期间断言没有包含「失败」或「未保存」的 toast；删除 globalThis.alert 桩（Harness :69-70）与成功用例 :159-165 的 alert 记录器，同步删除 useHighlights.test.ts:81-82 的死桩。另补：StorageService.saveBookmark 抛错时断言「保存书签失败」toast；handleDeleteBookmark 抛错时断言「删除书签失败」toast。只改测试，不改源码。验收：临时让成功路径多弹一条失败 toast 时新断言红。
```

## 批次 C-56 `F-D12-07` useHighlights 写队列串行用例依赖 20-30ms vs 60-80ms 真实计时，慢 CI 易 flaky

- **严重度/分类**：LOW / 测试
- **位置**：`tests/hooks/useHighlights.test.ts:181-200,242-259,339-342; src/utils/writeQueue.ts:26-63`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
把 useHighlights 的两个写队列串行用例改为确定性屏障：先入队一个 await gate 的任务，在 started resolve 后发起 handleAddHighlight；断言写入 promise 尚未 settle 且 StorageService 中尚无记录；release 后 await 完成并断言落库。删除 20/30/60/80ms 的 sleep 竞争与 slowDone 断言；不要为测试改生产队列 API。验收：在慢 CI/人为阻塞事件循环时不再误报，且队列真正并行化时新断言会红；type-check/lint/test 通过。
```

## 批次 C-57 `F-D12-08` useMarkdownScrollProgress 恢复用例只证明再次调度 100ms 定时器，未证明旧定时器被取消

- **严重度/分类**：LOW / 测试
- **位置**：`tests/hooks/useMarkdownScrollProgress.test.ts:27-36,87-100; src/hooks/useMarkdownScrollProgress.ts:154-167; src/hooks/useSafeTimeout.ts:17-32`
- **历史状态**：新增（与 M28 相邻，但不是同一条回归）
- **可直接粘贴的修复提示词**：

```text
重写 useMarkdownScrollProgress 恢复用例，不要用 ms===100 计数或硬编码 100ms。把 globalThis.setTimeout 换成记录器（保存 fn/ms，测试内手动调用，等待仍用原 setTimeout），首次渲染后记录第一个 restore 回调，contentVersion 变化后记录第二个；断言确实存在第二个恢复回调（不依赖具体延时），把 scrollHeight 从 600 改 1000 后依次执行回调并断言 scrollTop 为 450。不要在本用例加入「用户滚动后仍保持 700」的红断言，除非同批修复源码 effect cleanup；该行为另开源码条目。验收：删除 contentVersion 依赖或恢复不再重调度时新用例红；type-check/lint/test 通过。
```

## 批次 C-58 `F-D12-09` useMarkdownTaskList 的普通 checkbox 忽略用例断言过弱，且事件绑定方式非生产委托

- **严重度/分类**：LOW / 测试
- **位置**：`tests/hooks/useMarkdownTaskList.test.ts:121-126,173-190; src/hooks/useMarkdownTaskList.ts:56-79; src/hooks/useMarkdownContentEvents.ts:252-253`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
修正 useMarkdownTaskList 的负向用例：change 前记录所有 .task-list-checkbox.checked 与 .task-content 的 class 快照，向 .plain-checkbox 派发冒泡 change 后断言所有任务状态完全不变（不是只看 plainCheckbox 自己）。把 handleTaskChange 只挂一次到容器 contentRef（与 useMarkdownContentEvents 的生产委托一致，重渲染后重新挂），再驱动勾选/取消与 restore；保留 resetKey 与 restore 用例。只改测试，不改 hook。验收：让 handleTaskChange 对非任务 change 误清空 taskState 或误加 line-through 时新断言红。
```

## 批次 C-59 `F-D12-10` 15 个 hook 测试复制约 300 行 JSDOM 装置，13/14 个 JSDOM 文件不关闭 window，清理无统一断言

- **严重度/分类**：LOW / 测试
- **位置**：`tests/hooks/useBookmarks.test.ts:45-70; tests/hooks/useDocumentSearch.test.ts:34-56; tests/hooks/useHighlights.test.ts:57-82; tests/hooks/useHotkeys.test.ts:71; src/utils/exporter.ts:59-69`
- **历史状态**：历史遗留未修复（docs/audit-findings.md:13；与另一分区的 JSDOM helper 观察同源）
- **可直接粘贴的修复提示词**：

```text
抽取 tests/helpers/jsdomHarness.ts：统一创建 JSDOM、注入/恢复 window/document/HTMLElement/Node/MutationObserver/requestAnimationFrame/cancelAnimationFrame/IS_REACT_ACT_ENVIRONMENT，返回 render/act/unmount/close。迁移 14 个使用 JSDOM 的 hook 测试（useTocNavigation 无 DOM，不迁移），cleanup 中 root.unmount() 后调用 dom.window.close()；对 scroll-progress、mermaid、epub-navigation 增加卸载后 rAF/定时器/observer/listener 的计数断言。不要把这个改动当作 2 分钟退出等待的修复：历史等待未复测，现有证据指向 src/utils/exporter.ts:59-69 的 120s revoke timer（tests/utils/exporter.test.ts 未清理/推进），另案处理。验收：现有用例断言不变且全绿；删除任一 close/cleanup 后新断言红。
```

## 批次 C-60 `F-D13-05` 所有 Context/组件测试脱离 React.StrictMode，开发期双挂载语义无覆盖

- **严重度/分类**：LOW / 测试
- **位置**：`src/main.tsx:33-38; tests/contexts/ReaderContext.test.ts:133-137; tests/contexts/UIContext.test.ts:84-99; tests/components/components.test.ts:330-332,568-571,660-662`
- **历史状态**：历史条目关联
- **可直接粘贴的修复提示词**：

```text
src/main.tsx:33-38 用 React.StrictMode 包裹 App，但 tests/contexts 与 tests/components 全部直接 createRoot 渲染、没有 StrictMode（grep 为 0），开发期的双挂载语义没有覆盖。注意：StrictMode 不会在两次 effect 调用之间重渲染，所以 UIContext 的 cycleTheme 不会前进两格；真正会暴露的是 UIProvider 的 load effect 被跑两次（src/contexts/UIContext.tsx:62-74）——第二次 getSettings resolve 时 pendingRef 已被第一次清空，会用库里的旧值覆盖 pending 合并结果。请新增 StrictMode harness：① 断言两次 getSettings 后 settings 收敛、saveSettings 不重复写（先修源码的双加载合并，再锁测试）；② ReaderProvider 初始 mount 的模拟 cleanup 调用 flushPendingProgress/releaseActiveBlobUrls 后，后续正常加载的 Resource/Progress 不被误释放或重复 toast；③ getAllBooks 双调用后 books 无重复。约束：不引入 testing-library，保持 Node Test Runner；验收：新用例在无 StrictMode 下也通过，修复双加载竞态后 strict 版通过，type-check/lint/test 全绿。
```

## 批次 C-61 `F-D13-09` readerNavigation 两条导航查找用例走错分支：CSS.escape 路径从未执行，querySearchHighlightElement 只在无 DOM 下断言

- **严重度/分类**：LOW / 测试
- **位置**：`tests/utils/readerNavigation.test.ts:4-21,97-102; src/utils/readerNavigation.ts:79-99`
- **历史状态**：历史条目关联
- **可直接粘贴的修复提示词**：

```text
tests/utils/readerNavigation.test.ts:4-21 只把 jsdom 的 document 注入全局、没有注入 CSS，而 src/utils/readerNavigation.ts:80-91 在 typeof CSS !== 'undefined' 时走 CSS.escape 的 querySelector 分支，所以这条“选择器元字符”用例实际只测了 Array.find 回退分支：把 CSS.escape(highlightId) 改成裸插值仍全绿。tests/utils/readerNavigation.test.ts:97-102 也在 typeof document === 'undefined' 的 Node 环境里断言 querySearchHighlightElement(999) === null，函数在 :97 提前返回，:98 的真实选择器分支完全没执行：把它改成“找不到回退第一个 mark”也会全绿。请：① 注入 globalThis.CSS = dom.window.CSS（finally 恢复）后再跑元字符用例，并断言确实走了 CSS.escape 分支（可 spy querySelectorAll 未被调用）；② 用真实 JSDOM 造两个 mark.search-highlight[data-search-index="0"/"1"]，断言查 index 1 返回第二个、查 999 返回 null 不回退首个；③ 无 DOM 的 null 断言保留为独立小用例。约束：不改被测算法的公共签名、不引入依赖；验收：把上述两处源码改坏时新用例必须失败，type-check/lint/test 全绿。
```

## 批次 C-62 `F-D01-08` type-check 门禁不覆盖 tests/，build 脚本不覆盖 electron/（与 D12 F-D12-N99 同根因，合并保留）

- **严重度/分类**：LOW / 工程化
- **位置**：`package.json:12,18、tsconfig.json:23、tsconfig.electron.json:18、tsconfig.node.json:9`
- **历史状态**：新增（L14 只提覆盖率/体积门槛；与 D12 F-D12-N99 同根因，合并后只保留一条实施）
- **可直接粘贴的修复提示词**：

```text
新增 tsconfig.test.json（extends tsconfig.json，include 增加 tests，compilerOptions.types 加 node），把 package.json 的 type-check 改为四个 tsc（src/node/electron/tests）；先修 tests/hooks/useDocumentSearch.test.ts 与 useHighlights.test.ts 的 renderHarness 返回类型（补 run），再修 tsc 报出的其余测试类型错误；把 build 改为先跑 type-check 再 vite build（或在 electron:build* 前显式串 type-check）。不改运行时测试逻辑、不引入依赖。验收：故意把某个测试 helper 的返回类型改错时 type-check 失败；npm run type-check / lint / test 全绿。
```

## 批次 C-63 `F-D01-11` 安装器位图硬编码版本号 VER 1.0.0，与 package.json 的 1.1.0 漂移（生成器为 ESM，路径/脚本数需修正）

- **严重度/分类**：LOW / 工程化
- **位置**：`build/generate-installer-assets.js:230（关联 package.json:4、build/installerSidebar.bmp）`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
修复安装器位图的版本漂移：build/generate-installer-assets.js:230 硬编码 VER 1.0.0，而 package.json 版本是 1.1.0；该脚本是 ESM 且未被任何 npm script 调用。请改为从 ../package.json 读取 version（ESM 用 fs.readFileSync(new URL('../package.json', import.meta.url)) 或 npm_package_version），重新生成 installerSidebar/uninstallerSidebar/installerHeader 三个 BMP 并提交；把本脚本与 scripts/generate-icons.mjs 分别接入 electron:build* 前置步骤（两者是不同脚本）。约束：不改 NSIS 选项、不改产品名与位图尺寸。验收：安装向导显示 1.1.0 或不再显示版本号；三个 BMP 尺寸仍为 164×314/164×314/150×57。
```

## 批次 C-64 `F-D01-N02` build/installer.nsh 用 HKCR 写右键菜单，与 perMachine:false 的 per-user 安装器作用域冲突（待 Windows 实测）

- **严重度/分类**：LOW / 工程化
- **位置**：`build/installer.nsh:15-31；package.json:141-159（perMachine:false）`
- **历史状态**：新增（D01 §4.18 已把它降级为观察项「未实机验证、不列缺陷」；本轮认为静态作用域冲突已足够明确，作为待实测 LOW 补入）
- **可直接粘贴的修复提示词**：

```text
修复 build/installer.nsh：customInstall/customUnInstall 现在写 HKCR\SystemFileAssociations\...，但 package.json 的 nsis.perMachine 为 false，per-user 安装器以普通用户权限运行，写 HKCR（机器范围）可能被拒绝或重定向，导致右键菜单不出现。请把 4 组 HKCR 改为 SHELL_CONTEXT\Software\Classes\SystemFileAssociations\...（与 electron-builder 自带 FileAssociation.nsh 的 SHCTX 语义一致），或改为 HKCU\Software\Classes\...；卸载宏同步。约束：不改文件关联配置、productName、图标与安装选项；不引入依赖。验收：Windows 上 per-user 安装后 .md/.markdown/.epub/.txt 右键出现「使用 LumiRead 阅读」，卸载后消失；安装日志无注册表写入错误。
```

## 批次 C-65 `F-D12-N99` tests/ 未被任何 tsconfig 覆盖，测试代码从未过类型门禁

- **严重度/分类**：LOW / 工程化
- **位置**：`tsconfig.json:23; tsconfig.node.json:9; tsconfig.electron.json:18; package.json:18; tests/hooks/useDocumentSearch.test.ts:29-33,86-90,125; tests/hooks/useHighlights.test.ts:52-56,119`
- **历史状态**：新增（工程化缺口，历史审计未见记录）
- **可直接粘贴的修复提示词**：

```text
新增 tsconfig.test.json（extends tsconfig.json，include 增加 tests，compilerOptions.types 加 node），把 package.json 的 type-check 改为四个 tsc（src/node/electron/tests）。先修 tests/hooks/useDocumentSearch.test.ts 与 useHighlights.test.ts 的 renderHarness 返回类型（补 run），再修 tsc 报出的其余测试类型错误；不改运行时测试逻辑、不引入依赖。验收：故意把某个测试 helper 的返回类型改错时 type-check 失败；npm run type-check / lint / test 全绿。
```

## 批次 C-66 `F-D13-06` 测试入口守卫只校验文件存在，不校验“每个文件至少一个用例/无跳过”，且不识别 .test.tsx

- **严重度/分类**：LOW / 工程化
- **位置**：`tests/index.test.ts:59-71,73-94`
- **历史状态**：历史条目关联
- **可直接粘贴的修复提示词**：

```text
tests/index.test.ts 的注册守卫只比较文件名集合：文件被清空、全部 test.skip、新增 .test.tsx 都能静默通过；且 :57,62 用 basename 排除自身，子目录里名为 index.test.ts 的文件也会永远不跑；注册表重复项未检查；入口没有汇总断言。请扩展：扫描正则改为 /\.test\.(ts|tsx|js|jsx)$/；对每个登记文件 readFileSync 校验至少含一个 test( 或 it( 调用，禁止 test.skip(/describe.skip(/test.only/；自身判定改为相对路径 === 'index.test.ts'；对注册表去重与排序检查；入口结束输出一条注册文件数日志。守卫报错信息继续保持可行动（列出具体文件与原因）。不要改测试运行方式与退出码语义，不要引入依赖；验收：临时清空一个已登记文件或用 skip、或新增 tests/hooks/index.test.ts 时守卫必须失败，恢复正常后 npm test 通过。
```

## 批次 C-67 `F-D02-04` flushPendingProgress 消费全局队列 failure，把高亮/书签/整书保存失败误报为“阅读进度保存失败”

- **严重度/分类**：LOW / 可观测性
- **位置**：`src/contexts/ReaderContext.tsx:165-173（关联 src/utils/writeQueue.ts:55-75、src/hooks/useHighlights.ts:146-148）`
- **历史状态**：新增（历史 M5/M6 的 flush 报告失败修复的边界遗漏；docs/audit-findings.md:26-27）
- **可直接粘贴的修复提示词**：

```text
背景：src/contexts/ReaderContext.tsx:165-173 的 flushPendingProgress 用 flush().catch(reportWriteFailure) 消费全局写队列最近一次失败，而 src/utils/writeQueue.ts:55-75 的 failure 与来源无关；高亮/书签/整书保存失败后，下一次 pagehide/换书会误报「阅读进度保存失败」。改法：flush 只做等待屏障并吞掉失败（return serializedWriteQueue.flush().catch(err => console.warn(...))），保留 run(writePendingProgress).catch(reportWriteFailure)，使进度失败仍被上报一次；同步把文案改为「部分阅读数据保存失败」。约束：flushPendingProgress 返回的 Promise 必须永不 reject（调用方 await 后继续导航），不引入新依赖，严格 TS。验收：type-check/lint/test 通过；新增用例『高亮写失败后紧接着 flushPendingProgress 不弹进度失败提示、失败只被消费一次』。
```

## 批次 C-68 `F-D02-05` settings 校验回退过粗且完全静默：单字段损坏丢弃全部用户设置，且被测试固化为预期

- **严重度/分类**：LOW / 数据一致性
- **位置**：`src/schemas/reader.ts:4-20,77-80（关联 src/services/storage.ts:343-350、tests/utils/schemas.test.ts:8-9）`
- **历史状态**：新增（历史审计未涉及 settings 的字段级回退粒度；当前“全丢弃”行为源自 docs/superpowers/plans/2026-08-24-runtime-library-hardening.md:166-199 的 TDD 计划，修复需同步改该断言）
- **可直接粘贴的修复提示词**：

```text
背景：src/schemas/reader.ts 的 settingsSchema 13 个字段全 optional，parseSettings（77-80 行）safeParse 一失败即返回 {}，src/services/storage.ts:343-350 的 getSettings 静默回落 DEFAULT_SETTINGS（无 warn 无 toast），导致单字段损坏就把主题/字号/TTS 参数全部重置；tests/utils/schemas.test.ts:9 还把“全丢弃”写成断言。改法：按字段独立校验并逐键收集，只处理输入对象中真实存在的键（Object.prototype.hasOwnProperty.call(value,key)），非法字段丢弃并 console.warn('settings: dropped invalid field', key)，全非法再回落 {}；同时把测试断言改为“非法字段丢弃、其余字段保留”。约束：不改 DEFAULT_SETTINGS 与 ReaderSettings 类型，不引入新依赖，严格 TS。验收：type-check/lint/test 通过；新增用例『{theme:'dark', fontSize:'20'} → {theme:'dark'}』『{fontSize:12, lineHeight:99} → {fontSize:12}』。
```

## 批次 C-69 `F-D03-03` 书架刷新/示例读取/select 保存失败仍静默（两条书架静默 return 已与 F-D07-N01 去重合并）

- **严重度/分类**：LOW / 错误处理
- **位置**：`src/hooks/useBookFileActions.ts:157-169、462-465、520-523、641-644（被合并的 599-600、620-623）`
- **历史状态**：新增（:599/:620-623 与 V07 F-D07-N01 同根因，合并到该条；其余静默路径为本条独有）
- **可直接粘贴的修复提示词**：

```text
修复打开/刷新/保存失败静默：src/hooks/useBookFileActions.ts:599（books 记录缺失）与 :620-623（rawContent/epubBlob 均缺失）两条 return 已由 F-D07-N01 认领，不要重复实现；请为本条补前三处用户反馈——refreshBooks catch（:164-166，「书架刷新失败，请重试」）、handleOpenSampleMd catch（:462-465）与 handleOpenSampleEpub catch（:520-523，「示例读取失败，请重试」）、handleSelectBook 整书写回 catch（:642-644，「书籍保存失败，请重试」），全部保留 console.error。注意 handleFileLoaded 的 await StorageService.getBookMeta（:366）与 openFilePayload 的 :236/:240 在 try 外，只能靠调用方 catch 兜底，不能据此认为静默 return 已有提示。不改 handler 签名、不新增依赖、严格 TS。验收：新增用例覆盖 refreshBooks 失败/示例读取失败/select 保存失败各一条 toast；npm run type-check、npm run lint、npm test 通过。
```

## 批次 C-70 `F-D05-07` 内容事件委托对不可信 data-* 直接 decodeURIComponent，畸形百分号抛 URIError

- **严重度/分类**：LOW / 健壮性
- **位置**：`src/hooks/useMarkdownContentEvents.ts:56,78,162-163`
- **历史状态**：新增
- **可直接粘贴的修复提示词**：

```text
src/hooks/useMarkdownContentEvents.ts 中 decodeURIComponent(getAttribute('data-code'))、data-wikilink-doc/heading 未捕获畸形百分号（如 %E0%A4%A），点击时抛 URIError 变未处理 rejection。新增 safeDecodeURIComponent（try/catch 返回原串）并替换 L56/78/162/163，与同文件 L105-109、useMermaidHydration 的解码策略统一；src/components/markdown/MarkdownViewerContent.tsx:33-34 的 decodeURIComponent 同步改用该 helper。补一个畸形 data-wikilink 属性的 jsdom 用例断言不抛错、不导航。验收：type-check、lint、npm test 通过。
```

## 批次 C-71 `F-D06-06` EPUB NAV/NCX 解码失败会中止整书解析（章节已降级），且目录递归无深度上限

- **严重度/分类**：LOW / 健壮性
- **位置**：`src/services/epubParser.ts:384-471`
- **历史状态**：新增（历史 L6 只覆盖全章/单章损坏；M34 深度上限只作用于 callouts）
- **可直接粘贴的修复提示词**：

```text
修复 src/services/epubParser.ts 的目录解析降级：NAV（388）与 NCX（435）的 decodeZipText 未包 try/catch，单条目录文件损坏或超预算会中止整书；parseNavList/parseNcxPoint 递归无深度上限。为两者加 try/catch（失败 warn 后继续走 NCX 或 spine TOC），并增加 MAX_TOC_NESTING_DEPTH（如 50）与最大节点数，超限停止下钻并按普通条目输出；章节级降级语义不变。注意预算错误与解码损坏分开（预算错误按 F-D06-01 处理，不静默降级）。补 mock nav.xhtml 的 async reject 后 parseEpub 仍成功且 TOC 回退的用例，以及 >200 层嵌套不抛 RangeError 的用例；npm run type-check / lint / test 通过。
```
