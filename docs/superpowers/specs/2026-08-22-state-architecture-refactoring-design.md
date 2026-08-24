# LumiRead 状态管理解耦与模块化 Context 架构设计规范

- **状态**：已批准 (Approved)
- **日期**：2026-08-22
- **目标**：将 `src/App.tsx` 庞大的单体组件解耦拆分为领域分层的 React 19 Context + 模块化 Custom Hooks 架构，提升代码可读性、可维护性与测试便利性。

---

## 1. 背景与重构动因

LumiRead 当前将几乎所有的业务状态、异步文件加载、EPUB / Markdown 解析、高亮笔记 CRUD、TTS 语音朗读控制、主题排版配置以及 Electron IPC 通信均集中在 `src/App.tsx`（860+ 行）中。

### 存在的主要问题：

1. **上帝组件 (God Component)**：`App.tsx` 承担过多职责，状态过于集中。
2. **严重的 Props 穿透 (Prop Drilling)**：`Header`、`Sidebar`、`BottomBar` 等子组件通过 Props 层层传递多达 20+ 个回调函数。
3. **渲染隔离较弱**：高频变动的状态（如 TTS 逐句朗读进度）容易引起大面积组件级重渲染。
4. **测试与扩展困难**：无法单独实例化或测试特定业务域逻辑。

---

## 2. 总体架构设计

我们将应用状态按业务领域划分为 4 个强内聚的 Context，并搭配专门的 Custom Hooks 与系统级监听 Hooks：

```mermaid
graph TD
    App[App.tsx 极简布局容器] --> AppProviders[AppProviders 统一上下文组合器]
    AppProviders --> UIProvider[UIProvider: 主题、排版偏好、弹窗与侧边栏状态]
    UIProvider --> ReaderProvider[ReaderProvider: 书架、文件加载、MD/EPUB解析、TOC与进度]
    ReaderProvider --> AnnotationsProvider[AnnotationsProvider: 高亮划词、笔记批注、书签、检索定位]
    AnnotationsProvider --> TTSProvider[TTSProvider: Web Speech 朗读控制、逐句高亮、音色设置]

    subgraph Custom Hooks 门面
        useUI[useUI]
        useReader[useReader]
        useAnnotations[useAnnotations]
        useTTS[useTTS]
        useHotkeys[useHotkeys]
        useElectronBridge[useElectronBridge]
    end

    UIProvider -.-> useUI
    ReaderProvider -.-> useReader
    AnnotationsProvider -.-> useAnnotations
    TTSProvider -.-> useTTS

    useUI --> Components[Header / Sidebar / BottomBar / Viewers / Modals]
    useReader --> Components
    useAnnotations --> Components
    useTTS --> Components
```

---

## 3. 目录与模块划分

```text
src/
├── contexts/
│   ├── UIContext.tsx           # 主题、排版设置、弹窗/全屏/侧边栏显隐、选区菜单
│   ├── ReaderContext.tsx       # 当前书籍加载、Markdown/EPUB解析、TOC、章节与进度管理
│   ├── AnnotationsContext.tsx  # 5 色高亮划词、批注、书签 CRUD、搜索定位与笔记导出
│   ├── TTSContext.tsx          # Web Speech 播放控制、进度追踪、朗读分句
│   └── AppProviders.tsx        # 组合 4 个 Context 的集中 Provider 包装器
├── hooks/
│   ├── useUI.ts                # 导出与使用 UIContext
│   ├── useReader.ts            # 导出与使用 ReaderContext
│   ├── useAnnotations.ts       # 导出与使用 AnnotationsContext
│   ├── useTTS.ts               # 导出与使用 TTSContext
│   ├── useHotkeys.ts           # 键盘快捷键监听处理（M/T/F11/Esc/空格/方向键）
│   └── useElectronBridge.ts    # 监听 Electron 主进程事件（拖拽打开、二次打开、窗口状态）
├── components/                 # 现有组件逐步接入 Context Hook，移除冗余 Props
├── services/                   # 保持无状态服务（Storage, Parsers, TTS Engine, Search）
└── App.tsx                     # 极简顶层布局骨架（< 80 行）
```

---

## 4. 详细接口规范

### 4.1 `UIContext` & `useUI`

- **状态 (State)**：
  - `settings: ReaderSettings`：字号、行距、字族、最大阅读宽度、主题模式、对齐方式、TTS 配置
  - `sidebarTab: SidebarTab` (`'toc' | 'bookmarks' | 'highlights' | 'search' | 'books'`)
  - `isSidebarOpen: boolean`
  - `isSettingsOpen: boolean`
  - `isHelpOpen: boolean`
  - `isFullscreen: boolean`
  - `textSelection: TextSelectionData | null`
