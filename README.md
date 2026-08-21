# LumiRead — 轻量级带大纲 Markdown & EPUB 双引擎阅读器

> 专为深度阅读与技术文档打造的现代化纯前端离线阅读器。支持智能层级大纲、LaTeX 数学公式、代码高亮、Mermaid 架构图、划词高亮批注与 TTS 语音朗读。

---

## ✨ 核心特性

- 🚀 **双引擎原生驱动**
  - **Markdown (.md / .markdown / .txt)**：基于 Marked + Highlight.js + KaTeX + Mermaid 构建，支持表格、任务清单、Footnotes 以及 GitHub Alert 提示块（`[!NOTE]`, `[!TIP]`, `[!WARNING]` 等）。
  - **EPUB (.epub)**：基于 JSZip 自研轻量级解析引擎，支持 EPUB 2 NCX 与 EPUB 3 NAV 双规范目录树，自动抽取图片 Blob 与样式隔离沙箱，支持连读滚动与分页模式。
- 📑 **智能多级大纲 (TOC)**
  - 自动递归构建多级树状大纲，支持折叠展开与关键词即时过滤。
  - **ScrollSpy 滚动追踪**：向下滚动阅读时，大纲高亮项自动跟随当前视口标题。
- 🎨 **5 大精心调校阅读主题**
  - **纸白日间 (Paper White)**：经典白纸质感，高对比度。
  - **羊皮纸 (Warm Sepia)**：柔和暖调，长时间阅读不累眼。
  - **暗夜深空 (Dark OLED)**：深色省电，夜间舒适沉浸。
  - **森林静谧 (Forest Serenity)**：墨绿雅致，静心专注。
  - **暮光琥珀 (Twilight Amber)**：暖棕复古，温润柔和。
- 🔤 **专业级自由排版控制**
  - 字体切换：无衬线 (Inter)、衬线 (Source Serif / 宋体)、等宽 (JetBrains Mono)、楷体 (KaiTi)。
  - 字号 (12px - 32px)、行间距 (1.3x - 2.5x)、最大阅读宽度 (600px - 1400px / 全宽)、文字对齐方式自由滑动微调。
- 🖍️ **5 色划词高亮与批注笔记**
  - 选中正文任意文字即可唤出悬浮菜单，一键标记 5 色荧光笔高亮、添加批注、复制或朗读。
  - 支持按颜色筛选笔记，一键**导出为 Markdown 读书笔记**文件。
- 🔊 **Web Speech TTS 语音朗读**
  - 原生支持文本分句朗读、播放/暂停、上一句/下一句切换以及 0.75x ~ 2.0x 多档调速。
- 🔒 **100% 离线与本地隐私保护**
  - 基于 IndexedDB 打造本地书架，阅读进度、书签与高亮笔记均存储在本地浏览器，无需上传任何服务器。
- 📦 **开箱即用示例**
  - 内置《LumiRead 完整功能演示指南》Markdown 样例与《孙子兵法精读》标准多章节 EPUB 电子书，一键即可开始体验。

---

## ⌨️ 快捷键速查

| 按键 | 功能 |
| :--- | :--- |
| **M** | 展开 / 收起左侧大纲与书架面板 |
| **T** | 循环切换 5 大阅读主题 |
| **划词选中** | 唤出荧光笔高亮、批注与朗读浮动菜单 |
| **F11** | 沉浸式全屏阅读 |
| **Esc** | 关闭设置面板 / 浮动菜单 / 退出全屏 |

---

## 🛠️ 技术栈

- **前端框架**：React 19 + TypeScript + Vite
- **排版与样式**：Tailwind CSS 3 + Lucide React 图标库
- **Markdown 引擎**：`marked` + `marked-highlight` + `highlight.js`
- **数学公式**：`katex`
- **图表绘制**：`mermaid`
- **EPUB 引擎**：`jszip` + `dompurify` + XML DOM Parser
- **持久化存储**：`idb` (IndexedDB)
- **语音朗读**：Web Speech API (`speechSynthesis`)

---

## 🚀 本地启动与构建

```bash
# 安装依赖
npm install

# 启动本地开发服务
npm run dev

# 编译打包生产版本
npm run build

# 预览生产构建
npm run preview
```
