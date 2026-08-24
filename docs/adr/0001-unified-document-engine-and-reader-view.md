# 0001. 统一文档引擎与通用阅读器视图 (Unified Document Engine and Reader View)

> **状态：已废弃 (Deprecated / Superseded)**
>
> 本 ADR 提出的统一 `ReaderDocument` + `ReaderViewer` 方案未在当前代码中落地。
> 实际架构为“分域 Context + 双 Viewer + 共享纯函数管线”，详见
> [0002. 分域阅读器架构：保留双 Viewer 并共享纯函数管线](0002-domain-segmented-reader-architecture.md)。
> 以下原始内容仅作历史记录保留。

## Context

原本代码库中 Markdown 与 EPUB 的解析管道分别位于 `markdownParser.ts` 和 `epubParser.ts`，调用端 `App.tsx` 存在 15+ 处 `format === 'markdown'` 条件分支，且 `MarkdownViewer.tsx` 与 `EpubViewer.tsx` 重复实现了大量的滚动监听、划词选择与高亮注入逻辑。

## Decision

1. **统一文档模型 (`ReaderDocument`)**：将所有支持的文档格式（Markdown、EPUB）在解析后归一化为标准的不可变 `ReaderDocument` 数据结构（包含统一的 `chapters: DocumentChapter[]`、`toc: TocItem[]`、`plainText`）。Markdown 被视为单章节（1 Chapter）的特殊文档。
2. **纯函数文本增强 (`TextEnricher`)**：将高亮、批注和搜索匹配注入逻辑抽离为统一的纯函数模块，集中处理代码块、KaTeX 数学公式与 Mermaid 图表的保护。
3. **收敛为单一阅读器视图 (`ReaderViewer`)**：完全合并 `MarkdownViewer` 与 `EpubViewer` 为通用 `<ReaderViewer />`，共用一套滚动监听、选区交互与图表渲染。
4. **会话聚合 (`ReadingSession`)**：封装阅读状态与 IndexedDB 存储的双向同步及进度防抖。

## Consequences

- 消除 `App.tsx` 中的大量格式判断与重复状态。
- 未来扩展新文档格式（如 TXT、PDF、HTML）仅需在文档引擎中增加对应适配器，UI 视图与交互层零改动。
- 文本标记与格式解析具备 100% 独立单测能力。
