<div align="center">

# LumiRead

**轻量级现代化 Markdown & EPUB 双引擎离线桌面阅读器**

![Version](https://img.shields.io/badge/version-1.2.0-E11D48)
![Codename](https://img.shields.io/badge/codename-Lumen%20Mentis-18181B)
![Electron](https://img.shields.io/badge/Electron-43-47848F)
![React](https://img.shields.io/badge/React-19-61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6)
![Vite](https://img.shields.io/badge/Vite-6-646CFF)
[![CI](https://github.com/TokiTsuna/LumiRead/actions/workflows/ci.yml/badge.svg)](https://github.com/TokiTsuna/LumiRead/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-52525B)

> Material 3 Expressive 色调分层美学 · 100% 离线本地隐私 · 面向深度阅读与技术文档打造

</div>

---

## ✨ v1.2.0 核心特性

### 双引擎离线阅读

- **Markdown & TXT（`MarkdownViewer`）**：基于 `marked` + `highlight.js` + `KaTeX` + `Mermaid 11`（支持全屏矢量缩放/平移），完整支持 YAML Frontmatter、Obsidian Callout、WikiLink `[[doc#heading|alias]]`、参考式脚注、交互式任务清单与章节折叠；TXT 模式内置智能断行合并（`txtHeuristicUnwrap`）与中文直角引号转换（`cjkCornerQuotes`）。
- **EPUB 2 / 3（`EpubViewer`）**：基于 `JSZip` + XML DOM 自研解析管线，兼容 EPUB 2 NCX 与 EPUB 3 NAV、章节作用域样式（`scopedCss`）、连续滚动与双栏分页模式及跨章节内链跳转。
- **稳定正文与原地叠层**：双 Viewer 仅挂载经过 DOMPurify 净化的稳定 `baseHtml`，划词高亮与全文检索通过 `TextDecorationLayer` 对已挂载文本节点原地修饰，彻底避免标注/检索触发整篇 HTML 重建；跳转与定位以布局提交 + 单帧 `rAF` 及 `document.fonts.ready` 为屏障。

### 大文件友好与惰性 EPUB 会话（ADR-0003）

- **本地来源凭证引用**：Electron 下超过 **10 MiB** 的可信本地文件仅在 IndexedDB v3 中保存元数据、SHA-256 `fileFingerprint`、`sourcePath` 与主进程签名的 HMAC `sourceToken`，不重复克隆大载荷；≤ 10 MiB 文件、Web 导入及历史无凭证记录继续保留离线副本。
- **按需章节与资源生命周期**：`EpubResourceSession` 仅在打开时建立章节索引，正文与图片按需读取，最多常驻当前章与 1 个待切换章，新章提交后自动回收旧 Blob URL，换书立即释放 ZIP 引用。
- **流式解压预算防护**：按真实解压流字节计数（单条目 **64 MiB** / 累计唯一条目 **1 GiB**），防御压缩炸弹且不信任伪造声明体积。

### 深度阅读体验

- **5 套精调阅读主题**：纸白（Paper）/ 羊皮纸（Sepia）/ 暗夜（Dark）/ 森林（Forest）/ 琥珀（Amber），基于 M3E 语义表面色阶提供 ≥ 4.5:1 WCAG AA 对比度，暗色主题与代码块高亮样式（`github` / `github-dark`）自动联动。
- **专业排版控制**：4 套字体栈、字号、行距、字距、段距、版宽、对齐方式、5 套一键排版预设，以及滚动 / 双栏分页切换。
- **智能目录与防剧透**：自动构建多级 TOC，支持关键词筛选、节点折叠、ScrollSpy 实时追踪与「防剧透模式」（模糊当前进度后的未读章节标题）。
- **批注、书签与检索**：5 色荧光笔划词高亮与批注、按颜色筛选、一键导出 Markdown 读书笔记、书签管理与跨章节全文搜索。
- **Web Speech TTS**：智能分句、播放/暂停/上下句、从当前屏幕位置起读、语速/音调调节与中英文系统语音选择。
- **开箱即用**：内置 Markdown 功能演示文档与《孙子兵法精读》EPUB 示例。

---

## 🖼️ 界面布局

```text
┌──────────────────────────────────────────────────────────────────────┐
│  [侧栏]  LUMI//READ  打开  [FORMAT] 书名         书签  TTS  主题  设置 │
├──────────────┬───────────────────────────────────────────────────────┤
│ 大纲 │ 书架  │  阅读正文区域（连续滚动 / 双栏分页）                   │
│ 搜索 │ 笔记  │  · 标题折叠 / 任务清单 / Callout / 脚注 / WikiLink     │
│ 书签         │  · 代码高亮 / KaTeX 公式 / Mermaid 交互图表            │
│              │  · 划词浮动菜单（5色高亮 · 批注 · 复制 · 朗读）        │
├──────────────┴───────────────────────────────────────────────────────┤
│  阅读进度条（章节刻度）  XX%     章节 · 字数 · 剩余时长        回到顶部 │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 🚀 快速开始

### 下载安装

前往 [GitHub Releases](https://github.com/TokiTsuna/LumiRead/releases) 获取 **v1.2.0** 正式版（附 `SHA256SUMS.txt` 校验和）：

- `LumiRead-Setup-1.2.0.exe` — Windows NSIS 安装版
- `LumiRead-Portable-1.2.0.exe` — Windows 便携版

### 本地开发

```bash
# 安装依赖
npm install

# 启动 Electron 开发模式或 Web 开发服务器
npm run electron:dev
npm run dev:web

# 质量门禁（与 CI 一致）
npm run lint
npm run type-check
npm test

# 生产构建与首屏 JS、CSS 和 Electron 主进程体积预算检查
npm run build
npm run check:first-screen

# Prettier 格式化检查 / 修复
npm run format:check
npm run format
```

### 打包桌面端

```bash
# 构建当前平台安装包（生成图标、校验类型、编译并打包）
npm run electron:build

# 显式构建 Windows NSIS 安装版 / 便携版
npm run electron:build:nsis
npm run electron:build:portable
```

打包产物输出至 `release/`，Windows 产物校验由 `scripts/windows-artifacts.mjs` 自动执行。

---

## 🏛️ 架构设计与 ADR

LumiRead 遵循 **「渲染按格式分离，能力按纯函数共享」** 与 **「Electron 最小权限安全桥」** 原则（领域词汇与架构约定入口见 [`CONTEXT.md`](CONTEXT.md)）：

```mermaid
flowchart LR
  subgraph Electron["Electron 主进程 & Preload 沙箱"]
    Main["electron/main.ts + policy.ts + sourceFiles.ts"]
    IPC["shared/ipcContract.ts (electronAPI)"]
    Main <--> IPC
  end

  subgraph State["分域 Context（AppProviders）"]
    Ctx["UI → Reader → Progress → Annotations → TTS"]
  end

  subgraph Viewers["双格式独立 Viewer（ADR-0002）"]
    MD["MarkdownViewer (Markdown / TXT)"]
    EPUB["EpubViewer (EPUB 2/3)"]
  end

  subgraph Shared["共享纯函数管线 & 持久化"]
    Pipe["services/ & utils/ (净化 · TextDecorationLayer · 搜索 · TTS · 编码)"]
    IDB["IndexedDB v3 + 分区 SerializedWriteQueue"]
  end

  IPC <--> Ctx
  Ctx --> MD
  Ctx --> EPUB
  MD --> Pipe
  EPUB --> Pipe
  Pipe <--> IDB
```

- **分域状态**：`UIProvider`、`ReaderProvider`、`ProgressProvider`、`AnnotationsProvider`、`TTSProvider` 由 `AppProviders` 组合，读写隔离并借助 epoch 级 `createBookGuard` 防范切书/并发竞态。
- **架构决策记录（ADR）**：
  - [ADR-0001：统一文档引擎与通用阅读器视图（已废弃，仅留档）](docs/adr/0001-unified-document-engine-and-reader-view.md)
  - [ADR-0002：分域阅读器架构 — 保留双 Viewer 并共享纯函数管线（已接受）](docs/adr/0002-domain-segmented-reader-architecture.md)
  - [ADR-0003：本地来源优先存储与按需 EPUB 会话（已接受）](docs/adr/0003-local-sources-and-lazy-epub-sessions.md)

---

## 🔐 安全与持久化设计

- **严格 Electron 隔离**：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`；最小权限策略拒绝非必要浏览器权限，外部链接仅允许 `http:` / `https:` / `mailto:` / `tel:` 并由主进程校验后打开。
- **可信文件路径与凭证**：跨平台 Win32 / POSIX 路径策略（`electron/policy.ts`）拒绝穿越、设备名与 UNC 共享路径；文件读取采用单文件描述符（single-FD）校验避免 TOCTOU（上限 500 MB EPUB / 50 MB 文本）；HMAC 签名密钥经 Electron `safeStorage` 加密存储并具备损坏自愈备份（`electron/sourceFiles.ts`）。
- **跨桥拖拽与启动握手**：`preload.ts` 通过 `createTrustedDropGuard` 在捕获阶段校验真实 OS 拖拽文件（拖拽大文件仅限会话读取，不静默签发持久凭证）；`app:rendererReady` 握手确保单实例二次启动与 OS 文件关联打开不丢失文件。
- **内容净化**：Markdown / EPUB HTML 与内联/章节 CSS 统一经 `sanitizeFactory` / `sanitizeConfig`（DOMPurify 白名单 + CSS 声明与选择器作用域过滤）净化，离线屏蔽远程资源加载。
- **串行持久写队列**：IndexedDB 写入分区走 `libraryWriteQueue`（书籍/进度/高亮/书签/级联删除）与 `settingsWriteQueue`（阅读设置），支持 `AbortSignal` 超时中止、页面退出前 `localStorage` 暂存恢复及 `createBookGuard` 会话 epoch 校验。

---

## ⌨️ 快捷键

全局快捷键（与 [`src/hooks/useHotkeys.ts`](src/hooks/useHotkeys.ts) 保持严格一致；弹窗打开或输入框聚焦时自动让位）：

| 按键                  | 连续滚动模式                   | 双栏分页模式                   |
| :-------------------- | :----------------------------- | :----------------------------- |
| `M`                   | 展开 / 收起侧边栏              | 展开 / 收起侧边栏              |
| `T`                   | 循环切换 5 套阅读主题          | 循环切换 5 套阅读主题          |
| `Ctrl / ⌘ + F`        | 打开侧栏并聚焦全文搜索         | 打开侧栏并聚焦全文搜索         |
| `J` / `↓` / `→`       | 向下平滑滚动（120 px）         | 翻至下一页                     |
| `K` / `↑` / `←`       | 向上平滑滚动（120 px）         | 翻至上一页                     |
| `PageDown` / `PageUp` | 向下 / 向上滚动一屏            | 下一页 / 上一页                |
| `F11`                 | 切换沉浸式全屏                 | 切换沉浸式全屏                 |
| `Space`               | 朗读进行中时暂停 / 继续 TTS    | 朗读进行中时暂停 / 继续 TTS    |
| `Esc`                 | 关闭弹窗 / 退出全屏 / 取消选区 | 关闭弹窗 / 退出全屏 / 取消选区 |
| 划词选中正文          | 唤出高亮、批注、复制、朗读菜单 | 唤出高亮、批注、复制、朗读菜单 |

> **Mermaid 矢量图全屏查看器内**：`+` / `=` 放大、`-` 缩小、`0` 重置视图、滚轮缩放、左键拖拽平移、`Esc` 关闭。

---

## 🧱 项目结构

```text
LumiRead/
├── CONTEXT.md                         # 单一领域上下文与术语词汇表（探索代码必读）
├── electron/
│   ├── main.ts                        # Electron 主进程：窗口、单实例、IPC 接线
│   ├── preload.ts                     # 安全预加载桥（exposed electronAPI + 拖拽守卫）
│   ├── policy.ts                      # 跨平台路径/扩展名/大小上限/外链/权限策略
│   ├── sourceFiles.ts                 # HMAC sourceToken 签发校验与 safeStorage 密钥管理
│   ├── filePayload.ts                 # single-FD 本地文件读取与 SHA-256 指纹计算
│   ├── fileArguments.ts               # 启动参数与 second-instance 文件路径解析
│   └── openFileDispatcher.ts          # rendererReady 文件事件队列与可信拖拽守卫
├── shared/
│   ├── ipcContract.ts                 # 主进程 / preload / 渲染进程共享强类型 IPC 契约
│   └── textEncoding.ts                # 跨进程文本编码检测（jschardet）与解码管线
├── src/
│   ├── App.tsx                        # 按 currentBook.format 分派双 Viewer 与全局错误边界
│   ├── main.tsx                       # 渲染入口、本地字体与代码高亮主题注册
│   ├── assets/                        # 内置 Markdown / EPUB 示例文档
│   ├── components/                    # UI 壳层与 markdown/、epub/、sidebar/、settings/ 子组件
│   ├── contexts/                      # 5 层分域 Context 与 AppProviders
│   ├── hooks/                         # 滚动、分页、划词、导航、Mermaid、TTS、快捷键等 hooks
│   ├── schemas/                       # Zod 设置与持久化数据模型
│   ├── services/                      # Markdown / TXT / EPUB 解析、惰性会话、搜索、存储、TTS、Mermaid
│   ├── types/                         # 领域类型与 electronAPI 声明
│   └── utils/                         # 净化、TextDecorationLayer、写队列、指纹、导出、导航等纯函数
├── scripts/
│   ├── assert-first-screen-budget.mjs # 首屏 gzip JS 体积与懒加载 chunk 防泄漏门禁
│   ├── generate-icons.mjs             # 应用多尺寸图标生成
│   └── windows-artifacts.mjs          # Windows 安装产物后置校验钩子
├── tests/
│   ├── index.test.ts                  # 统一测试入口与磁盘/注册表双向一致性守卫
│   ├── components/                    # Viewer、弹窗、无障碍与集成测试
│   ├── contexts/                      # 分域 Context、队列失败与 StrictMode 测试
│   ├── electron/                      # filePayload、sourceFiles、Windows 产物测试
│   ├── helpers/                       # JSDOM、rAF 与 hook 渲染测试夹具
│   ├── hooks/                         # 自定义 hooks 单测与集成测试
│   ├── services/                      # 解析器、EPUB 会话、搜索、存储、TTS、安全策略测试
│   ├── shared/                        # 共享编码检测与解码测试
│   └── utils/                         # 净化、高亮叠层、写队列、会话守卫与 schema 测试
├── docs/
│   ├── adr/                           # ADR-0001 / 0002 / 0003
│   ├── agents/                        # 工程技能与协作规范（TDD / Code Review / 排障）
│   ├── superpowers/                   # 设计规格与架构演进执行归档
│   ├── missing-features.md            # 全景缺失功能核验与演进规划
│   ├── audit-findings.md              # 历史审计与修复台账
│   ├── code-logic-2026-11-10.md       # 模块职责与数据流逻辑总览
│   └── performance-2026-11-10.md      # 性能基线与优化分析
├── .github/workflows/ci.yml           # CI 质量门禁、跨平台打包冒烟与 Tag 自动发布
├── .husky/                            # pre-commit (lint-staged) / pre-push (type-check)
├── tsconfig*.json                     # 4 份独立严格 TS 配置（src / node / electron / test）
├── package.json
└── vite.config.ts
```

---

## 🛠️ 技术栈

| 领域     | 技术                                                                          |
| :------- | :---------------------------------------------------------------------------- |
| 桌面框架 | Electron 43（`contextIsolation` + `sandbox`）                                 |
| 前端界面 | React 19 + TypeScript 5.7（`strict: true`）+ Tailwind CSS 3.4                 |
| 构建打包 | Vite 6 + vite-plugin-electron + electron-builder                              |
| Markdown | `marked` + `highlight.js` + `yaml` + `KaTeX` + `Mermaid 11`                   |
| EPUB/TXT | `JSZip` + DOMPurify + XML DOM Parser + `jschardet`                            |
| 持久化   | IndexedDB（`idb`）+ `Zod` 运行时校验 + 分区 `SerializedWriteQueue`            |
| 语音朗读 | Web Speech API                                                                |
| 质量测试 | Node Test Runner + `vite-node` + JSDOM + `fake-indexeddb` + ESLint + Prettier |

---

## 🧪 质量门禁与自动发布

### 本地钩子与测试规范

- **Pre-commit（`.husky/pre-commit`）**：通过 `lint-staged` 对暂存的 `.ts/.tsx` 自动执行 `eslint --fix` + `prettier --write`，对 `.json/.css/.md/.html/.yml/.yaml` 执行 `prettier --write`。
- **Pre-push（`.husky/pre-push`）**：运行 `npm run type-check`，覆盖 renderer、构建配置、Electron 主进程、preload 与测试。
- **测试注册守卫**：所有测试按源码目录镜像存放于 `tests/`，新增测试必须登记至 [`tests/index.test.ts`](tests/index.test.ts)，注册守卫会双向校验磁盘文件与登记列表，防止测试被静默跳过。

### CI 与自动 Release 流水线（`.github/workflows/ci.yml`）

每次 push 到 `dev` / `main` / `v*` tag 或提交 PR 时自动执行：

1. **`quality`**：图标资产校验 → lint → 格式检查 → 类型检查 → 测试 → 构建 → 首屏与 Electron 主进程预算 → preload CJS 断言。
2. **`windows-test`** 在 `windows-latest` 运行单元与回归测试。
3. **`package-smoke` / `windows-dir`** 验证 Linux 与 Windows 的解包目录，并检查 `app.asar` 中的依赖文件。
4. **`windows-installer`** 在 `main` / `dev` / `v*` tag 上执行 NSIS 与 Portable 打包并上传产物。
5. **`github-release`** 在 `v*` tag 的 `quality` 与 `windows-installer` 通过后核对版本号、生成 `SHA256SUMS.txt` 并发布 GitHub Release。带 `-beta` / `-rc` 等后缀的标签标为 Prerelease。

**`dependency-audit`** 每周单独运行 `npm audit --audit-level=high`，审计结果不阻断 PR。

---

## 🗺️ 演进路线

已完成里程碑：双引擎稳定正文与原地 `TextDecorationLayer`、确定性导航屏障、ADR-0003 惰性 `EpubResourceSession` 与本地大文件凭证、Electron 安全策略与分区 `SerializedWriteQueue` 加固。

下一阶段重点方向（详见 [`docs/missing-features.md`](docs/missing-features.md) 与 [`docs/performance-2026-11-10.md`](docs/performance-2026-11-10.md)）：

- **阅读交互与批注闭环**：正文高亮点击浮层与原地编辑/换色、专注/禅模式、前进/后退阅读历史栈、通用图片灯箱、脚注浮层预览与书架搜索/筛选/排序。
- **大文档性能**：评估响应式状态切片、Web Worker 后台解析与检索、长文档分块 `content-visibility` 和侧栏列表虚拟化。
- **本地工作流与生态扩展**：Electron 本地 Markdown 相对图片与 `.md` 相对跳转协议（`lumiread-asset://`）、EPUB3 原生 MathML Core、全库便携备份/恢复、多模板知识导出及 Playwright 端到端与无障碍回归门禁。

---

## 🤝 参与贡献

欢迎提交 Issue、PR 或架构/审计建议。参与前建议阅读：

- [`CONTEXT.md`](CONTEXT.md) — 领域术语与架构约束
- [`docs/agents/domain.md`](docs/agents/domain.md) — 领域文档与 ADR 协作规则
- [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md) — Issue 追踪约定
- [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md) — 分类标签规范

---

<div align="center">

**LumiRead 1.2.0 “Lumen Mentis”**

Made with ❤️ for deep readers.

</div>
