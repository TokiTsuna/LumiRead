# LumiRead Context

LumiRead 是一个 **轻量级现代化 Markdown & EPUB 双引擎桌面阅读器**，基于 Electron + React 19 + TypeScript + Vite + Tailwind CSS。它完全离线运行，数据保存在本地 IndexedDB，Electron 层开启 `contextIsolation` 与沙箱。

本文件是仓库的单一领域上下文（single context）入口。**开始探索或修改代码前先读本文件**，再按需阅读 `docs/adr/` 中的架构决策。

## 领域词汇（Glossary）

在 issue、PR、测试名和代码讨论中，优先使用下列术语，不要随意换用同义词。

| 术语                                 | 含义                                                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `BookFormat`                         | 文档格式：`markdown` / `epub` / `txt`                                                                            |
| `BookMetadata` / `BookData`          | 书籍元数据与运行时数据；`sourcePath` 用于 Electron 下的书架稳定身份                                              |
| `MarkdownViewer` / `EpubViewer`      | 两个独立的格式专属 Viewer，不合并为统一 ReaderViewer（见 ADR-0002）                                              |
| 分域 Context                         | `UIProvider`、`ReaderProvider`、`ProgressProvider`、`AnnotationsProvider`、`TTSProvider`，由 `AppProviders` 组合 |
| 共享纯函数管线                       | 跨格式复用的 `services` / `utils`：解析、搜索、高亮注入、净化、进度、存储、指纹、导出等                          |
| `Highlight` / `Annotation`           | 划词高亮与批注，按 `bookId` 归属                                                                                 |
| `Bookmark`                           | 书签，记录章节与位置（滚动百分比或 EPUB 章节 href）                                                              |
| `SearchMatch`                        | 搜索结果中的一条命中，包含章节、摘要、原始文本                                                                   |
| `ReaderSettings`                     | 阅读设置：主题、字体、字号、行距、版宽、阅读模式、Mermaid、TTS 参数                                              |
| `TTS`                                | Web Speech 语音朗读，支持分句、语速/音调、中英文语音选择                                                         |
| `sanitizeFactory` / `sanitizeConfig` | DOMPurify 白名单净化入口，Markdown / EPUB 内容统一经过净化                                                       |
| `fileFingerprint`                    | 文件内容指纹，用于书架去重                                                                                       |
| `electronAPI`                        | preload 暴露到 `window` 的 IPC 桥，负责打开文件、窗口控制、外部链接                                              |
| `SerializedWriteQueue`               | IndexedDB 串行写入队列，避免并发写库竞态                                                                         |

## 架构地图

```text
LumiRead/
├── electron/
│   ├── main.ts               # Electron 主进程：窗口、IPC、文件读取
│   ├── preload.ts            # 安全预加载桥，暴露 electronAPI
│   └── filePayload.ts        # 文件读取 payload（ArrayBuffer / 文本）
├── src/
│   ├── App.tsx               # 根据 currentBook.format 选择 Viewer
│   ├── components/           # UI 组件；Markdown / EPUB 各有子目录
│   ├── contexts/             # 分域领域状态（AppProviders 组合）
│   ├── hooks/                # 与 Context/Viewer 配套的自定义 hooks
│   ├── services/             # markdownParser、epubParser、search、storage、tts、mermaidService
│   ├── utils/                # 纯函数：净化、高亮注入、导出、编码、指纹、写队列等
│   ├── schemas/              # Zod 设置与持久化模型
│   └── types/                # 领域类型（reader.ts、electron.d.ts）
├── tests/                    # Node Test Runner + vite-node 单元/回归测试
└── docs/adr/                 # 架构决策记录
```

核心原则：

- **渲染按格式分离，能力按纯函数共享。** Viewer 负责格式特有交互；搜索、高亮注入、净化、进度、存储等下沉到 `services` / `utils`。
- **领域状态由 Context 分层管理。** `ReaderProvider` 管理当前书、解析结果与文件动作；`ProgressProvider` 管理阅读进度；`AnnotationsProvider` 管理高亮/批注/搜索；`TTSProvider` 管理朗读状态；`UIProvider` 管理界面状态。
- **Electron 只做安全桥。** 渲染进程不开启 `nodeIntegration`，主进程校验外部链接与文件扩展名后通过 IPC 返回 payload。

## 关键决策

- **ADR-0002 已接受**：保留 `MarkdownViewer` 与 `EpubViewer` 双 Viewer，统一发生在共享纯函数管线层。
- **ADR-0001 已废弃**：统一 `ReaderDocument` + `ReaderViewer` 方案未落地，仅作历史记录。
- 未来新增格式（TXT/PDF/HTML）时，先新增解析器与 Viewer；只有出现第三个格式且共享逻辑重复明显时，才重新评估轻量统一抽象。

## 工程化约定

- 代码质量：ESLint（覆盖 `src` / `tests` / `electron`）、Prettier（通过 Husky + lint-staged 对改动文件逐步落地）、TypeScript `type-check`（含 Electron）。
- CI 门禁：`npm run lint` → `npm run type-check` → `npm test` → `npm run build`，任一失败阻断流水线。
- 测试：Node Test Runner + `vite-node`，测试文件位于 `tests/`，与源码目录结构对应。
- 提交前：Husky pre-commit 自动运行 `lint-staged`；TS/TSX 执行 `eslint --fix` + `prettier --write`，其他常见文本文件执行 `prettier --write`。
