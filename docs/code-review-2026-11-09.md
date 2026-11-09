# LumiRead 全面代码审查报告（2026-11-09）

- **审查日期**：2026-11-09
- **审查基线**：`c8b37ec4bd6086a6ec8a149466ac84db4297438c`（2026-09-07，`dev` 分支，工作区干净）
- **项目版本**：LumiRead 1.1.0 "Lumen Mentis"
- **审查范围**：`src/`、`electron/`、`shared/`、`tests/`、构建/CI/打包配置、依赖树（147 个 .ts/.tsx/.css/.js 文件，24,109 行，不含字体资源）
- **配套文档**：
  - [代码逻辑总览](code-logic-2026-11-09.md)（每个模块的职责、数据流、不变量、错误路径）
  - [修复提示词手册](fix-prompts-2026-11-09.md)（129 条发现对应的可直接粘贴提示词，按批次组织）
- **审查方法**：
  1. **门禁实测**：`npm ci` → `type-check` → `lint` → `test` → `build` → `npm audit`（结果见 §2；全部由 Lead 实跑）
  2. **13 个分区审查代理**逐文件深读（Electron 边界、状态层、文件管线、标注/搜索、交互 hooks、解析器、运行时服务、工具管线、UI 组件、Viewer/样式、三组测试质量）
  3. **13 个对抗复核代理**逐条复核：打开 HEAD 代码验证行号/引用/触发路径/上游防御/严重度/修复可行性，报告的结论共经历 **62 条修正、0 条整条证伪（分区内）**；Lead 另外独立复核并修正了 2 处跨分区误报（见附录 D）
  4. **Lead 独立深读**核心文件（ReaderContext、useBookFileActions、storage、documentStream、epubParser、tts、Sidebar、App 等），并对关键结论做可执行探针验证（DOMPurify 行为、Tailwind 产物、构建体积、npm audit）
- **结论可信度**：所有 HIGH/MEDIUM 均给出 HEAD 行号、3–8 行代码引用、触发路径与影响；性能结论区分「静态可证事实」与「待实测推算」。

## 审查前提与局限

| #   | 假设 / 局限                                                         | 说明                                                               |
| --- | ------------------------------------------------------------------- | ------------------------------------------------------------------ |
| A1  | 运行环境为 Electron 43 桌面端（Windows/macOS），保留纯 Web 降级路径 | 依据 `package.json`、`electron/main.ts`                            |
| A2  | 单窗口应用，同一时刻只打开一本书                                    | 单实例锁 + IPC sender 校验                                         |
| A3  | 文档规模上限：文本 50MB、EPUB 500MB                                 | 应用宣称上限；性能结论按此规模推导                                 |
| A4  | 用户主动打开本地文件，攻击面为"恶意构造文档"                        | 完全离线，无在线书库                                               |
| L1  | 未做真实大文档 profiling / Electron 实机长时运行 / 模糊测试         | 性能数字多为复杂度推导；标注「待实测」的需运行时确认               |
| L2  | 测试基线为 251 个 Node/jsdom 单测（全部通过），无 E2E               | 真实滚动布局、真实 IndexedDB 并发、真实语音合成未被自动化覆盖      |
| L3  | 未验证 macOS/Windows 安装包实际产出                                 | `electron-builder` 的 mac 图标尺寸问题为静态+依赖源码证据（§5.17） |

---

## 1. 总体评价（结论先行）

**综合评级：B（工程纪律扎实、安全基线明确，但存在一类全应用观感回归、EPUB 渲染保真缺口、大文档性能悬崖、依赖与测试债务）**

### 做得好的地方（不要动）

1. **安全基线扎实**：`contextIsolation` + `sandbox` + `nodeIntegration:false` 三件套齐全；6 个 IPC 入口全部校验 `isMainWindowSender`；导航/新窗口/外部链接统一四类 scheme 白名单；权限请求 fail-closed；生产 CSP 严格（`connect-src 'self'`、`object-src 'none'`）；所有 HTML 汇点统一 DOMPurify 且净化异常 fail-closed 返回空串。
2. **并发与数据一致性有真实设计**：`serializedWriteQueue` 把进度、整书保存、高亮/书签、删书级联串到同一条链；`loadSeqRef` 时序校验覆盖全部打开路径；墓碑机制拦截"删除瞬间在途 select"；高亮/书签在写入同一事务内验证书籍存在（孤儿防御）；`buildBookToSave` 合并实时进度。
3. **注入管线经过多轮硬化**：保护块单次线性扫描（引号感知、嵌套深度、未闭合吃到文末）；实体偏移改用两个 `Int32Array`；高亮匹配用 Aho-Corasick（含 `/i` 语义复刻）；搜索语料与注入语料同源（M2 修复）；占位符随机前缀 + 函数替换器回填（S1 修复）。
4. **测试注册守卫**：`tests/index.test.ts` 双向比对磁盘与注册表，漏登记直接失败；测试是真实 DOM（DOMPurify + jsdom）与真实 fake-indexeddb，而非 mock 自证。
5. **工程化分层清晰**：严格 TS、ESLint 0 warning 门禁、Husky pre-commit/pre-push 分层、CI 四道门禁、领域词汇 + ADR 文档。

### 主要问题域

| 领域              | 结论                                                                                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **全应用视觉层**  | **Tailwind 3.4 从不生成 `bg-current/10` 这类「currentColor + 透明度」类**（327 处使用、dist CSS 命中 0），面板底色、选中态、暗色主题边框层整体失效（§5.1）。这是本轮最广的单一回归。          |
| **EPUB 渲染保真** | `parseEpub` 只取 `body.innerHTML`，head 的外部样式表与 `<style>` **完全未应用**；示例书 37 行 CSS 是死代码（§5.2）。所有真实 EPUB 的排版/字体/版式信息丢失。                                  |
| **大文档性能**    | 进度落库全树重渲染、Viewer memo 结构性失效、EPUB 首开串行解码全部图片、代码块回填 O(m×n)、TTS 同步构建整书文本（§7）。应用宣称 50MB/500MB 上限，但该规模下多处会秒级卡顿。                    |
| **安全边界**      | ZIP 解压预算只校验"声明大小"，伪造中央目录可绕过 64MB/1GB 预算（HIGH，§4）；依赖 27 个漏洞（dompurify critical 等，当前配置下不可利用但应升级）；`style` 属性放行可做元素级 UI 遮挡（§5.3）。 |
| **打包**          | 三份未子集化 CJK OTF 合计 83.17MB（占 dist 91.73MB 的 90.7%）；electron-builder 还会把 production `node_modules`（约 147MB）打进 asar，安装包显著膨胀（§5.17）。                              |
| **测试质量**      | 门禁全绿给了虚假信心：Electron 安全面只有"源码字符串断言"、zip bomb 只测声明值、Markdown TOC 全仓零断言、6+ 个用例不导入被测单元（§9）。                                                      |

### 与 2026-09-01 上一轮报告对比

- **已确认修复且本轮复核有效**：S1（占位符随机前缀/单次回填）、S2（Int32Array 实体映射）、S3（Aho-Corasick 多高亮）、M1/M2（语料同源）、M5/M6（写失败可见 / flush 报告失败）、M11（保护块线性扫描）、M33（EPUB 二次净化继承 BLOCK_REMOTE）、M34（callout 深度上限）、L29（初始化墓碑）、L38（搜索缓存预算）等。复核员逐项回到代码确认，未发现回归。
- **历史遗留、本轮确认仍未修复**：M3（TOC 活跃态 O(n·depth)）、M9（EPUB 图片串行解码）、M13（ResizeObserver 无防抖）、M18（Sidebar 巨型组件）、M20（Vite 插件重复注册/死正则）、M21–M25（模态/Toast/键盘/标签/滑块无障碍）、M27（进度落库全树重渲染）、M29（局部错误边界缺口）、M32（热键路径 DOM 查询）、S4（zip 预算只覆盖声明值）。
- **本轮新发现（历史未报）**：Tailwind `current/<alpha>` 类失效、EPUB 外部样式表完全不生效、打开路径进度回滚、依赖漏洞现状、打包体积/字体、sourcePath 身份错绑、EPUB 搜索 60 条硬截断、折叠区块内跳转静默失败、大量测试假绿。

---

## 2. 门禁与基线实测（Lead 实跑）

| 门禁       | 命令                                             | 结果                                                                    |
| ---------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| 依赖安装   | `npm ci --ignore-scripts`                        | ✅ 725 packages                                                         |
| TypeScript | `npm run type-check`（src/node/electron 三配置） | ✅ PASS                                                                 |
| ESLint     | `npm run lint`（`--max-warnings 0`）             | ✅ PASS（0 error / 0 warning）                                          |
| 测试       | `npm test`（Node Test Runner + vite-node）       | ✅ **251 / 251 通过，0 fail**，suite 127.7s                             |
| 构建       | `npm run build`（tsc + vite 三套构建）           | ✅ PASS（首次因 Windows Temp ACL 失败，属环境；改用工作区 TEMP 后通过） |
| 依赖审计   | `npm audit`                                      | ⚠️ **27 漏洞：1 critical / 7 high / 17 moderate / 2 low**               |

关键实测数据：

- **构建产物**：`dist` 总计 **91.73MB**，其中 3 个自定义 CJK OTF **83.17MB**（Soft 31.56 + Regular 27.00 + Italic 24.61），占 90.7%；JS 总计约 5.5MB：
  - `markdown-*.js` 1,048kB（gzip 338kB）
  - `index-*.js` 931kB（gzip 300kB）
  - `diagram-*.js` 721kB（gzip 179kB，另有按需 mermaid 子 chunk 最大 691kB）
  - `math-*.js` 261kB；`dist-electron/main.js` 828kB；`preload.cjs` 2.52kB
  - `dist/index.html` 对入口 + 6 个 chunk 全量 `modulepreload`，初始 JS = **3,090,842 bytes**
- **npm audit 直接依赖**：

| 包              | 安装版本          | 严重度       | 审计范围                | 说明                                                                                                         |
| --------------- | ----------------- | ------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| dompurify       | 3.4.14            | **critical** | `<=3.4.16`              | 全部 HTML 汇点的唯一净化器；当前未启用 `IN_PLACE`/`SAFE_FOR_TEMPLATES`，公告路径不可直接触发，但升级成本极低 |
| electron        | 43.4.1            | high         | `43.0.0-alpha.1–43.8.0` | 多数要求被攻陷的 renderer / 多窗口 / 权限场景                                                                |
| zod             | 4.4.3             | high         | `<4.6.6`                | 仅解析本地 IndexedDB 数据，影响有限                                                                          |
| vite            | 6.4.3             | high         | `<=6.4.3`               | 仅 dev server，生产不受影响                                                                                  |
| katex / mermaid | 0.16.47 / 11.17.0 | low          | —                       | 需主版本升级，建议排期而非阻塞                                                                               |

- **测试耗时**：本轮 127.7s 中约 2 分钟为进程退出等待，根因已定位为 `src/utils/exporter.ts:59-69` 的 120s revoke 定时器被测试触发后无人清理（§9）。

---

## 3. 审查结果统计与可信度

| 指标       | 数值                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| 最终发现   | **129 条**（去重后，来自 13 个分区）                                                                   |
| HIGH       | **1**                                                                                                  |
| MEDIUM     | **57**                                                                                                 |
| LOW        | **71**                                                                                                 |
| 分类分布   | 正确性 37、测试 28、性能 15、可维护性 13、工程化 9、无障碍 9、安全 6、并发 5、内存 2、健壮性 2、其他 3 |
| 复核后状态 | confirmed 51 / corrected 62 / new 16（分区内整条证伪 0 条；Lead 跨分区修正 2 处，见附录 D）            |
| 历史对照   | 78 条标注历史关联（历史遗留未修复/与历史条目相关），51 条无历史标注（本轮新发现视角，含测试/工程化）   |

**严重度口径**：HIGH = 数据丢失/崩溃/安全/渲染错误内容/核心功能永久不可用；MEDIUM = 确定性缺陷、规模触发的性能悬崖、架构/无障碍硬伤；LOW = 边界、风格、低概率体验问题。所有条目均附修复提示词（见配套手册）。

---

## 4. P0（HIGH）逐条详述

### P0-1 `F-D06-01` ZIP 解压预算只校验声明大小，实际解压字节不受限——伪造中央目录绕过 64MB/1GB 预算造成 OOM

- **位置**：`src/services/epubParser.ts:150-176`（关联 `:188-190`、`:347-350`；测试视角 `tests/services/epubParser.test.ts:1249-1351`）
- **分类**：安全 / 健壮性（HIGH）
- **历史**：历史遗留未修复。2026-09-01 报告 S4 与 `docs/audit-findings.md` 记录"已修复"，但修复只覆盖**声明值**；本轮复核确认实际解压字节从未校验。

**证据（HEAD 代码）**

```ts
// epubParser.ts:151-155 —— 只读中央目录声明的 uncompressedSize
const data = (file as unknown as { _data?: { uncompressedSize?: number } })._data;
return typeof data?.uncompressedSize === 'number' && data.uncompressedSize > 0
  ? data.uncompressedSize
  : 0;
// :189-190 —— 记账发生在解压之前，解压后 bytes.length 从未复核
registerEntry?.(file, label);
const bytes = await file.async('uint8array');
```

**触发路径**：构造一个实际解压数 GB（高度重复内容）但中央目录把 `uncompressedSize` 伪造成 0 或 100B 的 EPUB → 作为章节/OPF/NAV 条目，或作为 `<img src>` 指向的图片条目。`getDeclaredUncompressedSize` 返回伪造值 → `registerEntry` 放行（总量几乎不增长）→ `file.async('uint8array')` 完整解压并分配数 GB；JSZip 的 `DataLengthProbe` 在流结束时才抛 "uncompressed data size mismatch"，此时内存已分配，章节路径仅 `console.warn + continue`，图片路径被 catch 吞掉。主进程 500MB 只限制**压缩包本身**，对该路径无效。

