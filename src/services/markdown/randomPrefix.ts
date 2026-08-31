/**
 * crypto.getRandomValues 优先的随机前缀，用于 Markdown 预处理的占位符
 * （KaTeX/高亮/WikiLink/脚注保护），防止占位符与文档字面量冲突。
 */
export function generateRandomPrefix(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const array = new Uint8Array(8);
    crypto.getRandomValues(array);
    return Array.from(array, b => b.toString(16).padStart(2, '0')).join('');
  }
  return Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
}
