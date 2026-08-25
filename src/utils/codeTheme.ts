import type { ThemeMode } from '../types/reader';

/**
 * 代码高亮样式表主题 id。highlight.js 的 github / github-dark 两套 CSS
 * 都是全局 `.hljs-*` 选择器，不能同时加载，只能按主题切换样式表。
 */
export type CodeThemeId = 'github' | 'github-dark';

const LIGHT_THEMES: ReadonlySet<ThemeMode> = new Set(['paper', 'sepia']);

/** 主题 → 代码高亮主题的纯映射：浅色主题用 github，其余（含未知）用 github-dark。 */
export function codeThemeForTheme(theme: ThemeMode): CodeThemeId {
  return LIGHT_THEMES.has(theme) ? 'github' : 'github-dark';
}

const codeThemeUrls: Partial<Record<CodeThemeId, string>> = {};

/** 注册代码高亮样式表的打包 URL（由入口 main.tsx 调用一次）。 */
export function registerCodeThemeUrls(urls: Record<CodeThemeId, string>): void {
  Object.assign(codeThemeUrls, urls);
}

/**
 * 按主题把代码高亮样式表切到对应的 `<link>` 上。防御性处理非浏览器环境
 * （Node 测试），未注册 URL 时静默跳过。
 */
export function applyCodeTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const id = codeThemeForTheme(theme);
  const href = codeThemeUrls[id];
  if (!href) return;

  let link = document.getElementById('lumiread-code-theme') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.id = 'lumiread-code-theme';
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  if (link.getAttribute('href') !== href) {
    link.setAttribute('href', href);
  }
}