**影响**：完全绕过 S4 的 64MB/1GB 防线。打开几十 KB～几 MB 的恶意 EPUB 即可让渲染进程分配数百 MB～数 GB 并 OOM 崩溃，重开同一文件可反复触发。附加缺陷：预算在解码失败时不退款，同一损坏图片被多章引用会重复累计声明值，导致后续合法章节被静默跳过；预算错误与"条目损坏"共用跳过语义，用户无感知。

**修复建议**（V06 复核后的准确版本）：

1. 预算改为按**实际解压字节**记账：`file.internalStream('uint8array')` 的 `data` 事件累计 chunk 大小，超过单条目或总量剩余额度时 `pause()` 并 reject 具名 `EpubBudgetExceededError`。注意 JSZip `StreamHelper` **没有 `abort` 方法**（只有 `pause()`），不能写 `abort()`。
2. 仅做解压后 `bytes.length` 校验只能补总量记账，**不能限制单条目峰值**（解压已完成才校验），必须配合流式累计。
3. 预算错误与条目损坏分离：安全超限应中止整书解析并 toast（需同步更新 `[S4]` 用例 2 的"超限跳过"语义）。
4. 失败条目不记账或回滚；新增"篡改中央目录声明为 0/小值 + 实际大条目"的真实 ZIP 用例，以及"失败图片重复引用不重复记账"用例。
5. 修复提示词见 `fix-prompts-2026-11-09.md` 批次 A-01。

---

## 5. P1（MEDIUM）重点详述

> 57 条 MEDIUM 的完整清单见 §5.21 表格。下面按问题簇详述最需要先修的 20 组；每组的修复提示词见配套手册对应条目。

### 5.1 全应用视觉层：Tailwind 3.4 从未生成 `*-current/<alpha>`（F-D10-01，327 处）

- **位置**：`tailwind.config.js:7-69`、`src/index.css:80-124`；使用点遍布 `src/`（327 次 / 205 行 / 26 个类名，如 `bg-current/10`、`border-current/15`、`text-current/80`）
- **证据**：本轮实测 `tailwindcss@3.4.19` 产物 `dist/assets/index-*.css` 中 `current\/` 命中 **0** 次（`.bg-current` 命中 1 次，`.bg-inherit` 正常），而 Tailwind 3.4 的 opacity modifier 不支持 `currentColor`（`asColor` 在 `withAlphaValue` 前返回 undefined）。复核另确认：`bg-current/2`、`/3`、`/4` 在默认 `theme.opacity` 中也不存在（只有 0/5/10/…/95/100），修复时必须同时补 `theme.extend.opacity`。
- **触发路径**：不用触发——任何页面渲染即生效。`bg-current/10` 类不存在 → 元素无背景色；`border-current/15` 不存在 → 边框回退到 Preflight 的 `#e5e7eb`；`text-current/80` 不存在 → 文字保持满对比度。
- **影响**：327 处装饰类全部无效：设置页 Tab、Sidebar 选中/悬停、卡片与面板底色、暗色主题边框（浅灰亮线）、次要文字层级全部偏离设计；五套主题的"主题感知"层实际失效。纯视觉问题，但覆盖全应用，是本轮**最广的单一回归**。
- **修复**：在 `tailwind.config.js` 的 `theme.extend.colors` 中把 `current` 定义为一个可参与 alpha 的颜色（如 `current: 'color-mix(in oklab, currentColor calc(<alpha-value>*100%), transparent)'` 的 Tailwind 函数形式），并补 `theme.extend.opacity: { 2: '0.02', 3: '0.03', 4: '0.04' }`；或在 327 处改用显式 token（工作量大，不推荐）。验收：构建后 grep 确认 `.bg-current\/10`、`.border-current\/15`、`.text-current\/80`、`.bg-current\/2|3|4` 均存在。
- **提示词**：批次 B-01。

### 5.2 EPUB 渲染保真：外部样式表/head 内联样式完全未应用（F-LEAD-01 / F-D10-06）

- **位置**：`src/services/epubParser.ts:615-636`（关联 `src/assets/sampleEpub.ts:21-58,64-67`）
- **证据**：`parseEpub` 章节处理只取 `chapterDoc.body.innerHTML`，head 中的 `<link rel="stylesheet">` 与 `<style>` 从未读取/注入；示例 EPUB 的 `.original/.commentary` 等 37 行 CSS 全部写在 head `<link>` 指向的 `OEBPS/style.css` 中，因此永不生效。
- **影响**：绝大多数真实 EPUB 依赖 CSS 排版（字体、缩进、颜色、分栏、图片尺寸），当前渲染为无排版正文：阅读体验与"EPUB 双引擎阅读器/精排版"承诺不符；对诗集、教材、漫画等版式敏感书籍可用性明显下降。示例书是用户第一次接触 EPUB 的入口，却在展示错误效果。
- **修复**：收集每章 head 的 `<style>` 与 zip 内相对 `<link rel=stylesheet>`，做 CSS 净化（删除 `@import`、远程/`javascript:`/`file:` `url()`）后，按 mermaidService 的 `scopeCss` 思路限定作用域注入章节容器；远程/无法解析的样式表忽略且不导致整书失败。或者明确记录"不渲染 EPUB CSS"的产品决策并删除示例死代码。
- **提示词**：批次 B-02（与样例侧 F-D10-06 合并执行）。

### 5.3 恶意文档的元素级 UI 遮挡：净化显式放行 `style` 属性且不校验 CSS 值（F-D06-02，合并原 F-D08-03）

- **位置**：`src/utils/sanitizeConfig.ts:41-80,103-120`（两份配置的 `ADD_ATTR` 均含 `'style'`；`FORBID_ATTR` 不含 style）
- **Lead 实证**（真实 `sanitizeSafe`）：`<div style="position:fixed;top:0;left:0;width:100vw;height:100vh;background:#000;z-index:99999">FAKE UI</div>` **原样保留**；同一实测中 `<style>` 元素会被 DOMPurify 剥离（原 D06/D08"文档级全局 CSS 注入"结论被证伪，风险收窄为单元素内联样式）。
- **影响**：用户主动打开恶意 Markdown/EPUB 时，可在阅读器窗口内伪造/遮挡 UI（元素级 UI redressing），诱导后续操作；CSP `img-src 'self' data: blob:` 会阻止 CSS 远程 `url()`，但遮挡本身不需要外联。不构成脚本执行或数据外传 → MEDIUM。
- **修复**：推荐从 `ADD_ATTR` 移除 `'style'`，把 `protectTokens.makeProtectSpan` 的 `style="display:none"` 改为 `hidden` 属性/项目 CSS 类（同步 documentStream span 识别与测试）；或保留 style 但增加 CSS 声明级白名单 hook（只允许 color/background-color/font-* 等展示属性，拒绝 position/inset/z-index/transform/pointer-events/display 等）。注意 EPUB 现有内联样式与 `background-image:url(blob:)` 需要保留，方案 B 成本更高。
- **提示词**：批次 B-03。

### 5.4 打开书籍路径的进度回滚（F-D03-01）

- **位置**：`src/hooks/useBookFileActions.ts:258-300`（另 `:369-403`、`:468-496`、`:535-566`、`:577-647`）；`useBookContentLoader.ts:142-163`；Viewer 重挂载恢复 `useEpubScrollProgress.ts:168-175` / `useMarkdownScrollProgress.ts:158-164`
- **触发**：重新打开/从书架点开当前 EPUB，解析（数秒）期间继续滚动 → `persistProgress` 写入的新进度（bookMeta）被随后用点击时快照构造的整书 `saveBook` 覆盖回旧值；同时 `loadEpubBlob` 在提交点用旧 `currentLocation` setCurrentBook+setOpenSequence，Viewer 重挂载后 restore 又按旧位置写一次，稳定复现"跳回点击时位置"。
- **影响**：解析期间滚动量对应的进度/章节位置丢失，重启后从旧位置继续；书籍内容不丢，可再滚动恢复，故 MEDIUM。历史 #8 的 `buildBookToSave` 只保护 `handleSelectBook` 的保存瞬间，打开路径与 loader 提交点均未覆盖。
- **修复**：把 live/pending 进度合并下沉到 loader 提交点（`loadEpubBlob`/`loadMarkdownContent` 在 setCurrentBook 前读取最新 `currentBookRef`/`pendingProgressRef`），并对四条打开路径的整书保存统一使用合并副本；补充"解析期间滚动后 bookMeta/currentBook 不回退"回归测试。修复提示词：批次 B-04。

### 5.5 存储读路径失败语义（F-D07-01）与路径身份错绑（F-D07-03）

- **F-D07-01**（`storage.ts:343-351`）：`getSettings` 的 `catch { return DEFAULT_SETTINGS }` 把"读失败"与"没存过"混同；`blocked()` 只 `console.warn`，`openDB` 永不 settle → 书架初始化/打开书籍永久挂起。**修正**：读失败后不会立即回写默认值（同一引用触发 React bail out），真正的丢设置窗口是"读失败后用户又改了一次设置"；另 `UIContext.tsx:70-73` 的 catch 是不可达死代码。（MEDIUM）
- **F-D07-03**（`bookMetadata.ts:35`）：`sourcePath: existing.sourcePath || sourcePath` 让旧路径永远胜出：文件移动后 by-sourcePath 索引永久失效；旧路径被另一个文件占用时，该文件会认领本书记录（进度/高亮按 bookId 串号）。（MEDIUM）
- **修复**：`getSettings` 区分"无记录"与"读失败"（读失败返回 null/抛错，UIContext 保留当前内存值并提示一次）；`openDB` 增加超时/ rejected 状态并允许重试；sourcePath 改为"新路径优先 + 内容指纹校验"（路径复用同时比对 bookId/指纹），并补对应测试。提示词：批次 B-05、B-06。

### 5.6 每次点书架整书重写（F-D03-02）

- **位置**：`src/hooks/useBookFileActions.ts:632-644`（`handleSelectBook` 为刷新 lastReadAt/规范化元数据调用 `saveBook(bookToSave)`）
- **事实修正**：文本路径最多 50MB `rawContent` 的真实结构化克隆/写盘成立；EPUB 路径 Chromium IDB 对 Blob 按引用存储，**不存在"每次写 500MB"**，但整条 books 记录仍被重写并占用全局写队列。D07 F-D07-02 的"超时后迟到提交覆盖进度"已被复核证伪（IDB 同连接事务按创建顺序串行）。
- **影响**：大文本每次打开数百 ms 级写放大；写队列被长任务占满，高亮/书签/进度写入排队；与 M1"进度只写 bookMeta"的设计相悖。（MEDIUM）
- **修复**：新增 `StorageService.saveBookMeta`（只写 bookMeta 轻量字段），`handleSelectBook` 用它刷新 lastReadAt/规范化元数据，避免整书 put；补断言 rawContent/epubBlob 不被重写。提示词：批次 B-07。

### 5.7 折叠区块内跳转静默失败（F-D04-01）

- **位置**：`src/hooks/useHighlights.ts:198-260`（关联 `useDocumentSearch.ts:78-86`、`useMarkdownFolding.ts:37-48`）
- **触发**：折叠章节（兄弟节点 `display:none`）中有点击"笔记/搜索结果" → `queryHighlightElement` 能命中隐藏 mark，但 `scrollIntoView` 对无 layout box 元素是 no-op；轮询 5 次耗尽只 `console.debug`，无展开、无提示。折叠态是高频阅读状态，链路确定性失效。
- **修复**：在 `readerNavigation` 增加 `revealFoldScope`（点击 `.heading-fold-btn` 委托路径，同步 `foldedSectionsRef`），跳转前展开祖先折叠；`pollAndScrollToElement` 增加 `onExhausted` 回调 → toast。提示词：批次 B-08。

### 5.8 EPUB 搜索 60 条硬截断（F-D04-04）

- **位置**：`src/services/search.ts:84-112`（全书累计 `results.length >= 60` 双层 break）；`Sidebar.tsx:453-455` 直接显示 number
- **影响**：200 章书只搜前几章，后续章节命中不可达，UI 谎报"找到 60 条"；属功能性缺陷而非安全上限。注意：修复**不得**把注入侧 `expectedMatchCount` 改成 totalMatched，否则会造出点不到的 `data-search-index`。
- **修复**：返回 `{matches, totalMatched, truncated}`，采用"每章 20 + 全书 60"分层上限，UI 显示"已显示前 60 条/共 N 条"并允许继续加载。提示词：批次 B-09。

### 5.9 Mermaid 主题切换/关闭期间旧结果覆盖（F-D05-02）

- **位置**：`src/hooks/useMermaidHydration.ts:100-103,136-142`
- **触发**：主题切换或关闭 Mermaid 时，水合循环先同步把全部容器置 `loading` 再串行入队；新水合对 `loading` 一律 `continue`，旧渲染的 `.then/.catch` 只判 `isConnected` 就写回 → 整篇图表停留旧主题；关闭后也会被旧结果重新显示。
- **修复**：给每次水合/主题切换维护 generation/requestId，旧结果写回前校验容器仍在等待同一请求；或在主题切换时主动清空容器的 `data-mermaid-rendered` 并让新任务覆盖（与 MarkdownViewer 的 contentVersion 配合）。提示词：批次 B-10。

### 5.10 跨保护块选区高亮可保存但永不渲染（F-D08-01 / F-D05-04 / F-D08-07）

