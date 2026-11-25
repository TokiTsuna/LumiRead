# 0002. 分域阅读器架构：保留双 Viewer 并共享纯函数管线 (Domain-Segmented Reader Architecture)

> **状态：已接受 (Accepted)**
> **取代：ADR-0001**（已废弃，保留历史记录）

## Context

ADR-0001 曾提出将 Markdown 与 EPUB 统一为 `ReaderDocument` + `ReaderViewer`，希望消除 `App.tsx` 中按 `format` 的条件分支并复用同一套滚动、划词、高亮逻辑。

但该方案未在代码中落地。当前 LumiRead 的实际架构是：

- **分域 Context**：`UIProvider`、`ReaderProvider`、`ProgressProvider`、`AnnotationsProvider`、`TTSProvider` 由 `AppProviders` 组合。
- **双 Viewer**：`MarkdownViewer` 与 `EpubViewer` 分别承载格式特有的渲染与交互。
- **共享纯函数管线**：搜索、高亮注入、安全净化、进度计算、滚动协调、存储、指纹等逻辑被抽到 `services` / `utils`，两个 Viewer 共同复用。

强行合并成单一 `ReaderViewer` 的收益不足以覆盖其成本：Markdown 本质上是“单文档 + 富 HTML 特性（Frontmatter、Callout、脚注、任务列表、Mermaid、折叠）”，而 EPUB 是“多章节 + 资源 Blob 生命周期 + 分页/跨章节导航”。两者的渲染与状态模型差异较大，统一抽象会引入大量条件分支和间接层，反而降低可读性。

## Decision

1. **废弃 ADR-0001 的统一 `ReaderViewer` 方案**，不再把它作为当前或近期目标。
2. **保留 `MarkdownViewer` 与 `EpubViewer` 两个独立 Viewer**，由 `App.tsx` 根据 `currentBook.format` 选择渲染。
3. **统一发生在共享能力层，而不是 UI 层**：
   - 高亮/搜索注入：`injectHighlightsSafely` / `injectEpubHighlightsSafely` / `buildMatchCorpus`
   - 安全净化：`sanitizeFactory` / `sanitizeConfig` / `sanitizeEpubHtml`
   - 导航与进度：`computeProgress` / `scrollToReaderTarget` / `scrollToReaderContainer` / `readerScroll`
   - 存储与身份：`StorageService` / `fileFingerprint`
   - 领域状态：`ReaderContext`、`AnnotationsContext`、`TTSContext` 等
4. **继续演进分域 Context**，让 Viewer 只关注“当前格式的渲染与交互”，跨格式业务状态由 Context/Hooks 承担。
5. **若未来要支持新格式（TXT/PDF/HTML）**，先新增该格式的解析器与 Viewer；只有出现第三个格式且共享逻辑重复到明显程度时，才重新评估是否引入轻量 `ReaderDocument` 抽象。该评估必须基于真实代码证据，而不是预先设计。

## Consequences

### 正面

- 每个 Viewer 可以自由使用格式特有能力：Markdown 的 Mermaid/折叠/脚注，EPUB 的 Blob 资源、分页、章节切换。
- 避免为“统一”而引入大量 `if format` 分支或类型体操。
- 共享纯函数已经覆盖跨格式复用点，测试可以针对纯函数独立进行。
- 当前架构与代码实际一致，降低文档误导。

### 负面 / 代价

- `MarkdownViewer` 与 `EpubViewer` 仍有部分重复交互代码（滚动监听、划词选择、进度上报）。
- 新格式接入时不能“免费”复用 UI，需要写新 Viewer。
- 需要自律地持续把可复用逻辑下沉到 `services` / `utils`，避免 Viewer 之间复制粘贴。

## 实现演进（2026-11-15）

正文与高亮/搜索叠层已解耦：两个 Viewer 仅挂载净化后的稳定 `baseHtml`，
共享能力改由 `buildTextNodeIndex` / `createTextDecorationLayer` 对已挂载 Text 节点局部处理。
`buildMatchCorpus` 和 Aho-Corasick 匹配语义保留；旧字符串注入接口保留兼容，Viewer 不再调用。
这一演进保持双 Viewer 与现有 Context、安全净化及 Electron 沙箱边界。
设计及测试证据见 [稳定正文与文本叠层](../superpowers/plans/2026-11-15-stable-reader-body.md)。

导航现以目标章节就绪状态和 Viewer 的 layout commit 为屏障，提交后只执行一帧查询。
`useReaderNavigation` 使用请求令牌取消旧跳转；`readerScroll` 根据目标偏移、`scrollend`
及用户输入管理滚动抑制，字体恢复使用真实 `document.fonts.ready`。
正文 DOM 查询不再使用计时器或 `pollUntil`，保持两个 Viewer 独立。
设计及测试证据见 [确定性阅读导航](../superpowers/plans/2026-11-15-reader-navigation-timing.md)。

## 后续建议

- 将两个 Viewer 中重复的滚动/划词/进度逻辑进一步抽取为共享 hooks 或高阶组件，但保持 Viewer 本身独立。
- 若 ADR-0001 的目标（消除 `format` 分支）仍被重视，应单独提出新 ADR 并给出具体收益与迁移计划，而不是恢复旧方案。

## 实现演进（响应式 Store 切片）

五个 Provider 通过稳定的 Store Context 提供状态与动作。组件用 `useSyncExternalStore` 订阅实际使用的字段，单独执行动作的消费者读取稳定动作引用。兼容 Context 继续为现有调用方提供快照，选择器也支持只挂载旧 Context 的嵌入场景。

阅读会话按 `ActiveDocument` 一次提交书籍与解析结果。EPUB 切章记录 `user` 或 `tts` 来源，并跟踪 `loading`、`ready` 和 `error` 状态。过期章节结果按请求目标丢弃。已保存进度按书籍 ID 写入 Progress Store，书架从该 Store 读取进度，打开时的书籍与恢复位置保持稳定。

设置和书架的初始读取仍由 Provider effect 启动。响应式订阅负责应用主题、重排 TXT 和同步 TTS 参数。划词菜单独立订阅选区，Viewer 通过命令式订阅更新逐句高亮。语音列表在设置的语音页订阅期间监听系统变更，试听与正文朗读共享 TTS Controller。快捷键、Electron 文件打开事件和朗读条各自拥有独立的挂载边界。

持久化类型由 Zod Schema 推导，`bookMeta` 解析会移除正文载荷和临时封面。现有 IndexedDB v3 格式、两个 Viewer 和五域 `AppProviders` 组合继续适用。

回归证据见 [真实 App 渲染隔离](../../tests/components/RenderIsolation.test.ts)、[BookSessionState](../../tests/controllers/bookSessionController.test.ts)、[TTS 切章来源](../../tests/controllers/ttsController.test.ts)及 [StrictMode 双加载](../../tests/contexts/StrictMode.test.ts)。
