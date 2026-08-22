export const SAMPLE_MARKDOWN = `---
title: LumiRead 深度阅读体验与 Obsidian 语法演示
author: LumiRead Team
date: 2026-08-22
tags: [Obsidian, Markdown, 阅读器, 排版, 离线引擎]
aliases: [LumiRead-Guide, 深度阅读指南]
status: In-Progress
rating: 5
---

# LumiRead 极致阅读体验指南与功能演示

> [!NOTE]+ 欢迎使用 **LumiRead**（点击此处可折叠/展开）
> 这是一款专为深度阅读与技术文档打造的现代化纯前端离线阅读器[^1]。它无需联网、完全离线、支持 Obsidian 核心语法扩展、大纲层级导航、数学公式、图表渲染与智能语音朗读。

---

## 1. 核心特性一览

LumiRead 融合了现代排版美学与强大技术特性，为您提供极致流畅的阅读体验：

- 🚀 **双引擎强劲驱动**：原生支持 **Markdown (.md / .txt)** 与 **EPUB (.epub)** 电子书格式。
- 🏷️ **YAML Frontmatter 属性卡片**：文章顶部自动解析并以交互卡片呈现元数据，支持标签提取与折叠。
- 🖍️ **Obsidian 专属高亮与双链**：支持 \`==高亮语法==\` 与 \`[[双向链接]]\`，快速构建知识网络。
- 📑 **智能层级大纲与章节折叠**：自动构建 TOC 树状大纲，正文各级标题悬停即可一键折叠/展开章节。
- 💡 **13+ 种 Obsidian Callout 提示块**：支持 \`+\`/\`-\` 交互式折叠、自定义标题与丰富配色体系。
- 📐 **专业级排版渲染**：内置 **KaTeX 数学公式**、**Highlight.js 语法高亮** 与 **Mermaid 交互图表**。
- 🎨 **5 款护眼与沉浸主题**：纸白日间、羊皮纸护眼、暗夜深空、森林静谧、暮光琥珀。
- 🔊 **Web Speech 语音朗读**：TTS 智能分句朗读，多档语速与音调调节，听书更轻松。

---

## 2. Obsidian 语法扩展体验

### 2.1 文本高亮与双向链接 (WikiLinks)

- 使用 Obsidian 专属高亮：==这段文字被永久标记为黄色高亮==，即便切换主题也能完美融合。
- 使用 **内部章节双链**：你可以点击 [[#3. 数学公式排版 (KaTeX)|跳转到数学公式章节]] 或 [[#4. 代码高亮与交互复制|跳转到代码高亮章节]]。
- 使用 **外部文档双链**：点击 [[孙子兵法精读]] 或 [[技术架构规划]]，如果本地书架存在该文档，将自动一键打开并定位！

### 2.2 交互式任务清单 (Interactive Task Lists)

直接在下方点击复选框即可实时交互勾选/取消：

- [x] 完成轻量级 EPUB / MD 双引擎核心解析
- [x] 支持 YAML Frontmatter 属性卡片视图
- [x] 支持 \`==高亮==\` 与 \`[[WikiLinks]]\` 内部与跨文档联动
- [x] 支持 13+ 种可折叠 Obsidian Callout 提示块
- [x] 实现正文各级标题鼠标悬停一键章节折叠 (Section Folding)
- [ ] 探索更多 Markdown 社区扩展与主题市场

---

## 3. 数学公式排版 (KaTeX)

LumiRead 原生支持 LaTeX 数学公式渲染，无论是行内公式还是复杂的独立方程块，均能高保真呈现[^2]。

### 3.1 欧拉公式 (Euler's Identity)
被誉为“世界上最美妙的数学公式”：

$$e^{i\\pi} + 1 = 0$$

### 3.2 高斯正态分布密度函数 (Normal Distribution)
在概率论与统计学中核心的高斯分布概率密度公式：

$$f(x) = \\frac{1}{\\sigma \\sqrt{2\\pi}} \\exp\\left( -\\frac{(x - \\mu)^2}{2\\sigma^2} \\right)$$

### 3.3 行内公式示例
如著名的爱因斯坦质能方程 $E = mc^2$，勾股定理 $a^2 + b^2 = c^2$ 以及热力学熵增公式 $S = k_B \\ln \\Omega$。

---

## 4. 代码高亮与交互复制

内置 Highlight.js 引擎，支持主流编程语言的精准着色，并带有语言标识与一键复制功能。

### 4.1 TypeScript 示例

\`\`\`typescript
interface ReaderEngine {
  name: string;
  version: string;
  parse(content: ArrayBuffer | string): Promise<ParsedDocument>;
}

export class MarkdownEngine implements ReaderEngine {
  name = 'LumiRead-Markdown';
  version = '2.0.0';

  async parse(content: string): Promise<ParsedDocument> {
    const toc = this.extractHeadings(content);
    const html = await this.renderHtml(content);
    return { title: 'Document', toc, html, wordCount: content.length };
  }
}
\`\`\`

### 4.2 Python 异步并发示例

\`\`\`python
import asyncio
from typing import List

async def fetch_chapter(chapter_id: int) -> dict:
    await asyncio.sleep(0.05)
    return {"id": chapter_id, "title": f"Chapter {chapter_id}", "status": "ok"}

async def load_book_pipeline(total_chapters: int = 10) -> List[dict]:
    tasks = [fetch_chapter(i) for i in range(1, total_chapters + 1)]
    results = await asyncio.gather(*tasks)
    print(f"Successfully loaded {len(results)} chapters concurrently.")
    return results
\`\`\`

---

## 5. Obsidian 增强提示块体系 (Callouts)

支持全套 Obsidian 规范的 13+ 种 Callout，并原生支持 \`+\` 展开与 \`-\` 折叠：

> [!TIP]+ 技巧 (Tip) — 点击展开/折叠
> 按下键盘快捷键 \`M\` 可以快速展开/收起左侧大纲，\`T\` 键可以循环切换阅读主题。

> [!FAQ]- 常见疑问 (FAQ) — 默认折叠，点击展开
> **问：LumiRead 会将我的电子书或笔记上传到云端吗？**  
> 答：**绝对不会**。LumiRead 采用 100% 纯本地离线架构，所有书籍与批注均持久化在您本机的 IndexedDB 数据库中。

> [!IMPORTANT] 重要 (Important)
> 划词选中正文中的任意文本，即可唤起 5 色荧光笔悬浮工具栏进行笔记批注。

> [!WARNING] 警告 (Warning)
> 如果在浏览器设置中清空了该站点的缓存数据，可能会导致本地书架被重置，请养成定期导出笔记的习惯。

> [!EXAMPLE] 示例 (Example)
> 例如，在阅读学术论文时，使用分块 Callout 记录实验数据与对照组结论。

> [!QUOTE] 引言 (Quote)
> “读书不是为了雄辩和驳斥，也不是为了轻信和盲从，而是为了思考和权衡。” —— 培根

---

## 6. Mermaid 交互架构图表

LumiRead 支持纯文本编写 Mermaid 图表，并提供**一键复制源码**与**全屏放大漫游 (Zoom/Pan)** 功能：

\`\`\`mermaid
flowchart TD
    File["本地文件 / 书架书籍"] --> Decider{"检测格式"}
    Decider -->|".md / .txt"| MD["Markdown 深度解析引擎"]
    Decider -->|".epub"| EPUB["EPUB 解压与容器解析"]
    
    MD --> Frontmatter["YAML 属性提取与卡片渲染"]
    MD --> Obsidian["==高亮== / [[双链]] / Callouts"]
    MD --> Code["Highlight.js + KaTeX + Mermaid"]
    
    EPUB --> OPF["解析 container.xml 与 OPF 清单"]
    EPUB --> TOC2["递归提取 NCX / NAV 目录树"]
    
    Frontmatter --> Core["统一阅读容器 LumiRead Core"]
    Obsidian --> Core
    Code --> Core
    TOC2 --> Core
    
    Core --> View["现代化响应式排版阅读界面"]
\`\`\`

---

## 7. 结语与尾注引用

> “阅读不是为了逃避现实，而是为了更深刻地理解世界与自己。”

享受纯粹、自由、富有表现力的深度阅读旅程吧！

[^1]: LumiRead 是一款专为开发者、学者与深度阅读爱好者打造的极简双引擎阅读器。
[^2]: KaTeX 数学渲染引擎拥有接近手写排版的超高性能与高保真矢量渲染效果。
`;