- **位置**：`src/utils/documentStream.ts:209-213,229-263,313-331`；`useMarkdownTextSelection.ts:53-58` / `useEpubTextSelection.ts:54-59`
- **触发**：选区跨越 `pre/code/svg`、脚注回链等被语料剥离的内容（端点不在保护块内即可通过端点检查）→ 注入语料不含这些文本，整段匹配 0 命中，但高亮已落库并出现在侧栏/导出。EPUB 行内 `code` 即可触发；Markdown 点击回退到 targetId，EPUB 同章完全不滚动。
- **修复**：划词时用 `Range.intersectsNode` 遍历保护元素拒绝跨块选区（或自动收缩选区）；保存前做一次"语料可匹配性"校验并 toast；对重叠的包含式高亮（整句→句中词）定义裁剪/嵌套策略或明确拒绝。提示词：批次 B-11、B-12。

### 5.11 高亮文本无长度上限导致 AC trie 内存爆炸（F-D08-02）

- **位置**：`src/utils/textMatches.ts:26-47,67-68`（关联 `documentStream.ts:314-318`、`useHighlights.ts:96-98`、`schemas/reader.ts`）
- **触发**：Ctrl+A 后划词保存 5MB 文本高亮 → Aho-Corasick 为每个模式字符建 Map 节点，约 500 万节点（数百 MB～1GB）；且高亮落库后每次打开/搜索都重建 trie，书可能"打开即卡死"。
- **修复**：选区侧 + 保存侧同时限长（如 2,000 字符，schema `.max()`），过滤存量超长高亮并跳过超长模式；不可用简单 `indexOf` 混合匹配（会破坏 `\s+`/`/i`/occurrence 语义）。提示词：批次 B-13。

### 5.12 Markdown 目录标题未解码实体/未回填数学占位符（F-D06-05）

- **位置**：`src/services/markdownParser.ts:133-137`
- **触发**：heading renderer 用 `parseInline` 去标签结果直接作为 `flatHeadings.title`，而数学 token 在 marked 之后才回填 → 含 `&`、行内公式、行内代码的标题在侧栏显示 `Q&amp;A` / `%%KATEX_INLINE_<随机>%%`。
- **修复**：标题抽取后做一次 `decodeHtmlEntities` + 数学占位符回填（在 `parseMarkdown` 回填 mathMap 之后重建 flatHeadings 标题），并补 `parseMarkdown().toc` 断言。提示词：批次 B-14。

### 5.13 进度落库全树重渲染与 Viewer memo 结构性失效（F-D02-01 / F-D10-02 / F-D09-01 / F-D04-03）

- **位置**：`src/contexts/ReaderContext.tsx:119-150,236-274,331-388`；`MarkdownViewer.tsx:36-46`、`EpubViewer.tsx:39-48`；`Sidebar.tsx:152-168`
- **事实**：`writePendingProgress` 成功后无条件浅拷贝 `currentBook` 与 `books`（无值相等判断）→ `ReaderContext.value` 每 ≤1.5s 重建；两个 Viewer 本身是 `useReader()` 消费者，`React.memo` **在结构上无效**（历史 M27 建议的"移除 initialScrollPosition prop"修不好）；Sidebar 的 TOC 活跃态在 render 体内逐节点递归子树，O(n·depth)，叠加后长目录掉帧。
- **正确修复方向**：① `setCurrentBook` 做值相等短路（进度/位置未变返回原引用），`setBooks` 同样；② 把 `persistProgress`/`selectTocItem` 等动作对 `currentBook` 的依赖收窄为 id/format 等标量（用 ref 读取最新书对象）；③ Viewer 无需强行拆 Context，但应让内容区（useMarkdownContentEvents 的 books/currentBook 依赖）与滚动监听保持稳定；④ Sidebar 用 `useMemo` 内一次后序遍历生成 `Map<id, {direct, hasActiveDescendant}>`（键用 item.id，不能用过滤后的克隆对象）。
- **提示词**：批次 B-15（M27 组合修复，拆分三次提交）。

### 5.14 大文档性能悬崖（F-D06-03 / F-D06-04 / F-D02-03 / F-D05-05 / F-D05-03）

| 条目                               | 位置                                                                                  | 复杂度/规模                                       | 修复方向                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| F-D06-03 EPUB 首开串行解码全书图片 | `epubParser.ts:483-650`                                                               | 100 章×20 图≈2000 次串行解压；全书图片 Blob 常驻  | 章节内收集引用后 `Promise.all` 限并发；按可见章 ±1 懒解码；解析移出主线程（Web Worker/主进程） |
| F-D06-04 代码块回填 O(m×n)         | `markdown/highlights.ts:21-23`、`wikilinks.ts:49-51`（`math/footnotes` 已是单次正则） | 2000 代码块×5MB ≈ 2×10^10 字符扫描                | 改为单次联合正则/一次扫描回填（参照 math.ts 的做法）                                           |
| F-D02-03 TTS 同步构建整书文本      | `TTSContext.tsx:97-116`、`htmlUtils.ts:226-270`                                       | 150 章≈0.5–2s；MD/TXT 50MB 更糟；每次点击重算     | `getEpubPlainText` 加缓存；TTS 启动移出点击同步路径（idle/分片），显示"正在准备朗读"           |
| F-D05-05 划词前缀 DOM 克隆         | `useMarkdownTextSelection.ts:81-96` / `useEpubTextSelection.ts:72-87`                 | 每次 mouseup 克隆整个前缀 + 序列化 + 多趟语料构建 | 用 Range 文本遍历直接计算精确偏移，避免 cloneContents+innerHTML；大文档降级为"仅首次计算"      |
| F-D05-03 ResizeObserver 无防抖     | `useMarkdownScrollProgress.ts:145-151`                                                | 每次尺寸变化全量 querySelectorAll+逐标题布局读取  | 100–150ms 防抖；仅宽度变化时重建（历史 M13）                                                   |

提示词：批次 B-16 ～ B-20。

### 5.15 首屏载荷与字体体积（F-D01-06 / F-D10-03）

- **F-D01-06**：`manualChunks` 只拆文件不产生懒加载，`dist/index.html` 对入口+6 chunk 全量 modulepreload（初始 JS 3,090,842 bytes）；`chunkSizeWarningLimit:1200` 掩盖 markdown 1,048kB。修复：对 Mermaid/KaTeX/highlight.js 使用动态 `import()`（Mermaid 首次进入代码块/图表再加载），把 `App.tsx` 的双 Viewer 至少一路改为懒加载；CI 增加体积断言。
- **F-D10-03**：3 份未子集化 CJK OTF 83.17MB（占 dist 90.7%），默认 sans 不受影响但 serif 用户首开需读入 58.5MB+；`font-display:swap` 与 100/120ms 初始滚动恢复定时器存在冲突（待实测）；h1/h2 请求 700 字重但三份 face 只有 400 → 合成粗体；`@fontsource/playfair-display` 24 个文件是无引用死资源。修复：字体子集化（常用 3–5k 汉字 + 拉丁）或改 WOFF2，提供"系统宋体/思源宋体"回退，补充 700 face 或改用 600；删除 Playfair 依赖。
- 提示词：批次 B-21、B-22。

### 5.16 依赖漏洞与 CI 供应链门禁（F-D01-01）

- 27 漏洞（1 critical dompurify / 7 high）。**当前不可直接利用**的判定：所有 dompurify critical 公告需要 `IN_PLACE`/`SAFE_FOR_TEMPLATES`（项目未启用）；electron high 需要已攻陷 renderer/证书链；zod 只解析本地数据；vite 仅 dev server。但风险随未来代码演进上升，且 CI 无审计门禁。
- 修复：dompurify 升到 `>3.4.16`、electron 升到公告修复范围、zod ≥4.6.6、vite ≥修复版本；`npm run audit` 加 `--audit-level=high` 并加入 CI（注意 electron 在 devDependencies 但属运行时平台，不能用 `--omit=dev` 漏掉）。提示词：批次 A-02。

### 5.17 打包与安装器（F-D01-03 / F-D01-04 / F-D01-N01）

- **macOS 图标必然失败**：`build/icon.png` 实测 256×256，electron-builder 26.15.3 对 icns 强制 ≥512（`ERR_ICON_TOO_SMALL`），mac dmg/zip 无法产出。修复不能只把生成器宽高改 1024（坐标硬编码在 256 网格上），需加缩放并分别产出 1024 PNG 与 256 ICO。
- **CI 打包冒烟**：只在 push 时跑 `electron-builder --linux --dir`，不验证唯一交付的 Windows NSIS/portable、`installer.nsh`、BMP/ICO；PR 不跑打包。修复：CI 增加 `--win --dir`（Linux 上可跑 portable/dir）与产物断言；release 前跑 mac 构建。
- **asar 冗余**：`electron-builder` 的 `files` 不会排除 production `node_modules`（默认附加），而 main/preload/renderer 已全量 bundle；20 个直接依赖约 147MB 会进 asar（+ dist 91.73MB），与"轻量"矛盾。修复：把运行时依赖迁到 devDependencies（已 bundle），或显式 `files` 排除 `node_modules/**` 并用 asar 断言自检。
- 提示词：批次 B-23、B-24、B-25。

### 5.18 局部错误边界、Sidebar 架构、快捷键双监听（F-D02-02 / F-D09-02 / F-D04-02）

- **F-D02-02**：只有 Viewer、SettingsModal、HelpModal 包了 ErrorBoundary；Header/Sidebar/BottomBar/TextSelectionMenu/TtsPlayer/ToastHost 任一渲染异常会卸载整个 ReaderLayout（可"重试"恢复到书架，进度通常已 flush，但当前阅读会话丢失）。修复：给常驻组件与浮层各包紧凑 fallback 边界（M29）。
- **F-D09-02**：Sidebar 622 行承担 5 Tab，递归 render 函数定义在 render 体内，搜索输入与 Context 查询双份状态。修复：拆 `TocPanel/LibraryPanel/SearchPanel/AnnotationsPanel/BookmarksPanel` + 独立 `TocTree`（可 memo/单测）。
- **F-D04-02**：`useHotkeys` 与 `Sidebar` 各挂一个 window keydown，每次按键两遍全文档 `[data-modal]` 查询；Ctrl+F 重复处理，Sidebar 另起焦点定时器且丢弃 cleanup。修复：UIContext 增加 `modalCount`/`isAnyModalOpen` 与 `searchFocusRequest` 计数，删除 Sidebar 重复监听（注意：不能只删监听，需保留"已打开 search tab 时再次 Ctrl+F 重新聚焦"能力）。
- 提示词：批次 B-26、B-27、B-28。

### 5.19 无障碍核心缺口（F-D09-03 / F-D09-04 / F-D09-05 / F-D09-06）

- **Sidebar 五组列表 + DropZone 最近阅读是 `div+onClick`**，无 `role/tabIndex/onKeyDown`：键盘/AT 用户无法切书、跳章、跳搜索结果、跳笔记/书签。修复：行外层 div + 行主体 `<button>` + 动作按钮兄弟（不能嵌套 button）。
- **三个模态无 `role="dialog"/aria-modal/labelledby/焦点陷阱/焦点归还`**：Settings、Mermaid 全屏查看器（HelpModal 不可达）。
- **ToastHost 无 `aria-live/role` 且无消息时整容器卸载**：40+ 处 showToast 是唯一全局反馈通道，对读屏完全静默；应改为常驻 `role="status" aria-live="polite"` 空容器，错误用 `role="alert"`。
- **设置面板 7 份 Slider 复制 + range/select/switch/tab 缺可访问名称与状态**：抽 `SettingSlider`（label/htmlFor/aria-valuetext），Mermaid 开关 `role="switch" aria-checked`，Sidebar Tab 完整 APG 或不做；主题/字体/预设/倍速卡片是"视觉-only 选中态"。
- 提示词：批次 B-29 ～ B-32（建议同一 PR 做 Modal 基础组件 + 列表按钮化，a11y 改造集中验收）。

### 5.20 测试假绿与覆盖缺口（15 条 MEDIUM，见 §9）

最需要先修的 6 条：F-D11-03（Electron 安全面字符串断言）、F-D11-02（zip bomb 只测声明值）、F-D11-04（Markdown toc 零断言）、F-D11-01（封面用例自证）、F-D12-01/F-D12-02（跳转与打开主链路零覆盖）、F-D13-01（6+ 用例不导入被测单元）。修复提示词：批次 B-33 ～ B-38。

### 5.21 完整 P1 表格（57 条）

