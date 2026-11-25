import { getHrefScheme, isBlockedEmbeddedHref, isExternalHref } from '@/utils/linkUtils';

export type LinkClickOutcome = 'external' | 'blocked' | 'unhandled';

export interface HandleReaderLinkClickOptions {
  showToast?: (message: string) => void;
}

/**
 * 统一通过 Electron 安全桥或浏览器安全窗口打开外部链接（http/https/mailto/tel）。
 */
export function openExternalHref(href: string): void {
  if (typeof window === 'undefined') return;
  if (window.electronAPI?.openExternal) {
    void window.electronAPI.openExternal(href).catch(() => {});
    return;
  }
  const scheme = getHrefScheme(href);
  if (scheme === 'mailto' || scheme === 'tel') {
    window.location.href = href;
  } else {
    window.open(href, '_blank', 'noopener,noreferrer');
  }
}

/**
 * Markdown 与 EPUB 共用的外链与危险嵌入链接（data:/blob:）拦截入口，保证提示文案与阻止行为一致。
 */
export function handleReaderLinkClick(
  event: MouseEvent,
  href: string,
  options: HandleReaderLinkClickOptions = {},
): LinkClickOutcome {
  if (isExternalHref(href)) {
    event.preventDefault();
    event.stopPropagation();
    openExternalHref(href);
    return 'external';
  }

  if (isBlockedEmbeddedHref(href)) {
    event.preventDefault();
    event.stopPropagation();
    options.showToast?.('该链接类型不支持打开');
    return 'blocked';
  }

  return 'unhandled';
}
