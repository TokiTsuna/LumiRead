# 稳定正文与文本叠层

## 设计

保留 ADR-0002 的双 Viewer 和分域 Context。两个 Viewer 的 `dangerouslySetInnerHTML`
只接收净化后的 `baseHtml`；高亮、搜索和结果数量都不参与基础 HTML 的计算。
任意 props HTML 与解析器输出使用相同的格式净化配置，净化不依赖是否存在高亮。

采用局部文本 `<mark>` 方案。现有颜色交互、悬停说明、搜索编号与高亮导航直接使用
`data-highlight-id` / `data-search-index`，无需增加 CSS Custom Highlight 的坐标命中反查
和第二套导航目标。本次保留 Aho-Corasick 及 `buildMatchCorpus`，替换 Viewer 的字符串注入路径。
旧字符串注入函数仅保留为兼容接口，Viewer 不再调用。

`buildTextNodeIndex` 与 `buildCorpusFromRange` 共用 DOM 语料遍历，保留块边界和 UTF-16
偏移，跳过保护块、公式保护标记与渲染装饰。索引及正文语料在同一基础正文生命周期内复用。
`createTextDecorationLayer` 用原有匹配器查找区间，以搜索优先、较新 Highlight 优先消解重叠，
只切分命中的 Text 节点。清理时 unwrap 本层 mark，并仅合并本层拆出的 Text 片段；
不对整个父元素调用 `normalize()`，避免合并索引中的其他原始 Text 节点。
因此原始 Text 引用也可持续复用，标题、输入框、Mermaid SVG 无需恢复。

搜索与用户 mark 继承正文的字体和字间距，且不添加盒模型尺寸，防止搜索改变换行及分页。
原生选区以语料位置或稳定元素边界保存，支持 Text、mark 元素端点及反向选区。
TTS 收到文本叠层事件后仅重建句子 Range，不因搜索或注释更新重新跟随滚动。

Mermaid 只在基础正文、主题、开关变化或显式重试时水合；删除 subtree observer 与空闲扫描。
折叠与任务清单只在基础正文或书籍归属变化时初始化持久化状态，保留真实用户操作后的 DOM。

## 执行结果

- [x] 双 Viewer 使用稳定 `baseHtml`，共享已挂载 DOM 文本叠层。
- [x] 保护块、实体、加粗、斜体、公式、跨节点 Range 与搜索语料对齐。
- [x] 添加、换色、删除与搜索输入期间拦截正文 `innerHTML` 写入，验证 SVG 和基础节点 `===`。
- [x] 验证折叠、任务勾选、滚动坐标、EPUB 切章及搜索摘要截断后的正文命中。
- [x] 迁移 Mermaid 生命周期与 TTS Range 回归；新增测试登记到 `tests/index.test.ts`。

测试证据包括 `tests/components/MarkdownMermaidHydration.test.ts` 的双 Viewer 稳定性用例、
`tests/utils/documentStream.test.ts` 的复杂语料与元素边界 Range 用例、
`tests/utils/domHighlights.test.ts` 的索引复用与原生选区用例、
`tests/services/search.test.ts` 的真实 DOM 搜索编号用例，以及
`tests/hooks/useHighlights.test.ts` 的添加、跳转和删除用例。

原生 Chrome 157.0.8103.51 使用当前编译样式完成连续滚动和双栏分页各十轮操作，
每轮验证五十个段落的位置、尺寸、容器滚动范围、原生跨节点选区及 SVG/标题/任务节点引用。
两种模式正文 `innerHTML` 写入次数均为零，布局及滚动坐标均保持不变。
Electron 隐藏测试进程启动时异常退出，未执行原生 Electron 断言；布局验证改用本机 Chrome，
未修改应用的沙箱设置。

本地门禁的实际执行结果见任务最终汇报。