| ID        | 分类     | 位置                                                                                                                                                                                                                                                                      | 标题                                                                                                                                                                                                   |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F-D01-01  | 安全     | `package.json:32,46,58,73（关联 .github/workflows/ci.yml:22-35、package-lock.json）`                                                                                                                                                                                      | 直接依赖停留在已知公告范围且 CI 无依赖审计门禁（原 HIGH 的 critical/high 公告在当前配置下均不可触发，降为 MEDIUM）                                                                                     |
| F-D01-02  | 正确性   | `shared/textEncoding.ts:39-47,108-141（关联 electron/main.ts:83、src/hooks/useBookFileActions.ts:349）`                                                                                                                                                                   | 解码回退链按「首个 strict 成功」返回，单字节解码必然成功且 big5 抢先：gbk/gb18030 回退不可达，部分 GBK 文本静默乱码                                                                                    |
| F-D01-03  | 工程化   | `package.json:164-165、scripts/generate-icons.mjs:11-12,185-193（关联 node_modules/app-builder-lib/out/util/iconConverter.js:239-254、macPackager.js:51）`                                                                                                                | macOS 打包必然失败：mac.icon 指向 256×256 PNG，electron-builder 要求 icns ≥512（修复需同时处理绘制坐标缩放与 ICO/PNG 尺寸一致性）                                                                      |
| F-D01-04  | 工程化   | `.github/workflows/ci.yml:37-43,66-67（关联 package.json:98-160、build/installer.nsh）`                                                                                                                                                                                   | CI 打包冒烟只验 Linux 解包目录且只在 push 触发，Windows NSIS/portable 与 installer.nsh 从未被验证                                                                                                      |
| F-D01-05  | 工程化   | `vite.config.ts:8-28,86-98（产物 dist-electron/preload.cjs:5,77-78）`                                                                                                                                                                                                     | cjsPreloadPlugin 重复注册且正则改写在 HEAD 产物上完全不生效（历史 M20 未修复；closeBundle 并发已由 Rollup 实现证实）                                                                                   |
| F-D01-06  | 性能     | `vite.config.ts:110-124（关联 src/App.tsx:10-11、dist/index.html:19-25、GATE-RESULTS.md:33-40）`                                                                                                                                                                          | 重型可选依赖全部进入首屏静态图：初始 JS 3.09MB（入口+6 个 modulepreload），manualChunks 只拆文件不改变加载时机，体积告警阈值被抬高                                                                     |
| F-D01-N01 | 工程化   | `package.json:26-47,94-97（对照 node_modules/app-builder-lib 的 files 语义）`                                                                                                                                                                                             | electron-builder 会把全部 production dependencies 打进 asar：安装包冗余约 150MB+，与「全量打包」的构建契约矛盾                                                                                         |
| F-D02-01  | 性能     | `src/contexts/ReaderContext.tsx:119-150,236-274,331-388`                                                                                                                                                                                                                  | 进度落库无条件重建 currentBook/books，26 字段单值无隔离 → 每次落库全树重渲染（M27 未修复；但“拆 Book/Actions Context”不足以修复，需先稳定 persistProgress/selectTocItem 并让 Viewer 脱离高频对象订阅） |
| F-D02-02  | 可维护性 | `src/App.tsx:132-150,169-176（关联 src/main.tsx:33-38、src/components/ErrorBoundary.tsx:37-68）`                                                                                                                                                                          | 错误边界布局缺口：常驻 UI 组件与浮层无局部边界，任一渲染异常卸载整个阅读会话（M29 未修复；但非“白屏且无自救入口”）                                                                                     |
| F-D02-03  | 性能     | `src/contexts/TTSContext.tsx:97-116（关联 src/utils/htmlUtils.ts:226-270、src/services/tts.ts:380-398）`                                                                                                                                                                  | toggleTts 在主线程同步构建/切分整书纯文本（EPUB 逐章 getEpubPlainText 无缓存 + MD/TXT 整本 plainText 再切句），点击到出声之间阻塞                                                                      |
| F-D03-01  | 并发     | `src/hooks/useBookFileActions.ts:258-300（另 369-403、468-496、535-566、577-647；src/hooks/useBookContentLoader.ts:142-163；src/hooks/useEpubScrollProgress.ts:168-175；src/hooks/useMarkdownScrollProgress.ts:158-164；src/App.tsx:103-104,116-117）`                    | 同一本书异步解析期间的新进度被点击时快照回退：EPUB 打开路径与同书 select 可稳定复现，Viewer 重挂载后 restore 再按旧位置写回                                                                            |
| F-D03-02  | 性能     | `src/hooks/useBookFileActions.ts:632-644（关联 613-619；src/hooks/useBookContentLoader.ts:142-151；src/services/storage.ts:115-131；src/utils/writeQueue.ts:9-10,26-63,78-89；src/contexts/ReaderContext.tsx:60-61）`                                                     | handleSelectBook 每次点书架都整书重写：50MB 文本真实克隆/写盘，EPUB Blob 虽按引用存储但整记录重写与全局写队列占用仍成立                                                                                |
| F-D04-01  | 正确性   | `src/hooks/useHighlights.ts:198-260`                                                                                                                                                                                                                                      | 折叠区块内（或目标已失效时）的高亮/搜索结果跳转静默失败，轮询耗尽与章节反查失败均无用户反馈                                                                                                            |
| F-D04-02  | 可维护性 | `src/hooks/useHotkeys.ts:23-29,32-37,137-138`                                                                                                                                                                                                                             | useHotkeys 与 Sidebar 各挂一个 window keydown 并在首行做全文档 [data-modal] 查询，Ctrl+F 重复处理且有一处被丢弃的 focus 定时器（M32 未修）                                                             |
| F-D04-04  | 正确性   | `src/services/search.ts:84-112`                                                                                                                                                                                                                                           | EPUB 搜索命中被全书累计 60 条上限硬截断，后续章节命中不可达且 Sidebar 谎报“找到 60 条”                                                                                                                 |
| F-D05-01  | 正确性   | `src/hooks/useMarkdownScrollProgress.ts:153-167`                                                                                                                                                                                                                          | 无初始位置时初始恢复标志永不置位，首次进度落库后把视图拉回旧百分比                                                                                                                                     |
| F-D05-02  | 并发     | `src/hooks/useMermaidHydration.ts:100-103,136-142`                                                                                                                                                                                                                        | 主题切换/关闭 Mermaid 期间的在途渲染无陈旧校验，旧主题 SVG 覆盖新状态并持久停留                                                                                                                        |
| F-D05-03  | 性能     | `src/hooks/useMarkdownScrollProgress.ts:145-151`                                                                                                                                                                                                                          | ResizeObserver 无防抖，内容尺寸变化反复 O(H) 重建标题位置缓存（历史 M13 未修复）                                                                                                                       |
| F-D05-04  | 正确性   | `src/hooks/useMarkdownTextSelection.ts:53-58 / src/hooks/useEpubTextSelection.ts:54-59`                                                                                                                                                                                   | 选区只在端点判断保护块，跨代码块/Mermaid 的高亮保存成功却永不渲染                                                                                                                                      |
| F-D05-05  | 性能     | `src/hooks/useMarkdownTextSelection.ts:81-96 / src/hooks/useEpubTextSelection.ts:72-87`                                                                                                                                                                                   | occurrenceIndex 计算克隆整个选区前缀 DOM 并序列化，大文档每次划词成本过高                                                                                                                              |
| F-D06-02  | 安全     | `src/utils/sanitizeConfig.ts:41-80,103-120（关联 src/services/epubParser.ts:615-636、src/services/markdownParser.ts:279-281、src/utils/protectTokens.ts:22-34）`                                                                                                          | 净化配置显式放行 style 属性且不校验 CSS 值：恶意文档可元素级 UI redressing（<style> 元素已被 DOMPurify 剥离，Lead 实测修正）                                                                           |
| F-D06-03  | 性能     | `src/services/epubParser.ts:483-650`                                                                                                                                                                                                                                      | EPUB 首开对全书被引用图片/use/style url() 串行 await 解码，按需仅跳过完全未引用条目（历史 M9 未修复）                                                                                                  |
| F-D06-04  | 性能     | `src/services/markdown/highlights.ts:21-23`                                                                                                                                                                                                                               | highlights.ts/wikilinks.ts 代码块回填仍是逐块全文档 replace，O(m×n)（历史 S1 同根残留）                                                                                                                |
| F-D06-05  | 正确性   | `src/services/markdownParser.ts:133-137`                                                                                                                                                                                                                                  | Markdown 目录标题未解码实体也未回填数学占位符：侧栏显示 Q&amp;A / %%KATEX_INLINE_…%%                                                                                                                   |
| F-D07-01  | 正确性   | `src/services/storage.ts:343-351`                                                                                                                                                                                                                                         | 存储读路径无失败语义：getSettings 吞错且被当成「没存过」，blocked 只 warn 使开库 promise 永不 settle                                                                                                   |
| F-D07-03  | 正确性   | `src/utils/bookMetadata.ts:35`                                                                                                                                                                                                                                            | buildBookMetadata 的 existing.sourcePath // sourcePath 使路径永不刷新：旧路径被别的文件占用时会被认领                                                                                                  |
| F-D08-01  | 正确性   | `src/utils/documentStream.ts:209-213,229-263,265,313-331 (关联 src/hooks/useMarkdownTextSelection.ts:53-58, src/hooks/useEpubTextSelection.ts:54-59, src/utils/protectTokens.ts:123-131, src/utils/documentStream.ts:19-23)`                                              | 选区跨保护块/含渲染装饰时高亮可保存但永不渲染（静默孤儿高亮）                                                                                                                                          |
| F-D08-02  | 性能     | `src/utils/textMatches.ts:26-47,67-68 (关联 src/utils/documentStream.ts:265,314-318, src/hooks/useHighlights.ts:96-98, src/schemas/reader.ts:42-62)`                                                                                                                      | 高亮文本长度无上限：Aho-Corasick trie 按字符分配 Map 节点，大选区可致内存爆炸且持久化后整本书每次注入都重建                                                                                            |
| F-D08-07  | 正确性   | `src/utils/documentStream.ts:388-425,314-322,142-156 (关联 src/hooks/useHighlights.ts:102-121,198-252)`                                                                                                                                                                   | 重叠高亮只能保留一个：不同文本的包含式重叠（整句→句中词）被静默裁剪，新条目已落库但不渲染                                                                                                              |
| F-D09-01  | 性能     | `src/components/Sidebar.tsx:152-168、184-185、267-269；src/contexts/ReaderContext.tsx:119-150、331-388；src/services/epubParser.ts:80-112`                                                                                                                                | Sidebar TOC 活跃态在 render 体内逐节点递归子树：O(n·depth)，EPUB 下每次访问都做两次 href 归一化                                                                                                        |
| F-D09-02  | 可维护性 | `src/components/Sidebar.tsx:11-622（41-45 本地状态、86-103 双份搜索状态、171-275 render 体内递归、299-319 Tab）`                                                                                                                                                          | Sidebar 单组件 622 行承担 5 个 Tab，递归渲染函数定义在 render 体内，状态与数据源重复                                                                                                                   |
| F-D09-03  | 无障碍   | `src/components/Sidebar.tsx:197-199、360-372、457-461、523-527、583-587（行内动作按钮 218-229、392-407、547-556、597-606）；src/components/DropZone.tsx:151-159`                                                                                                          | Sidebar 五组列表与 DropZone 最近阅读是 div+onClick，键盘/AT 无法完成导航；修复应为『主体按钮 + 动作按钮兄弟』而非嵌套 button                                                                           |
| F-D09-04  | 无障碍   | `src/components/SettingsModal.tsx:69-78（面板 75-78、标题 86）、src/components/HelpModal.tsx:12-17、src/components/MermaidModal.tsx:136-144（面板 141-144、标题 149）`                                                                                                    | 三个模态都没有 role=dialog/aria-modal/焦点陷阱/焦点归还                                                                                                                                                |
| F-D09-05  | 无障碍   | `src/components/ToastHost.tsx:15-21（关联 src/hooks/useToast.ts:44-52、src/utils/toastBus.ts:14-22）`                                                                                                                                                                     | ToastHost 没有 aria-live/role，且无消息时整个容器卸载（live region 未常驻）                                                                                                                            |
| F-D09-06  | 无障碍   | `src/components/settings/SettingsTypographyTab.tsx:208-403、SettingsSpeechTab.tsx:90-183/42-46、SettingsAppearanceTab.tsx:25-56/74-85、src/components/Sidebar.tsx:299-319、src/components/SettingsModal.tsx:110-158`                                                      | 设置面板 7 份 Slider + range/select/switch/tab/主题卡缺可访问名称与状态语义，且 SettingsModal 的 4 Tab 同样是重复 JSX                                                                                  |
| F-D10-01  | 正确性   | `tailwind.config.js:7-69；src/index.css:80-124；关联 src/components/markdown/FrontmatterPropertiesCard.tsx:32、src/components/epub/EpubChapterHeader.tsx:24、src/components/epub/EpubChapterPagination.tsx:29-35`                                                         | Tailwind 3.4 从未生成 *-current/<alpha>（327 处）：边框回落 #e5e7eb、半透明底色/次要文字失效；原修复方案漏掉 /2 /3 /4                                                                                  |
| F-D10-02  | 性能     | `src/components/MarkdownViewer.tsx:36-46,132-147,199；src/components/EpubViewer.tsx:39-48,180；src/contexts/ReaderContext.tsx:106-163,236-274,331-388；src/hooks/useMarkdownContentEvents.ts:258-272；src/hooks/useMarkdownScrollProgress.ts:81-126；src/App.tsx:104,117` | 两个 Viewer 的 React.memo 结构性失效：Context 订阅绕过 memo，进度落库每 ≤1.5s 触发重渲染并重绑内容区/滚动监听                                                                                          |
| F-D10-03  | 性能     | `src/index.css:7-27,195-199,232-239；tailwind.config.js:79；src/main.tsx:16-18；src/hooks/useMarkdownScrollProgress.ts:154-167；src/hooks/useEpubScrollProgress.ts:168-180`                                                                                               | 衬线字体链路：83.17MB 未子集化 OTF（占 dist 90.7%）+ font-display:swap + 仅 400 字重却要求 700 导致合成粗体                                                                                            |
| F-D10-04  | 正确性   | `src/components/EpubViewer.tsx:131,141-166；src/components/settings/SettingsTypographyTab.tsx:439-468；src/components/epub/EpubChapterPagination.tsx:24-66`                                                                                                               | “双栏分页”没有固定列高：自动高度下 CSS 多列被均衡排布，阅读顺序断裂且无翻页控件                                                                                                                        |
| F-D10-05  | 正确性   | `src/components/TextSelectionMenu.tsx:99-106,146-153,219-260；关联 :52-67`                                                                                                                                                                                                | 划词工具栏的批注弹层只做向上避让、无视口底部夹取：屏幕底部划词时“保存高亮”在视口外且无法滚动自救                                                                                                       |
| F-D10-06  | 正确性   | `src/assets/sampleEpub.ts:21-58,64-67；关联 src/services/epubParser.ts:615-618（根因归属 epubParser/D08，不在本条修复范围）`                                                                                                                                              | 示例 EPUB 全部样式写在 head 的 <link rel=stylesheet>，而管线只取 body.innerHTML：示例书渲染为无排版纯段落、37 行 CSS 为死代码（根因属 epubParser 分区）                                                |
| F-D11-01  | 测试     | `tests/services/epubParser.test.ts:391-416`                                                                                                                                                                                                                               | 「封面提取」用例是自证式：断言写在测试内复刻的循环上，且规则与生产实现相反                                                                                                                             |
| F-D11-02  | 测试     | `tests/services/epubParser.test.ts:1249-1351`                                                                                                                                                                                                                             | 解压炸弹用例只验证「声明大小」，实际解压字节零断言——绿灯不能证明防护有效                                                                                                                               |
| F-D11-03  | 测试     | `tests/services/electron.test.ts:160-177`                                                                                                                                                                                                                                 | Electron 安全面只被「读源码字符串」守护：IPC sender 守卫、体积上限、扩展名/导航白名单零行为测试                                                                                                        |
| F-D11-04  | 测试     | `tests/services/markdownParser.test.ts:4-79`                                                                                                                                                                                                                              | Markdown toc 在全仓库零断言：heading 树与 id/targetId 契约无回归保护                                                                                                                                   |
| F-D11-05  | 测试     | `tests/services/tts.test.ts:4-90`                                                                                                                                                                                                                                         | TTS 用例靠直写私有字段注入，状态机一半路径无覆盖；且不恢复全局桩导致顺序耦合                                                                                                                           |
| F-D11-06  | 测试     | `tests/services/storage.test.ts:379-408`                                                                                                                                                                                                                                  | storage.test.ts 的性能探针可被「换 API」绕过，竞态用例用 20ms 睡眠且依赖 idb 内部直通语义                                                                                                              |
| F-D12-01  | 测试     | `tests/hooks/useDocumentSearch.test.ts:11,66-71; tests/hooks/useBookmarks.test.ts:10,78-84; tests/hooks/useHighlights.test.ts:15,90-99; src/hooks/useDocumentSearch.ts:62-117; src/hooks/useBookmarks.ts:150-250; src/hooks/useHighlights.ts:198-287`                     | 三个 hook 的选中结果跳转入口零覆盖，跨章导航竞态没有真实回归锚点                                                                                                                                       |
| F-D12-02  | 测试     | `tests/hooks/useBookFileActions.test.ts:35-203,205-304; src/hooks/useBookFileActions.ts:180-315,317-420,449-575,577-661,663-720`                                                                                                                                          | useBookFileActions 只测 picker 分派与纯函数，打开/选择/删除主链路无覆盖                                                                                                                                |
| F-D12-03  | 测试     | `tests/hooks/useEpubScrollProgress.test.ts:24-25,46-53; tests/hooks/useMarkdownScrollProgress.test.ts:49-57; src/hooks/useEpubScrollProgress.ts:63-104,212-233; src/hooks/useMarkdownScrollProgress.ts:81-115`                                                            | 两个 scroll-progress hook 的进度计算/持久化/章节切换路径完全未测试                                                                                                                                     |
| F-D12-04  | 测试     | `tests/hooks/useHotkeys.test.ts:45-68; src/hooks/useHotkeys.ts:31-37,39-53,58-134; src/components/Sidebar.tsx:64-83`                                                                                                                                                      | useHotkeys 仅覆盖 t 键，Escape/Ctrl+F/导航键/TTS/卸载清理均无测试                                                                                                                                      |
| F-D12-05  | 测试     | `tests/hooks/useEpubNavigation.test.ts:63-65,103-200; src/hooks/useEpubNavigation.ts:156-177,183,225-227; electron/main.ts:187-237`                                                                                                                                       | useEpubNavigation 的安全相关链接分支（外部/data/blob/同章 hash）零覆盖                                                                                                                                 |
| F-D13-01  | 测试     | `tests/contexts/ReaderContext.test.ts:7-64; tests/components/components.test.ts:92-275,611-700; tests/utils/readerNavigation.test.ts:23-41`                                                                                                                               | 至少 6 个“用例”不导入被测单元、只对手抄副本断言（假绿）                                                                                                                                                |
| F-D13-02  | 测试     | `tests/shared/textEncoding.test.ts:37-84; shared/textEncoding.ts:39-47,113-150`                                                                                                                                                                                           | 编码回退链测试只覆盖 jschardet 高置信路径，短 GBK/无检测路径被双字节候选吞掉                                                                                                                           |
| F-D13-03  | 测试     | `tests/utils/exporter.test.ts:61-64; src/utils/exporter.ts:59-69; GATE-RESULTS.md:22,26; docs/audit-findings.md:13`                                                                                                                                                       | exporter 测试遗留 120s ref 定时器，测试进程无法按用例结束时间退出                                                                                                                                      |
| F-D13-04  | 测试     | `tests/components/ErrorBoundary.test.ts:4-81; src/components/ErrorBoundary.tsx:27-35,77-85; src/App.tsx:140,170,174`                                                                                                                                                      | ErrorBoundary 测试只覆盖默认 fallback happy path，resetKey/函数 fallback/onError/重挂载语义全无断言                                                                                                    |
| F-LEAD-01 | 正确性   | `src/services/epubParser.ts:615-636（关联 src/assets/sampleEpub.ts:21-58,64-67；对照 src/components/EpubViewer.tsx:159-166）`                                                                                                                                             | EPUB 外部样式表与 head 内联样式完全未应用：真实 EPUB 的排版/字体/版式全部丢失（示例书 37 行 CSS 是死代码）                                                                                             |

