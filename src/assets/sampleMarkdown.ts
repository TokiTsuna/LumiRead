export const SAMPLE_MARKDOWN = `# LumiRead 极致阅读体验指南与功能演示

> [!NOTE]
> 欢迎使用 **LumiRead**！这是一款专为深度阅读与技术文档打造的轻量级现代化双引擎阅读器。它无需联网、完全离线、支持大纲多级导航、数学公式、图表渲染与智能语音朗读。

---

## 1. 核心特性一览

LumiRead 融合了现代排版美学与强大技术特性，为您提供极致流畅的阅读体验：

- **双引擎强劲驱动**：原生支持 **Markdown (.md / .txt)** 与 **EPUB (.epub)** 电子书格式。
- **智能层级大纲 (TOC)**：自动解析多级标题并生成树状大纲，滚动时实时同步当前阅读位置（ScrollSpy）。
- **专业级排版渲染**：内置 **KaTeX 数学公式**、**Highlight.js 语法高亮** 与 **Mermaid 交互图表**。
- **5 款护眼与沉浸主题**：纸白日间、羊皮纸护眼、暗夜深空、森林静谧、暮光琥珀。
- **高亮笔记与书签**：划词快速标记 5 色荧光笔、添加随笔批注，一键导出为 Markdown 读书笔记。
- **Web Speech 语音朗读**：TTS 智能分句朗读，多档语速与音调调节，听书更轻松。
- **IndexedDB 本地书库**：书籍、阅读进度、笔记均在浏览器本地安全持久化存储，保护隐私。

---

## 2. 数学公式排版 (KaTeX)

LumiRead 原生支持 LaTeX 数学公式渲染，无论是行内微积分公式还是复杂的独立方程块，均能高保真呈现。

### 2.1 欧拉公式 (Euler's Identity)
被誉为“世界上最美妙的数学公式”：

$$e^{i\\pi} + 1 = 0$$

### 2.2 高斯正态分布密度函数 (Normal Distribution)
在概率论与统计学中核心的高斯分布概率密度公式：

$$f(x) = \\frac{1}{\\sigma \\sqrt{2\\pi}} \\exp\\left( -\\frac{(x - \\mu)^2}{2\\sigma^2} \\right)$$

### 2.3 薛定谔波动方程 (Schrödinger Equation)
量子力学的基础动力学方程：

$$i\\hbar \\frac{\\partial}{\\partial t} \\Psi(\\mathbf{r}, t) = \\left[ -\\frac{\\hbar^2}{2m} \\nabla^2 + V(\\mathbf{r}, t) \\right] \\Psi(\\mathbf{r}, t)$$

### 2.4 行内公式示例
如爱因斯坦质能方程 $E = mc^2$，以及勾股定理 $a^2 + b^2 = c^2$ 和热力学熵增公式 $S = k_B \\ln \\Omega$。

---

## 3. 代码高亮与交互复制

内置 Highlight.js 引擎，支持主流编程语言的精准着色，并带有语言标识与一键复制功能。

### 3.1 TypeScript 示例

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

### 3.2 Python 异步并发示例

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

### 3.3 Rust 模式匹配示例

\`\`\`rust
enum DocumentFormat {
    Markdown,
    Epub,
    PlainText,
}

fn process_document(format: DocumentFormat) -> &'static str {
    match format {
        DocumentFormat::Markdown => "Rendering Markdown with KaTeX & Mermaid...",
        DocumentFormat::Epub => "Unzipping OCF container & resolving spine...",
        DocumentFormat::PlainText => "Loading raw text stream...",
    }
}
\`\`\`

---

## 4. Mermaid 图表与流程绘制

LumiRead 支持纯文本编写 Mermaid 图表并即时矢量绘制：

### 4.1 双引擎架构流程图

\`\`\`mermaid
flowchart TD
    File["本地文件 / 书架书籍"] --> Decider{"检测格式"}
    Decider -->|".md / .txt"| MD["Markdown 解析引擎"]
    Decider -->|".epub"| EPUB["EPUB 解压与容器解析"]
    
    MD --> TOC1["提取多级标题 TOC"]
    MD --> Code["Highlight.js + KaTeX + Mermaid"]
    
    EPUB --> OPF["解析 container.xml 与 OPF 清单"]
    EPUB --> TOC2["递归提取 NCX / NAV 目录树"]
    EPUB --> Res["Blob URL 资源映射与样式隔离"]
    
    TOC1 --> Unified["统一阅读容器 LumiRead Core"]
    Code --> Unified
    TOC2 --> Unified
    Res --> Unified
    
    Unified --> View["现代化响应式排版阅读界面"]
\`\`\`

### 4.2 离线存储与同步时序图

\`\`\`mermaid
sequenceDiagram
    autonumber
    actor User as 用户
    participant UI as 阅读器界面
    participant Parser as 解析服务
    participant DB as IndexedDB 本地库

    User->>UI: 拖拽导入电子书/文档
    UI->>Parser: 异步解析章节与大纲
    Parser-->>UI: 返回 HTML 与 TOC 树
    UI->>DB: 缓存书籍数据与阅读进度
    DB-->>UI: 持久化成功
    UI-->>User: 即时呈现排版内容
\`\`\`

### 4.3 阅读功能技术构成饼图

\`\`\`mermaid
pie title LumiRead 核心模块架构占比
    "Markdown 解析引擎" : 35
    "EPUB OCF/Spine 解包" : 30
    "IndexedDB 本地书库" : 15
    "Web Speech 朗读" : 10
    "KaTeX 与 Mermaid 渲染" : 10
\`\`\`

---

## 5. 提示信息块 (Admonition Callouts)

为了让知识点与重点信息层次分明，LumiRead 深度支持 5 种不同级别的 Callout 块：

> [!NOTE]
> **提示 (Note)**：这是基础信息说明，用于提供背景知识或补充解释。

> [!TIP]
> **技巧 (Tip)**：按下键盘快捷键 \`M\` 可以快速展开/收起左侧大纲，\`T\` 键可以快速切换阅读主题。

> [!IMPORTANT]
> **重要 (Important)**：划词选中任何文字段落，即可呼出荧光笔高亮菜单，添加笔记批注。

> [!WARNING]
> **警告 (Warning)**：如果清空浏览器 IndexedDB 缓存，可能会导致本地书架与离线进度被重置，请及时导出笔记。

> [!CAUTION]
> **注意 (Caution)**：阅读时请保持适当眼睛距离与合适屏幕亮度，建议开启羊皮纸或暗夜模式。

---

## 6. 排版元素与表格演示

### 6.1 常用快捷键对照表

| 按键 | 功能说明 | 适用场景 |
| :--- | :--- | :--- |
| **M** | 展开 / 折叠左侧多级大纲 | 快速宏观浏览章节 |
| **T** | 循环切换 5 大阅读主题 | 昼夜环境光线切换 |
| **F** / **Ctrl+F** | 激活全文关键字搜索 | 快速定位重要内容 |
| **J** / **↓** | 向下平滑滚动 / 下一页 | 键盘无鼠标阅读 |
| **K** / **↑** | 向上平滑滚动 / 上一页 | 键盘无鼠标阅读 |
| **F11** | 沉浸式全屏极简模式 | 专注深度阅读 |

### 6.2 任务清单 (Task Checklist)

- [x] 完成轻量级 EPUB / MD 双引擎核心解析
- [x] 实现带多级折叠与 ScrollSpy 追踪的智能大纲
- [x] 支持 5 种精调主题色彩与无级字号排版
- [x] 集成 KaTeX 公式与 Highlight.js 语法着色
- [x] 实现 5 色高亮划词笔记与 Markdown 格式导出
- [x] 集成 Web Speech 语音朗读听书功能

---

## 7. 结语

> “阅读不是为了逃避现实，而是为了更深刻地理解世界与自己。”

享受沉浸而自由的阅读旅程吧！
`;
