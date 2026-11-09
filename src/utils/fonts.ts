/**
 * 字体加载屏障（B-31 / F-D10-03）。
 *
 * 两个 Viewer 在恢复初始滚动位置前必须等 `document.fonts.ready`：衬线族
 * 由系统 CJK 栈 + 随包的拉丁字体组成，拉丁字体的 font-display:swap 在
 * 字体就绪后会改变行长度与行高；若恢复发生在 swap 之前，保存的百分比会
 * 落到错误位置。
 *
 * jsdom（单测）与老环境没有 `document.fonts`，此时立即 resolve，保持既有
 * 100/120ms 恢复定时器的行为不变；`ready` 本身不会 reject，这里仍做兜底，
 * 避免字体加载异常把初始恢复永久挂起。
 */
export function waitForFontsReady(): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  const fontSet = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
  const ready = fontSet?.ready;
  if (!ready || typeof ready.then !== 'function') return Promise.resolve();
  return ready.then(
    () => undefined,
    () => undefined,
  );
}