- **方法 (Methods)**：
  - `updateSettings(partial: Partial<ReaderSettings>): Promise<void>`
  - `resetSettings(): Promise<void>`
  - `cycleTheme(): void`
  - `setSidebarOpen(open: boolean | ((prev: boolean) => boolean)): void`
  - `setSidebarTab(tab: SidebarTab): void`
  - `setSettingsOpen(open: boolean): void`
  - `setHelpOpen(open: boolean): void`
  - `toggleFullscreen(): void`
  - `setTextSelection(selection: TextSelectionData | null): void`

### 4.2 `ReaderContext` & `useReader`

- **状态 (State)**：
  - `books: BookMetadata[]`
  - `currentBook: BookMetadata | null`
  - `mdParseResult: MarkdownParseResult | null`
  - `epubParseResult: EpubParseResult | null`
  - `currentChapterIndex: number`
  - `toc: TocItem[]`
  - `activeTocId: string | null`
  - `readingProgress: number`
  - `isLoading: boolean`
- **方法 (Methods)**：
  - `loadBook(book: BookMetadata): Promise<void>`
  - `deleteBook(id: string): Promise<void>`
  - `openFile(file: File): Promise<void>`
  - `openFilePayload(payload: { name: string; path: string; content?: string; dataBase64?: string; isBinary: boolean }): Promise<void>`
  - `loadSample(type: 'markdown' | 'epub'): Promise<void>`
  - `setCurrentChapter(index: number): void`
  - `setActiveTocId(id: string | null): void`
  - `setReadingProgress(progress: number): void`
  - `scrollToSection(id: string): void`

### 4.3 `AnnotationsContext` & `useAnnotations`

- **状态 (State)**：
  - `highlights: Highlight[]`
  - `bookmarks: Bookmark[]`
  - `searchQuery: string`
  - `searchResults: SearchMatch[]`
  - `currentSearchMatchIndex: number`
- **方法 (Methods)**：
  - `addHighlight(highlight: Omit<Highlight, 'id' | 'createdAt'>): Promise<Highlight>`
  - `updateHighlight(id: string, updates: Partial<Highlight>): Promise<void>`
  - `deleteHighlight(id: string): Promise<void>`
  - `addBookmark(bookmark: Omit<Bookmark, 'id' | 'createdAt'>): Promise<Bookmark>`
  - `deleteBookmark(id: string): Promise<void>`
  - `exportNotes(): void`
  - `setSearchQuery(query: string): void`
  - `nextSearchMatch(): void`
  - `prevSearchMatch(): void`

### 4.4 `TTSContext` & `useTTS`

- **状态 (State)**：
  - `ttsState: TtsState` (`isPlaying`, `isPaused`, `currentText`, `progress`, `currentSentence`)
  - `voices: SpeechSynthesisVoice[]`
- **方法 (Methods)**：
  - `playText(text: string, startFromBeginning?: boolean): void`
  - `pause(): void`
  - `resume(): void`
  - `stop(): void`
  - `nextSentence(): void`
  - `prevSentence(): void`
  - `setRate(rate: number): void`
  - `setPitch(pitch: number): void`
  - `setVoice(voiceName: string): void`

### 4.5 `useHotkeys` & `useElectronBridge`

- **`useHotkeys`**：捕获全局按键（`M` 打开/关闭大纲、`T` 换肤、`F11` 全屏、`Esc` 取消选区与弹窗），支持按键在 Input/Textarea 中自动禁用避免冲突。
- **`useElectronBridge`**：监听 `app:openFile` 与 `window:stateChange` IPC 事件，并在组件卸载时安全解绑。

---

## 5. 组件精简与改造策略

1. **`src/App.tsx`**：
   - 移除所有散落的 useState 与 useEffect。
   - 包装 `<AppProviders>`。
   - 内部渲染 `<ReaderLayout>`，保持清晰直观的 DOM 骨架。
2. **`Header.tsx`**、**`Sidebar.tsx`**、**`BottomBar.tsx`**、**`SettingsModal.tsx`**：
   - 将接收的大量 props 重构为直接调用 `useUI()`、`useReader()`、`useAnnotations()`、`useTTS()`。
   - 保留与展示相关的纯受控 UI props（如局部动画状态），消除跨层级业务回调。
3. **`MarkdownViewer.tsx`** & **`EpubViewer.tsx`**：
   - 统一由 `useReader` 提供解析产物，由 `useAnnotations` 提供高亮列表，由 `useUI` 提供排版与主题。

---

## 6. 内存防护与非功能需求

1. **Blob 自动回收**：切换 EPUB 或组件卸载时集中释放 `activeBlobUrls`，防止图片内存驻留。
2. **存储异步防护**：IndexedDB 读写失败（如隐私模式或存储配额溢出）时平稳降级，不阻断阅读。
3. **类型安全与零回归**：全量 TypeScript 强类型定义，百分之百保留 Markdown、EPUB、KaTeX、Mermaid、5 色高亮与快捷键功能。