---

## 6. P2（LOW）清单

71 条 LOW 以边界、体验、死代码与测试卫生为主，完整表格如下（逐条修复提示词见配套手册批次 C）。

| ID        | 分类       | 位置                                                                                                                                                                                                                                                                                     | 标题                                                                                                                                                     |
| --------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-D01-07  | 安全       | `index.html:5-8（构建产物 dist/index.html:5-8）`                                                                                                                                                                                                                                         | CSP 缺 frame-src 'none'（历史 M12 未修复；但 frame-ancestors 写进 meta 会被浏览器忽略，原修复一半无效）                                                  |
| F-D01-08  | 工程化     | `package.json:12,18、tsconfig.json:23、tsconfig.electron.json:18、tsconfig.node.json:9`                                                                                                                                                                                                  | type-check 门禁不覆盖 tests/，build 脚本不覆盖 electron/（与 D12 F-D12-N99 同根因，合并保留）                                                            |
| F-D01-09  | 内存       | `electron/filePayload.ts:19-27`                                                                                                                                                                                                                                                          | buildBinaryPayload 注释称 zero-copy，实际对每个 EPUB 做一次整块复制（修复需返回 buffer.buffer 而非再 slice）                                             |
| F-D01-10  | 可维护性   | `electron/main.ts:180-184`                                                                                                                                                                                                                                                               | 窗口加载失败无 catch：未处理 rejection，且无用户可见提示                                                                                                 |
| F-D01-11  | 工程化     | `build/generate-installer-assets.js:230（关联 package.json:4、build/installerSidebar.bmp）`                                                                                                                                                                                              | 安装器位图硬编码版本号 VER 1.0.0，与 package.json 的 1.1.0 漂移（生成器为 ESM，路径/脚本数需修正）                                                       |
| F-D01-N02 | 工程化     | `build/installer.nsh:15-31；package.json:141-159（perMachine:false）`                                                                                                                                                                                                                    | build/installer.nsh 用 HKCR 写右键菜单，与 perMachine:false 的 per-user 安装器作用域冲突（待 Windows 实测）                                              |
| F-D02-04  | 可观测性   | `src/contexts/ReaderContext.tsx:165-173（关联 src/utils/writeQueue.ts:55-75、src/hooks/useHighlights.ts:146-148）`                                                                                                                                                                       | flushPendingProgress 消费全局队列 failure，把高亮/书签/整书保存失败误报为“阅读进度保存失败”                                                              |
| F-D02-05  | 数据一致性 | `src/schemas/reader.ts:4-20,77-80（关联 src/services/storage.ts:343-350、tests/utils/schemas.test.ts:8-9）`                                                                                                                                                                              | settings 校验回退过粗且完全静默：单字段损坏丢弃全部用户设置，且被测试固化为预期                                                                          |
| F-D02-06  | 并发       | `src/contexts/UIContext.tsx:62-96（关联 src/main.tsx:34）`                                                                                                                                                                                                                               | settings 持久化无防抖（滑块每步一次全量写）+ updateSettings/resetSettings 为 async 空壳；StrictMode 双加载覆盖用户改动在静态时序上不可达，原修复方案无效 |
| F-D02-07  | 可维护性   | `src/contexts/ReaderContext.tsx:29,74,342,371（关联 src/hooks/useBookContentLoader.ts:62/90/120/173）`                                                                                                                                                                                   | isLoading 是死状态：对外暴露、参与 memo 依赖，但全应用零消费者，大文件打开期间无加载反馈                                                                 |
| F-D02-08  | 性能       | `src/contexts/UIContext.tsx:164-206（关联 src/components/TextSelectionMenu.tsx:25,52-67、src/hooks/useHotkeys.ts:98-107,139-153）`                                                                                                                                                       | UIContext 单值聚合 settings + 6 项 UI 状态 + textSelection，下游以整个 ui 对象为依赖的回调/effect 频繁失效                                               |
| F-D02-N01 | 性能       | `src/contexts/TTSContext.tsx:97-116,166-198`                                                                                                                                                                                                                                             | TTSContext 的 contextValue 随每次进度落库重建（toggleTts 依赖整个 currentBook 对象），4 个 TTS 消费者被连带重渲染                                        |
| F-D03-03  | 错误处理   | `src/hooks/useBookFileActions.ts:157-169、462-465、520-523、641-644（被合并的 599-600、620-623）`                                                                                                                                                                                        | 书架刷新/示例读取/select 保存失败仍静默（两条书架静默 return 已与 F-D07-N01 去重合并）                                                                   |
| F-D03-04  | 并发       | `src/hooks/useBookFileActions.ts:663-673（关联 599-600、625-626；src/hooks/useBookContentLoader.ts:126-129,153,155-163）`                                                                                                                                                                | 删除书籍全局 loadSeqRef++ 过度失效：静默丢弃无关的在途打开（但该 bump 对目标书自身不能由墓碑替代）                                                       |
| F-D03-05  | 可维护性   | `src/hooks/useBookFileActions.ts:180-315,317-420（关联 :240-245 vs :365-367；:248-265 vs :369-375；:267-300 vs :377-403；:329-336）`                                                                                                                                                     | 两条打开流水线（Electron payload / Web File）约 110 行近似复制且已语义漂移                                                                               |
| F-D04-03  | 性能       | `src/hooks/useHighlights.ts:171-179`                                                                                                                                                                                                                                                     | 三个标注/搜索 hook 的回调依赖整个 currentBook，每次进度落库重建 9 个回调并击穿 AnnotationsContext memo（影响被夸大，降级）                               |
| F-D04-05  | 正确性     | `src/hooks/useBookmarks.ts:77-132`                                                                                                                                                                                                                                                       | 添加书签无重复/in-flight 防御且无成功反馈，任意两次点击即写入两条相同书签                                                                                |
| F-D04-06  | 可维护性   | `src/hooks/useTocNavigation.ts:24-28,82-91,132`                                                                                                                                                                                                                                          | useTocNavigation 的 scrollToSection 无任何消费者，resolveEpubTocJump 第三个形参从未使用                                                                  |
| F-D04-07  | 可维护性   | `src/hooks/useSettingsTts.ts:27-42,73-82`                                                                                                                                                                                                                                                | useSettingsTts 在 useState/useEffect 之前 throw（条件式 hook 调用），且与 TTSContext 重复同步 settings                                                   |
| F-D04-N01 | 正确性     | `src/hooks/useBookmarks.ts:182-186`                                                                                                                                                                                                                                                      | EPUB 书签兜底回退用等权公式反推长度加权百分比，兜底路径可能跳到错误章节                                                                                  |
| F-D04-N02 | 无障碍     | `src/hooks/useMarkdownFolding.ts:90-101`                                                                                                                                                                                                                                                 | 折叠按钮没有 aria-expanded，折叠状态对读屏不可判定                                                                                                       |
| F-D05-06  | 正确性     | `src/hooks/useMarkdownTextSelection.ts:89-93（EPUB 同构 82-84）`                                                                                                                                                                                                                         | occurrenceIndex 前缀完整匹配计数与注入端全局非重叠序号在自重叠文本上错位（原修复方案会改错段）                                                           |
| F-D05-07  | 健壮性     | `src/hooks/useMarkdownContentEvents.ts:56,78,162-163`                                                                                                                                                                                                                                    | 内容事件委托对不可信 data-* 直接 decodeURIComponent，畸形百分号抛 URIError                                                                               |
| F-D05-08  | 正确性     | `src/hooks/useMarkdownContentEvents.ts:165-166,194-206`                                                                                                                                                                                                                                  | WikiLink 同文档判定用大小写敏感全等，大小写不一致的页内链接触发整书重载                                                                                  |
| F-D05-09  | 正确性     | `src/hooks/useEpubNavigation.ts:94-101 / src/hooks/useEpubScrollProgress.ts:212-218`                                                                                                                                                                                                     | 跨章带 hash 的链接在目标章节找不到锚点时，滚动容器保留旧章节偏移，用户落在新章节中部                                                                     |
| F-D06-06  | 健壮性     | `src/services/epubParser.ts:384-471`                                                                                                                                                                                                                                                     | EPUB NAV/NCX 解码失败会中止整书解析（章节已降级），且目录递归无深度上限                                                                                  |
| F-D06-07  | 正确性     | `src/services/epubParser.ts:140-148`                                                                                                                                                                                                                                                     | EPUB 编码提示在前 512 字节任意位置匹配 encoding=：正文示例可让整章按错误编码解成乱码                                                                     |
| F-D06-08  | 正确性     | `src/services/markdown/highlights.ts:11`                                                                                                                                                                                                                                                 | 代码保护正则只识别 3 个反引号围栏，4+ 围栏/未闭合围栏内的内容仍被 ==、[[、$、[^1] 改写（四处重复实现）                                                   |
| F-D06-N01 | 安全       | `src/services/epubParser.ts:514-613`                                                                                                                                                                                                                                                     | EPUB 资源 URL 重写只覆盖 img/image/use/style，srcset/poster/media/background 相对引用仍会解析到应用源或本地文件                                          |
| F-D07-02  | 并发       | `src/utils/writeQueue.ts:26-63`                                                                                                                                                                                                                                                          | 写队列 30s 超时不取消底层写入：失败提示与真实落库脱节，且卡死事务会拖住后续事务（顺序破坏结论不成立）                                                    |
| F-D07-04  | 内存       | `src/services/mermaidService.ts:8-17`                                                                                                                                                                                                                                                    | Mermaid SVG 缓存无字节预算、FIFO 淘汰且 src/ 从不调用 clearMermaidCache                                                                                  |
| F-D07-05  | 正确性     | `src/services/tts.ts:138-154`                                                                                                                                                                                                                                                            | keepAlive 心跳在每个 10s 边界强制 pause()+resume()（仅单句 >10s 触发），历史 L22 workaround 仍在                                                         |
| F-D07-N01 | 正确性     | `src/hooks/useBookFileActions.ts:599`                                                                                                                                                                                                                                                    | 书架条目打不开时完全静默：!fullBook 与「损坏记录」两条分支直接 return，无 toast、无清理                                                                  |
| F-D08-04  | 安全       | `src/utils/sanitizeFactory.ts:18,21-26,28-35,43-54,62-77 (关联 node_modules/dompurify/dist/purify.cjs.js:301,315,328,2021)`                                                                                                                                                              | BLOCK_REMOTE_RESOURCES hook 的远程判定不完整：内部空白、https:host、反斜杠 UNC、input[type=image]、feImage 均可绕过                                      |
| F-D08-05  | 正确性     | `src/utils/exporter.ts:25-32,38-45,53-54 (关联 src/services/epubParser.ts:258-269, src/hooks/useBookContentLoader.ts:142-151, src/schemas/reader.ts:47,60, src/services/storage.ts:298-301)`                                                                                             | 导出 Markdown 未转义书名/作者（历史 L19/L39）：EPUB <dc:creator> 换行可破坏导出结构；color/createdAt 的崩溃指控在正常路径不成立                          |
| F-D08-06  | 正确性     | `src/utils/htmlUtils.ts:337-347 (关联 src/utils/exporter.ts:53-54)`                                                                                                                                                                                                                      | sanitizeFilename 的 80 字符上限可被超长扩展名突破（历史修复不完整）                                                                                      |
| F-D08-N01 | 正确性     | `src/utils/documentStream.ts:317,336,143 (关联 src/hooks/useMarkdownTextSelection.ts:60, src/hooks/useEpubTextSelection.ts:61)`                                                                                                                                                          | 高亮文本与搜索 query 被二次实体解码：字面 &amp; 类文本会缩短、错位或整条 0 命中                                                                          |
| F-D08-N02 | 正确性     | `src/services/search.ts:52-112 对照 src/utils/documentStream.ts:336-360 (关联 src/App.tsx:85-91)`                                                                                                                                                                                        | 搜索计数用 toLowerCase()+indexOf、注入用 RegExp /i：特殊字符下结果数与 data-search-index 漂移                                                            |
| F-D09-07  | 正确性     | `src/components/Sidebar.tsx:152-157、203-212、258-262；src/components/EpubViewer.tsx:125-129；src/services/epubParser.ts:80-112、402-418、445-465`                                                                                                                                       | TOC 活跃态语义：EPUB 同 XHTML 多锚点在换章路径全部点亮；level≥2 祖先链不显示活跃后代样式                                                                 |
| F-D09-08  | 正确性     | `src/components/Sidebar.tsx:129-133、182、188-193、267-269`                                                                                                                                                                                                                              | TOC 过滤与折叠状态冲突（折叠区块内命中子项不可见）+ 编号随过滤重排；父级命中保留全部子级属可辩论语义                                                     |
| F-D09-09  | 正确性     | `src/components/SettingsModal.tsx:161-196（夹取 185）；src/components/settings/SettingsTypographyTab.tsx:63-134、208-403、387-395；src/services/storage.ts:42`                                                                                                                           | 设置实时预览字号被夹在 13–22、不反映版宽/段距；maxWidth 默认 820 与预设均不在 step=50 网格上                                                             |
| F-D09-10  | 可维护性   | `src/components/HelpModal.tsx:5-9；src/App.tsx:174-176；src/hooks/useHotkeys.ts:103-107；src/contexts/UIContext.tsx:27-29/57/178-180`                                                                                                                                                    | HelpModal 是不可达死 UI，快捷键说明与 SettingsShortcutsTab 双份维护且内容已漂移                                                                          |
| F-D09-11  | 可维护性   | `src/components/SettingsModal.tsx:45-46、66、71；src/components/MermaidModal.tsx:14、133、138；src/App.tsx:169-173；src/components/MarkdownViewer.tsx:185-194；src/hooks/useMermaidModal.ts:33-35；src/index.css:397-399；plans/002-modal-toast-exit.md:3/155-162`                       | SettingsModal/MermaidModal 的 usePresence 退出动画不可达（父级 gate 同提交卸载子树，plan 002 标 DONE 但验收不成立）                                      |
| F-D09-12  | 无障碍     | `src/components/Header.tsx:173-245（focus:outline-none 183/208/234；SVG opacity-0 group-hover/traffic:opacity-100 187/212/238）`                                                                                                                                                         | Header 三个窗口控制按钮 focus:outline-none 且无替代焦点环、12×12px 点击目标、图标仅 hover 可见                                                           |
| F-D09-13  | 正确性     | `src/components/Sidebar.tsx:392-407（confirm 在 396）、547-556、597-606；src/hooks/useHighlights.ts:182-196；src/hooks/useBookmarks.ts:134-148`                                                                                                                                          | 破坏性操作体验不一致：删书用原生 confirm，删高亮/书签无确认无撤销无成功反馈且按钮仅 hover 可见                                                           |
| F-D09-14  | 可维护性   | `src/components/Sidebar.tsx:483-506（options 488-505）、176-180（内联 style 179）`                                                                                                                                                                                                       | Sidebar 渲染层遗留：option 硬编码深色 + 内联 style 违反 .cursorrules，与主题系统脱节                                                                     |
| F-D09-N01 | 无障碍     | `src/components/Sidebar.tsx:327-341、423-448、483-506`                                                                                                                                                                                                                                   | Sidebar 的目录筛选/全文搜索/颜色筛选控件只有 placeholder 或选项文本，没有可访问名称                                                                      |
| F-D10-07  | 可维护性   | `src/components/MermaidDiagram.tsx:9-56,83-89；关联 src/hooks/useMermaidHydration.ts:31-184、tests/components/components.test.ts:796-970`                                                                                                                                                | MermaidDiagram.tsx 是生产路径未引用的死组件，真实 Mermaid 走 useMermaidHydration                                                                         |
| F-D10-08  | 正确性     | `src/assets/sampleEpub.ts:144（关联 :146）`                                                                                                                                                                                                                                              | 示例 EPUB 第四篇引文系统性误植：不可胜→不可赢（实际 6 处，非 4 处）                                                                                      |
| F-D10-09  | 无障碍     | `src/components/TtsPlayer.tsx:76-112、src/components/markdown/FrontmatterPropertiesCard.tsx:33-37、src/components/TextSelectionMenu.tsx:146-153、src/components/epub/EpubChapterPagination.tsx:32-58`                                                                                    | 阅读交互层无障碍缺口（历史 L34 仍未修复）：TTS 4 个图标按钮仅 title、Frontmatter 折叠无 aria-expanded、工具栏无 role/焦点/Escape、分页按钮缺 type        |
| F-D10-10  | 正确性     | `src/components/TtsPlayer.tsx:29-37；src/index.css:459-479；src/hooks/usePresence.ts:19-41`                                                                                                                                                                                              | TTS 播放条退出动画被提前卸载截断（CSS 200ms vs usePresence 120ms）                                                                                       |
| F-D10-11  | 正确性     | `src/components/markdown/FrontmatterPropertiesCard.tsx:79-91,92-104,114-118；关联 src/services/markdownParser.ts:74-109`                                                                                                                                                                 | Frontmatter 嵌套对象/数组内对象渲染为 [object Object]，YAML 空值渲染为字符串 null                                                                        |
| F-D10-12  | 正确性     | `src/index.css:148-155；关联 src/services/markdownParser.ts:141-142,175、src/hooks/useMarkdownTextSelection.ts:53-58`                                                                                                                                                                    | .reader-content * 的 user-select:text 覆盖内容区所有 select-none（Mermaid 容器、标题折叠按钮与 # 锚点）                                                  |
| F-D10-13  | 正确性     | `tailwind.config.js:27-68；src/index.css:80-124；使用点（属 D09）：src/components/DropZone.tsx:94-107、src/components/ErrorBoundary.tsx:53-56、src/components/HelpModal.tsx:22-25,61-66、src/components/Sidebar.tsx:290-294`                                                             | 主题“反色”按钮把 bg-current 与 text-theme-paper-bg 用在同一元素：前景/背景解析为同一颜色（悬停图标消失、错误页按钮文字不可见）                           |
| F-D11-07  | 测试       | `tests/services/electron.test.ts:179-212`                                                                                                                                                                                                                                                | CSP 守护用例锁死了当前指令清单：它会把「缺 frame-ancestors/frame-src」认证为预期                                                                         |
| F-D11-08  | 测试       | `tests/services/search.test.ts:127-135`                                                                                                                                                                                                                                                  | console.warn 零告警断言在 search 用例里是空转的（mismatch 告警分支不可达）                                                                               |
| F-D11-09  | 测试       | `tests/services/markdownParser.test.ts:396-408`                                                                                                                                                                                                                                          | 「链接协议匹配器」在测试内被重新实现了一遍：断言对象是测试自己的箭头函数                                                                                 |
| F-D11-10  | 测试       | `tests/services/epubParser.test.ts:903-998`                                                                                                                                                                                                                                              | EPUB 解析失败路径的 blob 回收没有任何「已产生 blob 后失败」的用例                                                                                        |
| F-D11-11  | 测试       | `tests/services/epubParser.test.ts:185-215`                                                                                                                                                                                                                                              | EPUB 夹具在 1,351 行里手工重复 10 份，任何 OPF/container 结构调整要改 10 处                                                                              |
| F-D11-12  | 测试       | `tests/services/tts.test.ts:243-291`                                                                                                                                                                                                                                                     | TTS「章节切换停止播放」用例是自证式：测试自己调用 stop() 再断言 stop 被调用                                                                              |
| F-D12-06  | 测试       | `tests/hooks/useBookmarks.test.ts:69-70,158-165; tests/hooks/useHighlights.test.ts:81-82; src/hooks/useBookmarks.ts:9,120,126`                                                                                                                                                           | useBookmarks 成功用例用已废弃的 alert 桩断言无失败提示，toastBus 未观测                                                                                  |
| F-D12-07  | 测试       | `tests/hooks/useHighlights.test.ts:181-200,242-259,339-342; src/utils/writeQueue.ts:26-63`                                                                                                                                                                                               | useHighlights 写队列串行用例依赖 20-30ms vs 60-80ms 真实计时，慢 CI 易 flaky                                                                             |
| F-D12-08  | 测试       | `tests/hooks/useMarkdownScrollProgress.test.ts:27-36,87-100; src/hooks/useMarkdownScrollProgress.ts:154-167; src/hooks/useSafeTimeout.ts:17-32`                                                                                                                                          | useMarkdownScrollProgress 恢复用例只证明再次调度 100ms 定时器，未证明旧定时器被取消                                                                      |
| F-D12-09  | 测试       | `tests/hooks/useMarkdownTaskList.test.ts:121-126,173-190; src/hooks/useMarkdownTaskList.ts:56-79; src/hooks/useMarkdownContentEvents.ts:252-253`                                                                                                                                         | useMarkdownTaskList 的普通 checkbox 忽略用例断言过弱，且事件绑定方式非生产委托                                                                           |
| F-D12-10  | 测试       | `tests/hooks/useBookmarks.test.ts:45-70; tests/hooks/useDocumentSearch.test.ts:34-56; tests/hooks/useHighlights.test.ts:57-82; tests/hooks/useHotkeys.test.ts:71; src/utils/exporter.ts:59-69`                                                                                           | 15 个 hook 测试复制约 300 行 JSDOM 装置，13/14 个 JSDOM 文件不关闭 window，清理无统一断言                                                                |
| F-D12-N99 | 工程化     | `tsconfig.json:23; tsconfig.node.json:9; tsconfig.electron.json:18; package.json:18; tests/hooks/useDocumentSearch.test.ts:29-33,86-90,125; tests/hooks/useHighlights.test.ts:52-56,119`                                                                                                 | tests/ 未被任何 tsconfig 覆盖，测试代码从未过类型门禁                                                                                                    |
| F-D13-05  | 测试       | `src/main.tsx:33-38; tests/contexts/ReaderContext.test.ts:133-137; tests/contexts/UIContext.test.ts:84-99; tests/components/components.test.ts:330-332,568-571,660-662`                                                                                                                  | 所有 Context/组件测试脱离 React.StrictMode，开发期双挂载语义无覆盖                                                                                       |
| F-D13-06  | 工程化     | `tests/index.test.ts:59-71,73-94`                                                                                                                                                                                                                                                        | 测试入口守卫只校验文件存在，不校验“每个文件至少一个用例/无跳过”，且不识别 .test.tsx                                                                      |
| F-D13-07  | 可维护性   | `tests/contexts/ReaderContext.test.ts:94-158; tests/contexts/UIContext.test.ts:42-57,119-127; tests/components/components.test.ts:281-294,401-414,538-551,615-628,706-719,762-794; tests/components/FrontmatterPropertiesCard.test.ts:8-25; tests/components/ErrorBoundary.test.ts:8-21` | jsdom 全局注入在 5-6 个文件复制 10+ 处，安装集合不一致且异常路径会泄漏                                                                                   |
| F-D13-08  | 无障碍     | `tests/components/components.test.ts:1-1181; tests/components/FrontmatterPropertiesCard.test.ts:54-98; tests/components/ErrorBoundary.test.ts:51-66; src/components/markdown/FrontmatterPropertiesCard.tsx:33-37,67`                                                                     | 组件测试零可访问性断言；FrontmatterPropertiesCard 折叠交互未被驱动                                                                                       |
| F-D13-09  | 测试       | `tests/utils/readerNavigation.test.ts:4-21,97-102; src/utils/readerNavigation.ts:79-99`                                                                                                                                                                                                  | readerNavigation 两条导航查找用例走错分支：CSS.escape 路径从未执行，querySearchHighlightElement 只在无 DOM 下断言                                        |

**LOW 中的高价值簇**：

- **死代码/漂移**：HelpModal 无任何入口（F-D09-10）；MermaidDiagram 生产路径未引用（F-D10-07）；`useTocNavigation.scrollToSection` 无消费者（F-D04-06）；SettingsModal/MermaidModal 的 usePresence 退出动画不可达（F-D09-11）；`isLoading` 死状态（F-D02-07）；安装器位图版本号硬编码 1.0.0（F-D01-11）。
- **测试卫生**：exporter 120s 定时器导致测试进程退出等待（F-D13-03，建议优先修）；14/15 个 JSDOM 测试不 close window（F-D12-10）；StrictMode 无覆盖（F-D13-05）；jsdom 注入复制 10+ 处（F-D13-07）。
- **CJK 编码**：`windows-1252` 排在 `gbk/gb18030` 前导致 GBK 兜底不可达（F-D01-02 MEDIUM；D13 测试视角 LOW-MEDIUM）。

---

## 7. 性能专题

### 7.1 热路径与复杂度

| 热路径                               | 触发频率                           | 现状复杂度                                                                                        | 规模阈值（应用宣称上限）                                    | 条目                         |
| ------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------- |
| 进度落库 → Context 重建 → 全树重渲染 | 每 1.5s（滚动时）                  | O(树节点)                                                                                         | 长 TOC（500–1000 项）叠加 O(n·depth) 活跃态判定             | F-D02-01、F-D10-02、F-D09-01 |
| 高亮/搜索注入                        | 每次高亮增删、搜索词变化、内容更新 | O(n + m + 匹配数)；实体映射 8B/UTF-16 单元；每次全量 DOMPurify                                    | 5MB 文本 ≈ 40MB 临时数组；50MB ≈ 400MB                      | F-D08-02、D08 性能观察       |
| Markdown 解析                        | 每次打开书                         | 预处理器各一次全文替换；无语言代码块 `highlightAuto` 9 语言探测；highlights/wikilinks 回填 O(m×n) | 5MB/2000 代码块 → 秒级到十几秒                              | F-D06-04                     |
| EPUB 解析                            | 每次打开书                         | 全 spine 章节 + 全书被引用图片/use/style 串行 await                                               | 100 章×20 图≈2000 次串行；漫画/插图密集书秒级到十秒级       | F-D06-03                     |
| 划词                                 | 每次 mouseup                       | 克隆整个前缀 DOM + 序列化 + 多趟语料                                                              | 5MB 数十 ms / 50MB 性能悬崖                                 | F-D05-05                     |
| 搜索                                 | 每次回车                           | Markdown 全文 `toLowerCase`+indexOf；EPUB 逐章缓存（8MB/500 项/512KB）                            | 5MB 可接受；50MB 主线程阻塞；EPUB 60 条上限致后续章节不可达 | F-D04-04                     |
| TTS 启动                             | 每次点击朗读                       | 同步构建整书纯文本 + 分句                                                                         | 150 章 0.5–2s；50MB 文本更糟                                | F-D02-03                     |
| 滚动 ScrollSpy                       | 每帧 rAF                           | 缓存标题位置后纯算术；ResizeObserver 无防抖重建 O(H)                                              | 500 标题 × 数十次尺寸变化                                   | F-D05-03                     |
| 首屏加载                             | 每次启动                           | 入口+6 chunk 全量 preload 3.09MB JS + 字体（serif 时 58.5MB+）                                    | —                                                           | F-D01-06、F-D10-03           |

### 7.2 实测证据（非推测）

- 构建产物体积、初始 JS 3,090,842 bytes、字体 83.17MB、dist 91.73MB（§2）。
- `npm test` 127.7s，其中退出等待由 exporter 120s 定时器解释（F-D13-03）。
- Tailwind 产物缺失 `current/<alpha>` 类（327 处）——这是"静态可证"的视觉性能/正确性事实。
- 其余毫秒/内存数字为静态复杂度推导，报告已标注「待实测」；建议建立性能基线脚本（5MB 文本、200 代码块、100 章 EPUB、200 条高亮、1000 节目录各 1 组）。

### 7.3 优化路线（按投入产出排序）

1. **零风险、高杠杆**：Sidebar TOC 活跃态改一次后序遍历 `Map`（O(n)）；进度 `setCurrentBook/setBooks` 值相等短路；ResizeObserver 防抖；`getEpubPlainText` 缓存。
2. **中等改造**：EPUB 章节内图片并发（限 4–8）与按可见章懒解码；Markdown 代码块回填单次扫描；动态 import 拆分 Mermaid/KaTeX/highlight.js。
3. **架构级**：把"书态对象"与"动作/标量"拆到不同 Context（或 `useSyncExternalStore` 选区订阅），使高频进度更新不波及 Viewer/Sidebar；EPUB 解析移出渲染线程。
4. **打包**：字体子集化 + 依赖迁移/asar 排除（安装包从 ~240MB 降到 ~20–30MB 量级）。

---

## 8. 架构与可维护性专题

- **分层总体合理**：五个分域 Provider + 双 Viewer + 共享纯函数管线的架构与代码实际一致（ADR-0002 成立）；危险点集中在"大对象跨界"（BookData 携带 rawContent/epubBlob 穿过 metadata/loader/viewer）与"高频状态放在大 Context"。
- **最大可维护性债**：`useBookFileActions`（731 行、注入 21 项依赖）与两条打开流水线 ~110 行重复；`Sidebar`（622 行 5 Tab）；`useBookFileActions`/`ReaderContext` 的参数墙使"新增一个打开入口要改 4 处"（F-D03-01 的修复成本即证据）。
- **建议**：把 `useBookFileActions` 抽为 controller（构造注入）或至少抽 `openFromPayload` 单一入口（Electron/Web 只做 payload 适配）；`ReaderContext` 拆分"书籍身份/解析结果"与"动作 API"；Sidebar 拆分 5 个 Panel + `TocTree`；`isLoading`、`scrollToSection`、HelpModal、MermaidDiagram 等死代码清理。
- **文档/代码一致性**：多处注释与实现漂移（writeQueue 超时语义、zero-copy、EPUB 二次净化、M12 frame-ancestors、历史报告"已修复"清单），建议把"注释承诺"纳入 review checklist。

---

## 9. 测试质量与缺口

**门禁全绿 ≠ 关键路径有保护**。本轮测试审查（D11/D12/D13）确认：

- **假绿/自证式用例**：至少 6 个"用例"不导入被测单元、只手抄实现断言（`ReaderContext.test.ts:7-64`、`components.test.ts:92-275,611-700`、`readerNavigation.test.ts:23-41`）；Electron 安全面只做 `readRepoFile + indexOf` 字符串断言（删掉 6 处 `isMainWindowSender`、放开 500MB/50MB 上限、给扩展名白名单加项 → 251 仍全绿）；TTS 用例直接改私有字段。
- **零覆盖的高风险路径**：`openFilePayload/handleFileLoaded/handleSelectBook/handleDeleteBook` 主链路、三条"选中结果跳转"、两个 scroll-progress hook 的进度数学/persist 参数、useHotkeys 除 `t` 外全部、EPUB 导航的外部/data/blob/同章 hash 分支、Markdown `toc` 全仓零断言。
- **测试环境债务**：14/15 个 JSDOM 文件不 close window；jsdom 全局注入复制 10+ 处且安装集合不一致；生产启用 StrictMode 但测试从不使用；`tests/` 不在任何 tsconfig，两个 harness 已有类型错误未被发现；`tests/index.test.ts` 注册守卫不检查"每文件至少一个用例"、不识别 `.test.tsx`。
- **退出等待**：`tests/utils/exporter.test.ts` 成功导出让 `src/utils/exporter.ts` 注册 120s revoke 定时器，套件结束仍等待 → 本轮 127.7s（历史"约两分钟退出等待"根因）。
- **建议优先补的回归锚点**：① "解析期间滚动 → 进度/位置不回退"（F-D03-01）；② "篡改 ZIP 声明 → 预算中止"（F-D06-01）；③ "跨保护块选区被拒/提示"（F-D08-01）；④ "折叠区块跳转自动展开"（F-D04-01）；⑤ "Tailwind 产物包含 current/<alpha> 类"（构建守卫）；⑥ "EPUB head 样式被 scoped 注入"（F-LEAD-01）；⑦ ErrorBoundary resetKey/onError；⑧ Toast/Modal 的 aria 断言。

---

## 10. 安全与 Electron 边界专题

**总体评价：防御姿态好，纵深细节有缺口。**

- **正确且应保持**：`contextIsolation/sandbox/nodeIntegration:false`；6 个 IPC handler 的 sender 校验；`will-navigate`/`setWindowOpenHandler`/`shell:openExternal` 四类 scheme 白名单；`setPermissionRequestHandler` fail-closed；生产 CSP 收紧；DOMPurify fail-closed；EPUB 路径遍历（`resolvePath` 的 `..` 栈保护）；未解析相对资源置空；高亮 ID 的 `CSS.escape`/精确属性比较。
- **需要补的**：
  1. **zip 实际解压字节预算**（HIGH，§4）。
  2. **style 属性放行**（MEDIUM，§5.3）——元素级 UI 遮挡。
  3. **依赖漏洞**（27 个；当前不可利用但需升级 + CI 审计门禁，§5.16）。
  4. **权限 check handler 缺失**：只注册了 `setPermissionRequestHandler`，未注册 `setPermissionCheckHandler`；应用使用 `requestFullscreen` 与 `navigator.clipboard.writeText`（Electron 权限枚举含 fullscreen/clipboard-sanitized-write），需实机确认这些功能是否被 deny-all 拦掉（待实测；若被拦属 HIGH 功能缺陷）。
  5. **CSP** 缺 `frame-src 'none'`（`frame-ancestors` 写进 `<meta>` 会被 Chromium/Electron 忽略，原历史建议一半无效）。
  6. **electron-builder** 打包全量 production `node_modules`（§5.17），并缺少 asar 内容断言。
- **建议**：把 main.ts 中的纯策略函数（`isAllowedExtension`/`isAllowedExternalUrl`/`isAllowedNavigationUrl`/`checkFileSizeLimit`）抽成可导入纯函数，IPC handlers 收拢到 `createIpcHandlers({ isTrustedSender, getWindow })` 工厂，用行为测试替代源码字符串测试（同时解决 F-D11-03）。

---

## 11. 无障碍专题

现状：交互层主要建立在 `div+onClick` 与视觉-only 状态上；全仓 `aria-modal`/`role=dialog` 命中 0 次，tests 内 `aria-/role/tabIndex/focus` 断言 0 次。缺口清单与修复优先级：

| 优先级 | 缺口                                                                                                                                                                     | 条目      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| P1     | 侧栏五组列表 + 首屏最近阅读键盘/AT 不可用                                                                                                                                | F-D09-03  |
| P1     | 三模态无 dialog 语义/焦点陷阱/焦点归还                                                                                                                                   | F-D09-04  |
| P1     | Toast 无 aria-live 且容器不常驻（唯一全局反馈静默）                                                                                                                      | F-D09-05  |
| P1     | 设置面板 7 份 slider 与 range/switch/tab 无可访问名称/状态                                                                                                               | F-D09-06  |
| P2     | 折叠按钮无 aria-expanded（F-D04-N02）、Header 焦点不可见（F-D09-12）、TTS/工具栏/分页图标（F-D10-09）、Sidebar 三个筛选控件无 label（F-D09-N01）                         | 见 LOW 表 |
| 建议   | 抽 `Modal` 基础组件（语义/焦点陷阱/Escape/焦点归还）+ `SettingSlider` 组件 + 列表行按钮化，一次性解决 M21/M22/M23/M25/M31；a11y 验收用 axe/role 断言纳入 components 测试 | —         |

---

## 12. 工程化 / 依赖 / 构建 / CI

- **门禁有效但覆盖不全**：type-check 不覆盖 `tests/`（三份 tsconfig include 均无 tests），ESLint 非类型感知且 tests 关闭 `any`；`electron:build` 不串 type-check。
- **CI**：Node 22（本地/开发 Node 26，无 `engines`/`.nvmrc`）；四道门禁 + 仅 Linux `--dir` 打包冒烟；无 `npm audit`，无体积/产物断言，PR 不打包。
- **打包**：mac 图标必然失败（256 PNG < 512 要求）；`files` 未排除 production node_modules（约 147MB）+ 字体 83MB；安装器位图版本硬编码 1.0.0；`installer.nsh` 用 HKCR 而 `perMachine:false`（应 `SHELL_CONTEXT`/HKCU，待实机）。
- **Vite**：`cjsPreloadPlugin` 注册两次且正则改写在 HEAD 产物上完全不生效（preload 已 `format:'cjs'`，Rollup 直接生成 require）→ 死代码 + renderer closeBundle 二次读写子构建产物；`chunkSizeWarningLimit:1200` 掩盖 1MB chunk；manualChunks 不改变加载时机。
- **建议**：`tsconfig` 纳入 tests；CI 加 `npm audit --audit-level=high`、体积断言、asar 断言、Windows `--dir` 冒烟；删除 cjsPreloadPlugin；修 mac 图标生成；依赖升级与迁移。

---

## 13. 修复路线图

### 批次 A（立即，1–2 天）：安全/数据完整性

| #    | 条目                                                             | 依赖 | 验收                                                                   |
| ---- | ---------------------------------------------------------------- | ---- | ---------------------------------------------------------------------- |
| A-01 | ZIP 实际解压字节预算（F-D06-01，HIGH）                           | 无   | 篡改中央目录用例 + 诚实 S4 用例新语义；无部分书籍；type/lint/test 全绿 |
| A-02 | 依赖升级（dompurify/electron/zod/vite）+ CI 审计门禁（F-D01-01） | 无   | npm audit 无 critical/high（或注明残留与理由）；构建/测试通过          |
| A-03 | 打开路径进度回滚（F-D03-01）                                     | 无   | 解析期间滚动回归用例                                                   |
| A-04 | 存储失败语义 + sourcePath 身份（F-D07-01/F-D07-03）              | 无   | 读失败不覆盖设置、路径错绑用例                                         |

### 批次 B（1–2 周）：体验/性能/可维护性

| #                   | 条目                                                                                        | 依赖            | 备注                                 |
| ------------------- | ------------------------------------------------------------------------------------------- | --------------- | ------------------------------------ |
| B-01                | Tailwind current/<alpha> + opacity 2/3/4（F-D10-01）                                        | 无              | 全应用观感一次性恢复；构建 grep 断言 |
| B-02                | EPUB 样式表 scoped 注入（F-LEAD-01）                                                        | 无              | 先做最小可用版（style + 相对 link）  |
| B-03                | style 属性 CSS 白名单（F-D06-02）                                                           | 与 B-02 协调    | 保留 protectSpan/EPUB 行内样式       |
| B-04/B-05/B-06/B-07 | 打开/存储/整书保存系列（F-D03-01/02、F-D07-01/03）                                          | A-03 可合并     | 统一 payload→metadata→save 路径      |
| B-08～B-14          | 跳转/搜索/Mermaid/选中/高亮/目录标题系列（F-D04-01/04、F-D05-02、F-D08-01/02/07、F-D06-05） | 无              | 各自独立可并行                       |
| B-15                | 进度/重渲染组合（F-D02-01、F-D10-02、F-D09-01、F-D04-03）                                   | 建议分 3 个 PR  | 值相等短路→依赖收窄→Sidebar Map      |
| B-16～B-22          | 性能系列（EPUB 并发、代码回填、TTS、划词、RO、首屏、字体）                                  | 互相独立        | 字体子集化影响打包，最后做           |
| B-23～B-28          | 打包/CI/错误边界/Sidebar/快捷键                                                             | 无              | 可与性能并行                         |
| B-29～B-32          | 无障碍（Modal/Toast/列表/slider）                                                           | 无              | 建议集中一个迭代                     |
| B-33～B-38          | 测试假绿与关键回归锚点                                                                      | 与对应修复同 PR | Electron 策略抽纯函数是前提          |

### 批次 C（随迭代）：LOW 清理与测试卫生

- 先修 F-D13-03（测试 120s 定时器，节省每次 CI 2 分钟）与 F-D11-05/06（测试桩泄漏）。
- 其余按 `fix-prompts-2026-11-09.md` 批次 C 逐条清理，建议与相关功能改动同 PR，避免为改而改。

---

## 14. 附录

### A. 已核查无问题点（防止重复审计）

以下危险点经分区审查 + 复核 + Lead 抽查确认**当前实现正确**，后续审计不要重复投入：

1. 保护块占位符随机前缀 + 单次正则回填；正文写死占位符不会造成内容错位（S1 修复有效）。
2. `buildEntityMap` 用两个 `Int32Array`（8B/UTF-16 单元），多字符实体整体映射，mark 边界不切实体（S2 修复有效）。
3. Aho-Corasick 复刻 `RegExp /i` 的 Canonicalize 与非重叠出现语义，与原生正则逐模式对照有测试（S3 修复有效）。
4. 搜索语料与注入语料同源（M2/L7）；装饰剥离两侧对称；跨保护块不可匹配。
5. 搜索缓存键无歧义、内容变更失效、500 条/8MiB/单条 512KiB 预算正确（L17/L38）。
6. 高亮/书签写入在跨 store 单事务内验证 bookMeta 存在（孤儿防御），返回 false 让调用侧提示未保存。
7. `serializedWriteQueue` 的串行化、失败不毒化链条、flush 报告已发生错误、30s 超时语义（V07 修正后：不存在"旧值覆盖新进度"，真实问题是超时谎报失败与卡死事务拖队列）。
8. `loadSeqRef` 在每个 await 后校验；过期 EPUB 解析会 revoke 自己产生的 Blob URL；旧书 Blob URL 只在新解析成功后释放。
9. 墓碑生命周期闭环（删除立碑→select 两次检查→重新导入清碑→删除失败回滚碑）。
10. `handleSelectBook` 的 `buildBookToSave` 合并 live/pending 进度（仅保存瞬间；loader 提交点缺口见 F-D03-01）。
11. M26 两个失败域拆分（原生对话框失败才回退 Web input）。
12. `openFileDispatcher` 的 FIFO/多订阅者/排空一次/幂等退订/异常隔离；StrictMode 双挂载安全。
13. DOMPurify 净化：fail-closed 返回空串；hook add/remove 对称；远程自动加载资源拦截（当前手段在构造输入下可绕过，但 CSP 为实际拦截层，见 LOW）；`<style>` 元素会被剥离（Lead 实测，修正两条误报）。
14. EPUB 路径遍历防护（`resolvePath` 对 `..` 的栈保护）、zip-slip 不可越出 zip 根。
15. EPUB 章节级降级（单章失败跳过，全章失败显式抛错）；解析失败统一清理 Blob URL。
16. TOC 身份稳定（`makeTocId`，M4 修复）；NAV/NCX 重复节点唯一。
17. Mermaid：全局互斥队列 + 调用方超时/硬限解耦 + 迟到结果缓存与三重守卫；`sanitizeSvg` 的作用域化 CSS 与 `<style>` 回填安全。
18. TTS：S6 外部取消恢复与上限、看门狗逻辑、pause/resume 边界、stop 摘回调。
19. 选区/搜索/高亮三者 `occurrenceIndex` 语义在正常文本上一致（D04 专项复核未发现失配）。
20. `withBookGuard` 的 bookId 快照防过期提交；高亮/书签切书不污染新书状态。
21. `Settings` 加载的 `isLoadedRef/pendingRef` 时序保护（StrictMode 双加载覆盖用户改动在静态时序不可达）。
22. `usePollCleanup/useSafeTimeout/usePresence/useToast` 的句柄、定时器、退出期与清理语义（测试覆盖良好）。
23. `ErrorBoundary` 的重试语义正确：fallback 渲染即卸载失败子树，重试是全新挂载（历史 M30 结论不成立；残留只有 fallback 缺 role=alert/焦点接管）。
24. 测试注册守卫与磁盘 45 个测试文件双向匹配；净化测试用真实 DOMPurify + jsdom，不是 mock。
25. 三个 `dangerouslySetInnerHTML` 汇点（MarkdownViewerContent、EpubViewer、MermaidModal）的 source→sink 追踪未发现绕过；htmlObject 稳定防 innerHTML 重置。

### B. 未验证项

- 真实大文档（5MB/50MB 文本、200+ 章/500MB EPUB、200+ 高亮、1000 节目录）的运行时耗时、帧率与内存峰值；报告中的毫秒/内存数字为静态推导。
- Electron 实机：权限 check handler 对 fullscreen/clipboard 的影响、macOS 打包与图标、Windows NSIS/installer.nsh、窗口生命周期。
- 真实 IndexedDB 在磁盘限额/损坏/多标签 blocked 下的行为；真实语音合成（Web Speech）在 Electron 下的 voiceschanged 时序。
- 网络/供应链：npm audit 公告的可利用性判断基于当前配置的静态分析，未做 exploit 验证。

### C. 历史审查对照（仍存在的主要项）

| 历史 ID     | 结论                                            | 本轮条目                              |
| ----------- | ----------------------------------------------- | ------------------------------------- |
| S4          | 声明值预算已修，实际解压字节未修                | F-D06-01（HIGH）                      |
| M3/M18/M31  | TOC O(n·depth)、Sidebar 622 行、Slider 7 份复制 | F-D09-01、F-D09-02、F-D09-06          |
| M9          | EPUB 图片串行解码                               | F-D06-03                              |
| M13         | ResizeObserver 无防抖                           | F-D05-03                              |
| M20         | cjsPreloadPlugin 重复注册/死正则                | F-D01-05                              |
| M21–M25     | 模态/Toast/键盘/标签/滑块无障碍                 | F-D09-03～06 + LOW 表                 |
| M27/M29/M32 | 全树重渲染、局部错误边界、热键 DOM 查询         | F-D02-01/F-D10-02、F-D02-02、F-D04-02 |
| M30         | 历史结论被证伪（重试会全新挂载）                | 不再作为缺陷上报                      |
| M12         | CSP 缺 frame-ancestors（且 meta 中无效）        | F-D01-07（LOW）                       |

### D. 复核中修正/证伪的典型误报（诚实记录）

1. **`<style>` 元素未被净化（原 D06 F-D06-02 / D08 F-D08-03）**：Lead 用真实 `sanitizeSafe` 实测，DOMPurify 3.4.14 会将 `<style>` 元素剥离；真实风险是 `style` **属性**被显式放行且不校验 CSS 值（可做元素级 UI 遮挡），已合并修正为一条 MEDIUM。
2. **ErrorBoundary 重试不重建子树（历史 M30 / Lead 候选 #9）**：fallback 渲染时失败子树已被 React 卸载，重试是全新挂载；D09、D13 复核与历史报告 2026-09-01 的更正均确认。从缺陷清单移除，仅保留 fallback 缺 `role=alert`/焦点接管的 LOW 改进。
3. **frame-ancestors 加进 `<meta>` CSP**：Chromium/Electron 会忽略该指令，原建议无效；正确做法是只加 `frame-src 'none'`（F-D01-07）。
4. **写队列超时导致"旧值覆盖新进度/删书复活"**：IDB 同连接重叠 readwrite 事务按创建顺序串行，V07 证伪；真实问题收窄为"超时谎报失败 + 卡死事务拖住后续"（F-D07-02，LOW）。
5. **Tailwind 原修复方案漏 /2 /3 /4**：Tailwind 默认 opacity 没有 2/3/4，必须同时补 `theme.extend.opacity`（F-D10-01 修正版）。
6. **EPUB 图片"每次写 500MB"**：Chromium IDB 对 Blob 按引用存储，成本是整条记录重写与写队列占用，不是 500MB 复制（F-D03-02 修正版）。
7. **`useHighlights` 等回调导致"Sidebar memo 每 1.5s 失效"**：Sidebar 同时消费 `useReader()`，同一 commit 已因 ReaderContext 变化重渲染；实际增量只有 TextSelectionMenu（F-D04-03 降级 LOW）。
8. **测试「127.7s = 120s 定时器 + 7.7s」**：120s 定时器机制真实（F-D13-03），但精确归因需实测拆分。
9. **浏览器端 `sanitizeSafe` 的 `<style>` 依赖**：项目其它依赖（Mermaid 独立配置）拒绝 style 是旁证但不改变 DOMPurify 实际行为，Lead 以可执行探针为准。
10. **coverUrl 永不持久化**：事实成立，但当前 UI 不渲染封面，无用户可见影响（V07 建议降为 observation，不计入 129 条）。

### E. 审查工件与可追溯性

- 分区审查报告：`.audit/2026-11-09-review/direct/D01.md` ～ `D13.md`（13 份，含逻辑地图与完整证据）
- 对抗复核报告：`.audit/2026-11-09-review/direct/V01.md` ～ `V13.md`（13 份，含修正/证伪依据）
- 机器可读清单：`.audit/2026-11-09-review/merged-findings.json`（129 条，含 evidence/trigger/impact/fix/fix_prompt）、`merged-summary.md`
- 门禁证据：`.audit/2026-11-09-review/GATE-RESULTS.md`、`npm-audit.json`
- Lead 独立观察与探针：`.audit/2026-11-09-review/lead-observations.md`、`.audit/tmp/check-*.mjs|ts`
- 说明：`.audit/` 被 git 忽略，属本地审计工件；本报告与配套两份文档是入库交付物。
