export const READER_SHORTCUTS = [
  { keys: ['J', '↓', '→'], label: '向下滚动 / 下一页' },
  { keys: ['K', '↑', '←'], label: '向上滚动 / 上一页' },
  { keys: ['Page Down', 'Page Up'], label: '按屏向下 / 向上翻页' },
  { keys: ['Space'], label: '暂停 / 继续朗读' },
  { keys: ['M'], label: '展开 / 收起侧边栏' },
  { keys: ['Z'], label: '切换禅模式' },
  { keys: ['Alt + ←', 'Alt + →', '鼠标侧键'], label: '后退 / 前进阅读位置' },
  { keys: ['T'], label: '切换阅读主题' },
  { keys: ['Ctrl + F', '⌘ + F'], label: '全文搜索' },
  { keys: ['Ctrl + G', '⌘ + G'], label: '快速跳转' },
  { keys: ['F11'], label: '切换全屏阅读' },
  { keys: ['Esc'], label: '退出禅模式 / 关闭弹窗 / 退出全屏 / 取消选区' },
] as const;
