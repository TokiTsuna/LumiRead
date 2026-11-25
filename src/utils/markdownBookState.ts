export function reportStorageFailure(error: unknown): void {
  if (import.meta.env.DEV) console.warn('[LumiRead] Markdown state uses memory fallback', error);
}

/** 删除书籍时移除 Markdown 的本地折叠和任务勾选状态。 */
export function clearMarkdownBookState(bookId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`lumiread:folds:${bookId}`);
    window.localStorage.removeItem(`lumiread:tasks:${bookId}`);
  } catch (error) {
    reportStorageFailure(error);
  }
}
