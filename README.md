<div align="center">

# 📖 LumiRead

**轻量级现代化 Markdown & EPUB 双引擎桌面阅读器**

![Version](https://img.shields.io/badge/version-1.1.0-blue)
![Codename](https://img.shields.io/badge/codename-Lumen%20Mentis-8A2BE2)
![Electron](https://img.shields.io/badge/Electron-43-47848F)
![React](https://img.shields.io/badge/React-19-61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6)
![Vite](https://img.shields.io/badge/Vite-6-646CFF)
[![CI](https://github.com/TokiTsuna/LumiRead/actions/workflows/ci.yml/badge.svg)](https://github.com/TokiTsuna/LumiRead/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-9cf)

> 为深度阅读与技术文档打造的纯前端离线阅读器，支持智能大纲、LaTeX、代码高亮、Mermaid、划词批注与 TTS。

</div>

---

## ✨ 特性总览

- 🚀 **双引擎原生驱动**
  - **Markdown / TXT**：Marked + Highlight.js + KaTeX + Mermaid，支持 Frontmatter、Obsidian Callout、WikiLink、脚注、任务清单。
  - **EPUB**：基于 JSZip 自研解析引擎，兼容 EPUB 2 NCX 与 EPUB 3 NAV，支持图片 Blob、滚动/分页双模式、跨章节导航。
- 📑 **智能多级大纲**
  - 自动构建层级 TOC，支持过滤、折叠/展开、ScrollSpy 滚动追踪。
- 🎨 **5 套精调阅读主题**
  - 纸白 / 羊皮纸 / 暗夜 / 森林 / 琥珀，支持暗色模式自动切换。
- 🔤 **专业排版控制**
  - 字体、字号、行距、字距、段落间距、版宽、对齐方式、EPUB 双栏分页。
- 🖍️ **划词高亮与批注**
  - 5 色荧光笔、批注笔记、颜色筛选、一键导出 Markdown 读书笔记。
- 🔊 **Web Speech TTS**
  - 智能分句、播放/暂停/上句/下句、语速/音调调节、中文/英文语音自动选择。
- 🔒 **100% 离线 & 本地隐私**
  - 所有数据保存在本地 IndexedDB，无服务器上传；Electron 开启沙箱与上下文隔离。
- 📦 **开箱即用示例**
  - 内置 Markdown 功能演示指南与《孙子兵法精读》EPUB。

---

## 🖼️ 界面预览

> 截图占位：可在 `docs/screenshots/` 添加实际界面截图后替换此区域。

```
┌────────────────────────────────────────────────────────────┐
│  LUMI//READ  打开   [格式] 标题            TTS  主题  设置   │
├──────────┬─────────────────────────────────────────────────┤
│  大纲     │  阅读正文区域                                    │
│  书架     │  · 标题 / 段落 / 代码 / 公式 / 图表              │
│  搜索     │  · 划词高亮 / 批注 / 朗读                        │
│  笔记     │                                                  │
│  书签     │                                                  │
├──────────┴─────────────────────────────────────────────────┤
│  进度条   字数 / 阅读时长                          回到顶部   │
└────────────────────────────────────────────────────────────┘
```

---

## 🚀 快速开始

### 直接使用

从 [GitHub Releases](https://github.com/TokiTsuna/LumiRead/releases) 下载最新正式版：

- `LumiRead-Setup-1.1.0.exe` — Windows 安装版
- `LumiRead-Portable-1.1.0.exe` — Windows 便携版

### 本地开发

```bash
# 安装依赖
npm install

# 启动 Vite 开发服务器
npm run dev

# 运行测试
npm test

# 代码质量检查（与 CI 相同的本地门禁）
npm run lint
npm run type-check

# 格式化检查 / 修复（全仓格式化建议作为独立迁移提交分批落地）
npm run format:check
npm run format

# 生产构建
npm run build
```

### 构建桌面应用

```bash
# 构建当前平台（Linux/macOS/Windows 原生环境）
npm run electron:build

# 显式构建 Windows 安装包 / 便携版（支持在 WSL/Linux 下交叉构建）
npx electron-builder --win
# 或
npm run electron:build:nsis
npm run electron:build:portable
```

构建产物输出到 `release/`。

---

## 🧱 项目结构

```text
LumiRead/
├── docs/
│   ├── adr/                       # 架构决策记录
│   ├── audit-findings.md          # 代码审计与修复记录
│   ├── code-logic-2026-11-10.md   # 模块职责与数据流逻辑总览
│   └── performance-2026-11-10.md  # 性能基准与优化路线
├── electron/
│   ├── main.ts                    # Electron 主进程（窗口、单实例、IPC 接线）
│   ├── preload.ts                 # 安全预加载桥（暴露 electronAPI）
│   ├── policy.ts                  # 主进程安全策略与校验（白名单、大小上限、导航策略）
│   ├── filePayload.ts             # 文件读取 payload（ArrayBuffer / 文本）
│   ├── fileArguments.ts           # 启动参数与 second-instance 文件路径解析
│   └── openFileDispatcher.ts      # preload 打开文件事件分发与队列
├── shared/
│   └── textEncoding.ts            # 主进程与渲染进程共用的文本编码检测与解码管线
├── src/
│   ├── assets/                    # 示例 Markdown / EPUB
│   ├── components/                # UI 组件（含 markdown/、epub/、sidebar/、settings/）
│   ├── contexts/                  # 分域 Context（UI / Reader / Progress / Annotations / TTS）
│   ├── hooks/                     # 自定义 hooks
│   ├── schemas/                   # Zod 设置与持久化校验模型
│   ├── services/                  # 解析、搜索、TTS、存储、Mermaid
│   ├── types/                     # TypeScript 类型
│   ├── utils/                     # 纯函数工具（高亮注入、净化、指纹、写队列…）
│   ├── App.tsx
│   └── main.tsx
├── tests/
│   ├── index.test.ts              # 测试入口与磁盘/注册表一致性守卫
│   ├── components/                # UI 组件、错误边界与无障碍测试
│   ├── contexts/                  # 分域 Context 与 StrictMode 测试
│   ├── electron/                  # Electron payload 测试
│   ├── helpers/                   # JSDOM 等测试辅助装置
│   ├── hooks/                     # 自定义 hooks 测试
│   ├── services/                  # 解析器、搜索、存储、TTS、Electron 策略测试
│   ├── shared/                    # 共享编码检测与解码测试
│   └── utils/                     # 纯函数工具与 Zod schema 测试
├── scripts/
│   ├── assert-first-screen-budget.mjs  # 首屏 JS 体积预算门禁脚本
│   └── generate-icons.mjs         # 应用图标生成脚本
├── .github/workflows/ci.yml       # CI 质量门禁与打包冒烟
├── .husky/
│   ├── pre-commit                 # 提交前自动运行 lint-staged
│   └── pre-push                   # 推送前自动运行 type-check
├── .prettierrc.json               # Prettier 配置
├── .prettierignore
├── tsconfig.json                  # 渲染进程 / shared 类型检查
├── tsconfig.node.json             # 构建脚本 / Vite 配置类型检查
├── tsconfig.electron.json         # Electron 主进程 / preload 类型检查
├── tsconfig.test.json             # 测试树类型检查
├── package.json
└── vite.config.ts
```

---

## 🏛️ 架构设计

LumiRead 采用 **分域 Context + 双 Viewer + 共享纯函数管线** 架构：

- 领域状态由 `ReaderProvider`、`UIProvider`、`AnnotationsProvider`、`TTSProvider`、`ProgressProvider` 分层管理。
- `MarkdownViewer` 与 `EpubViewer` 分别承载格式特有渲染与交互。
- 搜索、高亮注入、安全净化、进度计算、滚动重试等跨格式能力下沉到 `services` / `utils` 统一复用。

架构决策记录：

- [ADR-0001：统一文档引擎与通用阅读器视图（已废弃）](docs/adr/0001-unified-document-engine-and-reader-view.md)
- [ADR-0002：分域阅读器架构：保留双 Viewer 并共享纯函数管线](docs/adr/0002-domain-segmented-reader-architecture.md)

---

## ⌨️ 快捷键

| 按键           | 功能                           |
| :------------- | :----------------------------- |
| `M`            | 展开 / 收起侧边栏              |
| `T`            | 循环切换主题                   |
| `Ctrl / ⌘ + F` | 全文搜索                       |
| `J / ↓`        | 向下滚动                       |
| `K / ↑`        | 向上滚动                       |
| `F11`          | 沉浸式全屏                     |
| `Esc`          | 关闭弹窗 / 退出全屏 / 取消选区 |
| 空格           | TTS 播放 / 暂停                |
| 划词           | 唤出高亮、批注、复制、朗读菜单 |

---

## 🛠️ 技术栈

| 领域     | 技术                                     |
| -------- | ---------------------------------------- |
| 桌面框架 | Electron 43                              |
| UI       | React 19 + TypeScript + Tailwind CSS     |
| 构建     | Vite 6 + electron-builder                |
| Markdown | marked + marked-highlight + highlight.js |
| 数学公式 | KaTeX                                    |
| 图表     | Mermaid 11                               |
| EPUB     | JSZip + DOMPurify + XML DOM Parser       |
| 持久化   | IndexedDB（idb）                         |
| 语音     | Web Speech API                           |
| 测试     | Node Test Runner + vite-node             |

---

## 🔐 安全设计

- Markdown / EPUB 内容统一经过 **DOMPurify 白名单净化**。
- 严格限制 `javascript:`、`data:`、`blob:` 等危险协议。
- Electron 开启 `contextIsolation`、`sandbox`、`nodeIntegration: false`。
- 外部链接仅允许 `http/https/mailto/tel`，由主进程校验后打开。
- 文件指纹用于书架去重，Blob URL 有完整生命周期管理。

---

## 🧪 测试与质量

### 本地质量门禁

```bash
# Lint（ESLint，覆盖 src / tests / electron）
npm run lint
npm run lint:fix

# TypeScript 类型检查（src / shared / vite.config / electron / tests）
npm run type-check

# Prettier 格式化（当前代码库采用分阶段落地，建议通过 pre-commit 只格式化改动的文件）
npm run format:check
npm run format

# 单元与回归测试
npm test

# 生产构建与首屏 JS 体积预算检查
npm run build
npm run check:first-screen
```

### CI 质量门禁

`.github/workflows/ci.yml` 会在 push 到 `dev`/`main`/`v*` tag 以及 PR 时依次执行 `quality` 门禁：

1. 图标资产只读校验
2. `npm run lint`
3. `npm audit --audit-level=high`
4. `npm run type-check`
5. `npm test`
6. `npm run build`
7. `npm run check:first-screen` 与 `dist-electron/preload.cjs` CJS 产物断言

同时通过 `package-smoke` / `windows-dir` / `windows-installer` 校验解包目录、`app.asar` 内容与 Windows 安装包构建。任一步骤失败都会阻断流水线。

### 提交前检查

项目已配置 **Husky + lint-staged**。提交时会对暂存区中的 TypeScript/TSX 文件自动运行：

- `eslint --fix`
- `prettier --write`

对 JSON / CSS / Markdown / HTML / YAML 文件自动运行 `prettier --write`，从而在不强制全仓一次性格式化的前提下，逐步让新增/改动代码符合 Prettier 规范；推送前（`.husky/pre-push`）自动运行 `npm run type-check`。

### 现状

- 测试由 [`tests/index.test.ts`](tests/index.test.ts) 统一入口调度并执行注册守卫（双向核对磁盘测试文件与注册表，防止新增测试被静默跳过），各测试按源码结构拆分在 `tests/` 下的 `shared/`、`electron/`、`services/`、`utils/`、`contexts/`、`hooks/`、`components/` 等子目录中。
- 覆盖范围：Electron 安全策略与文件传输、跨进程文本编码检测、Markdown / EPUB / TXT 解析、全文搜索、高亮注入、DOMPurify 净化、Zod schema 校验、TTS 语音朗读与窗口定位、IndexedDB 持久化与串行写队列、分域 Context（含 StrictMode）、自定义 Hooks 及 UI 组件/无障碍回归等。
- 审计、逻辑总览与性能记录见 [`docs/audit-findings.md`](docs/audit-findings.md)、[`docs/code-logic-2026-11-10.md`](docs/code-logic-2026-11-10.md) 与 [`docs/performance-2026-11-10.md`](docs/performance-2026-11-10.md)。

---

## 🗺️ 后续方向

- 大文档异步分片解析、EPUB 资源按需加载与搜索分片优化（见 [`docs/performance-2026-11-10.md`](docs/performance-2026-11-10.md)）
- 首屏 JS 体积进一步瘦身（按需拆分 `highlight.js` 语言包、YAML 解析与 EPUB 入口，降低冷启动静态加载）
- 状态与测试可维护性收敛（如进一步拆分 `ReaderContext` 减少重渲染、统一测试 JSDOM 装置及补齐弹窗退出动画与无障碍/集成覆盖）
- TTS 状态机化，进一步收敛跨平台语音合成边界竞态
- 全仓一次性 Prettier 规范化（当前通过 pre-commit 对改动文件逐步落地）
- 根据实际需要评估统一文档抽象（当前 ADR-0002 明确不强制统一）

---

## 🤝 贡献

欢迎提交 Issue、PR 或审计建议。参与前请先阅读：

- [`docs/agents/domain.md`](docs/agents/domain.md)
- [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md)
- [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md)

---

<div align="center">

**LumiRead 1.1.0 “Lumen Mentis”**

Made with ❤️ for deep readers.

</div>
