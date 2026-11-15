# 阅读器导航与渲染时序

## 设计

保持 MarkdownViewer / EpubViewer 独立、稳定 baseHtml 及 Electron 安全边界。
Sidebar 在条件渲染提交后的 useLayoutEffect 中聚焦真实输入节点，使用 preventScroll
避免侧栏过渡时影响正文；重复 Ctrl+F 使用现有 searchFocusRequest 重新选中输入。

EPUB 锚点通过 currentChapterIndex、contentReady 和 baseHtml 确认正文版本。
layout effect 在匹配章节提交后安排唯一一帧查询，先展开折叠再滚动。
同章链接也使用单帧查询；章节/正文版本变化或卸载会取消旧帧。
跨章锚点缺失时回到新章起点，同章缺失保持位置，两者立即清空 pendingAnchor。
Markdown pendingAnchor 同样由 layout effect 触发单帧定位，保留 ID、slug 和文本回退。

搜索、高亮和书签通过 useReaderNavigation 登记带书籍和目标章节的请求令牌。
等目标章节提交后执行一帧，子 Viewer 的文本叠层和折叠恢复先完成 layout effect。
新请求、重新搜索、换书、手动切到其他章节或卸载都会使旧请求失效。
找不到目标立即提示，不继续查询未来可能出现的同名 DOM。

共享 readerScroll 在平滑跳转时记录目标偏移。到达目标或收到当前容器的 scrollend
便结束抑制；wheel、pointerdown、touchstart 和键盘输入立即释放抑制并取消旧恢复。
180ms 静默 watchdog 仅兜底缺失的 scrollend，每次实际滚动会续期，不作为渲染等待。
进度监听在滚动完成时记录最终偏移，在真实输入之后的首帧记录用户的新位置。
初始恢复依赖已提交正文及 document.fonts.ready；滚动版本令牌阻止迟到字体恢复覆盖新导航。
Markdown 标题尺寸通知由下一帧合并，替代固定毫秒数的重建缓存延迟。

## 清理与兼容

原有 DOM 轮询只服务于阅读器自身渲染，没有明确的外部异步轮询需求。
删除 pollUntil、pollAndScrollToElement、pollAndScrollContainer 和 usePollCleanup。
timers.ts 仅保留 watchdog 在 Node 测试环境下的 unrefTimer，明确禁止 React DOM 轮询。
视觉反馈的淡出时长、持久化节流、界面退出动画不属于 DOM 就绪屏障，保留现有行为。

## 执行结果

- [x] 搜索输入在真实 Ctrl+F 提交后立即聚焦并重复选中，无需推进时间或帧。
- [x] 同章/跨章锚点等待匹配正文提交；解压完成后单帧定位，缺失立即收尾。
- [x] 搜索、高亮、书签迁移为请求令牌，清理所有正文 DOM 轮询调用。
- [x] 字体屏障、滚动目标/scrollend、用户输入中断与卸载清理。
- [x] 测试夹具显式安装布局尺寸、控制字体 Promise 和浏览器帧，不以等待毫秒数代替 DOM 提交。

测试证据：

- `tests/components/Sidebar.test.ts`：Ctrl+F 从关闭状态唤起搜索并立即聚焦，重复快捷键立即选中已有查询。
- `tests/hooks/useEpubNavigation.test.ts`：跨章锚点只消费匹配章节的已提交正文，解压完成后一帧即可跳转。
- `tests/hooks/useReaderNavigation.test.ts`：替换、换书、卸载取消旧请求，未就绪正文不执行导航。
- `tests/hooks/useEpubScrollProgress.test.ts`：章节就绪后立即滚轮仍记录新位置，卸载阻止恢复与排队帧。
- `tests/utils/readerScroll.test.ts`：目标到达、scrollend、用户中断、静默兜底、字体与新导航令牌。
- `tests/components/MarkdownWikiLinks.test.ts`：跨书完成后的单帧锚点查询及安全 ID/slug/文本回退。
- `tests/hooks/useHighlights.test.ts`、`useDocumentSearch.test.ts`、`useBookmarks.test.ts`：叠层定位、折叠展开和精确偏移。

最终本地门禁的实际命令与结果见任务汇报。
