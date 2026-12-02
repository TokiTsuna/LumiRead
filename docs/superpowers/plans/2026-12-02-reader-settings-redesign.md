# 阅读器设置改造

将[设计提案](../brainstorm/settings-redesign-proposal.md)与[交互原型](../brainstorm/settings-redesign-preview.html)落实到 Electron 阅读器设置。应用打开设置时使用当前阅读主题，默认进入「排版与版式」。

## 执行结果

- [x] 设置弹窗按容器宽度使用三档布局。阅读类分组提供实时预览，工具类分组使用宽幅卡片。
- [x] 全局搜索覆盖设置项和 18 条快捷键。支持键盘直达、展开文本处理、定位操作控件和短暂高亮。
- [x] 设置即时应用，IndexedDB 写入成功后显示保存反馈。支持分组复位和经确认的全局复位。
- [x] 排印预览联动字体、字号、版式、繁简转换、直角引号和文本清洗。外观预览联动代码行号和界面强调色。
- [x] 语音预览使用系统发音人与共享 TTS，按系统引擎返回的字词位置高亮样文。专注预览联动阅读标尺、仿生强调和音景状态。设置页与侧栏共享无剧透目录开关。
- [x] 备份页支持选择或拖入 JSON、预览统计、合并与覆盖模式和覆盖警示。导出及还原复用现有备份校验与写入流程。

## 验证证据

本地验证运行了 `npm test`、`npm run type-check`、`npm run lint`、`npm run build` 和 `npm run check:first-screen`。

- `tests/components/SettingsModal.test.ts` · 「SettingsModal 真实 UIProvider 支持全部 Tab、滑块修改、主题和 Mermaid 开关以及恢复默认」和「设置页试听和停止更新全局 TTS Store，试听没有正文朗读位置」。
- `tests/e2e/desktop-craft.spec.ts` · 「设置页按弹窗宽度重排，键盘导航和实时预览在三种布局中生效」。
- `tests/e2e/library-backup.spec.ts` · 「exports a portable library, restores it in a clean userDataDir and exports notes from both books」。
- `tests/e2e/reading-flow-features.spec.ts` · 「竖排实际视口从右向左翻页，切换繁简时正文与搜索保留对应关系」和「dynamic accents replay at startup, follow an EPUB cover, and reset without tinting the reader」。
- `tests/e2e/a11y-five-themes.spec.ts` · 「has zero critical/serious axe violations across five themes」在静态与动态配色下分别执行。
