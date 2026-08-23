# LumiRead 代码审计报告

> 审计目标：阅读项目当前代码，寻找 bug 和业务逻辑漏洞并提出解决方案。
> 状态：进行中 / 已覆盖核心模块并落地多项修复。

## 审计范围

已覆盖模块：

- 书架/文件打开/去重流程（`ReaderContext.tsx`、`storage.ts`、`fileFingerprint.ts`）
- Markdown 解析与渲染（`markdownParser.ts`、`MarkdownViewer.tsx`、`documentStream.ts`）
- EPUB 解析与导航（`epubParser.ts`、`EpubViewer.tsx`）
- 搜索/高亮/书签（`search.ts`、`useDocumentSearch.ts`、`useHighlights.ts`、`useBookmarks.ts`）
- TTS（`tts.ts`、`TTSContext.tsx`、`TtsPlayer.tsx`）
- Electron 主进程/预加载（`electron/main.ts`、`electron/preload.ts`、`electron/filePayload.ts`）
- UI 组件（`Sidebar.tsx`、`SettingsModal.tsx`、`TextSelectionMenu.tsx`、`MermaidModal.tsx`、`DropZone.tsx` 等）

## 已确认并修复的问题

1. **高亮/搜索注入二次净化剥掉任务清单 `type="checkbox"`**
   - 位置：`src/utils/documentStream.ts`
   - 修复：统一 Markdown URI 白名单
   - 测试：`test 70`

2. **阅读进度持久化并发写可能乱序**
   - 位置：`src/contexts/ReaderContext.tsx`
   - 修复：Promise 链串行化所有进度写入
   - 验证：`npm test` 通过

3. **空文本文件指纹碰撞**
   - 位置：`src/utils/fileFingerprint.ts` / `ReaderContext.tsx`
   - 修复：空/纯空白内容使用 `name:size` 生成指纹
   - 测试：`test 71`

4. **DropZone 多文件拖拽静默丢弃**
   - 位置：`src/components/DropZone.tsx`
   - 修复：提示“一次仅支持打开一个文件”

5. **导出文件名超长可能导致下载失败**
   - 位置：`src/utils/htmlUtils.ts`
   - 修复：截断到 80 字符并保留扩展名
   - 测试：`test 72`

6. **文字选择工具栏刚打开就被滚动/缩放误关**
   - 位置：`src/components/TextSelectionMenu.tsx`
   - 修复：增加 250ms 宽限期

7. **EPUB 分页按钮误导性热键提示**
   - 位置：`src/components/EpubViewer.tsx`
   - 修复：移除 `(K / ↑)` / `(J / ↓)` 错误提示

8. **嵌套 Obsidian Callout 解析不完整**
   - 位置：`src/services/markdownParser.ts`
   - 修复：平衡块引用匹配 + 递归处理
   - 测试：`test 73`

9. **书架/去重全量加载大 Blob（性能）**
   - 位置：`src/services/storage.ts` / `ReaderContext.tsx`
   - 修复：新增轻量 `bookMeta` 存储，`getAllBooks`/去重检查不再加载大文件内容

## 后续改进轮次已落地

- **同一文件路径去重**：Electron payload 增加 `path`，书架按 `sourcePath` 复用条目
- **高亮重复添加提示**：相同文本/位置/颜色阻止重复保存
- **搜索空白归一化一致性**：补充跨多空格/换行回归测试（现有实现已正确）
- **Frontmatter 增强**：支持行内注释剥离、基础嵌套对象
- **EPUB TTS 全书连读**：从当前章节朗读到末尾
- **可访问性**：为文字选择工具栏、Header 打开按钮、BottomBar 回到顶部按钮补充 `aria-label`

## 验证证据

- `npm test`：76/76 通过
- `npx tsc --noEmit`：通过
- `npm run build`：通过
- 所有已落地修复均已提交并推送到 `origin/dev`

## 结论

核心模块已完成系统性审计，发现的问题均已给出解决方案，其中 9 项基础修复 + 6 项后续改进已落地并通过验证。剩余“完整 YAML 解析”等属于进一步增强，不阻塞当前版本。
